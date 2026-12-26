// "Sign in with Hack Club": the only way to have an account. Hack Club Auth
// (https://auth.hackclub.com/docs/oauth-guide, /docs/oidc-guide, /docs/api)
// is OAuth 2 with OpenID Connect. On when HACKCLUB_CLIENT_ID and
// HACKCLUB_CLIENT_SECRET are set; register the app at
// https://auth.hackclub.com/developer/apps with the redirect URI
// <PUBLIC_URL>/auth/hackclub/callback.
//
// The authorization code flow, with state and PKCE: /auth/hackclub sends the
// browser to Hack Club, which sends it back to /auth/hackclub/callback with
// a code; the server swaps the code for tokens (with the client secret) and
// asks GET /api/v1/me who it is (falling back to the OIDC userinfo).
//
// Kept on the account: the identity's id ("ident!…"), the Slack id, the
// verification status and YSWS eligibility (refreshed at each sign-in, and
// when the account page asks), and the access and refresh tokens, encrypted
// (seal.js). Name, email, birthday and address are NOT kept: they're
// fetched from Hack Club Auth when they're needed (an approved ship going to
// the YSWS database, an order that has to be shipped, an admin who asks for
// someone's email) with fetchIdentity().
//
// Someone new picks a username next: their sign-in waits in
// pending_signups (30 minutes) under a random id in a cookie.

import { createHash, randomBytes } from 'node:crypto';
import { HttpError, cookie, json, readCookie, readJson, redirect } from './http.js';
import { db, isUniqueViolation, rateLimit, randomCode, sha256 } from './db.js';
import { SESSION_COOKIE, SESSION_DAYS, accountView, createSession, ipHash, requireSameOrigin, requireUser } from './auth.js';
import { sealJson, unsealJson } from './seal.js';
import { cleanDisplayName, cleanUsername } from './validate.js';
import { checkAddress, noteAddress } from './bans.js';
import { dm, invite } from './slack.js';
import { loopsDue } from './loops.js';
import { clearRefCookie, signupRef } from './referrals.js';

const FLOW_COOKIE = 'cupid_hackclub_flow';
const PENDING_COOKIE = 'cupid_signup';
const TIMEOUT = 10_000;
const PENDING_MS = 30 * 60_000;

const turnedOff = () => new HttpError(503, "Signing in with Hack Club isn't set up on this site yet.", { code: 'hackclub-off' });

/** A local path to go back to after signing in (never another site). */
export function safeNext(value, fallback = '/') {
  const next = String(value || '');
  if (!/^\/(?![/\\])[^\s]*$/.test(next)) return fallback;
  // As a browser reads it: "/..//evil.example" is the path "//evil.example",
  // which leads to another site once it's in a Location header.
  const { host, pathname } = new URL(next, 'http://x');
  return host === 'x' && !pathname.startsWith('//') ? next : fallback;
}

function failed(ctx, message) {
  return redirect(`/signin?error=${encodeURIComponent(message)}`, 302, {
    'Set-Cookie': cookie(ctx.config, FLOW_COOKIE, '', { maxAge: 0, path: '/auth/hackclub' }),
  });
}

// ---------------------------------------------------------------------------
// What Hack Club Auth says about someone.
//
// GET /api/v1/me answers {identity: {id, first_name, last_name,
// primary_email, slack_id, birthday, verification_status, ysws_eligible,
// addresses: [{line_1, line_2, city, state, postal_code, country, primary}]}}
// with the fields the granted scopes allow. The OIDC userinfo answers
// standard claims (sub, given_name, family_name, email, birthdate, address
// {street_address, locality, region, postal_code, country}) plus slack_id,
// verification_status and ysws_eligible. This is the one place that reads
// either shape; everything else uses what it returns.

