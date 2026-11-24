// The public API for games: publishing (from the editor), updating,
// deleting, listing, playing, remixing, reporting, a game's settings
// (linked Hackatime projects, repository link) and its public source.

import { HttpError, json, readJson, withPublicCors } from './http.js';
import { db, newId, rateLimit, ID_PATTERN } from './db.js';
import { actorKey, currentUser, hasRole, ipHash, isAdminToken, requireUser } from './auth.js';
import { GAME_FILE, THUMBNAIL_FILE, readGameBytes, readGameFile, removeGameFiles, removeImage, storeGameFiles } from './storage.js';
import { MAX_TEXT_BYTES, inspectZip, readEntry } from './zip.js';
import { checkAddress, noteAddress } from './bans.js';
import { gameHours, projectsOf, refreshGameHours } from './hackatime.js';
import {
  LIMITS, REPORT_REASONS, USERNAME_RULES,
  cleanTitle, cleanDescription, cleanNote, cleanEngineVersion, cleanRepoUrl, inspectPng,
} from './validate.js';

const ID_RE = new RegExp(`^${ID_PATTERN}$`);
const mb = (n) => `${Math.round((n / 1024 / 1024) * 10) / 10} MB`;
const MAX_PROJECTS = 8;

export function limits(config) {
  return {
    gameBytes: config.maxGameBytes,
    thumbnailBytes: config.maxThumbnailBytes,
    devlogImageBytes: config.maxDevlogImageBytes,
    title: LIMITS.title,
    description: LIMITS.description,
    devlog: LIMITS.devlog,
    note: LIMITS.note,
  };
}

/** The most an upload's body can be (server.js cuts off longer ones): the game and a thumbnail. */
export const uploadLimit = (config) => config.maxGameBytes + config.maxThumbnailBytes + 64 * 1024;

// ---------------------------------------------------------------------------
// Rows and what the API shows of them

export const SELECT_GAME = `SELECT g.*, u.username AS owner_username, u.display_name AS owner_name, u.status AS owner_status,
    u.hackatime_id IS NOT NULL AS owner_hackatime
  FROM games g LEFT JOIN users u ON u.id = g.owner_id`;

export function getRow(id) {
  if (!ID_RE.test(id)) return null;
  return db.get(`${SELECT_GAME} WHERE g.id = ?`, id);
}

export function slug(title) {
  return (title || 'game').normalize('NFKD').replace(/[̀-ͯ]/g, '').replace(/[^\w-]+/g, '-').replace(/^-+|-+$/g, '').toLowerCase().slice(0, 60) || 'game';
}

/** The public view of a game. URLs are absolute so the editor can use them. */
export function publicGame(row, origin) {
  const base = `${origin}/api/games/${row.id}`;
  const active = row.owner_username && row.owner_status === 'active';
  const game = {
    id: row.id,
    title: row.title,
    description: row.description,
    owner: active ? { username: row.owner_username, displayName: row.owner_name } : null,
    engineVersion: row.engine_version,
    version: row.version,
    plays: row.plays,
    size: row.game_size,
    remixOf: row.remix_of || null,
    githubUrl: row.github_url || null,
    createdAt: row.created_at,
    updatedAt: row.updated_at,
    thumbnail: row.has_thumbnail ? `${base}/thumbnail.png?v=${row.version}` : null,
    gameUrl: `${base}/${slug(row.title)}.love`,
    playUrl: `${origin}/play/${row.id}`,
    sourceUrl: `${origin}/play/${row.id}/source`,
    approvedHours: Math.round((row.approved_seconds / 3600) * 10) / 10,
  };
  // How long Hackatime tracked for it, when its owner has Hackatime connected.
  const hours = active ? gameHours(row) : null;
  if (hours) game.hackatime = hours;
  return game;
}

export const isOwner = (ctx, row) => {
  const user = currentUser(ctx);
  return Boolean(user && row.owner_id === user.id);
};

/** Staff (signed in on the site) and the admin token see hidden games. */
export const isStaff = (ctx) => isAdminToken(ctx) || hasRole(currentUser(ctx), 'reviewer');

