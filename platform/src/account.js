// The signed-in account: who you are, your coins, ships and orders,
// settings (with the avatar), signing out, deleting it, public profiles and
// avatars, and the editor's sign-in. Signing in and up is Hack Club's
// (hackclub.js).

import { createHash } from 'node:crypto';
import { HttpError, cookie, decodePart, json, readJson } from './http.js';
import { db, rateLimit, randomCode, safeEqual, sha256 } from './db.js';
import {
  SESSION_COOKIE, SESSION_DAYS, accountView, auth, avatarUrl, createSession, ipHash, isEligible, lockUser, publicUser, requireSameOrigin, requireUser,
  verificationOf,
} from './auth.js';
import { LIMITS, cleanDisplayName, inspectAvatar } from './validate.js';
import { SELECT_GAME, publicGame } from './games.js';
import { checkAddress } from './bans.js';
import { save, serveFile, storeWith, sweepSoon } from './storage.js';
import { projectsOf, forgetUser as forgetHackatime } from './hackatime.js';
import { forgetUser as forgetGithub, repoView } from './githubrepos.js';
import { forgetUser as forgetHackclub } from './hackclub.js';
import { balanceOf, entriesOf } from './ledger.js';
import { shipsOf } from './ships.js';
import { ordersOf } from './shop.js';
import { unreadCount } from './notifications.js';

const EDITOR_CODE_MS = 5 * 60_000;

const clearSessionCookie = (ctx) => cookie(ctx.config, SESSION_COOKIE, '', { maxAge: 0 });

async function findUser(username) {
  if (typeof username !== 'string' || !username.trim() || username.length > 40) return null;
  return db.get('SELECT * FROM users WHERE username = $1', username.trim().toLowerCase());
}

export async function signOut(ctx) {
  const a = auth(ctx);
  if (a?.via === 'web') {
    requireSameOrigin(ctx);
    await db.run('DELETE FROM sessions WHERE id = $1', a.session.id);
  }
  return json({ ok: true }, 200, { 'Set-Cookie': clearSessionCookie(ctx) });
}

/** {user} or {user: null}. An editor token that no longer works is a 401, so the editor knows to sign in again. */
export async function me(ctx) {
  const a = auth(ctx);
  if (!a && ctx.badToken) requireUser(ctx, { editor: true });
  if (!a) return json({ user: null });
  const user = { ...await accountView(a.user, ctx.origin), notifications: await unreadCount(a.user.id) };
  return json({ user, via: a.via, eligible: isEligible(ctx.config, a.user), githubRequired: Boolean(ctx.config.githubApp) });
}

export async function updateAccount(ctx) {
  const user = requireUser(ctx);
  const body = await readJson(ctx.request);
  const displayName = cleanDisplayName(body.displayName, user.username);
  await db.run('UPDATE users SET display_name = $1, updated_at = $2 WHERE id = $3', displayName, Date.now(), user.id);
  return json({ user: await accountView({ ...user, display_name: displayName }, ctx.origin) });
}

// ---------------------------------------------------------------------------
// Avatars: a square PNG that the account page makes (cropped and resized to
// 128×128 in the browser). The server checks that it's a real PNG of at most
// 256×256 pixels and 100 KB, and keeps it with the other files (R2 or
// PostgreSQL). Without one, pages show the letter avatar. Avatars are only
// for the site's pages: the player's host never serves them, and other
// origins can't load them (Cross-Origin-Resource-Policy).

/** PUT /api/account/avatar: the PNG as the body. Answers {avatar} (its link). */
export async function putAvatar(ctx) {
  const user = requireUser(ctx);
  await checkAddress(ctx, 'change your avatar');
  await rateLimit(`avatar:u:${user.id}`, ctx.config.avatarLimit, 'changed your avatar');
  const tooBig = () => new HttpError(413, `The avatar is too big. It can be at most ${LIMITS.avatarBytes / 1024} KB.`, { field: 'avatar' });
  if (Number(ctx.request.headers.get('Content-Length') || 0) > LIMITS.avatarBytes) throw tooBig();
  let bytes;
  try {
    bytes = new Uint8Array(await ctx.request.arrayBuffer());
  } catch {
    if (ctx.bodyTooBig) throw tooBig();
    throw new HttpError(400, 'The avatar couldn’t be read.', { field: 'avatar' });
  }
  inspectAvatar(bytes);
  const version = await storeWith([['avatar', user.id, bytes, 'image/png']], async ([file]) => {
    if (!await lockUser(user.id)) throw new HttpError(401, 'You need to sign in first.', { code: 'sign-in' });
    await save(file);
    const v = file.sha256.slice(0, 16);
    await db.run('UPDATE users SET avatar = $1, updated_at = $2 WHERE id = $3', v, Date.now(), user.id);
    return v;
  });
  return json({ avatar: avatarUrl({ username: user.username, avatar: version }, ctx.origin) });
}