export function normalizeIdentity(me, info) {
  const i = me?.identity && typeof me.identity === 'object' ? me.identity : null;
  const u = info && typeof info === 'object' ? info : null;
  const str = (...values) => {
    for (const v of values) if (typeof v === 'string' && v.trim()) return v.trim().slice(0, 300);
    return null;
  };
  let address = null;
  const list = Array.isArray(i?.addresses) ? i.addresses.filter((a) => a && typeof a === 'object') : [];
  const a = list.find((x) => x.primary) || list[0];
  if (a) {
    address = {
      firstName: str(a.first_name), lastName: str(a.last_name),
      line1: str(a.line_1), line2: str(a.line_2), city: str(a.city), state: str(a.state),
      postalCode: str(a.postal_code), country: str(a.country), phone: str(a.phone_number),
    };
  } else if (u?.address && typeof u.address === 'object') {
    const [line1, ...rest] = String(u.address.street_address || '').split('\n');
    address = {
      firstName: null, lastName: null,
      line1: str(line1), line2: str(rest.join(', ')), city: str(u.address.locality), state: str(u.address.region),
      postalCode: str(u.address.postal_code), country: str(u.address.country), phone: null,
    };
  }
  if (address && !address.line1) address = null;
  const status = str(i?.verification_status, u?.verification_status);
  const eligible = typeof i?.ysws_eligible === 'boolean' ? i.ysws_eligible : typeof u?.ysws_eligible === 'boolean' ? u.ysws_eligible : null;
  return {
    id: str(i?.id, u?.sub),
    firstName: str(i?.first_name, u?.given_name),
    lastName: str(i?.last_name, u?.family_name),
    email: str(i?.primary_email, i?.email, u?.email),
    slackId: str(i?.slack_id, u?.slack_id),
    birthday: str(i?.birthday, u?.birthdate),
    verificationStatus: ['needs_submission', 'pending', 'verified', 'ineligible'].includes(status) ? status : null,
    yswsEligible: eligible,
    address,
  };
}

/**
 * Whether an identity has the address the unified YSWS database needs on
 * every submission (its automation refuses a record without Address (Line
 * 1), City, State / Province, ZIP / Postal Code and Country). Shipping asks
 * for one first, as Stasis and Sleepover do.
 */
export function hasFullAddress(identity) {
  const a = identity?.address;
  return Boolean(a && a.line1 && a.city && a.state && a.postalCode && a.country);
}

// ---------------------------------------------------------------------------
// Talking to Hack Club Auth

async function postForm(url, params) {
  const res = await fetch(url, {
    method: 'POST',
    headers: { 'Content-Type': 'application/x-www-form-urlencoded', Accept: 'application/json' },
    body: new URLSearchParams(params),
    signal: AbortSignal.timeout(TIMEOUT),
  });
  const data = await res.json().catch(() => null);
  if (!res.ok || !data) {
    const err = new Error(`the token endpoint answered ${res.status}${data?.error ? ` (${String(data.error).slice(0, 60)})` : ''}`);
    err.status = res.status;
    throw err;
  }
  return data;
}

async function getJson(url, token) {
  const res = await fetch(url, {
    headers: { Authorization: `Bearer ${token}`, Accept: 'application/json' },
    signal: AbortSignal.timeout(TIMEOUT),
  });
  const data = await res.json().catch(() => null);
  return { status: res.status, data };
}

/** Who a token belongs to: the normalized identity. Throws {status} when Hack Club says no. */
async function identityFor(config, accessToken) {
  const hc = config.hackclub;
  const me = await getJson(`${hc.url}/api/v1/me`, accessToken);
  if (me.status === 200 && me.data?.identity) {
    const id = normalizeIdentity(me.data, null);
    // Older apps without the API scopes get only OIDC claims: fill gaps from userinfo.
    if (!id.id || id.verificationStatus === null) {
      const info = await getJson(`${hc.url}/oauth/userinfo`, accessToken).catch(() => null);
      if (info?.status === 200) return { ...normalizeIdentity(null, info.data), ...Object.fromEntries(Object.entries(id).filter(([, v]) => v !== null)) };
    }
    return id;
  }
  if (me.status === 401) {
    const err = new Error('Hack Club Auth refused the token');
    err.status = 401;
    throw err;
  }
  const info = await getJson(`${hc.url}/oauth/userinfo`, accessToken);
  if (info.status !== 200 || !info.data?.sub) {
    const err = new Error(`userinfo answered ${info.status}`);
    err.status = info.status;
    throw err;
  }
  return normalizeIdentity(null, info.data);
}

const tokensFrom = (t) => ({
  access: String(t.access_token),
  refresh: typeof t.refresh_token === 'string' ? t.refresh_token : null,
  // Hack Club's access tokens last 6 months; refresh a day early.
  expiresAt: Date.now() + (Number(t.expires_in) > 0 ? Number(t.expires_in) * 1000 - 86400_000 : 150 * 86400_000),
});

