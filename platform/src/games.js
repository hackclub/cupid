// The public API for games: publishing (from the editor), updating,
// deleting, listing (and the gallery's opening), playing, remixing, likes,
// reporting, a game's settings (linked Hackatime projects, repository link)
// and its public source.

import { HttpError, json, readJson, readOptionalJson, withPublicCors } from './http.js';
import { db, newId, nextId, rateLimit, ID_PATTERN } from './db.js';
import { notifyLike } from './notifications.js';
import { actorKey, avatarUrl, currentUser, hasRole, ipHash, isAdminToken, lockUser, requireUser } from './auth.js';
import { readFile, save, serveFile, storeWith, sweepSoon } from './storage.js';
import { MAX_TEXT_BYTES, inspectZip, readEntry } from './zip.js';
import { checkAddress, noteAddress } from './bans.js';
import { gameHours, hackatimeName, projectsOf, refreshGameHours } from './hackatime.js';
import {
  LIMITS, REPORT_REASONS, USERNAME_RULES,
  cleanTitle, cleanDescription, cleanNote, cleanEngineVersion, cleanText, inspectImage, inspectPng,
} from './validate.js';
import { countDevlogHours, hasDevlogSinceShip } from './devlogs.js';
import { loopsDue } from './loops.js';

const ID_RE = new RegExp(`^${ID_PATTERN}$`);
const mb = (n) => `${Math.round((n / 1024 / 1024) * 10) / 10} MB`;
export const MAX_PROJECTS = 8;
// The most an upload's "meta" part can be: its texts are a few thousand characters.
const MAX_META_BYTES = 64 * 1024;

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

/** The most an upload's body can be (server.js cuts off longer ones): the game, a thumbnail and the devlog's screenshot. */
export const uploadLimit = (config) => config.maxGameBytes + config.maxThumbnailBytes + config.maxDevlogImageBytes + 64 * 1024;

// ---------------------------------------------------------------------------
// Rows and what the API shows of them

export const SELECT_GAME = `SELECT g.*, u.username AS owner_username, u.display_name AS owner_name, u.status AS owner_status,
    u.hackatime_id IS NOT NULL AS owner_hackatime, u.avatar AS owner_avatar
  FROM games g LEFT JOIN users u ON u.id = g.owner_id`;

export async function getRow(id) {
  if (!ID_RE.test(id)) return null;
  return db.get(`${SELECT_GAME} WHERE g.id = $1`, id);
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
    owner: active ? {
      username: row.owner_username,
      displayName: row.owner_name,
      avatar: avatarUrl({ username: row.owner_username, avatar: row.owner_avatar }, origin),
    } : null,
    engineVersion: row.engine_version,
    version: row.version,
    plays: row.plays,
    likes: row.likes ?? 0,
    size: row.game_size,
    remixOf: row.remix_of || null,
    githubUrl: row.github_url || null,
    createdAt: row.created_at,
    updatedAt: row.updated_at,
    thumbnail: row.has_thumbnail ? `${base}/thumbnail.png?v=${row.thumbnail_v || row.version}` : null,
    gameUrl: `${base}/${slug(row.title)}.love`,
    playUrl: `${origin}/play/${row.id}`,
    sourceUrl: `${origin}/play/${row.id}/source`,
    approvedHours: Math.round((row.approved_seconds / 3600) * 10) / 10,
    listed: Boolean(row.listed),
  };
  // Whether the person asking likes it (lists and pages for someone signed in).
  if (typeof row.liked === 'boolean') game.liked = row.liked;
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

/** Admins (signed in on the site) and the admin token. */
export const isAdmin = (ctx) => isAdminToken(ctx) || hasRole(currentUser(ctx), 'admin');

// ---------------------------------------------------------------------------
// The gallery stays closed until an admin opens it (Admin › Overview, or
// POST /api/admin/gallery). Until then the public list of games and the
// devlogs feed are empty (admins see them), and games and profiles work by
// direct link. The settings table keeps it as gallery_open: 'true' when
// it's open; no row (a new site) or 'false' means that it's closed.

/** {open}: whether the gallery is open. */
export async function galleryState() {
  const row = await db.get("SELECT value FROM settings WHERE name = 'gallery_open'");
  return { open: row?.value === 'true' };
}

