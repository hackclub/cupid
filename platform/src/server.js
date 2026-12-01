// Cupid's YSWS site: a plain Node server with PostgreSQL (src/db.js: `pg`,
// or PGlite for development) and files in Cloudflare R2 or PostgreSQL
// (src/storage.js). It keeps nothing on its own disk.
//
//   /                       the landing page: what Cupid is, how the YSWS works
//   /games                  the gallery
//   /play/<id>              a game: playing it, its devlogs, shipping it
//   /play/<id>/source       its source, for anyone (the YSWS "Code URL")
//   /u/<username>           someone's games
//   /devlogs                everyone's devlogs
//   /shop                   spend coins
//   /account                your coins, ships, orders, Hackatime, sign-ins, avatar
//   /review                 the ship queue (reviewers)
//   /admin                  users, shop, orders, reports, the YSWS sync (admins)
//   /signin /signup         Sign in with Hack Club, and picking a username
//   /editor-auth            the editor's sign-in popup
//   /auth/hackclub[/callback]  Hack Club Auth
//   /auth/hackatime[/callback] "Connect Hackatime"
//   /hackatime-connected    where the editor's Hackatime popup ends up
//   /player/player.html     the player (copied by scripts/copy-player.sh)
//   /api/...                the API (README.md lists every endpoint)
//
//   node src/server.js      (settings: deploy/env.example)

import { createServer } from 'node:http';
import { createHash } from 'node:crypto';
import { createReadStream } from 'node:fs';
import { readFile, stat } from 'node:fs/promises';
import { extname, join, normalize, sep } from 'node:path';
import { Readable } from 'node:stream';
import { pipeline } from 'node:stream/promises';
import { fileURLToPath } from 'node:url';

import { configProblems, loadConfig } from './config.js';
import { closeDb, db, describeDatabase, ensureSecret, openDb, ID_PATTERN } from './db.js';
import { initStorage, startStorageWorker, stopStorageWorker } from './storage.js';
import { HttpError, decodePart, errorResponse, json, preflight, redirect, withCors, withPublicCors, withSecurityHeaders } from './http.js';
import { loadAuth } from './auth.js';
import { COMPRESSIBLE, encodedFile, encodedText } from './compress.js';
import {
  getConfig, listGames, publishGame, getGame, updateGame, patchGame, deleteGame,
  getGameFile, getThumbnail, countPlay, likeGame, reportGame, uploadLimit, getSource, getSourceFile,
} from './games.js';
import { listComments, postComment, deleteComment, reportComment } from './comments.js';
import { listGameDevlogs, listDevlogs, postDevlog, deleteDevlog, getDevlogImage } from './devlogs.js';
import { shipGame, listGameShips, getShipFile, reviewQueue, reviewShip, claimShip, releaseShip, approveShip, rejectShip } from './ships.js';
import {
  listShop, getItemImage, orderItem, adminShop, adminCreateItem, adminUpdateItem, adminItemImage, adminDeleteItem,
  adminOrders, adminOrdersCsv, adminOrder, adminFulfilOrder, adminRejectOrder,
} from './shop.js';
import {
  signOut, me, updateAccount, deleteAccount, listSessions, revokeSession, revokeOtherSessions, myGames, claimGames,
  myLedger, myShips, myOrders, myYsws, getProfile, editorCode, editorToken, revokeEditorToken, putAvatar, deleteAvatar, getAvatar,
} from './account.js';
import * as hackclub from './hackclub.js';
import * as hackatime from './hackatime.js';
import * as heartbeats from './heartbeats.js';
import {
  adminStats, adminReports, adminHide, adminRestore, adminDelete, adminUsers, adminUser, adminSetRole,
  adminBan, adminUnban, adminDeleteUser, adminAdjustCoins, adminRemoveAvatar, adminBanAddress, adminUnbanAddress, adminAddressBans,
  adminLog, adminSync, adminSyncRetry, adminRequestInfo, adminRestoreComment,
} from './admin.js';
import { startSyncWorker, stopSyncWorker } from './airtable.js';
import { LIMITS } from './validate.js';

const ID = `(${ID_PATTERN})`;
const NAME = '([^/]{1,60})';
const SESSION = '([0-9a-z]{16})';
const NUM = '(\\d{1,12})';