async function storeTokens(config, userId, tokens) {
  await db.run('UPDATE users SET hackclub_token = $1 WHERE id = $2', sealJson(config, 'hackclub-token', userId, tokens), userId);
}

/**
 * Fresh identity details for a user, live from Hack Club Auth (refreshing
 * the access token when it's expired or refused). Also stores what it
 * learns about verification. Throws an HttpError people can read.
 */
export async function fetchIdentity(config, user) {
  if (!config.hackclub) throw turnedOff();
  const reconnect = () => new HttpError(409, 'You need to sign in with Hack Club again before we can do that. Sign out, then sign in with Hack Club.', { code: 'hackclub-reconnect' });
  let tokens = unsealJson(config, 'hackclub-token', user.id, user.hackclub_token);
  if (!tokens?.access) throw reconnect();
  const refresh = async () => {
    if (!tokens.refresh) throw reconnect();
    let t;
    try {
      t = await postForm(`${config.hackclub.url}/oauth/token`, {
        grant_type: 'refresh_token', refresh_token: tokens.refresh,
        client_id: config.hackclub.clientId, client_secret: config.hackclub.clientSecret,
      });
    } catch (e) {
      if (e.status >= 400 && e.status < 500) throw reconnect();
      throw new HttpError(502, "We couldn't reach Hack Club Auth just now. Please try again in a minute.");
    }
    tokens = { ...tokensFrom(t), refresh: t.refresh_token || tokens.refresh };
    await storeTokens(config, user.id, tokens);
  };
  try {
    if (tokens.expiresAt && tokens.expiresAt < Date.now()) await refresh();
    let identity;
    try {
      identity = await identityFor(config, tokens.access);
    } catch (e) {
      if (e.status !== 401) throw e;
      await refresh();
      identity = await identityFor(config, tokens.access);
    }
    await noteVerification(config, user.id, identity);
    return identity;
  } catch (e) {
    if (e instanceof HttpError) throw e;
    if (e.status === 401) throw reconnect();
    console.error('Hack Club Auth: fetching an identity failed:', e.name === 'TimeoutError' ? 'timed out' : e.message);
    throw new HttpError(502, "We couldn't reach Hack Club Auth just now. Please try again in a minute.");
  }
}

/** Keeps what Hack Club says about verification (and the Slack id, and the admin list). */
async function noteVerification(config, userId, identity) {
  const now = Date.now();
  await db.run(`UPDATE users SET verification_status = COALESCE($1, verification_status), ysws_eligible = COALESCE($2, ysws_eligible),
                  slack_id = COALESCE($3, slack_id), hackclub_checked_at = $4, updated_at = $4 WHERE id = $5`,
  identity.verificationStatus, identity.yswsEligible, identity.slackId, now, userId);
  if (identity.slackId && config.adminSlackIds.includes(identity.slackId)) {
    await db.run("UPDATE users SET role = 'admin' WHERE id = $1 AND role <> 'admin'", userId);
  }
}

// ---------------------------------------------------------------------------
// Signing in: /auth/hackclub → Hack Club → /auth/hackclub/callback

/** GET /auth/hackclub?next=<path>: off to Hack Club. */
export function start(ctx) {
  const hc = ctx.config.hackclub;
  if (!hc) return failed(ctx, "Signing in with Hack Club isn't set up on this site yet.");
  const state = randomBytes(18).toString('base64url');
  const verifier = randomBytes(32).toString('base64url');
  const challenge = createHash('sha256').update(verifier).digest('base64url');
  const next = safeNext(ctx.url.searchParams.get('next'), '/');
  const flow = [state, verifier, Buffer.from(next).toString('base64url')].join('.');
  const p = new URLSearchParams({
    client_id: hc.clientId,
    redirect_uri: `${ctx.origin}/auth/hackclub/callback`,
    response_type: 'code',
    scope: hc.scope,
    state,
    code_challenge: challenge,
    code_challenge_method: 'S256',
  });
  return redirect(`${hc.url}/oauth/authorize?${p}`, 302, {
    'Set-Cookie': cookie(ctx.config, FLOW_COOKIE, flow, { maxAge: 600, path: '/auth/hackclub' }),
  });
}