/** Opens or closes the gallery. */
export async function setGalleryOpen(open) {
  await db.run(`INSERT INTO settings (name, value, updated_at) VALUES ('gallery_open', $1, $2)
    ON CONFLICT (name) DO UPDATE SET value = EXCLUDED.value, updated_at = EXCLUDED.updated_at`, String(open), Date.now());
}

/** The row, if the game exists and this request may see it (hidden games: only the owner and staff). */
export async function visibleRow(ctx, id) {
  const row = await getRow(id);
  if (!row) throw new HttpError(404, "This game doesn't exist, or it was deleted.");
  if (row.status !== 'public' && !isOwner(ctx, row) && !isStaff(ctx)) {
    throw new HttpError(404, 'This game is hidden while a moderator looks at it.', { hidden: true });
  }
  return row;
}

/** The row, if the signed-in user owns the game. editor: whether an editor token may. */
export async function ownedRow(ctx, id, { editor = true } = {}) {
  const user = requireUser(ctx, { editor });
  const row = await getRow(id);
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
  return hackatimeName(value);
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
  const part = form.get('meta');
  if ((typeof part === 'string' ? part.length : part?.size ?? 0) > MAX_META_BYTES) throw new HttpError(413, 'The "meta" part is too big.');
  try {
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
    if (await getRow(meta.remixOf)) fields.remixOf = meta.remixOf;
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

  // Every upload is a devlog: what changed, and a screenshot. The game's
  // page shows them as its timeline, and reviewers read them.
  const devlogText = cleanText('devlog', typeof meta.devlog === 'string' ? meta.devlog : '', LIMITS.devlog, { required: true, label: 'devlog' });
  const shot = form.get('devlogImage');
  if (!shot || typeof shot === 'string' || !shot.size) throw new HttpError(422, 'Add a screenshot to post a devlog.', { field: 'devlogImage' });
  if (shot.size > lim.devlogImageBytes) throw new HttpError(413, `The screenshot is ${mb(shot.size)}, but the limit is ${mb(lim.devlogImageBytes)}.`, { field: 'devlogImage' });
  const devlogImage = new Uint8Array(await shot.arrayBuffer());
  const devlog = { text: devlogText, image: devlogImage, kind: inspectImage(devlogImage) };
  return { fields, gameBytes, thumbnail, devlog };
}

/** The devlog that comes with an upload, inside its transaction. Its hours are counted after (countDevlogHours). */
async function insertDevlog(devlogId, gameId, userId, devlog, version) {
  await db.run(`INSERT INTO devlogs (id, game_id, user_id, body, image_ext, image_size, game_version, created_at)
    VALUES ($1, $2, $3, $4, $5, $6, $7, $8)`, devlogId, gameId, userId, devlog.text, devlog.kind.ext, devlog.image.length, version, Date.now());
}

/**
 * Adds the editor's project to a game's list, unless another of the owner's
 * games has it. Inside the transaction that saves the list, after
 * lockUser(owner), so two of the owner's games can't take it at once.
 */
async function withProject(ownerId, gameId, list, name) {
  if (!name || list.includes(name) || list.length >= MAX_PROJECTS) return list;
  const taken = (await db.all('SELECT id, hackatime_projects FROM games WHERE owner_id = $1 AND id <> $2', ownerId, gameId ?? ''))
    .some((g) => projectsOf(g).includes(name));
  return taken ? list : [...list, name];
}

// ---------------------------------------------------------------------------
// Handlers

export async function getConfig(ctx) {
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
      coinsPerHour: config.ysws.coinsPerHour,
      maxMultiplier: config.ysws.maxMultiplier,
      requireEligible: config.ysws.requireEligible,
      hoursSince: config.ysws.hoursSince,
    },
    accounts: { hackclub: Boolean(config.hackclub), hackatime: Boolean(config.hackatime), github: Boolean(config.githubApp), usernameRules: USERNAME_RULES },
    airtable: Boolean(config.airtable),
    gallery: await galleryState(),
  });
}