/** The row, if the game exists and this request may see it (hidden games: only the owner and staff). */
export function visibleRow(ctx, id) {
  const row = getRow(id);
  if (!row) throw new HttpError(404, "This game doesn't exist, or it was deleted.");
  if (row.status !== 'public' && !isOwner(ctx, row) && !isStaff(ctx)) {
    throw new HttpError(404, 'This game is hidden while a moderator looks at it.', { hidden: true });
  }
  return row;
}

/** The row, if the signed-in user owns the game. editor: whether an editor token may. */
export function ownedRow(ctx, id, { editor = true } = {}) {
  const user = requireUser(ctx, { editor });
  const row = getRow(id);
  if (!row) throw new HttpError(404, "This game doesn't exist, or it was deleted.");
  if (row.owner_id !== user.id) throw new HttpError(403, 'This game belongs to another account.');
  return { user, row };
}

// ---------------------------------------------------------------------------
// Reading an upload: multipart/form-data with
//   meta       JSON {title, description, engineVersion, remixOf, hackatimeProject}
//   game       the game (a .love), at most MAX_GAME_BYTES
//   thumbnail  optional PNG, at most MAX_THUMBNAIL_BYTES

/**
 * The editor's project name (what its Hackatime heartbeats call the
 * project), or null; undefined when the editor didn't send one.
 */
export function cleanProjectName(value, field = 'hackatimeProject') {
  if (value === undefined) return undefined;
  if (value === null || value === '') return null;
  if (typeof value !== 'string') throw new HttpError(422, 'The name of a Hackatime project must be text.', { field });
  const name = value.replace(/[\u0000-\u001f\u007f]/g, '').trim().slice(0, 200);
  return name || null;
}

async function readUpload(ctx) {
  const { request, config } = ctx;
  const lim = limits(config);
  const maxBody = uploadLimit(config);
  const tooBig = () => new HttpError(413, `The upload is too big. A game can be at most ${mb(lim.gameBytes)}.`, { field: 'game' });
  if (Number(request.headers.get('Content-Length') || 0) > maxBody) throw tooBig();
  if (!/^multipart\/form-data/i.test(request.headers.get('Content-Type') || '')) {
    throw new HttpError(415, 'Send the game as multipart/form-data with "meta" and "game" parts.');
  }
  let form;
  try {
    form = await request.formData();
  } catch {
    if (ctx.bodyTooBig) throw tooBig();
    throw new HttpError(400, "The upload couldn't be read. Send multipart/form-data with \"meta\" and \"game\" parts.");
  }

  let meta;
  try {
    const part = form.get('meta');
    meta = JSON.parse(typeof part === 'string' ? part : await part?.text() ?? '');
  } catch {
    throw new HttpError(400, 'The "meta" part must be JSON: {"title": ..., "description": ...}.');
  }
  if (!meta || typeof meta !== 'object' || Array.isArray(meta)) throw new HttpError(400, 'The "meta" part must be a JSON object.');

  const fields = {
    title: cleanTitle(meta.title),
    description: cleanDescription(meta.description),
    engineVersion: cleanEngineVersion(meta.engineVersion),
    remixOf: null,
    hackatimeProject: cleanProjectName(meta.hackatimeProject),
  };
  if (meta.remixOf != null && meta.remixOf !== '') {
    if (typeof meta.remixOf !== 'string' || !ID_RE.test(meta.remixOf)) throw new HttpError(422, 'remixOf must be a game id.', { field: 'remixOf' });
    // A remix of a game that has since been deleted is just a game.
    if (getRow(meta.remixOf)) fields.remixOf = meta.remixOf;
  }

  const game = form.get('game');
  if (!game || typeof game === 'string') throw new HttpError(422, 'The upload has no game file (a "game" part with the .love).', { field: 'game' });
  if (game.size > lim.gameBytes) throw new HttpError(413, `The game is ${mb(game.size)}, but the limit is ${mb(lim.gameBytes)}.`, { field: 'game' });
  const gameBytes = new Uint8Array(await game.arrayBuffer());
  inspectZip(gameBytes);

  let thumbnail = null;
  const thumb = form.get('thumbnail');
  if (thumb && typeof thumb !== 'string' && thumb.size > 0) {
    if (thumb.size > lim.thumbnailBytes) throw new HttpError(413, `The thumbnail is ${mb(thumb.size)}, but the limit is ${mb(lim.thumbnailBytes)}.`, { field: 'thumbnail' });
    thumbnail = new Uint8Array(await thumb.arrayBuffer());
    inspectPng(thumbnail);
  }
  return { fields, gameBytes, thumbnail };
}