/** GET /auth/hackclub/callback?code=&state= */
export async function callback(ctx) {
  const { config } = ctx;
  const hc = config.hackclub;
  if (!hc) return failed(ctx, "Signing in with Hack Club isn't set up on this site yet.");
  const [state, verifier, nextB64] = (readCookie(ctx.request, FLOW_COOKIE) || '').split('.');
  const params = ctx.url.searchParams;
  if (params.get('error')) return failed(ctx, 'Signing in with Hack Club was cancelled.');
  if (!state || params.get('state') !== state || !params.get('code')) {
    return failed(ctx, 'That sign-in attempt expired, or it didn’t start on this site. Please try again.');
  }
  const next = safeNext(Buffer.from(nextB64 || '', 'base64url').toString());

  let tokens;
  let identity;
  try {
    const t = await postForm(`${hc.url}/oauth/token`, {
      grant_type: 'authorization_code',
      code: params.get('code'),
      redirect_uri: `${ctx.origin}/auth/hackclub/callback`,
      client_id: hc.clientId,
      client_secret: hc.clientSecret,
      code_verifier: verifier,
    });
    if (typeof t.access_token !== 'string' || !t.access_token) throw new Error('the token endpoint gave no access token');
    tokens = tokensFrom(t);
    identity = await identityFor(config, tokens.access);
    if (!identity.id) throw new Error('no identity id');
  } catch (e) {
    console.error('Hack Club sign-in failed:', e.name === 'TimeoutError' ? 'timed out' : e.message);
    return failed(ctx, "Signing in with Hack Club didn't work just now. Please try again.");
  }

  const clearFlow = cookie(config, FLOW_COOKIE, '', { maxAge: 0, path: '/auth/hackclub' });
  const existing = await db.get('SELECT * FROM users WHERE hackclub_id = $1', identity.id);
  if (existing) {
    if (existing.status !== 'active') return failed(ctx, 'A moderator has suspended this account.');
    await storeTokens(config, existing.id, tokens);
    await noteVerification(config, existing.id, identity);
    await noteAddress(ctx, existing.id);
    await loopsDue(existing.id);
    const { token } = await createSession(existing.id, 'web');
    const res = redirect(next, 302, { 'Set-Cookie': clearFlow });
    res.headers.append('Set-Cookie', cookie(config, SESSION_COOKIE, token, { maxAge: SESSION_DAYS.web * 86400 }));
    return res;
  }

  // Someone new: they pick a username next. Only the sign-in itself waits.
  const pendingId = randomCode(24);
  await db.run('DELETE FROM pending_signups WHERE expires_at < $1', Date.now());
  await db.run(`INSERT INTO pending_signups (id_hash, hackclub_id, slack_id, verification_status, ysws_eligible, token, expires_at)
                VALUES ($1, $2, $3, $4, $5, $6, $7)`,
  sha256(pendingId), identity.id, identity.slackId, identity.verificationStatus, identity.yswsEligible,
  sealJson(config, 'pending-token', sha256(pendingId), tokens), Date.now() + PENDING_MS);
  const res = redirect(`/signup?next=${encodeURIComponent(next)}`, 302, { 'Set-Cookie': clearFlow });
  res.headers.append('Set-Cookie', cookie(config, PENDING_COOKIE, pendingId, { maxAge: PENDING_MS / 1000 }));
  return res;
}

async function pendingSignup(ctx) {
  const id = readCookie(ctx.request, PENDING_COOKIE);
  if (!id || id.length > 64) return null;
  const row = await db.get('SELECT * FROM pending_signups WHERE id_hash = $1', sha256(id));
  if (!row || row.expires_at < Date.now()) return null;
  return row;
}

/** GET /api/auth/signup: whether a Hack Club sign-in waits for a username. (No suggested names: real names stay with Hack Club.) */
export async function signupState(ctx) {
  const row = await pendingSignup(ctx);
  return json({ pending: Boolean(row) });
}