/** The files to store: the .love, the thumbnail if there is one, and the devlog's screenshot. */
const gameFiles = (id, gameBytes, thumbnail, devlogId, devlog) => [
  ['source', id, gameBytes, 'application/octet-stream'],
  ...(thumbnail ? [['thumbnail', id, thumbnail, 'image/png']] : []),
  ['devlog', devlogId, devlog.image, devlog.kind.type, devlog.kind.ext],
];

export async function publishGame(ctx) {
  const user = requireUser(ctx, { editor: true });
  if (ctx.config.githubApp && !user.github_id) {
    throw new HttpError(409, 'Connect GitHub to create repositories automatically.', { code: 'github-not-connected' });
  }
  await checkAddress(ctx, 'publish games');
  await rateLimit(`publish:u:${user.id}`, ctx.config.publishLimit, 'published');
  await noteAddress(ctx, user.id);
  const { fields, gameBytes, thumbnail, devlog } = await readUpload(ctx);

  const id = newId();
  const now = Date.now();
  const devlogId = await nextId('devlogs');
  await storeWith(gameFiles(id, gameBytes, thumbnail, devlogId, devlog), async (files) => {
    if (!await lockUser(user.id)) throw new HttpError(401, 'You need to sign in first.', { code: 'sign-in' });
    const projects = await withProject(user.id, null, [], fields.hackatimeProject);
    await db.run(
      `INSERT INTO games (id, owner_id, title, description, engine_version, remix_of,
         has_thumbnail, game_size, version, plays, status, created_at, updated_at, hackatime_projects)
       VALUES ($1, $2, $3, $4, $5, $6, $7, $8, 1, 0, 'public', $9, $9, $10)`,
      id, user.id, fields.title, fields.description, fields.engineVersion,
      fields.remixOf, Boolean(thumbnail), gameBytes.length, now, JSON.stringify(projects));
    await insertDevlog(devlogId, id, user.id, devlog, 1);
    for (const f of files) await save(f);
  });
  countDevlogHours(ctx.config, devlogId);
  await loopsDue(user.id);
  return json({ id, game: publicGame(await getRow(id), ctx.origin) }, 201);
}

export async function updateGame(ctx, id) {
  const { user } = await ownedRow(ctx, id);
  if (ctx.config.githubApp && !user.github_id) {
    throw new HttpError(409, 'Connect GitHub to create repositories automatically.', { code: 'github-not-connected' });
  }
  await checkAddress(ctx, 'publish games');
  await rateLimit(`publish:u:${user.id}`, ctx.config.publishLimit, 'published');
  await noteAddress(ctx, user.id);
  const { fields, gameBytes, thumbnail, devlog } = await readUpload(ctx);
  const devlogId = await nextId('devlogs');

  // An update without a thumbnail keeps the one the game has: the site's
  // thumbnail is the game's cover, and ships need one. remixOf is fixed when
  // a game is first published. A hidden game stays hidden until a moderator
  // restores it. Two updates at once each get their own version.
  await storeWith(gameFiles(id, gameBytes, thumbnail, devlogId, devlog), async (files) => {
    await lockUser(user.id);
    const updated = await db.get(
      `UPDATE games SET title = $1, description = $2, engine_version = $3,
         has_thumbnail = has_thumbnail OR $4, thumbnail_v = CASE WHEN $4 THEN NULL ELSE thumbnail_v END, game_size = $5, version = version + 1, updated_at = $6,
         github_attempts = 0, github_next_at = 0
       WHERE id = $7 AND owner_id = $8 RETURNING hackatime_projects, version`,
      fields.title, fields.description, fields.engineVersion, Boolean(thumbnail), gameBytes.length, Date.now(), id, user.id);
    if (!updated) throw new HttpError(404, "This game doesn't exist, or it was deleted.");
    await insertDevlog(devlogId, id, user.id, devlog, updated.version);
    const projects = projectsOf(updated);
    const next = await withProject(user.id, id, projects, fields.hackatimeProject);
    if (next.length !== projects.length) await db.run('UPDATE games SET hackatime_projects = $1 WHERE id = $2', JSON.stringify(next), id);
    for (const f of files) await save(f);
  });
  countDevlogHours(ctx.config, devlogId);
  const updated = await getRow(id);
  return json({ id, game: { ...publicGame(updated, ctx.origin), status: updated.status } });
}