/** Removes a user's avatar (the account page, or an admin): its file goes too. */
export async function removeAvatar(userId) {
  const res = await db.tx(async () => {
    await db.run("DELETE FROM files WHERE user_id = $1 AND kind = 'avatar'", userId);
    return db.run('UPDATE users SET avatar = NULL, updated_at = $1 WHERE id = $2 AND avatar IS NOT NULL', Date.now(), userId);
  });
  sweepSoon();
  return res.rowCount > 0;
}

/** DELETE /api/account/avatar: back to the letter avatar. */
export async function deleteAvatar(ctx) {
  const user = requireUser(ctx);
  await rateLimit(`avatar:u:${user.id}`, ctx.config.avatarLimit, 'changed your avatar');
  await removeAvatar(user.id);
  return json({ avatar: null });
}

/** GET /api/users/<username>/avatar.png: the PNG, with an ETag and an hour of caching. */
export async function getAvatar(ctx, username) {
  const name = decodePart(username);
  const user = name === null ? null : await findUser(name);
  const none = () => new HttpError(404, 'This person has no avatar.');
  if (!user || user.status !== 'active' || !user.avatar) throw none();
  const res = await serveFile('avatar', user.id, ctx.request, {
    'Content-Type': 'image/png',
    'Cache-Control': 'public, max-age=3600',
    'Cross-Origin-Resource-Policy': 'same-origin',
  });
  if (!res) throw none();
  return res;
}

/** Deletes the account and all its games. Takes the username, typed, to confirm. */
export async function deleteAccount(ctx) {
  const user = requireUser(ctx);
  const body = await readJson(ctx.request);
  if (String(body.confirm || '').toLowerCase() !== user.username) {
    throw new HttpError(422, 'Type your username to confirm.', { field: 'confirm' });
  }
  await deleteUser(user.id, ctx.config, { unlessOrdersPending: true });
  return json({ deleted: true }, 200, { 'Set-Cookie': clearSessionCookie(ctx) });
}

/**
 * Removes a user, and with them (foreign keys) their games, devlogs, ships,
 * files (the avatar too), sessions, ledger, orders, likes and comments; then deletes their R2 objects and
 * revokes their tokens (best effort). unlessOrdersPending: refuse while an
 * order waits to be sent, checked with the account's row locked, so an
 * order placed at the same moment either lands first (and stops this) or
 * finds the account gone.
 */
export async function deleteUser(userId, config, { unlessOrdersPending = false } = {}) {
  const user = await db.tx(async () => {
    const u = await db.get('SELECT * FROM users WHERE id = $1 FOR UPDATE', userId);
    if (!u) return null;
    if (unlessOrdersPending && await db.get("SELECT 1 FROM orders WHERE user_id = $1 AND status = 'pending'", userId)) {
      throw new HttpError(409, 'You have shop orders that haven’t been sent yet. Wait until they’re sent, or ask an admin to cancel them, before you delete your account.', { code: 'orders-pending' });
    }
    await db.run('DELETE FROM users WHERE id = $1', userId);
    return u;
  });
  sweepSoon();
  if (config && user) {
    await forgetHackatime(config, user);
    await forgetGithub(config, user);
    await forgetHackclub(config, user);
  }
}

export async function listSessions(ctx) {
  const user = requireUser(ctx);
  const current = auth(ctx).session.id;
  const rows = await db.all('SELECT id, kind, origin, created_at, last_used_at FROM sessions WHERE user_id = $1 AND expires_at > $2 ORDER BY last_used_at DESC', user.id, Date.now());
  return json({
    sessions: rows.map((s) => ({ id: s.id, kind: s.kind, origin: s.origin, createdAt: s.created_at, lastUsedAt: s.last_used_at, current: s.id === current })),
  });
}

