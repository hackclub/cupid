// Devlogs: short updates on a game, with a required screenshot. The editor
// posts one with every upload of the game (games.js); this endpoint is
// still there for the API. Each one records the hours tracked for the game
// when it was posted (countDevlogHours), so the timeline shows how the time went.
// A ship needs one since the last approved ship. On the game's page, newest
// first, and on /devlogs for everyone's once the gallery is open (games.js).

import { HttpError, json, readJson } from './http.js';
import { db, nextId, rateLimit } from './db.js';
import { avatarUrl, currentUser, hasRole, isAdminToken, requireUser } from './auth.js';
import { galleryState, getRow, isAdmin, isStaff, ownedRow, visibleRow } from './games.js';
import { checkAddress } from './bans.js';
import { few, projectStats, projectsOf, refreshGameHours } from './hackatime.js';
import { waitingSeconds } from './heartbeats.js';
import { save, serveFile, storeWith, sweepSoon } from './storage.js';
import { LIMITS, cleanText, inspectImage } from './validate.js';

const IMAGE_TYPES = { png: 'image/png', jpg: 'image/jpeg', gif: 'image/gif', webp: 'image/webp' };

function view(row, origin) {
  const author = row.username ? { username: row.username, displayName: row.display_name, avatar: avatarUrl(row, origin) } : null;
  return {
    id: row.id,
    gameId: row.game_id,
    body: row.body,
    image: row.image_ext ? `${origin}/api/devlogs/${row.id}/image.${row.image_ext}` : null,
    gameVersion: row.game_version,
    hours: row.hackatime_seconds != null ? Math.round((row.hackatime_seconds / 3600) * 10) / 10 : null,
    createdAt: row.created_at,
    author,
    game: row.game_title ? { id: row.game_id, title: row.game_title, thumbnail: row.has_thumbnail ? `${origin}/api/games/${row.game_id}/thumbnail.png?v=${row.thumbnail_v || row.version}` : null } : undefined,
  };
}

const SELECT = `SELECT d.*, u.username, u.display_name, u.avatar, g.title AS game_title, g.has_thumbnail, g.thumbnail_v, g.version
  FROM devlogs d JOIN users u ON u.id = d.user_id JOIN games g ON g.id = d.game_id`;

/** GET /api/games/<id>/devlogs */
export async function listGameDevlogs(ctx, id) {
  await visibleRow(ctx, id);
  const rows = await db.all(`${SELECT} WHERE d.game_id = $1 ORDER BY d.created_at DESC, d.id DESC LIMIT 200`, id);
  return json({ devlogs: rows.map((r) => view(r, ctx.origin)) });
}

/**
 * GET /api/devlogs?cursor=: everyone's, newest first (public games only).
 * Empty while the gallery is closed, except for admins; `gallery` says which.
 */
export async function listDevlogs(ctx) {
  const limit = Math.min(40, Math.max(1, Number.parseInt(ctx.url.searchParams.get('limit'), 10) || 20));
  const offset = Math.min(10000, Math.max(0, Number.parseInt(ctx.url.searchParams.get('cursor'), 10) || 0));
  const gallery = await galleryState();
  if (!gallery.open && !isAdmin(ctx)) return json({ devlogs: [], next: null, gallery });
  const rows = await db.all(`${SELECT} WHERE g.status = 'public' AND g.listed AND u.status = 'active' ORDER BY d.created_at DESC, d.id DESC LIMIT $1 OFFSET $2`, limit + 1, offset);
  return json({ devlogs: rows.slice(0, limit).map((r) => view(r, ctx.origin)), next: rows.length > limit ? String(offset + limit) : null, gallery });
}

/**
 * Counts the hours of a devlog that was just posted: the game's total from
 * Hackatime, asked now (which also refreshes the game's own hours), plus the
 * time up to the devlog that Hackatime doesn't have yet. In the background,
 * and never throws. The hours stay empty when Hackatime can't say (not
 * connected, down): the game's cached total would be from the devlog before,
 * or older. fillDevlogHours asks again.
 */
export async function countDevlogHours(config, devlogId) {
  try {
    const row = await db.get(`SELECT d.game_id, d.created_at, g.owner_id, g.hackatime_projects
      FROM devlogs d JOIN games g ON g.id = d.game_id WHERE d.id = $1`, devlogId);
    if (!row) return;
    // Before asking Hackatime, so that what it gets in the meantime isn't missed.
    const waiting = await waitingSeconds(row.owner_id, projectsOf(row), row.created_at);
    const stats = await refreshGameHours(config, row.game_id, { force: true });
    if (!stats) return;
    await db.run('UPDATE devlogs SET hackatime_seconds = $1 WHERE id = $2 AND game_id = $3', stats.allTime + waiting, devlogId, row.game_id);
  } catch (e) {
    console.error(`Counting the hours of devlog ${devlogId} failed:`, e.message);
  }
}

