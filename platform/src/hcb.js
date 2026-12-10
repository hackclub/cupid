// HCB, for grant prizes: an item with a grant (shop_items.grant_cents) is
// sent as an HCB card grant from Cupid's HCB organization when an admin
// sends the order (src/shop.js). Copied from Stardance's HCBService:
//
// - An admin who manages the organization on HCB connects their account
//   once (Admin › Shop › Connect HCB): OAuth at /auth/hcb, back at
//   /auth/hcb/callback. The tokens are sealed in hcb_connection (one row).
// - HCB's access tokens last two hours. A refresh token works once, and
//   each refresh revokes the access token before it, so refreshing happens
//   in a transaction that locks the row, and not at all when another pod
//   already did it (the token changed meanwhile).
// - Every call says whether HCB answered. A grant HCB refused wasn't made;
//   a call that never got an answer may have made one, which the caller
//   must not try again blindly (src/shop.js asks an admin to check).

import { randomBytes } from 'node:crypto';
import { HttpError, cookie, json, readCookie, readOptionalJson, redirect } from './http.js';
import { db } from './db.js';
import { auth, hasRole, requireRole } from './auth.js';
import { safeNext } from './hackclub.js';
import { seal, unseal } from './seal.js';
import { logAction } from './log.js';

const FLOW_COOKIE = 'cupid_hcb_flow';
const FLOW_PATH = '/auth/hcb';
const TIMEOUT = 20_000;
// Refreshed this long before HCB says the token expires.
const EXPIRY_MARGIN = 5 * 60_000;

// Only what Cupid uses: with `restricted`, HCB refuses anything else
// (hackclub/hcb dev-docs/v4-api/scopes.md). The OAuth app must be registered
// with these same scopes.
export const HCB_SCOPES = 'restricted card_grants:read card_grants:write organizations:read';

/** An HCB call that failed. answered: HCB replied, so nothing happened. */
export class HcbError extends Error {
  constructor(message, { status = null, answered = false } = {}) {
    super(message);
    this.status = status;
    this.answered = answered;
  }
}

const turnedOff = () => new HttpError(503, 'HCB isn’t set up on this site (HCB_CLIENT_ID, HCB_CLIENT_SECRET and HCB_ORG).', { code: 'hcb-off' });
const sealToken = (config, kind, token) => seal(config, `hcb-${kind}`, 1, token);
const unsealToken = (config, kind, stored) => unseal(config, `hcb-${kind}`, 1, stored);

/** The address of a card grant on HCB, for admins. */
export const grantUrl = (config, hcbId) => (config.hcb && hcbId ? `${config.hcb.url}/grants/${String(hcbId).replace(/^cdg_/, '')}` : null);

// ---------------------------------------------------------------------------
// Connecting: /auth/hcb → HCB → /auth/hcb/callback (admins only)

function withParam(next, key, value) {
  const url = new URL(next, 'http://x');
  url.searchParams.set(key, value);
  return url.pathname + url.search + url.hash;
}

const clearFlowCookie = (ctx) => cookie(ctx.config, FLOW_COOKIE, '', { maxAge: 0, path: FLOW_PATH });
const failed = (ctx, next, message) => redirect(withParam(next, 'error', message), 302, { 'Set-Cookie': clearFlowCookie(ctx) });

function tokenBody(hcb, params) {
  return new URLSearchParams({ client_id: hcb.clientId, client_secret: hcb.clientSecret, ...params });
}

async function tokenRequest(hcb, params) {
  let r;
  try {
    r = await fetch(`${hcb.url}/api/v4/oauth/token`, {
      method: 'POST',
      headers: { Accept: 'application/json', 'Content-Type': 'application/x-www-form-urlencoded' },
      body: tokenBody(hcb, params),
      signal: AbortSignal.timeout(TIMEOUT),
    });
  } catch (e) {
    throw new HcbError(`HCB's token endpoint didn't answer (${e.name === 'TimeoutError' ? 'timed out' : e.message})`);
  }
  const data = await r.json().catch(() => ({}));
  if (!r.ok || typeof data.access_token !== 'string') {
    throw new HcbError(data.error === 'invalid_grant'
      ? 'HCB refused the saved sign-in (invalid_grant). An admin needs to connect HCB again (Admin › Shop).'
      : `HCB's token endpoint answered ${r.status} ${data.error || ''}`.trim(), { status: r.status, answered: true });
  }
  return data;
}

const expiryOf = (data) => (Number(data.expires_in) > 0 ? Date.now() + Number(data.expires_in) * 1000 : null);

