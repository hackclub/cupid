// The signed-in account: who you are, your hearts, ships and orders,
// settings, signing out, deleting it, public profiles, and the editor's
// sign-in. Signing in and up is Hack Club's (hackclub.js).

import { createHash } from 'node:crypto';
import { HttpError, cookie, decodePart, json, readJson } from './http.js';
import { db, rateLimit, randomCode, safeEqual, sha256 } from './db.js';
import {
  SESSION_COOKIE, SESSION_DAYS, accountView, auth, createSession, ipHash, isEligible, publicUser, requireSameOrigin, requireUser, verificationOf,
} from './auth.js';
import { cleanDisplayName } from './validate.js';
import { SELECT_GAME, publicGame } from './games.js';
import { sweepSoon } from './storage.js';
import { projectsOf, forgetUser as forgetHackatime } from './hackatime.js';
import { forgetUser as forgetHackclub } from './hackclub.js';
import { balanceOf, entriesOf } from './ledger.js';
import { shipsOf } from './ships.js';
import { ordersOf } from './shop.js';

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
  return json({ user: await accountView(a.user), via: a.via, eligible: isEligible(ctx.config, a.user) });
}

export async function updateAccount(ctx) {
  const user = requireUser(ctx);
  const body = await readJson(ctx.request);
  const displayName = cleanDisplayName(body.displayName, user.username);
  await db.run('UPDATE users SET display_name = $1, updated_at = $2 WHERE id = $3', displayName, Date.now(), user.id);
  return json({ user: await accountView({ ...user, display_name: displayName }) });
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
 * files, sessions, ledger and orders; then deletes their R2 objects and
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

/** GET /api/account/ledger: your hearts, row by row. */
export async function myLedger(ctx) {
  const user = requireUser(ctx, { editor: true });
  return json({ hearts: await balanceOf(user.id), entries: await entriesOf(user.id, 200) });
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
 * {hearts, verification, ships, minHours, heartsPerHour}
 */
export async function myYsws(ctx) {
  const user = requireUser(ctx, { editor: true });
  return json({
    hearts: await balanceOf(user.id),
    verification: verificationOf(user),
    eligible: isEligible(ctx.config, user),
    hackatime: Boolean(user.hackatime_id),
    ships: (await shipsOf(user.id, ctx.origin, 50)).map((s) => ({
      id: s.id, gameId: s.gameId, gameTitle: s.gameTitle, status: s.status, hours: s.approvedHours ?? s.hours, hearts: s.hearts, createdAt: s.createdAt,
    })),
    minHours: ctx.config.ysws.shipMinHours,
    heartsPerHour: ctx.config.ysws.heartsPerHour,
    siteUrl: ctx.origin,
  });
}

/** A public profile: {user: {username, displayName, createdAt, games, ships}}. Its games come from /api/games?user=. */
export async function getProfile(ctx, username) {
  const name = decodePart(username);
  const user = name === null ? null : await findUser(name);
  if (!user || user.status !== 'active') throw new HttpError(404, "There's no one here with that name.");
  const games = (await db.get("SELECT COUNT(*) AS n FROM games WHERE owner_id = $1 AND status = 'public'", user.id)).n;
  const shipped = await db.get("SELECT COUNT(*) AS n, COALESCE(SUM(approved_seconds), 0) AS s FROM ships WHERE user_id = $1 AND status = 'approved'", user.id);
  const devlogs = (await db.get('SELECT COUNT(*) AS n FROM devlogs WHERE user_id = $1', user.id)).n;
  return json({
    user: {
      ...publicUser(user),
      createdAt: user.created_at,
      games,
      devlogs,
      ships: shipped.n,
      hours: Math.round((shipped.s / 3600) * 10) / 10,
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
  return json({ token, user: await accountView(user), expiresInDays: SESSION_DAYS.editor });
}

/** Signs the editor out: revokes the token it sends. */
export async function revokeEditorToken(ctx) {
  const a = auth(ctx);
  if (a?.via === 'editor') await db.run('DELETE FROM sessions WHERE id = $1', a.session.id);
  return json({ ok: true });
}
