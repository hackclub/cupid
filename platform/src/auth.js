// Who's asking: sessions, editor tokens, roles, and the checks handlers use
// (requireUser, requireSameOrigin, requireRole).
//
// A request is signed in one of two ways:
//   - a web session: the cupid_session cookie (HttpOnly, SameSite=Lax), set
//     by signing in with Hack Club on the site. Requests that change
//     something must also come from the site itself (Origin), so other
//     sites can't act with the cookie (CSRF).
//   - an editor token: Authorization: Bearer <token>, which the editor gets
//     through the sign-in popup (account.js). It can publish, update and
//     delete the account's games and read the account's YSWS status, but
//     not change the account, ship, review or spend coins.
//
// Roles (users.role): 'user', 'reviewer' (the review queue) and 'admin'
// (everything, /admin). ADMIN_TOKEN, as a bearer token, acts as an admin
// for scripts (scripts/admin.mjs).

import { HttpError, readCookie } from './http.js';
import { db, hmac, newToken, randomCode, safeEqual, sha256 } from './db.js';
import { balanceOf } from './ledger.js';

export const SESSION_COOKIE = 'cupid_session';
const DAY = 86400_000;
export const SESSION_DAYS = { web: 30, editor: 90 };
const MAX_EDITOR_TOKENS = 20;
export const ROLES = ['user', 'reviewer', 'admin'];

// ---------------------------------------------------------------------------
// Sessions

/** Starts a session; returns {id, token}. Only the token's SHA-256 is stored. */
export async function createSession(userId, kind, origin = null) {
  const id = randomCode(16);
  const token = newToken();
  const now = Date.now();
  await db.run(`INSERT INTO sessions (id, token_hash, user_id, kind, origin, created_at, last_used_at, expires_at)
                VALUES ($1, $2, $3, $4, $5, $6, $7, $8)`, id, sha256(token), userId, kind, origin, now, now, now + SESSION_DAYS[kind] * DAY);
  if (kind === 'editor') {
    // Old editor sign-ins past the limit are signed out.
    await db.run(`DELETE FROM sessions WHERE user_id = $1 AND kind = 'editor' AND id NOT IN
                  (SELECT id FROM sessions WHERE user_id = $1 AND kind = 'editor' ORDER BY last_used_at DESC LIMIT $2)`, userId, MAX_EDITOR_TOKENS);
  }
  if (Math.random() < 0.05) await db.run('DELETE FROM sessions WHERE expires_at < $1', now);
  return { id, token };
}

/** The session and its (active) user for a token, extending it as it's used; or null. */
async function lookupSession(token, kind) {
  if (!token || token.length > 200) return null;
  const row = await db.get(
    `SELECT s.id AS session_id, s.kind, s.origin, s.last_used_at, s.expires_at, u.*
     FROM sessions s JOIN users u ON u.id = s.user_id
     WHERE s.token_hash = $1 AND s.kind = $2`, sha256(token), kind);
  if (!row) return null;
  const now = Date.now();
  if (row.expires_at < now || row.status !== 'active') {
    await db.run('DELETE FROM sessions WHERE id = $1', row.session_id);
    return null;
  }
  // Sliding expiry, written at most once an hour.
  if (now - row.last_used_at > 3600_000) {
    await db.run('UPDATE sessions SET last_used_at = $1, expires_at = $2 WHERE id = $3', now, now + SESSION_DAYS[kind] * DAY, row.session_id);
  }
  const { session_id: sessionId, kind: k, origin, last_used_at: lastUsed, expires_at: expires, ...user } = row;
  return { user, session: { id: sessionId, kind: k, origin } };
}

export function bearer(request) {
  const m = /^Bearer\s+(\S+)$/i.exec(request.headers.get('Authorization') || '');
  return m ? m[1] : null;
}

/** Whether the request carries ADMIN_TOKEN. */
export function isAdminToken(ctx) {
  const token = bearer(ctx.request);
  return Boolean(token && ctx.config.adminToken && safeEqual(token, ctx.config.adminToken));
}

/**
 * Looks up who's signed in, once per request (server.js does it before the
 * API and /auth/ routes run): {user, session, via: 'web' | 'editor'}, or
 * null. badToken is true when a bearer token was sent that isn't a valid
 * editor token (signed out, expired or revoked) or the admin token.
 */
export async function loadAuth(ctx) {
  if (ctx.auth !== undefined) return ctx.auth;
  ctx.badToken = false;
  const token = bearer(ctx.request);
  let found = null;
  if (token) {
    if (!isAdminToken(ctx)) {
      found = await lookupSession(token, 'editor');
      if (found) found.via = 'editor';
      else ctx.badToken = true;
    }
  } else {
    found = await lookupSession(readCookie(ctx.request, SESSION_COOKIE), 'web');
    if (found) found.via = 'web';
  }
  ctx.auth = found;
  return found;
}

/** Who's signed in (after loadAuth): {user, session, via}, or null. */
export function auth(ctx) {
  if (ctx.auth === undefined) throw new Error('auth(ctx) before loadAuth(ctx)');
  return ctx.auth;
}

