// Devlogs: short updates on a game, with an optional screenshot. Each one
// records the hours Hackatime had tracked for the game when it was posted,
// so the timeline shows how the time went. On the game's page, newest
// first, and on /devlogs for everyone's.

import { HttpError, json, readJson } from './http.js';
import { db, rateLimit } from './db.js';
import { currentUser, hasRole, isAdminToken, requireUser } from './auth.js';
import { getRow, isStaff, ownedRow, visibleRow } from './games.js';
import { checkAddress } from './bans.js';
import { readImage, removeImage, storeImage } from './storage.js';
import { LIMITS, cleanText, inspectImage } from './validate.js';

const IMAGE_TYPES = { png: 'image/png', jpg: 'image/jpeg', gif: 'image/gif', webp: 'image/webp' };

function view(row, origin) {
  return {
    id: row.id,
    gameId: row.game_id,
    body: row.body,
    image: row.image_ext ? `${origin}/api/devlogs/${row.id}/image.${row.image_ext}` : null,
    gameVersion: row.game_version,
    hours: row.hackatime_seconds != null ? Math.round((row.hackatime_seconds / 3600) * 10) / 10 : null,
    createdAt: row.created_at,
    author: row.username ? { username: row.username, displayName: row.display_name } : null,
    game: row.game_title ? { id: row.game_id, title: row.game_title, thumbnail: row.has_thumbnail ? `${origin}/api/games/${row.game_id}/thumbnail.png?v=${row.version}` : null } : undefined,
  };
}

const SELECT = `SELECT d.*, u.username, u.display_name, g.title AS game_title, g.has_thumbnail, g.version
  FROM devlogs d JOIN users u ON u.id = d.user_id JOIN games g ON g.id = d.game_id`;

/** GET /api/games/<id>/devlogs */
export function listGameDevlogs(ctx, id) {
  visibleRow(ctx, id);
  const rows = db.all(`${SELECT} WHERE d.game_id = ? ORDER BY d.created_at DESC LIMIT 200`, id);
  return json({ devlogs: rows.map((r) => view(r, ctx.origin)) });
}

/** GET /api/devlogs?cursor=: everyone's, newest first (public games only). */
export function listDevlogs(ctx) {
  const limit = Math.min(40, Math.max(1, Number.parseInt(ctx.url.searchParams.get('limit'), 10) || 20));
  const offset = Math.min(10000, Math.max(0, Number.parseInt(ctx.url.searchParams.get('cursor'), 10) || 0));
  const rows = db.all(`${SELECT} WHERE g.status = 'public' AND u.status = 'active' ORDER BY d.created_at DESC LIMIT ? OFFSET ?`, limit + 1, offset);
  return json({ devlogs: rows.slice(0, limit).map((r) => view(r, ctx.origin)), next: rows.length > limit ? String(offset + limit) : null });
}

/**
 * POST /api/games/<id>/devlogs (the owner, on the site or from the editor):
 * multipart/form-data with "body" (text) and an optional "image", or JSON {body}.
 */
export async function postDevlog(ctx, id) {
  const { config, request } = ctx;
  const { user, row } = ownedRow(ctx, id);
  checkAddress(ctx, 'post devlogs');
  let body;
  let image = null;
  if (/^multipart\/form-data/i.test(request.headers.get('Content-Type') || '')) {
    let form;
    try {
      form = await request.formData();
    } catch {
      if (ctx.bodyTooBig) throw new HttpError(413, `The screenshot can be at most ${Math.round(config.maxDevlogImageBytes / 1024 / 1024)} MB.`, { field: 'image' });
      throw new HttpError(400, "The devlog couldn't be read.");
    }
    body = form.get('body');
    const file = form.get('image');
    if (file && typeof file !== 'string' && file.size > 0) {
      if (file.size > config.maxDevlogImageBytes) throw new HttpError(413, `The screenshot can be at most ${Math.round(config.maxDevlogImageBytes / 1024 / 1024)} MB.`, { field: 'image' });
      image = new Uint8Array(await file.arrayBuffer());
    }
  } else {
    body = (await readJson(request)).body;
  }
  const text = cleanText('body', typeof body === 'string' ? body : '', LIMITS.devlog, { required: true, label: 'devlog' });
  const kind = image ? inspectImage(image) : null;
  rateLimit(`devlog:u:${user.id}`, config.devlogLimit, 'posted devlogs');
  const devlog = db.get(`INSERT INTO devlogs (game_id, user_id, body, image_ext, image_size, game_version, hackatime_seconds, created_at)
    VALUES (?, ?, ?, ?, ?, ?, ?, ?) RETURNING *`, id, user.id, text, kind?.ext ?? null, image?.length ?? null, row.version, row.hackatime_seconds ?? null, Date.now());
  if (image) {
    try {
      await storeImage('devlogs', devlog.id, kind.ext, image);
    } catch (e) {
      db.run('DELETE FROM devlogs WHERE id = ?', devlog.id);
      throw e;
    }
  }
  const full = db.get(`${SELECT} WHERE d.id = ?`, devlog.id);
  return json({ devlog: view(full, ctx.origin) }, 201);
}

/** DELETE /api/devlogs/<id>: its author, or staff. */
export async function deleteDevlog(ctx, id) {
  const row = db.get('SELECT * FROM devlogs WHERE id = ?', Number(id));
  if (!row) throw new HttpError(404, 'That devlog doesn’t exist.');
  if (!isAdminToken(ctx)) {
    const user = requireUser(ctx, { editor: true });
    if (row.user_id !== user.id && !hasRole(user, 'reviewer')) throw new HttpError(403, "That's someone else's devlog.");
  }
  db.run('DELETE FROM devlogs WHERE id = ?', row.id);
  await removeImage('devlogs', row.id, row.image_ext);
  return json({ id: row.id, deleted: true });
}

/** GET /api/devlogs/<id>/image.<ext> */
export async function getDevlogImage(ctx, id) {
  const row = db.get('SELECT * FROM devlogs WHERE id = ?', Number(id));
  if (!row?.image_ext) throw new HttpError(404, 'That picture doesn’t exist.');
  const game = getRow(row.game_id);
  const user = currentUser(ctx);
  if (!game || (game.status !== 'public' && game.owner_id !== user?.id && !isStaff(ctx))) throw new HttpError(404, 'That picture doesn’t exist.');
  const file = await readImage('devlogs', row.id, row.image_ext, ctx.request);
  if (!file) throw new HttpError(404, 'That picture doesn’t exist.');
  const headers = new Headers({ 'Content-Type': IMAGE_TYPES[row.image_ext], ETag: file.etag, 'Cache-Control': 'public, max-age=86400' });
  if (file.notModified) return new Response(null, { status: 304, headers });
  headers.set('Content-Length', String(file.size));
  return new Response(file.body, { headers });
}