// [method, path pattern, handler(ctx, ...params)]
const API = [
  ['GET', /^\/api\/config$/, getConfig],
  ['GET', /^\/api\/games$/, listGames],
  ['POST', /^\/api\/games$/, publishGame],
  ['GET', new RegExp(`^/api/games/${ID}$`), getGame],
  ['PUT', new RegExp(`^/api/games/${ID}$`), updateGame],
  ['PATCH', new RegExp(`^/api/games/${ID}$`), patchGame],
  ['DELETE', new RegExp(`^/api/games/${ID}$`), deleteGame],
  ['GET', new RegExp(`^/api/games/${ID}/thumbnail\\.png$`), getThumbnail],
  ['GET', new RegExp(`^/api/games/${ID}/source$`), getSource],
  ['GET', new RegExp(`^/api/games/${ID}/source/file$`), getSourceFile],
  ['POST', new RegExp(`^/api/games/${ID}/play$`), countPlay],
  ['POST', new RegExp(`^/api/games/${ID}/report$`), reportGame],
  ['POST', new RegExp(`^/api/games/${ID}/like$`), likeGame],
  ['GET', new RegExp(`^/api/games/${ID}/comments$`), listComments],
  ['POST', new RegExp(`^/api/games/${ID}/comments$`), postComment],
  ['DELETE', new RegExp(`^/api/comments/${NUM}$`), deleteComment],
  ['POST', new RegExp(`^/api/comments/${NUM}/report$`), reportComment],
  ['GET', new RegExp(`^/api/games/${ID}/devlogs$`), listGameDevlogs],
  ['POST', new RegExp(`^/api/games/${ID}/devlogs$`), postDevlog],
  ['GET', new RegExp(`^/api/games/${ID}/ships$`), listGameShips],
  ['POST', new RegExp(`^/api/games/${ID}/ships$`), shipGame],
  ['GET', new RegExp(`^/api/games/${ID}/ships/${NUM}/[^/]+\\.love$`), getShipFile],
  ['GET', new RegExp(`^/api/games/${ID}/[^/]+\\.love$`), getGameFile],
  ['GET', /^\/api\/devlogs$/, listDevlogs],
  ['DELETE', new RegExp(`^/api/devlogs/${NUM}$`), deleteDevlog],
  ['GET', new RegExp(`^/api/devlogs/${NUM}/image\\.(?:png|jpg|gif|webp)$`), getDevlogImage],
  ['GET', new RegExp(`^/api/users/${NAME}$`), getProfile],
  ['GET', new RegExp(`^/api/users/${NAME}/avatar\\.png$`), getAvatar],

  ['POST', /^\/api\/heartbeats$/, heartbeats.record],
  ['POST', /^\/api\/heartbeats\/status$/, heartbeats.status],
  ['POST', /^\/api\/heartbeats\/claim$/, heartbeats.claim],

  ['GET', /^\/api\/shop$/, listShop],
  ['GET', new RegExp(`^/api/shop/items/${NUM}/image\\.(?:png|jpg|gif|webp)$`), getItemImage],
  ['POST', new RegExp(`^/api/shop/items/${NUM}/order$`), orderItem],

  ['GET', /^\/api\/auth\/signup$/, hackclub.signupState],
  ['POST', /^\/api\/auth\/signup$/, hackclub.signUp],
  ['POST', /^\/api\/auth\/signout$/, signOut],
  ['POST', /^\/api\/auth\/editor\/code$/, editorCode],
  ['POST', /^\/api\/auth\/editor\/token$/, editorToken],
  ['DELETE', /^\/api\/auth\/editor\/token$/, revokeEditorToken],

  ['GET', /^\/api\/account$/, me],
  ['PATCH', /^\/api\/account$/, updateAccount],
  ['DELETE', /^\/api\/account$/, deleteAccount],
  ['PUT', /^\/api\/account\/avatar$/, putAvatar],
  ['DELETE', /^\/api\/account\/avatar$/, deleteAvatar],
  ['GET', /^\/api\/account\/sessions$/, listSessions],
  ['POST', /^\/api\/account\/sessions\/revoke-others$/, revokeOtherSessions],
  ['DELETE', new RegExp(`^/api/account/sessions/${SESSION}$`), revokeSession],
  ['GET', /^\/api\/account\/games$/, myGames],
  ['POST', /^\/api\/account\/claim$/, claimGames],
  ['GET', /^\/api\/account\/ledger$/, myLedger],
  ['GET', /^\/api\/account\/ships$/, myShips],
  ['GET', /^\/api\/account\/orders$/, myOrders],
  ['GET', /^\/api\/account\/ysws$/, myYsws],
  ['POST', /^\/api\/account\/hackclub\/refresh$/, hackclub.refreshStatus],
  ['GET', /^\/api\/account\/hackatime-projects$/, hackatime.listProjects],
  ['DELETE', /^\/api\/account\/hackatime$/, hackatime.disconnect],

  ['GET', /^\/api\/review\/queue$/, reviewQueue],
  ['GET', new RegExp(`^/api/review/ships/${NUM}$`), reviewShip],
  ['POST', new RegExp(`^/api/review/ships/${NUM}/claim$`), claimShip],
  ['POST', new RegExp(`^/api/review/ships/${NUM}/release$`), releaseShip],
  ['POST', new RegExp(`^/api/review/ships/${NUM}/approve$`), approveShip],
  ['POST', new RegExp(`^/api/review/ships/${NUM}/reject$`), rejectShip],

  ['GET', /^\/api\/admin\/stats$/, adminStats],
  ['GET', /^\/api\/admin\/reports$/, adminReports],
  ['GET', /^\/api\/admin\/log$/, adminLog],
  ['GET', /^\/api\/admin\/request$/, adminRequestInfo],
  ['GET', /^\/api\/admin\/addresses$/, adminAddressBans],
  ['POST', /^\/api\/admin\/addresses\/ban$/, adminBanAddress],
  ['POST', /^\/api\/admin\/addresses\/unban$/, adminUnbanAddress],
  ['POST', new RegExp(`^/api/admin/games/${ID}/hide$`), adminHide],
  ['POST', new RegExp(`^/api/admin/games/${ID}/restore$`), adminRestore],
  ['DELETE', new RegExp(`^/api/admin/games/${ID}$`), adminDelete],
  ['POST', new RegExp(`^/api/admin/comments/${NUM}/restore$`), adminRestoreComment],
  ['GET', /^\/api\/admin\/users$/, adminUsers],
  ['GET', new RegExp(`^/api/admin/users/${NAME}$`), adminUser],
  ['POST', new RegExp(`^/api/admin/users/${NAME}/role$`), adminSetRole],
  ['POST', new RegExp(`^/api/admin/users/${NAME}/ban$`), adminBan],
  ['POST', new RegExp(`^/api/admin/users/${NAME}/unban$`), adminUnban],
  ['POST', new RegExp(`^/api/admin/users/${NAME}/coins$`), adminAdjustCoins],
  ['DELETE', new RegExp(`^/api/admin/users/${NAME}/avatar$`), adminRemoveAvatar],
  ['DELETE', new RegExp(`^/api/admin/users/${NAME}$`), adminDeleteUser],
  ['GET', /^\/api\/admin\/shop$/, adminShop],
  ['POST', /^\/api\/admin\/shop\/items$/, adminCreateItem],
  ['PATCH', new RegExp(`^/api/admin/shop/items/${NUM}$`), adminUpdateItem],
  ['PUT', new RegExp(`^/api/admin/shop/items/${NUM}/image$`), adminItemImage],
  ['DELETE', new RegExp(`^/api/admin/shop/items/${NUM}$`), adminDeleteItem],
  ['GET', /^\/api\/admin\/orders$/, adminOrders],
  ['GET', /^\/api\/admin\/orders\.csv$/, adminOrdersCsv],
  ['GET', new RegExp(`^/api/admin/orders/${NUM}$`), adminOrder],
  ['POST', new RegExp(`^/api/admin/orders/${NUM}/fulfil$`), adminFulfilOrder],
  ['POST', new RegExp(`^/api/admin/orders/${NUM}/reject$`), adminRejectOrder],
  ['GET', /^\/api\/admin\/sync$/, adminSync],
  ['POST', new RegExp(`^/api/admin/sync/${NUM}/retry$`), adminSyncRetry],
];