/**
 * Locks a user's row until the transaction ends (FOR NO KEY UPDATE, which
 * still lets other rows refer to it), so that work on one person's coins or
 * Hackatime projects happens one request at a time. Returns false if the
 * account is gone. Inside db.tx().
 */
export async function lockUser(userId) {
  return Boolean(await db.get('SELECT id FROM users WHERE id = $1 FOR NO KEY UPDATE', userId));
}

export const currentUser = (ctx) => auth(ctx)?.user || null;

/** Requests from the site's own pages: the Origin header (or Sec-Fetch-Site) must say so. */
export function requireSameOrigin(ctx) {
  const origin = ctx.request.headers.get('Origin');
  const site = ctx.request.headers.get('Sec-Fetch-Site');
  if (origin ? origin === ctx.config.publicOrigin : site === 'same-origin') return;
  throw new HttpError(403, 'This can only be done from the site itself.');
}

/**
 * The signed-in user, or a 401. editor: whether an editor token is enough
 * (otherwise it takes a web session, signed in on the site).
 */
export function requireUser(ctx, { editor = false } = {}) {
  const a = auth(ctx);
  if (!a) {
    if (ctx.badToken) throw new HttpError(401, "You've been signed out of the site. Sign in again to carry on.", { code: 'signed-out' });
    throw new HttpError(401, 'You need to sign in first.', { code: 'sign-in' });
  }
  if (a.via === 'editor' && !editor) throw new HttpError(403, 'Do this on the site, not from the editor.');
  if (a.via === 'web' && ctx.request.method !== 'GET' && ctx.request.method !== 'HEAD') requireSameOrigin(ctx);
  return a.user;
}

const RANK = { user: 0, reviewer: 1, admin: 2 };

/**
 * A reviewer or admin, signed in on the site, or ADMIN_TOKEN. Returns
 * {user, actor} where user is null for the token, and actor names who did
 * it in logs ("@username" or "admin token").
 */
export function requireRole(ctx, role) {
  if (isAdminToken(ctx)) return { user: null, actor: 'admin token', role: 'admin' };
  if (bearer(ctx.request) && !ctx.config.adminToken && !auth(ctx)) {
    throw new HttpError(503, 'The admin token is turned off. Set ADMIN_TOKEN to turn it on (see deploy/env.example).');
  }
  const user = requireUser(ctx);
  if ((RANK[user.role] ?? 0) < RANK[role]) {
    throw new HttpError(403, role === 'admin' ? 'Only admins can do this.' : 'Only reviewers can do this.');
  }
  return { user, actor: `@${user.username}`, role: user.role };
}

export const hasRole = (user, role) => Boolean(user && (RANK[user.role] ?? 0) >= RANK[role]);

/**
 * A user's avatar link (origin: the site's), or null for the letter
 * avatar. u.avatar is the start of its SHA-256, so a new picture gets a new link.
 */
export function avatarUrl(u, origin = '') {
  return u?.avatar && u.username ? `${origin}/api/users/${encodeURIComponent(u.username)}/avatar.png?v=${u.avatar}` : null;
}

export function publicUser(u, origin = '') {
  return { username: u.username, displayName: u.display_name, avatar: avatarUrl(u, origin) };
}

/** 'verified' | 'pending' | 'unverified' | 'ineligible', from what Hack Club Auth last said. */
export function verificationOf(u) {
  if (u.verification_status === 'verified') return u.ysws_eligible === false ? 'ineligible' : 'verified';
  if (u.verification_status === 'pending') return 'pending';
  if (u.verification_status === 'ineligible') return 'ineligible';
  return 'unverified';
}

/** Whether this person may ship and order (YSWS rules: verified, and eligible). */
export function isEligible(config, u) {
  if (!config.ysws.requireEligible) return true;
  return u.verification_status === 'verified' && u.ysws_eligible === true;
}

/** What the account's owner (the site, or their editor) sees of their account. */
export async function accountView(u, origin = '') {
  return {
    username: u.username,
    displayName: u.display_name,
    avatar: avatarUrl(u, origin),
    hackclub: Boolean(u.hackclub_id),
    hackatime: Boolean(u.hackatime_id),
    github: u.github_login || null,
    verified: u.verification_status === 'verified',
    verification: verificationOf(u),
    yswsEligible: u.ysws_eligible === true,
    // Hackatime banned the account: no shipping or ordering here.
    hackatimeBanned: u.hackatime_trust === 'red',
    role: u.role,
    coins: await balanceOf(u.id),
    createdAt: u.created_at,
  };
}

/** A salted hash of the client's address (rate limits, report and play de-duplication). */
export function ipHash(ctx) {
  return ipHashOf(ctx.config, ctx.ip);
}

/** The same hash for any address (a moderator banning one by hand). */
export function ipHashOf(config, ip) {
  return hmac(config.secret, `ip|${ip}`).slice(0, 32);
}

/** Who to count a report or play for: the account if signed in, else the address. */
export function actorKey(ctx) {
  const user = currentUser(ctx);
  return user ? `u:${user.id}` : `ip:${ipHash(ctx)}`;
}