/**
 * PATCH /api/games/<id> (owner, on the site or from the editor):
 * {title?, description?}. A game's Hackatime project comes from the editor
 * when it's published, and its GitHub repository is created and updated
 * automatically by Cupid.
 */
export async function patchGame(ctx, id) {
  await ownedRow(ctx, id);
  const body = await readJson(ctx.request);
  const sets = [];
  const binds = [];
  if ('hackatimeProjects' in body) {
    throw new HttpError(422, 'A game’s Hackatime project is set by the editor when you post a devlog.', { field: 'hackatimeProjects' });
  }
  if ('githubUrl' in body) {
    throw new HttpError(422, 'A game’s GitHub repository is created and updated automatically by Cupid.', { field: 'githubUrl' });
  }
  if ('title' in body) {
    binds.push(cleanTitle(body.title));
    sets.push(`title = $${binds.length}`);
  }
  if ('description' in body) {
    binds.push(cleanDescription(body.description));
    sets.push(`description = $${binds.length}`);
  }
  if (!sets.length) throw new HttpError(422, 'Send title or description.');
  await db.run(`UPDATE games SET ${sets.join(', ')} WHERE id = $${binds.length + 1}`, ...binds, id);
  const updated = await getRow(id);
  return json({ game: { ...publicGame(updated, ctx.origin), hackatimeProjects: projectsOf(updated) } });
}

export async function deleteGame(ctx, id) {
  await ownedRow(ctx, id);
  await removeGame(id, { keepShipped: true });
  return json({ id, deleted: true });
}

/**
 * Deletes a game: its devlogs, ships, reports, plays and files go with it
 * (foreign keys), and R2 objects are deleted after. keepShipped: refuse if
 * it has approved ships (checked in the same statement, so a ship approved
 * meanwhile still counts).
 */
export async function removeGame(id, { keepShipped = false } = {}) {
  const res = await db.run(`DELETE FROM games WHERE id = $1${keepShipped ? " AND NOT EXISTS (SELECT 1 FROM ships WHERE game_id = $1 AND status = 'approved')" : ''}`, id);
  if (!res.rowCount && keepShipped && await getRow(id)) {
    throw new HttpError(409, "This game can't be deleted because it has approved ships, which are part of the YSWS record. Ask an admin if it really has to go.", { code: 'shipped' });
  }
  sweepSoon();
}

/** The select for lists and pages: with `liked` (bind $n) when someone is signed in. */
function selectGameFor(user, n) {
  return user ? SELECT_GAME.replace('FROM games g', `, EXISTS (SELECT 1 FROM likes l WHERE l.game_id = g.id AND l.user_id = $${n}) AS liked
  FROM games g`) : SELECT_GAME;
}

/**
 * GET /api/games?sort=new|popular|liked|shipped&q=&user=&limit=&cursor=.
 * While the gallery is closed, the list is empty (with `gallery` saying
 * so), except for admins and for one person's games (profiles). Games whose
 * last ship needs changes or was rejected aren't listed.
 */