export async function revokeSession(ctx, id) {
  const user = requireUser(ctx);
  const res = await db.run('DELETE FROM sessions WHERE id = $1 AND user_id = $2', id, user.id);
  if (!res.rowCount) throw new HttpError(404, 'We couldn’t find that sign-in.');
  return json({ ok: true });
}

/** Signs out everywhere except here. */
export async function revokeOtherSessions(ctx) {
  const user = requireUser(ctx);
  const res = await db.run('DELETE FROM sessions WHERE user_id = $1 AND id <> $2', user.id, auth(ctx).session.id);
  return json({ ok: true, revoked: res.rowCount });
}

/** The account's games, hidden ones included (with their status). */
export async function myGames(ctx) {
  const user = requireUser(ctx, { editor: true });
  const rows = await db.all(`${SELECT_GAME.replace('FROM games g', `, EXISTS (SELECT 1 FROM ships s WHERE s.game_id = g.id AND s.status = 'pending') AS pending_ship
    FROM games g`)} WHERE g.owner_id = $1 ORDER BY g.created_at DESC LIMIT 500`, user.id);
  return json({
    games: rows.map((r) => ({
      ...publicGame(r, ctx.origin),
      status: r.status,
      hackatimeProjects: projectsOf(r),
      pendingShip: r.pending_ship,
      repo: repoView(r),
    })),
  });
}

/**
 * POST /api/account/claim: smitten's editor claims games published before
 * accounts. There are no such games here; it answers that nothing was
 * claimed, so the same editor code works.
 */
export async function claimGames(ctx) {
  requireUser(ctx, { editor: true });
  const body = await readJson(ctx.request);
  const games = Array.isArray(body.games) ? body.games.slice(0, 100) : [];
  return json({ claimed: [], owned: [], failed: games.map((g) => ({ id: String(g?.id || ''), reason: 'missing' })) });
}

/** GET /api/account/ledger: your coins, row by row. */
export async function myLedger(ctx) {
  const user = requireUser(ctx, { editor: true });
  return json({ coins: await balanceOf(user.id), entries: await entriesOf(user.id, 200) });
}

export async function myShips(ctx) {
  const user = requireUser(ctx, { editor: true });
  return json({ ships: await shipsOf(user.id, ctx.origin) });
}

export async function myOrders(ctx) {
  const user = requireUser(ctx);
  return json({ orders: await ordersOf(user.id) });
}

/**
 * GET /api/account/ysws (editor or session): the editor's YSWS panel.
 * {coins, verification, ships, minHours, coinsPerHour}
 */
export async function myYsws(ctx) {
  const user = requireUser(ctx, { editor: true });
  return json({
    coins: await balanceOf(user.id),
    verification: verificationOf(user),
    eligible: isEligible(ctx.config, user),
    hackatime: Boolean(user.hackatime_id),
    github: user.github_login || null,
    githubRequired: Boolean(ctx.config.githubApp),
    ships: (await shipsOf(user.id, ctx.origin, 50)).map((s) => ({
      id: s.id, gameId: s.gameId, gameTitle: s.gameTitle, status: s.status, hours: s.approvedHours ?? s.hours, coins: s.coins, createdAt: s.createdAt,
    })),
    minHours: ctx.config.ysws.shipMinHours,
    coinsPerHour: ctx.config.ysws.coinsPerHour,
    siteUrl: ctx.origin,
  });
}

/**
 * A public profile: {user: {username, displayName, avatar, createdAt, games,
 * devlogs, ships, hours, likes, role}}. likes: on all of their public games.
 * Its games come from /api/games?user=.
 */