/** Adds the editor's project to a game's list, unless another of the owner's games has it. */
function withProject(ownerId, gameId, list, name) {
  if (!name || list.includes(name) || list.length >= MAX_PROJECTS) return list;
  const taken = db.all('SELECT id, hackatime_projects FROM games WHERE owner_id = ? AND id != ?', ownerId, gameId ?? '')
    .some((g) => projectsOf(g).includes(name));
  return taken ? list : [...list, name];
}

// ---------------------------------------------------------------------------
// Handlers

export function getConfig(ctx) {
  const { config } = ctx;
  return json({
    name: config.programName,
    editorUrl: config.editorUrl,
    editorOrigins: config.editorOrigins,
    playerOrigin: config.playerOrigin,
    reportReasons: REPORT_REASONS,
    limits: limits(config),
    ysws: {
      shipMinHours: config.ysws.shipMinHours,
      heartsPerHour: config.ysws.heartsPerHour,
      maxBonusHearts: config.ysws.maxBonusHearts,
      requireEligible: config.ysws.requireEligible,
      hoursSince: config.ysws.hoursSince,
    },
    accounts: { hackclub: Boolean(config.hackclub), hackatime: Boolean(config.hackatime), usernameRules: USERNAME_RULES },
    airtable: Boolean(config.airtable),
  });
}

export async function publishGame(ctx) {
  const user = requireUser(ctx, { editor: true });
  checkAddress(ctx, 'publish games');
  rateLimit(`publish:u:${user.id}`, ctx.config.publishLimit, 'published');
  noteAddress(ctx, user.id);
  const { fields, gameBytes, thumbnail } = await readUpload(ctx);

  const id = newId();
  const now = Date.now();
  const projects = withProject(user.id, null, [], fields.hackatimeProject);
  await storeGameFiles(id, gameBytes, thumbnail);
  try {
    db.run(
      `INSERT INTO games (id, owner_id, title, description, engine_version, remix_of,
         has_thumbnail, game_size, version, plays, status, created_at, updated_at, hackatime_projects)
       VALUES (?, ?, ?, ?, ?, ?, ?, ?, 1, 0, 'public', ?, ?, ?)`,
      id, user.id, fields.title, fields.description, fields.engineVersion,
      fields.remixOf, thumbnail ? 1 : 0, gameBytes.length, now, now, JSON.stringify(projects));
  } catch (e) {
    await removeGameFiles(id);
    throw e;
  }
  refreshGameHours(ctx.config, id, { force: true });
  return json({ id, game: publicGame(getRow(id), ctx.origin) }, 201);
}

export async function updateGame(ctx, id) {
  const { user, row } = ownedRow(ctx, id);
  checkAddress(ctx, 'publish games');
  rateLimit(`publish:u:${user.id}`, ctx.config.publishLimit, 'published');
  noteAddress(ctx, user.id);
  const { fields, gameBytes, thumbnail } = await readUpload(ctx);

  const version = row.version + 1;
  // An update without a thumbnail keeps the one the game has: the site's
  // thumbnail is the game's cover, and ships need one.
  await storeGameFiles(id, gameBytes, thumbnail, { keepThumbnail: true });
  // remixOf is fixed when a game is first published. A hidden game stays
  // hidden until a moderator restores it.
  db.run(
    `UPDATE games SET title = ?, description = ?, engine_version = ?,
       has_thumbnail = MAX(has_thumbnail, ?), game_size = ?, version = ?, updated_at = ?
     WHERE id = ?`,
    fields.title, fields.description, fields.engineVersion,
    thumbnail ? 1 : 0, gameBytes.length, version, Date.now(), id);
  const projects = projectsOf(row);
  const next = withProject(user.id, id, projects, fields.hackatimeProject);
  if (next.length !== projects.length) db.run('UPDATE games SET hackatime_projects = ? WHERE id = ?', JSON.stringify(next), id);
  refreshGameHours(ctx.config, id, { force: true });
  const updated = getRow(id);
  return json({ id, game: { ...publicGame(updated, ctx.origin), status: updated.status } });
}