// Only these work on the player's own host (PLAYER_URL): the game files.
const PLAYER_HOST_API = [getGameFile, getShipFile];

// Staff endpoints never get CORS: they're for the site's pages and scripts.
const NO_CORS = /^\/api\/(admin|review)\//;

async function handleApi(ctx) {
  const { request, url, config } = ctx;
  const staffPath = NO_CORS.test(url.pathname);
  if (request.method === 'OPTIONS') return staffPath ? new Response(null, { status: 403 }) : preflight(request, config);

  let res;
  try {
    const method = request.method === 'HEAD' ? 'GET' : request.method;
    const matches = API.filter(([, re]) => re.test(url.pathname));
    if (!matches.length) throw new HttpError(404, 'That API endpoint doesn’t exist.');
    const route = matches.find(([m]) => m === method);
    if (!route) throw new HttpError(405, 'Method not allowed.', { allow: [...new Set(matches.map(([m]) => m))].join(', ') });
    if (ctx.onPlayerHost && !PLAYER_HOST_API.includes(route[2])) throw new HttpError(404, 'That API endpoint doesn’t exist.');
    const params = url.pathname.match(route[1]).slice(1);
    res = await route[2](ctx, ...params);
  } catch (e) {
    res = errorResponse(e);
  }
  return staffPath ? res : withCors(res, request, config);
}