export async function getProfile(ctx, username) {
  const name = decodePart(username);
  const user = name === null ? null : await findUser(name);
  if (!user || user.status !== 'active') throw new HttpError(404, "There's no one here with that name.");
  const games = (await db.get("SELECT COUNT(*) AS n FROM games WHERE owner_id = $1 AND status = 'public' AND listed", user.id)).n;
  const shipped = await db.get("SELECT COUNT(*) AS n, COALESCE(SUM(approved_seconds), 0) AS s FROM ships WHERE user_id = $1 AND status = 'approved'", user.id);
  const devlogs = (await db.get('SELECT COUNT(*) AS n FROM devlogs WHERE user_id = $1', user.id)).n;
  const likes = (await db.get("SELECT COALESCE(SUM(likes), 0) AS n FROM games WHERE owner_id = $1 AND status = 'public' AND listed", user.id)).n;
  return json({
    user: {
      ...publicUser(user, ctx.origin),
      createdAt: user.created_at,
      games,
      devlogs,
      ships: shipped.n,
      hours: Math.round((shipped.s / 3600) * 10) / 10,
      likes,
      role: user.role === 'user' ? null : user.role,
    },
  });
}

// ---------------------------------------------------------------------------
// The editor's sign-in (the editor's account.js)
//
// 1. The editor (on an origin in EDITOR_ORIGINS) makes a random verifier,
//    and opens /editor-auth?origin=<its origin>&state=<random>&challenge=<SHA-256 of the verifier>
//    in a popup.
// 2. There, the person signs in to the site if they aren't, sees which
//    editor is asking, and allows it. The page asks for a one-time code
//    (editorCode, below: a web session and same-origin request), bound to
//    the account, the editor's origin and the challenge, good for 5 minutes.
// 3. The page posts {type: 'cupid-sign-in', state, code} to window.opener,
//    addressed to the editor's origin only, and closes.
// 4. The editor sends {code, verifier} here (editorToken), from its origin,
//    and gets an editor token: a bearer token for the API, listed and
//    revocable on the account page, valid for 90 days after its last use.

const base64url = (buf) => Buffer.from(buf).toString('base64url');

export async function editorCode(ctx) {
  const user = requireUser(ctx);
  const body = await readJson(ctx.request);
  const origin = String(body.origin || '');
  if (!ctx.config.editorOrigins.includes(origin)) throw new HttpError(422, "This site doesn't work with that editor.", { field: 'origin' });
  if (typeof body.challenge !== 'string' || !/^[A-Za-z0-9_-]{43}$/.test(body.challenge)) throw new HttpError(422, 'The challenge must be a base64url SHA-256.', { field: 'challenge' });
  await rateLimit(`editor-code:u:${user.id}`, 30, 'signed in to the editor');
  const code = randomCode(24);
  await db.run('DELETE FROM editor_codes WHERE expires_at < $1', Date.now());
  await db.run('INSERT INTO editor_codes (code_hash, user_id, origin, challenge, expires_at) VALUES ($1, $2, $3, $4, $5)',
    sha256(code), user.id, origin, body.challenge, Date.now() + EDITOR_CODE_MS);
  return json({ code, expiresIn: EDITOR_CODE_MS / 1000 });
}

export async function editorToken(ctx) {
  const body = await readJson(ctx.request);
  await rateLimit(`editor-token:ip:${ipHash(ctx)}`, 60, 'tried to sign in the editor');
  const code = String(body.code || '').toLowerCase().replace(/[^0-9a-z]/g, '');
  // A code is used once, whatever happens: taken and deleted in one statement.
  const row = code ? await db.get('DELETE FROM editor_codes WHERE code_hash = $1 RETURNING *', sha256(code)) : null;
  const invalid = new HttpError(400, "That sign-in code doesn't work. Sign in again from the editor.", { code: 'bad-code' });
  if (!row || row.expires_at < Date.now()) throw invalid;
  const challenge = base64url(createHash('sha256').update(String(body.verifier || '')).digest());
  if (!safeEqual(challenge, row.challenge)) throw invalid;
  // The code only works from the editor it was made for.
  if (ctx.request.headers.get('Origin') !== row.origin) throw invalid;
  const user = await db.get("SELECT * FROM users WHERE id = $1 AND status = 'active'", row.user_id);
  if (!user) throw invalid;
  const { token } = await createSession(user.id, 'editor', row.origin);
  return json({ token, user: await accountView(user, ctx.origin), githubRequired: Boolean(ctx.config.githubApp), expiresInDays: SESSION_DAYS.editor });
}

/** Signs the editor out: revokes the token it sends. */
export async function revokeEditorToken(ctx) {
  const a = auth(ctx);
  if (a?.via === 'editor') await db.run('DELETE FROM sessions WHERE id = $1', a.session.id);
  return json({ ok: true });
}