/** GET /auth/hcb?next=<path>: off to HCB. An admin, signed in on the site. */
export function start(ctx) {
  const { hcb } = ctx.config;
  if (!hcb) throw turnedOff();
  const next = safeNext(ctx.url.searchParams.get('next'), '/admin#shop');
  const a = auth(ctx);
  if (a?.via !== 'web') return redirect(`/signin?next=${encodeURIComponent(`/auth/hcb?next=${encodeURIComponent(next)}`)}`);
  if (!hasRole(a.user, 'admin')) throw new HttpError(403, 'Only admins can connect HCB.');
  const state = randomBytes(18).toString('base64url');
  const flow = [state, String(a.user.id), Buffer.from(next).toString('base64url')].join('.');
  const p = new URLSearchParams({
    client_id: hcb.clientId,
    redirect_uri: `${ctx.origin}/auth/hcb/callback`,
    response_type: 'code',
    scope: HCB_SCOPES,
    state,
  });
  return redirect(`${hcb.url}/api/v4/oauth/authorize?${p}`, 302, {
    'Set-Cookie': cookie(ctx.config, FLOW_COOKIE, flow, { maxAge: 600, path: FLOW_PATH }),
  });
}

/** GET /auth/hcb/callback?code=&state= */
export async function callback(ctx) {
  const { config } = ctx;
  const { hcb } = config;
  if (!hcb) throw turnedOff();
  const [state, userId, nextB64] = (readCookie(ctx.request, FLOW_COOKIE) || '').split('.');
  const next = safeNext(Buffer.from(nextB64 || '', 'base64url').toString(), '/admin#shop');
  const params = ctx.url.searchParams;
  if (params.get('error')) return failed(ctx, next, 'Connecting HCB was cancelled.');
  if (!state || params.get('state') !== state || !params.get('code')) {
    return failed(ctx, next, 'That attempt to connect HCB expired, or it didn’t start on this site. Please try again.');
  }
  const a = auth(ctx);
  const user = a?.via === 'web' ? a.user : null;
  if (!user || String(user.id) !== userId || !hasRole(user, 'admin')) return failed(ctx, '/admin', 'Only the admin who started connecting HCB can finish it.');

  let data;
  try {
    data = await tokenRequest(hcb, { grant_type: 'authorization_code', code: params.get('code'), redirect_uri: `${ctx.origin}/auth/hcb/callback` });
    if (typeof data.refresh_token !== 'string') throw new HcbError('HCB sent no refresh token');
    // The account must be able to manage the organization the grants come from.
    await request(config, 'GET', `organizations/${encodeURIComponent(hcb.org)}`, undefined, data.access_token);
  } catch (e) {
    console.error('HCB: connecting failed:', e.message);
    return failed(ctx, next, e.status === 404 || e.status === 403
      ? `That HCB account can’t manage the organization “${hcb.org}”. Connect with an account that can.`
      : 'We couldn’t connect HCB just now. Please try again.');
  }
  const now = Date.now();
  await db.run(`INSERT INTO hcb_connection (id, access_token, refresh_token, expires_at, connected_by, connected_at, updated_at) VALUES (1, $1, $2, $3, $4, $5, $5)
    ON CONFLICT (id) DO UPDATE SET access_token = $1, refresh_token = $2, expires_at = $3, connected_by = $4, connected_at = $5, updated_at = $5`,
  sealToken(config, 'access', data.access_token), sealToken(config, 'refresh', data.refresh_token), expiryOf(data), user.username, now);
  await logAction(`@${user.username}`, 'hcb-connect', `hcb:${hcb.org}`);
  return redirect(withParam(next, 'connected', 'hcb'), 302, { 'Set-Cookie': clearFlowCookie(ctx) });
}

/** What admins see about HCB. */
export async function hcbStatus(config) {
  if (!config.hcb) return { on: false };
  const row = await db.get('SELECT connected_by, connected_at FROM hcb_connection WHERE id = 1');
  return { on: true, org: config.hcb.org, url: `${config.hcb.url}/${config.hcb.org}`, connected: Boolean(row), connectedBy: row?.connected_by || null, connectedAt: row?.connected_at || null };
}

/** GET /api/admin/hcb */
export async function adminHcb(ctx) {
  requireRole(ctx, 'admin');
  return json({ hcb: await hcbStatus(ctx.config) });
}

/** DELETE /api/admin/hcb: forgets the account (it can be connected again). */
export async function adminDisconnectHcb(ctx) {
  const { actor } = requireRole(ctx, 'admin');
  await readOptionalJson(ctx.request);
  const row = await db.get('DELETE FROM hcb_connection WHERE id = 1 RETURNING access_token');
  const token = row && unsealToken(ctx.config, 'access', row.access_token);
  if (token && ctx.config.hcb) {
    // Best effort: the token stops working on HCB too.
    await fetch(`${ctx.config.hcb.url}/api/v4/oauth/revoke`, {
      method: 'POST',
      headers: { 'Content-Type': 'application/x-www-form-urlencoded' },
      body: tokenBody(ctx.config.hcb, { token }),
      signal: AbortSignal.timeout(TIMEOUT),
    }).catch(() => {});
  }
  if (row) await logAction(actor, 'hcb-disconnect', 'hcb');
  return json({ hcb: await hcbStatus(ctx.config) });
}

// ---------------------------------------------------------------------------
// Calling HCB