/**
 * PATCH /api/games/<id> (owner, on the site or from the editor):
 * {hackatimeProjects: [names], githubUrl}. Project names linked to another
 * of the owner's games are refused, so time can't count twice.
 */
export async function patchGame(ctx, id) {
  const { user, row } = ownedRow(ctx, id);
  const body = await readJson(ctx.request);
  const sets = [];
  const binds = [];
  if ('hackatimeProjects' in body) {
    if (!Array.isArray(body.hackatimeProjects) || body.hackatimeProjects.length > MAX_PROJECTS) {
      throw new HttpError(422, `You can link at most ${MAX_PROJECTS} Hackatime projects.`, { field: 'hackatimeProjects' });
    }
    const names = [...new Set(body.hackatimeProjects.map((n) => cleanProjectName(n, 'hackatimeProjects')).filter(Boolean))];
    const others = db.all('SELECT title, hackatime_projects FROM games WHERE owner_id = ? AND id != ?', user.id, id);
    for (const name of names) {
      const other = others.find((g) => projectsOf(g).includes(name));
      if (other) throw new HttpError(409, `"${name}" already counts for “${other.title}”. A project's time can only count for one game.`, { field: 'hackatimeProjects' });
    }
    // New hours always count from the total at the last approved ship
    // (games.shipped_seconds), whatever is linked; reviewers see the time
    // per project.
    sets.push('hackatime_projects = ?', 'hackatime_seconds = NULL', 'hackatime_breakdown = NULL', 'hackatime_checked_at = NULL');
    binds.push(JSON.stringify(names));
  }
  if ('githubUrl' in body) {
    sets.push('github_url = ?');
    binds.push(cleanRepoUrl(body.githubUrl));
  }
  if (!sets.length) throw new HttpError(422, 'Send hackatimeProjects or githubUrl.');
  db.run(`UPDATE games SET ${sets.join(', ')}, updated_at = updated_at WHERE id = ?`, ...binds, id);
  if ('hackatimeProjects' in body) refreshGameHours(ctx.config, id, { force: true });
  const updated = getRow(id);
  return json({ game: { ...publicGame(updated, ctx.origin), hackatimeProjects: projectsOf(updated) } });
}

export async function deleteGame(ctx, id) {
  ownedRow(ctx, id);
  if (db.get("SELECT 1 FROM ships WHERE game_id = ? AND status = 'approved'", id)) {
    throw new HttpError(409, "This game can't be deleted because it has approved ships, which are part of the YSWS record. Ask an admin if it really has to go.", { code: 'shipped' });
  }
  await removeGame(id);
  return json({ id, deleted: true });
}

export async function removeGame(id) {
  const devlogImages = db.all('SELECT id, image_ext FROM devlogs WHERE game_id = ? AND image_ext IS NOT NULL', id);
  db.tx(() => {
    db.run('DELETE FROM games WHERE id = ?', id);
    db.run('DELETE FROM reports WHERE game_id = ?', id);
    db.run('DELETE FROM plays WHERE game_id = ?', id);
  });
  await removeGameFiles(id);
  for (const d of devlogImages) await removeImage('devlogs', d.id, d.image_ext);
}

export function listGames(ctx) {
  const { url } = ctx;
  const sortParam = url.searchParams.get('sort');
  const sort = ['popular', 'shipped'].includes(sortParam) ? sortParam : 'new';
  const q = (url.searchParams.get('q') || '').replace(/\s+/g, ' ').trim().slice(0, 100);
  const username = (url.searchParams.get('user') || '').trim().slice(0, 40);
  const limit = Math.min(48, Math.max(1, Number.parseInt(url.searchParams.get('limit'), 10) || 24));
  const offset = Math.min(10000, Math.max(0, Number.parseInt(url.searchParams.get('cursor'), 10) || 0));

  const where = ["g.status = 'public'", "u.status = 'active'"];
  const binds = [];
  if (q) {
    const like = `%${q.replace(/[\\%_]/g, (c) => `\\${c}`)}%`;
    where.push("(g.title LIKE ? ESCAPE '\\' OR g.description LIKE ? ESCAPE '\\')");
    binds.push(like, like);
  }
  if (username) {
    where.push('u.username = ?');
    binds.push(username);
  }
  if (sort === 'shipped') where.push('g.approved_seconds > 0');
  const order = sort === 'popular' ? 'g.plays DESC, g.created_at DESC'
    : sort === 'shipped' ? 'g.updated_at DESC' : 'g.created_at DESC';
  const results = db.all(`${SELECT_GAME} WHERE ${where.join(' AND ')} ORDER BY ${order} LIMIT ? OFFSET ?`, ...binds, limit + 1, offset);
  const more = results.length > limit;
  return json({
    sort,
    q,
    games: results.slice(0, limit).map((r) => publicGame(r, ctx.origin)),
    next: more ? String(offset + limit) : null,
  });
}