/** POST /api/auth/signup {username, displayName}: makes the account for the Hack Club sign-in that waits. */
export async function signUp(ctx) {
  const { config } = ctx;
  requireSameOrigin(ctx);
  const body = await readJson(ctx.request);
  const pending = await pendingSignup(ctx);
  if (!pending) throw new HttpError(400, 'Your sign-in with Hack Club has expired. Start again by clicking "Sign in with Hack Club".', { code: 'expired' });
  const username = cleanUsername(body.username);
  const displayName = cleanDisplayName(body.displayName, username);
  const taken = () => new HttpError(409, 'That username is taken. Try another one.', { field: 'username' });
  const already = () => new HttpError(409, 'There’s already an account here for that Hack Club account. Sign in with Hack Club instead.');
  if (await db.get('SELECT id FROM users WHERE username = $1', username)) throw taken();
  await rateLimit(`signup:ip:${ipHash(ctx)}`, config.signupLimit, 'made accounts');
  await checkAddress(ctx, 'make accounts');
  const tokens = unsealJson(config, 'pending-token', pending.id_hash, pending.token);
  const now = Date.now();
  let user;
  try {
    user = await db.tx(async () => {
      if (await db.get('SELECT id FROM users WHERE hackclub_id = $1', pending.hackclub_id)) throw already();
      const role = pending.slack_id && config.adminSlackIds.includes(pending.slack_id) ? 'admin' : 'user';
      const row = await db.get(
        `INSERT INTO users (username, display_name, hackclub_id, slack_id, verification_status, ysws_eligible, hackclub_checked_at, role, created_at, updated_at, signup_ref)
         VALUES ($1, $2, $3, $4, $5, $6, $7, $8, $7, $7, (SELECT code FROM referral_links WHERE code = $9)) RETURNING *`,
        username, displayName, pending.hackclub_id, pending.slack_id, pending.verification_status, pending.ysws_eligible, now, role, signupRef(ctx.request));
      await db.run('DELETE FROM pending_signups WHERE id_hash = $1', pending.id_hash);
      // Slack: into the program's channel, and a hello from the bot.
      await invite(config, row.slack_id);
      const channel = config.slack?.channel;
      await dm(config, row.slack_id, `Hi, I’m Cupid’s bot! I’ll message you here when a reviewer looks at your game, and when your prizes are on their way.${channel ? ` Come say hi in <#${channel}>.` : ''}\nMake a game: ${config.publicOrigin}/editor/`);
      return row;
    });
  } catch (e) {
    // Two sign-ups at once: the unique constraints decide.
    if (isUniqueViolation(e, 'users_hackclub_id_key')) throw already();
    if (isUniqueViolation(e)) throw taken();
    throw e;
  }
  if (tokens) await storeTokens(config, user.id, tokens);
  await noteAddress(ctx, user.id);
  await loopsDue(user.id);
  const { token } = await createSession(user.id, 'web');
  const res = json({ user: await accountView(user, ctx.origin) }, 201, { 'Set-Cookie': cookie(config, SESSION_COOKIE, token, { maxAge: SESSION_DAYS.web * 86400 }) });
  res.headers.append('Set-Cookie', cookie(config, PENDING_COOKIE, '', { maxAge: 0 }));
  if (user.signup_ref) res.headers.append('Set-Cookie', clearRefCookie(config));
  return res;
}

/** POST /api/account/hackclub/refresh: asks Hack Club again about verification (after someone got verified). */
export async function refreshStatus(ctx) {
  const user = requireUser(ctx);
  await rateLimit(`hackclub-refresh:u:${user.id}`, 30, 'checked your verification');
  await fetchIdentity(ctx.config, user);
  const fresh = await db.get('SELECT * FROM users WHERE id = $1', user.id);
  return json({ user: await accountView(fresh, ctx.origin) });
}

/** Account deletion: revokes the user's Hack Club token (best effort). */
export async function forgetUser(config, user) {
  if (!config.hackclub || !user?.hackclub_token) return;
  const tokens = unsealJson(config, 'hackclub-token', user.id, user.hackclub_token);
  if (!tokens?.access) return;
  try {
    await fetch(`${config.hackclub.url}/oauth/revoke`, {
      method: 'POST',
      headers: { 'Content-Type': 'application/x-www-form-urlencoded', Accept: 'application/json' },
      body: new URLSearchParams({ token: tokens.access, client_id: config.hackclub.clientId, client_secret: config.hackclub.clientSecret }),
      signal: AbortSignal.timeout(5000),
    });
  } catch { /* best effort */ }
}