export async function listGames(ctx) {
  const { url } = ctx;
  const sortParam = url.searchParams.get('sort');
  const sort = ['popular', 'liked', 'shipped'].includes(sortParam) ? sortParam : 'new';
  const q = (url.searchParams.get('q') || '').replace(/\s+/g, ' ').trim().slice(0, 100);
  const username = (url.searchParams.get('user') || '').trim().slice(0, 40);
  const limit = Math.min(48, Math.max(1, Number.parseInt(url.searchParams.get('limit'), 10) || 24));
  const offset = Math.min(10000, Math.max(0, Number.parseInt(url.searchParams.get('cursor'), 10) || 0));

  const gallery = await galleryState();
  if (!gallery.open && !username && !isAdmin(ctx)) return json({ sort, q, games: [], next: null, gallery });

  // Unlisted games (not shipped yet) are only on their own page. So are
  // games whose last ship a reviewer sent back or an admin rejected, until
  // they're shipped again.
  const where = ["g.status = 'public'", 'g.listed', "u.status = 'active'",
    "(SELECT s.status FROM ships s WHERE s.game_id = g.id ORDER BY s.created_at DESC, s.id DESC LIMIT 1) IS DISTINCT FROM 'rejected'"];
  const user = currentUser(ctx);
  const binds = user ? [user.id] : [];
  if (q) {
    // Case-insensitive, as people type it.
    binds.push(`%${q.replace(/[\\%_]/g, (c) => `\\${c}`)}%`);
    where.push(`(g.title ILIKE $${binds.length} OR g.description ILIKE $${binds.length})`);
  }
  if (username) {
    binds.push(username.toLowerCase());
    where.push(`u.username = $${binds.length}`);
  }
  if (sort === 'shipped') where.push('g.approved_seconds > 0');
  const order = sort === 'popular' ? 'g.plays DESC, g.created_at DESC'
    : sort === 'liked' ? 'g.likes DESC, g.created_at DESC'
      : sort === 'shipped' ? 'g.updated_at DESC' : 'g.created_at DESC';
  const results = await db.all(`${selectGameFor(user, 1)} WHERE ${where.join(' AND ')} ORDER BY ${order}, g.id LIMIT $${binds.length + 1} OFFSET $${binds.length + 2}`,
    ...binds, limit + 1, offset);
  const more = results.length > limit;
  return json({
    sort,
    q,
    games: results.slice(0, limit).map((r) => publicGame(r, ctx.origin)),
    next: more ? String(offset + limit) : null,
    gallery,
  });
}

export async function getGame(ctx, id) {
  const row = await visibleRow(ctx, id);
  const user = currentUser(ctx);
  if (user) row.liked = Boolean(await db.get('SELECT 1 FROM likes WHERE game_id = $1 AND user_id = $2', id, user.id));
  const game = publicGame(row, ctx.origin);
  // In the background: this answer has the cached hours.
  if (row.owner_hackatime) refreshGameHours(ctx.config, id);
  if (row.remix_of) {
    const original = await getRow(row.remix_of);
    game.remixOf = original && original.status === 'public'
      ? { id: original.id, title: original.title, playUrl: `${ctx.origin}/play/${original.id}` }
      : null;
  }
  const counts = await db.get(`SELECT
      (SELECT COUNT(*) FROM games WHERE remix_of = $1 AND status = 'public') AS remixes,
      (SELECT COUNT(*) FROM devlogs WHERE game_id = $1) AS devlogs,
      (SELECT COUNT(*) FROM ships WHERE game_id = $1 AND status = 'approved') AS ships,
      (SELECT COUNT(*) FROM comments c JOIN users u ON u.id = c.user_id WHERE c.game_id = $1 AND c.status = 'public' AND u.status = 'active') AS comments`, id);
  game.remixes = counts.remixes;
  game.devlogs = counts.devlogs;
  game.ships = counts.ships;
  game.comments = counts.comments;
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
    // The time since the last approved ship: what a ship would have now.
    game.newSeconds = row.hackatime_new_seconds ?? null;
    game.shippedSeconds = row.shipped_seconds;
    // A ship needs a devlog since the last approved one.
    game.devlogSinceShip = await hasDevlogSinceShip(id);
  }
  return json({ game });
}

/**
 * The game's .love, at /api/games/<id>/<any name>.love: the player shows
 * that name. Public games can be fetched by the sandboxed player (CORS).
 */
export async function getGameFile(ctx, id) {
  const row = await visibleRow(ctx, id);
  const res = await serveFile('source', row.id, ctx.request, {
    'Content-Type': 'application/octet-stream',
    'Content-Disposition': `attachment; filename="${slug(row.title)}.love"`,
    'Cache-Control': row.status === 'public' ? 'public, max-age=0, must-revalidate' : 'private, no-store',
  });
  if (!res) throw new HttpError(404, "This game's file is missing.");
  return row.status === 'public' ? withPublicCors(res) : res;
}

/**
 * PUT /api/games/<id>/thumbnail (owner, from the editor or the game's page):
 * a new cover, as a PNG body, without publishing. Any picture: each ship has
 * its own screenshot for the YSWS database (src/ships.js).
 */