async function connection(config) {
  const row = await db.get('SELECT * FROM hcb_connection WHERE id = 1');
  if (!row) throw new HcbError('HCB isn’t connected. An admin can connect it in Admin › Shop.', { answered: true });
  const access = unsealToken(config, 'access', row.access_token);
  if (!access) throw new HcbError('The saved HCB sign-in can’t be read (SECRET changed?). Connect HCB again in Admin › Shop.', { answered: true });
  return { access, expiresAt: row.expires_at === null ? null : Number(row.expires_at) };
}

/**
 * Swaps the refresh token for new tokens, unless another call already did
 * since `before` (the access token it saw). Returns the access token to use.
 */
async function refresh(config, before) {
  return db.tx(async () => {
    const row = await db.get('SELECT * FROM hcb_connection WHERE id = 1 FOR UPDATE');
    if (!row) throw new HcbError('HCB isn’t connected. An admin can connect it in Admin › Shop.', { answered: true });
    const access = unsealToken(config, 'access', row.access_token);
    if (access && access !== before) return access;
    const refreshToken = unsealToken(config, 'refresh', row.refresh_token);
    if (!refreshToken) throw new HcbError('The saved HCB sign-in can’t be read. Connect HCB again in Admin › Shop.', { answered: true });
    const data = await tokenRequest(config.hcb, { grant_type: 'refresh_token', refresh_token: refreshToken });
    // A refresh response may leave out the refresh token: then the old one stays.
    await db.run('UPDATE hcb_connection SET access_token = $1, refresh_token = $2, expires_at = $3, updated_at = $4 WHERE id = 1',
      sealToken(config, 'access', data.access_token),
      typeof data.refresh_token === 'string' ? sealToken(config, 'refresh', data.refresh_token) : row.refresh_token,
      expiryOf(data), Date.now());
    return data.access_token;
  });
}

async function request(config, method, path, body, token) {
  let r;
  try {
    r = await fetch(`${config.hcb.url}/api/v4/${path}`, {
      method,
      headers: { Accept: 'application/json', Authorization: `Bearer ${token}`, ...(body ? { 'Content-Type': 'application/json' } : {}) },
      body: body ? JSON.stringify(body) : undefined,
      signal: AbortSignal.timeout(TIMEOUT),
    });
  } catch (e) {
    throw new HcbError(`HCB didn't answer (${e.name === 'TimeoutError' ? 'timed out' : e.message})`);
  }
  const data = await r.json().catch(() => null);
  if (!r.ok) {
    const said = [data?.error, ...(Array.isArray(data?.messages) ? data.messages : [])].filter(Boolean).join(': ');
    throw new HcbError(`HCB answered ${r.status}${said ? ` (${said})` : ''}`, { status: r.status, answered: true });
  }
  return data || {};
}

/** A call to HCB's API v4 as the connected account, refreshing its token when needed. */
export async function hcbCall(config, method, path, body) {
  if (!config.hcb) throw new HcbError('HCB isn’t set up on this site.', { answered: true });
  let { access, expiresAt } = await connection(config);
  if (expiresAt !== null && expiresAt - EXPIRY_MARGIN <= Date.now()) {
    try {
      access = await refresh(config, access);
    } catch (e) {
      // The token may still work; a 401 below refreshes again.
      console.error('HCB: refreshing ahead of time failed:', e.message);
    }
  }
  try {
    return await request(config, method, path, body, access);
  } catch (e) {
    if (e.status !== 401) throw e;
    return request(config, method, path, body, await refresh(config, access));
  }
}

const lockOf = (text) => String(text || '').split(',').map((s) => s.trim()).filter(Boolean).join(',') || undefined;

/** The locks on an item, as HCB takes them. */
export function grantLocks(item) {
  return {
    merchant_lock: lockOf(item.hcb_merchant_lock),
    category_lock: lockOf(item.hcb_category_lock),
    keyword_lock: String(item.hcb_keyword_lock || '').trim() || undefined,
  };
}

/**
 * Makes a card grant; returns HCB's card grant (its id is "cdg_…"). With
 * pre-authorization, the card works only once HCB has checked the product
 * link and screenshots they send against the instructions.
 */
export function createGrant(config, { email, cents, item }) {
  return hcbCall(config, 'POST', `organizations/${encodeURIComponent(config.hcb.org)}/card_grants`, {
    email, amount_cents: cents, purpose: item.name.slice(0, 30), one_time_use: Boolean(item.hcb_one_time_use), ...grantLocks(item),
    ...(item.hcb_preauth ? { pre_authorization_required: true, instructions: item.hcb_preauth_instructions || undefined } : {}),
  });
}

export const topUpGrant = (config, hcbId, cents) => hcbCall(config, 'POST', `card_grants/${encodeURIComponent(hcbId)}/topup`, { amount_cents: cents });
export const showGrant = (config, hcbId) => hcbCall(config, 'GET', `card_grants/${encodeURIComponent(hcbId)}`);
export const updateGrant = (config, hcbId, fields) => hcbCall(config, 'PATCH', `card_grants/${encodeURIComponent(hcbId)}`, fields);

/** HCB statuses a card grant never comes back from (Stardance's CLOSED_STATUSES). */
export const isClosedGrant = (grant) => ['canceled', 'expired'].includes(String(grant?.status || ''));