export function getGame(ctx, id) {
  const row = visibleRow(ctx, id);
  const game = publicGame(row, ctx.origin);
  // In the background: this answer has the cached hours.
  if (row.owner_hackatime) refreshGameHours(ctx.config, id);
  if (row.remix_of) {
    const original = getRow(row.remix_of);
    game.remixOf = original && original.status === 'public'
      ? { id: original.id, title: original.title, playUrl: `${ctx.origin}/play/${original.id}` }
      : null;
  }
  game.remixes = db.get("SELECT COUNT(*) AS n FROM games WHERE remix_of = ? AND status = 'public'", id).n;
  game.devlogs = db.get('SELECT COUNT(*) AS n FROM devlogs WHERE game_id = ?', id).n;
  game.ships = db.get("SELECT COUNT(*) AS n FROM ships WHERE game_id = ? AND status = 'approved'", id).n;
  if (row.status !== 'public') game.status = row.status;
  if (isOwner(ctx, row)) {
    game.yours = true;
    game.hackatimeProjects = projectsOf(row);
    try {
      game.hackatimeBreakdown = row.hackatime_breakdown ? JSON.parse(row.hackatime_breakdown) : null;
    } catch {
      game.hackatimeBreakdown = null;
    }
    game.trackedSeconds = row.hackatime_seconds ?? null;
    game.shippedSeconds = row.shipped_seconds;
  }
  return json({ game });
}

async function fileResponse(ctx, row, name, headers) {
  const file = await readGameFile(row.id, name, ctx.request);
  if (!file) return null;
  const h = new Headers({ ...headers, ETag: file.etag });
  if (file.notModified) return new Response(null, { status: 304, headers: h });
  h.set('Content-Length', String(file.size));
  return new Response(file.body, { headers: h });
}

/**
 * The game's .love, at /api/games/<id>/<any name>.love: the player shows
 * that name. Public games can be fetched by the sandboxed player (CORS).
 */
export async function getGameFile(ctx, id) {
  const row = visibleRow(ctx, id);
  const res = await fileResponse(ctx, row, GAME_FILE, {
    'Content-Type': 'application/octet-stream',
    'Content-Disposition': `attachment; filename="${slug(row.title)}.love"`,
    'Cache-Control': row.status === 'public' ? 'public, max-age=0, must-revalidate' : 'private, no-store',
  });
  if (!res) throw new HttpError(404, "This game's file is missing.");
  return row.status === 'public' ? withPublicCors(res) : res;
}

export async function getThumbnail(ctx, id) {
  const row = visibleRow(ctx, id);
  const res = row.has_thumbnail ? await fileResponse(ctx, row, THUMBNAIL_FILE, {
    'Content-Type': 'image/png',
    'Cache-Control': row.status === 'public' ? 'public, max-age=86400' : 'private, no-store',
  }) : null;
  if (!res) throw new HttpError(404, 'This game has no thumbnail.');
  return res;
}

/** Counts a play: one per person (account, or IP address) per game per day. */
export function countPlay(ctx, id) {
  const row = getRow(id);
  if (!row || row.status !== 'public') throw new HttpError(404, "This game doesn't exist, or it was deleted.");
  const day = Math.floor(Date.now() / 86400_000);
  const inserted = db.run('INSERT OR IGNORE INTO plays (game_id, viewer, day) VALUES (?, ?, ?)', id, actorKey(ctx), day);
  let plays = row.plays;
  if (inserted.changes > 0) {
    plays = db.get('UPDATE games SET plays = plays + 1 WHERE id = ? RETURNING plays', id).plays;
    if (Math.random() < 0.02) db.run('DELETE FROM plays WHERE day < ?', day - 1);
  }
  return json({ id, plays, counted: inserted.changes > 0 });
}