export async function putThumbnail(ctx, id) {
  const { user } = await ownedRow(ctx, id);
  await rateLimit(`thumbnail:u:${user.id}`, ctx.config.publishLimit, 'changed covers');
  const max = ctx.config.maxThumbnailBytes;
  const tooBig = () => new HttpError(413, `The cover is too big. It can be at most ${mb(max)}.`, { field: 'thumbnail' });
  if (Number(ctx.request.headers.get('Content-Length') || 0) > max) throw tooBig();
  let bytes;
  try {
    bytes = new Uint8Array(await ctx.request.arrayBuffer());
  } catch {
    if (ctx.bodyTooBig) throw tooBig();
    throw new HttpError(400, 'The cover couldn’t be read.', { field: 'thumbnail' });
  }
  if (bytes.length > max) throw tooBig();
  inspectPng(bytes);
  await storeWith([['thumbnail', id, bytes, 'image/png']], async ([file]) => {
    await lockUser(user.id);
    const done = await db.get('UPDATE games SET has_thumbnail = TRUE, thumbnail_v = $1, updated_at = $2 WHERE id = $3 AND owner_id = $4 RETURNING id',
      file.sha256.slice(0, 16), Date.now(), id, user.id);
    if (!done) throw new HttpError(404, "This game doesn't exist, or it was deleted.");
    await save(file);
  });
  return json({ id, game: publicGame(await getRow(id), ctx.origin) });
}

export async function getThumbnail(ctx, id) {
  const row = await visibleRow(ctx, id);
  const res = row.has_thumbnail ? await serveFile('thumbnail', row.id, ctx.request, {
    'Content-Type': 'image/png',
    'Cache-Control': row.status === 'public' ? 'public, max-age=86400' : 'private, no-store',
  }) : null;
  if (!res) throw new HttpError(404, 'This game has no thumbnail.');
  return res;
}

/** Counts a play: one per person (account, or IP address) per game per day. */
export async function countPlay(ctx, id) {
  const row = await getRow(id);
  if (!row || row.status !== 'public') throw new HttpError(404, "This game doesn't exist, or it was deleted.");
  const day = Math.floor(Date.now() / 86400_000);
  let plays = row.plays;
  let counted = false;
  try {
    counted = (await db.run('INSERT INTO plays (game_id, viewer, day) VALUES ($1, $2, $3) ON CONFLICT DO NOTHING', id, actorKey(ctx), day)).rowCount > 0;
  } catch (e) {
    if (e.code === '23503') throw new HttpError(404, "This game doesn't exist, or it was deleted.");
    throw e;
  }
  if (counted) {
    plays = (await db.get('UPDATE games SET plays = plays + 1 WHERE id = $1 RETURNING plays', id))?.plays ?? plays;
    if (Math.random() < 0.02) await db.run('DELETE FROM plays WHERE day < $1', day - 1);
  }
  return json({ id, plays, counted });
}

/**
 * POST /api/games/<id>/like {liked}: likes the game (true) or takes the
 * like back (false); with no body, it flips. One like per account and
 * game, and nobody likes their own. Likes never earn coins.
 * Answers {id, liked, likes}.
 */