// ---------------------------------------------------------------------------
// Pages and static files

const TYPES = {
  '.html': 'text/html; charset=utf-8',
  '.css': 'text/css; charset=utf-8',
  '.js': 'text/javascript; charset=utf-8',
  '.mjs': 'text/javascript; charset=utf-8',
  '.json': 'application/json; charset=utf-8',
  '.wasm': 'application/wasm',
  '.svg': 'image/svg+xml',
  '.png': 'image/png',
  '.ico': 'image/x-icon',
  '.txt': 'text/plain; charset=utf-8',
  '.woff2': 'font/woff2',
  '.love': 'application/octet-stream',
  '.wav': 'audio/wav',
  // The editor's examples (/editor/examples/…)
  '.lua': 'text/plain; charset=utf-8',
  '.sfx': 'application/json; charset=utf-8',
  '.song': 'application/json; charset=utf-8',
  '.ogg': 'audio/ogg',
  '.mp3': 'audio/mpeg',
  '.ttf': 'font/ttf',
  '.otf': 'font/otf',
  '.glsl': 'text/plain; charset=utf-8',
};

/**
 * A file under public/ (or another root, such as the editor's build), with
 * an ETag and 304s, compressed if the request accepts that (compress.js);
 * null if there's none.
 */
async function staticFile(ctx, path, root = ctx.config.publicDir) {
  const decoded = decodePart(path);
  if (decoded === null) return null;
  const file = normalize(join(root, decoded));
  if (!file.startsWith(root + sep)) return null;
  let info;
  try {
    info = await stat(file);
  } catch {
    return null;
  }
  if (!info.isFile()) return null;
  const ext = extname(file).toLowerCase();
  const compressible = COMPRESSIBLE.has(ext);
  const encoded = compressible && !ctx.request.headers.has('Range')
    ? await encodedFile(file, info, ctx.request.headers.get('Accept-Encoding'))
    : null;
  const etag = `"${info.size.toString(36)}-${Math.floor(info.mtimeMs).toString(36)}${encoded ? `-${encoded.encoding}` : ''}"`;
  const headers = {
    'Content-Type': TYPES[ext] || 'application/octet-stream',
    ETag: etag,
    // The player asks for the engine's files with ?v=<hash of the build>:
    // that URL never changes its content. Pages are always checked.
    'Cache-Control': ctx.url.searchParams.get('v') && ext !== '.html' ? 'public, max-age=31536000, immutable' : 'no-cache',
  };
  if (compressible) headers.Vary = 'Accept-Encoding';
  if (encoded) headers['Content-Encoding'] = encoded.encoding;
  if ((ctx.request.headers.get('If-None-Match') || '').split(',').map((s) => s.trim()).includes(etag)) {
    return new Response(null, { status: 304, headers });
  }
  headers['Content-Length'] = String(encoded ? encoded.size : info.size);
  if (ctx.request.method === 'HEAD') return new Response(null, { headers });
  return new Response(encoded ? encoded.body() : Readable.toWeb(createReadStream(file)), { headers });
}