/**
 * Reports a game. Each reporter (an account, or an IP address for people
 * who aren't signed in) has one open report per game; REPORT_THRESHOLD open
 * reports from different reporters hide the game until a moderator restores it.
 */
export async function reportGame(ctx, id) {
  const { config } = ctx;
  const body = await readJson(ctx.request);
  const reason = REPORT_REASONS.find((r) => r.id === body?.reason);
  if (!reason) throw new HttpError(422, `Pick a reason: ${REPORT_REASONS.map((r) => r.id).join(', ')}.`, { field: 'reason' });
  const note = cleanNote(body.note);

  const row = getRow(id);
  if (!row) throw new HttpError(404, "This game doesn't exist, or it was deleted.");
  if (row.status !== 'public') return json({ ok: true, hidden: true });

  const who = actorKey(ctx);
  checkAddress(ctx, 'report games');
  rateLimit(`report:ip:${ipHash(ctx)}`, config.reportLimit, 'sent reports');
  if (who.startsWith('u:')) rateLimit(`report:${who}`, config.reportLimit, 'sent reports');
  if (db.get('SELECT id FROM reports WHERE game_id = ? AND reporter = ? AND resolved = 0', id, who)) {
    return json({ ok: true, hidden: false, alreadyReported: true });
  }

  db.run('INSERT INTO reports (game_id, reason, note, reporter, created_at) VALUES (?, ?, ?, ?, ?)', id, reason.id, note, who, Date.now());
  const open = db.get('SELECT COUNT(DISTINCT reporter) AS n FROM reports WHERE game_id = ? AND resolved = 0', id).n;
  let hidden = false;
  if (open >= config.reportThreshold) {
    db.run("UPDATE games SET status = 'hidden', hidden_by = 'reports' WHERE id = ? AND status = 'public'", id);
    hidden = true;
  }
  return json({ ok: true, hidden });
}

// ---------------------------------------------------------------------------
// The public source: the YSWS "Code URL" when a game has no repository.

const TEXT_EXT = /\.(lua|txt|md|json|glsl|frag|vert|shader|csv|tsv|xml|yaml|yml|ini|cfg|toml|sfx|song|tmx|tsx|ldtk|license|gitignore)$/i;
const sourceCache = new Map();

async function sourceOf(row) {
  const key = `${row.id}:${row.version}`;
  let entry = sourceCache.get(key);
  if (!entry) {
    const bytes = await readGameBytes(row.id);
    const { entries } = inspectZip(bytes);
    entry = { bytes, entries };
    if (sourceCache.size > 20) sourceCache.clear();
    sourceCache.set(key, entry);
  }
  return entry;
}

/** GET /api/games/<id>/source: the files in the game, and which can be shown as text. */
export async function getSource(ctx, id) {
  const row = visibleRow(ctx, id);
  const { entries } = await sourceOf(row);
  const files = entries
    .map((e) => ({ path: e.name, size: e.usize, text: (TEXT_EXT.test(e.name) || !/\.[^/]+$/.test(e.name)) && e.usize <= MAX_TEXT_BYTES }))
    .sort((a, b) => (a.path === 'main.lua' ? -1 : b.path === 'main.lua' ? 1 : a.path.localeCompare(b.path)));
  return json({ id: row.id, title: row.title, version: row.version, owner: publicGame(row, ctx.origin).owner, files });
}

/** GET /api/games/<id>/source/file?path=: one text file of the game. */
export async function getSourceFile(ctx, id) {
  const row = visibleRow(ctx, id);
  const path = ctx.url.searchParams.get('path') || '';
  const { bytes, entries } = await sourceOf(row);
  const entry = entries.find((e) => e.name === path);
  if (!entry) throw new HttpError(404, 'This game has no file with that name.');
  if (entry.usize > MAX_TEXT_BYTES) throw new HttpError(413, 'That file is too big to show here. Download the .love to read it.');
  const data = readEntry(bytes, entries, path);
  return new Response(data, {
    headers: { 'Content-Type': 'text/plain; charset=utf-8', 'Cache-Control': 'public, max-age=60', 'Content-Disposition': 'inline' },
  });
}