/**
 * Counts the hours of a game's devlogs that have none, because Hackatime
 * couldn't say when they were posted: its total up to each one's time. For
 * the reviewer's page. Never throws; what Hackatime still can't say stays
 * empty, and the first failure ends it.
 */
export async function fillDevlogHours(config, gameId) {
  if (!config.hackatime) return;
  try {
    const rows = await db.all('SELECT id, created_at FROM devlogs WHERE game_id = $1 AND hackatime_seconds IS NULL ORDER BY created_at DESC LIMIT 100', gameId);
    if (!rows.length) return;
    const owner = await db.get(`SELECT u.id, u.hackatime_id, u.hackatime_token, u.hackatime_trust, g.hackatime_projects
      FROM games g JOIN users u ON u.id = g.owner_id WHERE g.id = $1`, gameId);
    const names = owner ? projectsOf(owner) : [];
    if (!names.length) return;
    let failed = false;
    await few(rows.map((row) => async () => {
      if (failed) return;
      try {
        const until = Number(row.created_at);
        const waiting = await waitingSeconds(owner.id, names, until);
        const stats = await projectStats(config, owner, names, { until });
        await db.run('UPDATE devlogs SET hackatime_seconds = $1 WHERE id = $2 AND game_id = $3 AND hackatime_seconds IS NULL', stats.allTime + waiting, row.id, gameId);
      } catch (e) {
        failed = true;
        throw e;
      }
    }));
  } catch (e) {
    // An HttpError is Hackatime's side (down, not connected, banned): projectStats has logged what needs it.
    if (!(e instanceof HttpError)) console.error(`Counting the missing devlog hours of game ${gameId} failed:`, e.message);
  }
}

/**
 * POST /api/games/<id>/devlogs (the owner, on the site or from the editor):
 * multipart/form-data with "body" (text) and a required "image" screenshot.
 */
export async function postDevlog(ctx, id) {
  const { config, request } = ctx;
  const { user, row } = await ownedRow(ctx, id);
  await checkAddress(ctx, 'post devlogs');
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
  if (!image) throw new HttpError(422, 'Add a screenshot to post a devlog.', { field: 'image' });
  const kind = inspectImage(image);
  await rateLimit(`devlog:u:${user.id}`, config.devlogLimit, 'posted devlogs');
  // The id first, so the screenshot (stored before the row) can be named after it.
  const devlogId = await nextId('devlogs');
  await storeWith([['devlog', devlogId, image, kind.type, kind.ext]], async (files) => {
    await db.run(`INSERT INTO devlogs (id, game_id, user_id, body, image_ext, image_size, game_version, created_at)
      VALUES ($1, $2, $3, $4, $5, $6, $7, $8)`, devlogId, id, user.id, text, kind.ext, image.length, row.version, Date.now());
    for (const f of files) await save(f);
  });
  countDevlogHours(config, devlogId);
  const full = await db.get(`${SELECT} WHERE d.id = $1`, devlogId);
  return json({ devlog: view(full, ctx.origin) }, 201);
}

/** DELETE /api/devlogs/<id>: its author, or staff. */
export async function deleteDevlog(ctx, id) {
  const row = await db.get('SELECT * FROM devlogs WHERE id = $1', Number(id));
  if (!row) throw new HttpError(404, 'That devlog doesn’t exist.');
  if (!isAdminToken(ctx)) {
    const user = requireUser(ctx, { editor: true });
    if (row.user_id !== user.id && !hasRole(user, 'reviewer')) throw new HttpError(403, "That's someone else's devlog.");
  }
  // Its screenshot goes with it (files.devlog_id cascades; an R2 object after).
  await db.run('DELETE FROM devlogs WHERE id = $1', row.id);
  sweepSoon();
  return json({ id: row.id, deleted: true });
}

/** GET /api/devlogs/<id>/image.<ext> */
export async function getDevlogImage(ctx, id) {
  const row = await db.get('SELECT * FROM devlogs WHERE id = $1', Number(id));
  if (!row?.image_ext) throw new HttpError(404, 'That picture doesn’t exist.');
  const game = await getRow(row.game_id);
  const user = currentUser(ctx);
  if (!game || (game.status !== 'public' && game.owner_id !== user?.id && !isStaff(ctx))) throw new HttpError(404, 'That picture doesn’t exist.');
  const res = await serveFile('devlog', row.id, ctx.request, { 'Content-Type': IMAGE_TYPES[row.image_ext], 'Cache-Control': 'public, max-age=86400' });
  if (!res) throw new HttpError(404, 'That picture doesn’t exist.');
  return res;
}

/** Whether a game has a devlog since its last approved ship (or any, before its first). */
export async function hasDevlogSinceShip(gameId) {
  return Boolean(await db.get(`SELECT 1 FROM devlogs WHERE game_id = $1
    AND created_at > COALESCE((SELECT MAX(created_at) FROM ships WHERE game_id = $1 AND status = 'approved'), 0) LIMIT 1`, gameId));
}