export async function likeGame(ctx, id) {
  const user = requireUser(ctx);
  const body = await readOptionalJson(ctx.request);
  if ('liked' in body && typeof body.liked !== 'boolean') throw new HttpError(422, 'liked must be true or false.', { field: 'liked' });
  const row = await getRow(id);
  if (!row || row.status !== 'public') throw new HttpError(404, "This game doesn't exist, or it was deleted.");
  if (row.owner_id === user.id) throw new HttpError(403, 'You can’t like your own game.', { code: 'own-game' });
  await checkAddress(ctx, 'like games');
  await rateLimit(`like:u:${user.id}`, ctx.config.likeLimit, 'liked games');
  const liked = typeof body.liked === 'boolean' ? body.liked
    : !await db.get('SELECT 1 FROM likes WHERE game_id = $1 AND user_id = $2', id, user.id);
  try {
    if (liked) {
      await db.tx(async () => {
        const added = await db.get('INSERT INTO likes (game_id, user_id, created_at) VALUES ($1, $2, $3) ON CONFLICT DO NOTHING RETURNING game_id', id, user.id, Date.now());
        if (added) await notifyLike(row.owner_id, user.id, row);
      });
    } else await db.run('DELETE FROM likes WHERE game_id = $1 AND user_id = $2', id, user.id);
  } catch (e) {
    if (e.code === '23503') throw new HttpError(404, "This game doesn't exist, or it was deleted.");
    throw e;
  }
  const fresh = await db.get('SELECT likes FROM games WHERE id = $1', id);
  return json({ id, liked, likes: fresh?.likes ?? 0 });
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

  const row = await getRow(id);
  if (!row) throw new HttpError(404, "This game doesn't exist, or it was deleted.");
  if (row.status !== 'public') return json({ ok: true, hidden: true });

  const who = actorKey(ctx);
  await checkAddress(ctx, 'report games');
  await rateLimit(`report:ip:${ipHash(ctx)}`, config.reportLimit, 'sent reports');
  if (who.startsWith('u:')) await rateLimit(`report:${who}`, config.reportLimit, 'sent reports');
  // One open report per reporter (a unique index), even when they click twice at once.
  const added = await db.run(`INSERT INTO reports (game_id, reason, note, reporter, created_at) VALUES ($1, $2, $3, $4, $5)
    ON CONFLICT (game_id, reporter) WHERE NOT resolved DO NOTHING`, id, reason.id, note, who, Date.now());
  if (!added.rowCount) return json({ ok: true, hidden: false, alreadyReported: true });
  // Counted and hidden in one statement, so the report that crosses the threshold hides it.
  const hid = await db.run(`UPDATE games SET status = 'hidden', hidden_by = 'reports' WHERE id = $1 AND status = 'public'
    AND (SELECT COUNT(DISTINCT reporter) FROM reports WHERE game_id = $1 AND NOT resolved) >= $2`, id, config.reportThreshold);
  return json({ ok: true, hidden: hid.rowCount > 0 });
}

// ---------------------------------------------------------------------------
// The public source: the YSWS "Code URL" when a game has no repository.

/** Whether a file's name has an extension (its folders' names don't count). */
const hasExtension = (path) => path.slice(path.lastIndexOf('/') + 1, -1).includes('.');
const TEXT_EXT = /\.(lua|txt|md|json|glsl|frag|vert|shader|csv|tsv|xml|yaml|yml|ini|cfg|toml|sfx|song|tmx|tsx|ldtk|license|gitignore)$/i;
// Recently read games (most recent last), kept to MAX_SOURCE_CACHE bytes.
const sourceCache = new Map();
const MAX_SOURCE_CACHE = 64 * 1024 * 1024;

async function sourceOf(row) {
  const key = `${row.id}:${row.version}`;
  let entry = sourceCache.get(key);
  if (entry) {
    sourceCache.delete(key);
  } else {
    const bytes = await readFile('source', row.id);
    if (!bytes) throw new HttpError(404, "This game's file is missing.");
    const { entries } = inspectZip(bytes);
    entry = { bytes, entries };
  }
  sourceCache.set(key, entry);
  let total = 0;
  for (const e of sourceCache.values()) total += e.bytes.length;
  for (const [k, e] of sourceCache) {
    if (total <= MAX_SOURCE_CACHE || k === key) break;
    sourceCache.delete(k);
    total -= e.bytes.length;
  }
  return entry;
}

/** GET /api/games/<id>/source: the files in the game, and which can be shown as text. */
export async function getSource(ctx, id) {
  const row = await visibleRow(ctx, id);
  const { entries } = await sourceOf(row);
  const files = entries
    .map((e) => ({ path: e.name, size: e.usize, text: (TEXT_EXT.test(e.name) || !hasExtension(e.name)) && e.usize <= MAX_TEXT_BYTES }))
    .sort((a, b) => (a.path === 'main.lua' ? -1 : b.path === 'main.lua' ? 1 : a.path.localeCompare(b.path)));
  return json({ id: row.id, title: row.title, version: row.version, owner: publicGame(row, ctx.origin).owner, files });
}

/** GET /api/games/<id>/source/file?path=: one text file of the game. */
export async function getSourceFile(ctx, id) {
  const row = await visibleRow(ctx, id);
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