const escapeAttr = (s) => String(s).replace(/&/g, '&amp;').replace(/"/g, '&quot;').replace(/</g, '&lt;').replace(/>/g, '&gt;');
const escapeText = (s) => String(s).replace(/&/g, '&amp;').replace(/</g, '&lt;').replace(/>/g, '&gt;');

const partials = new Map();
async function partial(ctx, name) {
  let text = partials.get(name);
  if (text === undefined) {
    text = await readFile(join(ctx.config.publicDir, 'partials', `${name}.html`), 'utf8').catch(() => '');
    if (!process.env.CUPID_DEV) partials.set(name, text);
  }
  return text;
}

/**
 * "Run by <name> at Hack Club" for the landing page (SPONSOR_NAME and
 * SPONSOR_URL): Hack Club's YSWS website rules ask for the HQ member who
 * runs the program, where people see it without scrolling. Nothing when
 * it isn't set.
 */
function sponsorLine(config) {
  const s = config.sponsor;
  if (!s) return '';
  const name = s.url ? `<a href="${escapeAttr(s.url)}" rel="noopener">${escapeText(s.name)}</a>` : `<b>${escapeText(s.name)}</b>`;
  return `<p class="hero-sponsor">Run by ${name} at <a href="https://hackclub.com/" rel="noopener">Hack Club</a></p>`;
}

/**
 * One of the site's pages, with the shared header and footer
 * (public/partials/), the editor's URL and the program's name filled in,
 * and on a game's page its title and description, for link previews.
 */
async function page(ctx, name, { status = 200, meta = null } = {}) {
  let html = await readFile(join(ctx.config.publicDir, name), 'utf8');
  const header = await partial(ctx, 'header');
  const footer = await partial(ctx, 'footer');
  // The replacements are functions: in a replacement string, a title like
  // "$& and $'" would paste parts of the page into itself.
  html = html
    .replace('<!--#header-->', () => header)
    .replace('<!--#footer-->', () => footer)
    .replace(/<meta name="cupid-editor-url" content="[^"]*">/, () => `<meta name="cupid-editor-url" content="${escapeAttr(ctx.config.editorUrl)}">`)
    .replace(/<meta name="cupid-player-origin" content="[^"]*">/, () => `<meta name="cupid-player-origin" content="${escapeAttr(ctx.config.playerOrigin || '')}">`)
    .replace('<!--#sponsor-->', () => sponsorLine(ctx.config));
  if (meta) {
    html = html
      .replace(/<title>[^<]*<\/title>/, () => `<title>${escapeText(meta.title)} · ${escapeText(ctx.config.programName)}</title>`)
      .replace(/(<meta (?:name="description"|property="og:description") content=")[^"]*(">)/g, (_, open, close) => `${open}${escapeAttr(meta.description)}${close}`)
      .replace(/(<meta property="og:title" content=")[^"]*(">)/, (_, open, close) => `${open}${escapeAttr(meta.title)}${close}`);
    if (meta.image) html = html.replace('</head>', () => `<meta property="og:image" content="${escapeAttr(meta.image)}">\n</head>`);
  }
  const headers = { 'Content-Type': 'text/html; charset=utf-8', 'Cache-Control': 'no-cache', Vary: 'Accept-Encoding' };
  const encoded = await encodedText(html, ctx.request.headers.get('Accept-Encoding'));
  if (encoded) headers['Content-Encoding'] = encoded.encoding;
  return new Response(ctx.request.method === 'HEAD' ? null : encoded ? encoded.body : html, { status, headers });
}

async function playMeta(ctx, id) {
  if (!new RegExp(`^${ID_PATTERN}$`).test(id)) return null;
  const game = await db.get("SELECT id, title, description, has_thumbnail, version FROM games WHERE id = $1 AND status = 'public'", id);
  if (!game) return null;
  return {
    title: game.title,
    description: game.description ? game.description.slice(0, 200) : 'A game made with Cupid. Play it in your browser.',
    image: game.has_thumbnail ? `${ctx.origin}/api/games/${id}/thumbnail.png?v=${game.version}` : null,
  };
}

// The player only runs games from this site: ?game= must be one of our
// /api/games/<id>/<name>.love URLs (or a ship's).
function checkPlayerParams(url) {
  const game = url.searchParams.get('game');
  if (game !== null && !new RegExp(`^/api/games/${ID_PATTERN}/(?:ships/\\d{1,12}/)?[^/?#]+\\.love$`).test(game)) {
    return 'The player only runs games published on this site.';
  }
  return null;
}

const text = (body, status) => new Response(body, { status, headers: { 'Content-Type': 'text/plain; charset=utf-8' } });

// Pages served at their own paths, and their kind (security headers).
const PAGES = {
  '/games': ['games.html', 'site'],
  '/devlogs': ['devlogs.html', 'site'],
  '/shop': ['shop.html', 'site'],
  '/account': ['account.html', 'site'],
  '/review': ['review.html', 'site'],
  '/admin': ['admin.html', 'site'],
  '/signin': ['signin.html', 'auth'],
  '/signup': ['signup.html', 'auth'],
  '/editor-auth': ['editor-auth.html', 'auth'],
  '/hackatime-connected': ['hackatime-connected.html', 'auth'],
};

async function playerRoute(ctx) {
  const { url, config } = ctx;
  const path = url.pathname;
  if (path === '/player/player.html' || path === '/player/') {
    const problem = checkPlayerParams(url);
    if (problem) return withSecurityHeaders(text(problem, 400), 'file', config);
    const res = await staticFile(ctx, '/player/player.html');
    if (!res) return withSecurityHeaders(text('The player is missing. Run scripts/copy-player.sh (see README.md).', 503), 'file', config);
    return withSecurityHeaders(res, 'player', config);
  }
  const res = await staticFile(ctx, path);
  // The sandboxed player has no origin: its scripts and the engine need CORS.
  if (res) return withPublicCors(withSecurityHeaders(res, 'file', config));
  return null;
}

// ---------------------------------------------------------------------------
// The editor, at /editor/: the build in EDITOR_DIR, with a config.js that
// points it at this site and at the site's sandboxed player.

let editorHashes = null;
/** The CSP hashes of index.html's inline scripts and its one inline handler. */
async function editorScriptHashes(config) {
  if (editorHashes) return editorHashes;
  let html = '';
  try {
    html = await readFile(join(config.editorDir, 'index.html'), 'utf8');
  } catch {
    return [];
  }
  const sources = [...html.matchAll(/<script>([\s\S]*?)<\/script>/g)].map((m) => m[1]);
  for (const m of html.matchAll(/\son[a-z]+="([^"]*)"/g)) sources.push(m[1]);
  editorHashes = sources.map((s) => `sha256-${createHash('sha256').update(s).digest('base64')}`);
  return editorHashes;
}

function editorConfigJs(config) {
  const sandbox = `allow-scripts allow-pointer-lock allow-downloads${config.playerOrigin ? ' allow-same-origin' : ''}`;
  const value = { platformUrl: config.publicOrigin, playerUrl: `${config.playerOrigin || ''}/player/player.html`, playerSandbox: sandbox };
  return `// Written by the site (server.js): this editor publishes here, and its games run in the site's player.\nglobalThis.CUPID_CONFIG = ${JSON.stringify(value)};\n`;
}

async function editorRoute(ctx) {
  const { url, config } = ctx;
  let rel = url.pathname.slice('/editor'.length);
  if (rel === '/config.js') {
    const res = new Response(ctx.request.method === 'HEAD' ? null : editorConfigJs(config), {
      headers: { 'Content-Type': 'text/javascript; charset=utf-8', 'Cache-Control': 'no-cache' },
    });
    return withSecurityHeaders(res, 'editor', config);
  }
  if (rel.endsWith('/')) rel += 'index.html';
  const res = await staticFile(ctx, rel, config.editorDir);
  if (res) return withSecurityHeaders(res, 'editor', config, { scriptHashes: await editorScriptHashes(config) });
  if (rel === '/index.html') return withSecurityHeaders(text("The editor isn't built here. Run python3 build.py in the repository's root (see README.md).", 503), 'file', config);
  return withSecurityHeaders(text('Not found.', 404), 'file', config);
}

async function route(ctx) {
  const { request, url, config } = ctx;
  const path = url.pathname;

  if (path.startsWith('/api/') || path.startsWith('/auth/')) {
    try {
      await loadAuth(ctx);
    } catch (e) {
      return withSecurityHeaders(errorResponse(e), 'file', config);
    }
  }
  if (path.startsWith('/api/')) return withSecurityHeaders(await handleApi(ctx), 'file', config);
  if (request.method !== 'GET' && request.method !== 'HEAD') {
    return withSecurityHeaders(json({ error: 'Method not allowed.' }, 405, { Allow: 'GET, HEAD' }), 'file', config);
  }
  if (path.startsWith('/player/')) {
    const res = await playerRoute(ctx);
    if (res) return res;
  }
  // The player's host serves only the player and game files.
  if (ctx.onPlayerHost) return withSecurityHeaders(text('Not found.', 404), 'file', config);

  if (path === '/editor') {
    return withSecurityHeaders(new Response(null, { status: 308, headers: { Location: `/editor/${url.search}` } }), 'file', config);
  }
  if (path.startsWith('/editor/')) return editorRoute(ctx);

  try {
    if (path === '/' || path === '/index.html') return withSecurityHeaders(await page(ctx, 'index.html'), 'site', config);
    const play = /^\/play\/([^/]+)\/?$/.exec(path);
    if (play) return withSecurityHeaders(await page(ctx, 'play.html', { meta: await playMeta(ctx, play[1]) }), 'site', config);
    const source = /^\/play\/([^/]+)\/source\/?$/.exec(path);
    if (source) return withSecurityHeaders(await page(ctx, 'source.html', { meta: await playMeta(ctx, source[1]) }), 'site', config);
    if (/^\/u\/[^/]+\/?$/.test(path)) return withSecurityHeaders(await page(ctx, 'profile.html'), 'site', config);
    const known = PAGES[path.replace(/\/$/, '')];
    if (known) return withSecurityHeaders(await page(ctx, known[0]), known[1], config);
    if (path === '/auth/hackclub') return withSecurityHeaders(hackclub.start(ctx), 'auth', config);
    if (path === '/auth/hackclub/callback') return withSecurityHeaders(await hackclub.callback(ctx), 'auth', config);
    if (path === '/auth/hackatime') return withSecurityHeaders(hackatime.start(ctx), 'auth', config);
    if (path === '/auth/hackatime/callback') return withSecurityHeaders(await hackatime.callback(ctx), 'auth', config);
  } catch (e) {
    if (e instanceof HttpError) return withSecurityHeaders(text(e.message, e.status), 'file', config);
    throw e;
  }

  if (!path.endsWith('.html') && !path.startsWith('/partials/')) {
    // Pages are only served at their own paths, above.
    const res = await staticFile(ctx, path);
    if (res) return withSecurityHeaders(res, 'site', config);
  }
  return withSecurityHeaders(await page(ctx, '404.html', { status: 404 }), 'site', config);
}

// ---------------------------------------------------------------------------
// Node's http <-> Request and Response

const PRIVATE = /^(127\.|10\.|192\.168\.|172\.(1[6-9]|2\d|3[01])\.|100\.(6[4-9]|[7-9]\d|1[01]\d|12[0-7])\.|::1$|f[cd][0-9a-f]{2}:|fe[89ab][0-9a-f]:)/i;

/** Whether a connection comes from the reverse proxy (TRUST_PROXY). */
function fromProxy(peer, config) {
  if (!config.trustProxy) return false;
  if (config.trustProxy === true) return PRIVATE.test(peer);
  return config.trustProxy.some((p) => (p.endsWith('*') ? peer.startsWith(p.slice(0, -1)) : peer === p));
}

/**
 * The client's address. Behind the proxy, it's the last address in
 * X-Forwarded-For (the one the proxy saw; earlier ones the client can make
 * up). A direct connection can't pretend to be someone else.
 */
function clientIp(req, config) {
  const peer = (req.socket.remoteAddress || '0.0.0.0').replace(/^::ffff:/, '');
  if (!fromProxy(peer, config)) return { ip: peer, peer };
  const forwarded = String(req.headers['x-forwarded-for'] || '').split(',').map((s) => s.trim()).filter(Boolean);
  return { ip: (forwarded.at(-1) || peer).replace(/^::ffff:/, ''), peer };
}

/** Cuts a request body off past max bytes, setting ctx.bodyTooBig. */
function limitedBody(req, ctx, max) {
  let seen = 0;
  return Readable.toWeb(req).pipeThrough(new TransformStream({
    transform(chunk, controller) {
      seen += chunk.byteLength;
      if (seen > max) {
        ctx.bodyTooBig = true;
        controller.error(new Error('The request body is too big.'));
        return;
      }
      controller.enqueue(chunk);
    },
  }));
}

/** The most a request body can be. */
function bodyLimit(config, method, path) {
  if ((method === 'POST' && path === '/api/games') || (method === 'PUT' && /^\/api\/games\/[^/]+$/.test(path))) return uploadLimit(config);
  if (method === 'POST' && /^\/api\/games\/[^/]+\/devlogs$/.test(path)) return config.maxDevlogImageBytes + 64 * 1024;
  if (method === 'PUT' && /^\/api\/admin\/shop\/items\/\d+\/image$/.test(path)) return 2 * 1024 * 1024 + 1024;
  if (method === 'PUT' && path === '/api/account/avatar') return LIMITS.avatarBytes + 1024;
  return 64 * 1024;
}

export function createApp(config) {
  const playerHost = config.playerOrigin ? new URL(config.playerOrigin).host : null;
  return async function handle(req, res) {
    let url;
    try {
      url = new URL(req.url || '/', config.publicOrigin);
    } catch {
      res.writeHead(400, { 'Content-Type': 'text/plain; charset=utf-8', 'X-Content-Type-Options': 'nosniff', Connection: 'close' });
      res.end('Bad request.');
      return;
    }
    const onPlayerHost = Boolean(playerHost && String(req.headers['x-forwarded-host'] || req.headers.host || '').split(',')[0].trim() === playerHost);
    const ctx = { config, url, origin: config.publicOrigin, onPlayerHost, ...clientIp(req, config), bodyTooBig: false };
    const headers = new Headers();
    for (let i = 0; i < req.rawHeaders.length; i += 2) headers.append(req.rawHeaders[i], req.rawHeaders[i + 1]);
    const hasBody = req.method !== 'GET' && req.method !== 'HEAD' && req.method !== 'OPTIONS';
    ctx.request = new Request(url, {
      method: req.method,
      headers,
      body: hasBody ? limitedBody(req, ctx, bodyLimit(config, req.method, url.pathname)) : undefined,
      duplex: 'half',
    });

    let response;
    try {
      response = await route(ctx);
    } catch (e) {
      response = withSecurityHeaders(errorResponse(e), 'file', config);
    }

    // A small request answered before its body was read (refused, or not
    // needed): read the rest first, or the client may never see the answer.
    if (hasBody && !req.complete && !ctx.bodyTooBig && !ctx.request.bodyUsed && ctx.request.body
      && Number(req.headers['content-length']) <= 1024 * 1024) {
      try {
        for await (const chunk of ctx.request.body) void chunk;
      } catch { /* the client went away */ }
    }

    const out = {};
    response.headers.forEach((value, key) => { if (key !== 'set-cookie') out[key] = value; });
    const cookies = response.headers.getSetCookie();
    if (cookies.length) out['set-cookie'] = cookies;
    if (hasBody && (ctx.bodyTooBig || !req.complete)) out.connection = 'close';
    res.writeHead(response.status, out);
    if (!response.body || req.method === 'HEAD') {
      response.body?.cancel().catch(() => {});
      res.end();
      return;
    }
    try {
      await pipeline(Readable.fromWeb(response.body), res);
    } catch { /* the client went away */ }
  };
}

/**
 * Opens the database (and migrates it), settles SECRET, picks the file
 * storage and starts the background workers: {server (not listening yet), close()}.
 */
export async function openSite(config) {
  await openDb(config.databaseUrl);
  await ensureSecret(config);
  await initStorage(config);
  if (!config.sponsor) {
    console.log('Warning: SPONSOR_NAME is not set. Hack Club\'s YSWS website rules ask for the name of the HQ member who runs the program on the landing page: set it before launch.');
  }
  startSyncWorker(config);
  startStorageWorker(config);
  heartbeats.startHeartbeatWorker(config);
  const server = createServer(createApp(config));
  return {
    server,
    async close() {
      stopSyncWorker();
      stopStorageWorker();
      heartbeats.stopHeartbeatWorker();
      await new Promise((resolve) => {
        server.close(() => resolve());
        server.closeAllConnections();
      });
      await closeDb();
    },
  };
}

export async function startServer(config = loadConfig()) {
  const problems = configProblems(config);
  if (problems.length) {
    for (const p of problems) console.error(`Can't start: ${p}`);
    process.exit(1);
  }
  let site;
  try {
    site = await openSite(config);
  } catch (e) {
    console.error(`Can't start: the database (${describeDatabase(config.databaseUrl)}) didn't open: ${e.message}`);
    process.exit(1);
  }
  const { server } = site;
  server.listen(config.port, config.host, () => {
    console.log(`${config.programName} on ${config.publicOrigin} (listening on ${config.host}:${config.port}, data in ${describeDatabase(config.databaseUrl)})`);
    if (config.playerOrigin) console.log(`The player runs on ${config.playerOrigin}.`);
    console.log(config.hackclub ? `Hack Club sign-in: on (${config.hackclub.url})` : 'Hack Club sign-in: OFF (set HACKCLUB_CLIENT_ID and HACKCLUB_CLIENT_SECRET), so nobody can sign in.');
    console.log(config.hackatime ? `Hackatime: on (${config.hackatime.url})` : 'Hackatime: off (HACKATIME_CLIENT_ID is not set), so hours can\'t be counted for ships.');
    console.log(config.airtable ? `YSWS sync: on (Airtable table "${config.airtable.table}", ${config.airtable.fields} fields)` : 'YSWS sync: off (AIRTABLE_TOKEN is not set), so approved ships wait in the queue.');
    if (!config.adminToken) console.log('ADMIN_TOKEN is not set, so scripts/admin.mjs won\'t work (admins can still use /admin).');
  });
  const stop = () => {
    site.close().catch((e) => console.error(e.message)).finally(() => process.exit(0));
  };
  process.on('SIGTERM', stop);
  process.on('SIGINT', stop);
  return server;
}

if (process.argv[1] === fileURLToPath(import.meta.url)) startServer();
