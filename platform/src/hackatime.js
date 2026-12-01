// "Connect Hackatime": links an account to Hackatime
// (https://hackatime.hackclub.com), Hack Club's time tracker, through its
// OAuth. On when HACKATIME_CLIENT_ID and HACKATIME_CLIENT_SECRET are set;
// register the app in Hackatime with the scopes "profile read" and the
// redirect URI <PUBLIC_URL>/auth/hackatime/callback.
//
// What it's for:
//   - The heartbeats the editor sends to the site (heartbeats.js) go on to
//     Hackatime with the person's API key, which the site asks Hackatime for
//     with the access token each time (apiKey) and never keeps or hands out.
//   - A game counts the hours Hackatime tracked for its projects (the
//     editor's project it was published from, plus any its owner links,
//     e.g. a desktop editor's). Ships are measured in those hours.
//
// The authorization code flow with state and PKCE: /auth/hackatime (signed
// in on the site) sends the browser to Hackatime, which sends it back to
// /auth/hackatime/callback with a code; the server swaps the code for an
// access token and asks /api/v1/authenticated/me who it is. Kept: the
// Hackatime user id and the access token, encrypted (seal.js). The token is
// never logged and never sent to browsers; the API key is fetched from
// Hackatime each time the sender needs it and isn't kept.
//
// Game hours come from GET /api/v1/users/my/stats with the game's projects
// (filter_by_project) and a date range: data.total_seconds is Hackatime's
// own total for them, so time tracked in two projects at once counts once
// (the site never adds projects up). The split into coding, designing (art
// and sound) and AI coding comes from the same endpoint, one category at a
// time (filter_by_category with total_seconds=true): its features don't
// include categories. Each answer's trust_factor.trust_level is kept on the
// account: red means Hackatime banned it (no shipping, ordering or
// commenting here, and its waiting ships leave the queue); reviewers see a
// warning for yellow.

import { createHash, randomBytes } from 'node:crypto';
import { HttpError, cookie, json, readCookie, redirect } from './http.js';
import { background, db, rateLimit } from './db.js';
import { auth, requireSameOrigin, requireUser } from './auth.js';
import { safeNext } from './hackclub.js';
import { seal, unseal } from './seal.js';
import { logAction } from './log.js';

const FLOW_COOKIE = 'cupid_hackatime_flow';
const FLOW_PATH = '/auth/hackatime';
const HOUR = 3600_000;
const TIMEOUT = 10_000;

const turnedOff = () => new HttpError(404, 'Hackatime is turned off on this site.', { code: 'hackatime-off' });
const notConnected = () => new HttpError(404, "Your account isn't connected to Hackatime.", { code: 'not-connected' });
const unreachable = () => new HttpError(502, "We couldn't reach Hackatime just now. Please try again in a minute.", { code: 'hackatime-down' });
export const bannedError = () => new HttpError(403, 'Hackatime has banned this account, so it can’t ship games or order from the shop here.', { code: 'hackatime-banned' });
export const BANNED_NOTE = 'Hackatime has banned this account, so this ship was taken out of the review queue.';
const TRUST_LEVELS = ['blue', 'green', 'yellow', 'red'];

export const encryptToken = (config, userId, token) => seal(config, 'hackatime-token', userId, token);
export const decryptToken = (config, userId, stored) => unseal(config, 'hackatime-token', userId, stored);

/** A game's linked project names. */
export function projectsOf(row) {
  try {
    const list = JSON.parse(row.hackatime_projects || '[]');
    return Array.isArray(list) ? list.filter((p) => typeof p === 'string' && p) : [];
  } catch {
    return [];
  }
}

// ---------------------------------------------------------------------------
// Talking to Hackatime

async function postForm(url, params) {
  const res = await fetch(url, {
    method: 'POST',
    headers: { 'Content-Type': 'application/x-www-form-urlencoded', Accept: 'application/json' },
    body: new URLSearchParams(params),
    signal: AbortSignal.timeout(TIMEOUT),
  });
  const data = await res.json().catch(() => null);
  if (!res.ok || !data) throw new Error(`the token endpoint answered ${res.status}${data?.error ? ` (${String(data.error).slice(0, 60)})` : ''}`);
  return data;
}

/** GET from Hackatime's API with the access token: {status, data}. */
async function getApi(config, path, token) {
  const res = await fetch(`${config.hackatime.url}${path}`, {
    headers: { Authorization: `Bearer ${token}`, Accept: 'application/json' },
    signal: AbortSignal.timeout(TIMEOUT),
  });
  const data = await res.json().catch(() => null);
  return { status: res.status, data };
}

// Hackatime refused the token: 401 or 403 from /authenticated/, 404 ("User
// not found") from /users/my/.
const refusedStatus = (status) => status === 401 || status === 403 || status === 404;

/**
 * Keeps the trust level Hackatime gave an account. When it's red (Hackatime
 * banned the account), the account's waiting ships leave the review queue,
 * with a note for the maker and a flag for admins.
 */
export async function noteTrust(userId, level) {
  if (!TRUST_LEVELS.includes(level)) return;
  const now = Date.now();
  await db.tx(async () => {
    await db.run('UPDATE users SET hackatime_trust = $1, hackatime_trust_at = $2 WHERE id = $3', level, now, userId);
    if (level !== 'red') return;
    const pulled = await db.all(`UPDATE ships SET status = 'rejected', flag = 'hackatime-banned', feedback = $1, reviewer_name = 'Hackatime',
        reviewed_at = $2, claimed_by = NULL, claimed_until = NULL
      WHERE user_id = $3 AND status = 'pending' RETURNING id`, BANNED_NOTE, now, userId);
    for (const ship of pulled) await logAction('Hackatime', 'hackatime-ban', `ship:${ship.id}`, 'Taken out of the queue: Hackatime banned the account');
  });
}

/**
 * After Hackatime refused a user's token: either Hackatime banned the
 * account (it answers 401 with {"error": "Unauthorized"} to banned accounts),
 * which is noted, or the token stopped working, and the link is cleared.
 * Always throws.
 */
async function refused(config, user, token, r) {
  let answer = r;
  if (r.status === 404) {
    // /users/my/ says "User not found" for any refused token: /authenticated/me tells which.
    answer = await getApi(config, '/api/v1/authenticated/me', token).catch(() => null);
    if (!answer) throw unreachable();
    if (answer.status === 200) {
      await noteTrust(user.id, answer.data?.trust_factor?.trust_level);
      console.error(`Hackatime: the stats of user ${user.id} answered 404`);
      throw unreachable();
    }
  }
  if (answer.status === 401 && answer.data?.error === 'Unauthorized') {
    await noteTrust(user.id, 'red');
    throw bannedError();
  }
  await clearLink(user.id);
  throw notConnected();
}

/** Revokes a token at Hackatime. Best effort: failures are only logged. */
async function revokeAt(config, token) {
  if (!config.hackatime || !token) return;
  try {
    const res = await fetch(`${config.hackatime.url}/oauth/revoke`, {
      method: 'POST',
      headers: { 'Content-Type': 'application/x-www-form-urlencoded', Accept: 'application/json' },
      body: new URLSearchParams({ token, client_id: config.hackatime.clientId, client_secret: config.hackatime.clientSecret }),
      signal: AbortSignal.timeout(5000),
    });
    if (!res.ok) console.error(`Hackatime: revoking a token answered ${res.status}`);
  } catch (e) {
    console.error('Hackatime: revoking a token failed:', e.name === 'TimeoutError' ? 'timed out' : e.message);
  }
}

/** Forgets a user's Hackatime link and the hours cached on their games. */
async function clearLink(userId) {
  await db.tx(async () => {
    await db.run('UPDATE users SET hackatime_id = NULL, hackatime_token = NULL, hackatime_connected_at = NULL, updated_at = $1 WHERE id = $2', Date.now(), userId);
    await db.run('UPDATE games SET hackatime_seconds = NULL, hackatime_new_seconds = NULL, hackatime_breakdown = NULL, hackatime_checked_at = NULL WHERE owner_id = $1', userId);
  });
}

/** The user's access token, or null (not connected; or it doesn't decrypt, and then the link is cleared). */
async function storedToken(config, user) {
  if (!user.hackatime_id || !user.hackatime_token) return null;
  const token = decryptToken(config, user.id, user.hackatime_token);
  if (!token) {
    console.error(`Hackatime: user ${user.id}'s token didn't decrypt (was SECRET changed?); unlinking.`);
    await clearLink(user.id);
  }
  return token;
}

/** Account deletion: revokes the user's token at Hackatime (best effort). */
export async function forgetUser(config, user) {
  if (!config.hackatime || !user?.hackatime_token) return;
  const token = decryptToken(config, user.id, user.hackatime_token);
  if (token) await revokeAt(config, token);
}

/** The projects query: these names (all when none), since HOURS_SINCE, archived ones too. */
function projectsPath(config, names) {
  const p = new URLSearchParams({ include_archived: 'true' });
  if (names?.length) p.set('projects', names.join(','));
  if (config.ysws.hoursSince) p.set('start', `${config.ysws.hoursSince}T00:00:00Z`);
  return `/api/v1/authenticated/projects?${p}`;
}

/** Hackatime's time format: ISO 8601 in UTC. */
const iso = (t) => new Date(t).toISOString();
const seconds = (v) => Math.max(0, Math.round(Number(v) || 0));
export const CATEGORIES = { coding: 'coding', designing: 'designing', ai: 'ai coding' };

/** Runs async jobs, a few at a time (Hackatime is one server for everyone). */
async function few(jobs, n = 4) {
  const out = new Array(jobs.length);
  let next = 0;
  await Promise.all(Array.from({ length: Math.min(n, jobs.length) }, async () => {
    while (next < jobs.length) {
      const i = next++;
      out[i] = await jobs[i]();
    }
  }));
  return out;
}

/**
 * The time a user tracked in some projects, from Hackatime's stats:
 * {seconds, projects: {name: seconds}, trust, allTime} and, as asked,
 * categories {coding, designing, ai}, perProject {name: {coding,
 * designing, ai}}, ranges {name: {first, last}} (ISO dates of the first and
 * last heartbeat). since and until are times in ms (since: null for all the
 * time). Throws an HttpError (not connected, banned, Hackatime down).
 */
export async function projectStats(config, user, names, { since = null, until = Date.now(), categories = false, perProject = false, ranges = false } = {}) {
  if (!config.hackatime) throw turnedOff();
  const token = await storedToken(config, user);
  if (!token) throw notConnected();
  const ask = async (path) => {
    let r;
    try {
      r = await getApi(config, path, token);
    } catch (e) {
      console.error('Hackatime: reading stats failed:', e.name === 'TimeoutError' ? 'timed out' : e.message);
      throw unreachable();
    }
    if (refusedStatus(r.status)) await refused(config, user, token, r);
    if (r.status !== 200 || !r.data || typeof r.data !== 'object') {
      console.error(`Hackatime: stats answered ${r.status}`);
      throw unreachable();
    }
    return r.data;
  };
  const range = { ...(since ? { start_date: iso(since) } : {}), end_date: iso(until) };
  const statsPath = (params) => `/api/v1/users/my/stats?${new URLSearchParams(params)}`;
  const total = async (projects, category, withRange = true) => seconds((await ask(statsPath({
    total_seconds: 'true', filter_by_project: projects.join(','), ...(category ? { filter_by_category: category } : {}), ...(withRange ? range : { end_date: iso(until) }),
  })))?.total_seconds);

  const main = await ask(statsPath({ features: 'projects', filter_by_project: names.join(','), ...range }));
  const trust = main.trust_factor?.trust_level ?? null;
  if (trust) await noteTrust(user.id, trust);
  if (trust === 'red') throw bannedError();
  const out = { seconds: seconds(main.data?.total_seconds), projects: {}, trust, since, until };
  const listed = Array.isArray(main.data?.projects) ? main.data.projects : [];
  for (const name of names) {
    const p = listed.find((x) => x?.name === name) ?? listed.find((x) => String(x?.name || '').toLowerCase() === name.toLowerCase());
    out.projects[name] = seconds(p?.total_seconds);
  }
  const jobs = [];
  jobs.push(async () => { out.allTime = since ? await total(names, null, false) : out.seconds; });
  if (categories) {
    out.categories = {};
    for (const [key, category] of Object.entries(CATEGORIES)) jobs.push(async () => { out.categories[key] = await total(names, category); });
  }
  if (perProject) {
    out.perProject = Object.fromEntries(names.map((n) => [n, {}]));
    for (const name of names) {
      for (const [key, category] of Object.entries(CATEGORIES)) {
        jobs.push(async () => { out.perProject[name][key] = out.projects[name] ? await total([name], category) : 0; });
      }
    }
  }
  if (ranges) {
    jobs.push(async () => {
      out.ranges = {};
      try {
        const details = await ask(`/api/v1/users/my/projects/details?${new URLSearchParams({ projects: names.join(',') })}`);
        for (const p of Array.isArray(details.projects) ? details.projects : []) {
          const name = names.find((n) => n === p?.name) ?? names.find((n) => n.toLowerCase() === String(p?.name || '').toLowerCase());
          if (name) out.ranges[name] = { first: p.first_heartbeat || null, last: p.last_heartbeat || null };
        }
      } catch (e) {
        if (e.extra?.code === 'hackatime-banned' || e.extra?.code === 'not-connected') throw e;
        // The dates are for the YSWS record; the ship goes ahead without them.
      }
    });
  }
  await few(jobs);
  return out;
}

// ---------------------------------------------------------------------------
// Connecting: /auth/hackatime → Hackatime → /auth/hackatime/callback

/** next with ?<key>=<value> added (next is a local path from safeNext). */
function withParam(next, key, value) {
  const url = new URL(next, 'http://x');
  url.searchParams.set(key, value);
  return url.pathname + url.search;
}

const clearFlowCookie = (ctx) => cookie(ctx.config, FLOW_COOKIE, '', { maxAge: 0, path: FLOW_PATH });

function failed(ctx, next, message) {
  return redirect(withParam(next, 'error', message), 302, { 'Set-Cookie': clearFlowCookie(ctx) });
}

/**
 * GET /auth/hackatime?next=<path>: off to Hackatime. Needs a session on the
 * site (otherwise sign in first, and come back). next is where to go after:
 * /account by default; the editor uses /hackatime-connected.
 */
export function start(ctx) {
  const ht = ctx.config.hackatime;
  if (!ht) throw turnedOff();
  const next = safeNext(ctx.url.searchParams.get('next'), '/account');
  const a = auth(ctx);
  if (a?.via !== 'web') {
    return redirect(`/signin?next=${encodeURIComponent(`/auth/hackatime?next=${encodeURIComponent(next)}`)}`);
  }
  const state = randomBytes(18).toString('base64url');
  const verifier = randomBytes(32).toString('base64url');
  const challenge = createHash('sha256').update(verifier).digest('base64url');
  const flow = [state, verifier, String(a.user.id), Buffer.from(next).toString('base64url')].join('.');
  const p = new URLSearchParams({
    client_id: ht.clientId,
    redirect_uri: `${ctx.origin}/auth/hackatime/callback`,
    response_type: 'code',
    scope: ht.scope,
    state,
    code_challenge: challenge,
    code_challenge_method: 'S256',
  });
  return redirect(`${ht.url}/oauth/authorize?${p}`, 302, {
    'Set-Cookie': cookie(ctx.config, FLOW_COOKIE, flow, { maxAge: 600, path: FLOW_PATH }),
  });
}

/** GET /auth/hackatime/callback?code=&state= */
export async function callback(ctx) {
  const { config } = ctx;
  const ht = config.hackatime;
  if (!ht) throw turnedOff();
  const [state, verifier, userId, nextB64] = (readCookie(ctx.request, FLOW_COOKIE) || '').split('.');
  const next = safeNext(Buffer.from(nextB64 || '', 'base64url').toString(), '/account');
  const params = ctx.url.searchParams;
  if (params.get('error')) return failed(ctx, next, 'Connecting Hackatime was cancelled.');
  if (!state || params.get('state') !== state || !params.get('code')) {
    return failed(ctx, next, 'That attempt to connect Hackatime expired, or it didn’t start on this site. Please try again.');
  }
  const a = auth(ctx);
  const user = a?.via === 'web' ? a.user : null;
  if (!user || String(user.id) !== userId) {
    return failed(ctx, '/account', 'Sign in on this site first, then connect Hackatime from your account page.');
  }

  let accessToken;
  let hackatimeId;
  let trust = null;
  try {
    const tokens = await postForm(`${ht.url}/oauth/token`, {
      grant_type: 'authorization_code',
      code: params.get('code'),
      redirect_uri: `${ctx.origin}/auth/hackatime/callback`,
      client_id: ht.clientId,
      client_secret: ht.clientSecret,
      code_verifier: verifier,
    });
    accessToken = tokens.access_token;
    if (typeof accessToken !== 'string' || !accessToken) throw new Error('the token endpoint gave no access token');
    const me = await getApi(config, '/api/v1/authenticated/me', accessToken);
    if (me.status === 401 && me.data?.error === 'Unauthorized') {
      revokeAt(config, accessToken);
      await noteTrust(user.id, 'red');
      return failed(ctx, next, 'Hackatime has banned this Hackatime account, so it can’t be connected here.');
    }
    const id = me.data?.id;
    if (me.status !== 200 || (typeof id !== 'number' && typeof id !== 'string') || id === '') throw new Error(`/me answered ${me.status}`);
    hackatimeId = String(id).slice(0, 100);
    trust = me.data?.trust_factor?.trust_level ?? null;
  } catch (e) {
    console.error('Hackatime: connecting failed:', e.name === 'TimeoutError' ? 'timed out' : e.message);
    if (accessToken) revokeAt(config, accessToken);
    return failed(ctx, next, "We couldn't reach Hackatime just now. Please try again.");
  }

  // A Hackatime account is connected to one account here at a time:
  // connecting it here moves it (the OAuth just proved it's theirs). Moved
  // in one transaction, so the unique index on hackatime_id never sees two.
  const old = user.hackatime_token ? decryptToken(config, user.id, user.hackatime_token) : null;
  const now = Date.now();
  const previous = await db.tx(async () => {
    const moved = await db.all('SELECT id, hackatime_token AS token FROM users WHERE hackatime_id = $1 AND id <> $2 FOR NO KEY UPDATE', hackatimeId, user.id);
    for (const row of moved) await clearLink(row.id);
    // Connecting again also starts sending heartbeats again (heartbeats.js).
    await db.run(`UPDATE users SET hackatime_id = $1, hackatime_token = $2, hackatime_connected_at = $3, updated_at = $3,
        hackatime_send_stopped = NULL, hackatime_send_after = NULL, hackatime_send_failures = 0 WHERE id = $4`,
      hackatimeId, encryptToken(config, user.id, accessToken), now, user.id);
    // Hours from another Hackatime account don't carry over.
    await db.run('UPDATE games SET hackatime_seconds = NULL, hackatime_new_seconds = NULL, hackatime_breakdown = NULL, hackatime_checked_at = NULL WHERE owner_id = $1', user.id);
    return moved;
  });
  if (trust) await noteTrust(user.id, trust);
  for (const row of previous) {
    const token = row.token ? decryptToken(config, row.id, row.token) : null;
    if (token) revokeAt(config, token);
  }
  if (old && old !== accessToken) revokeAt(config, old);
  refreshUserGames(config, user.id);
  return redirect(withParam(next, 'connected', 'hackatime'), 302, { 'Set-Cookie': clearFlowCookie(ctx) });
}

// ---------------------------------------------------------------------------
// The API

/** DELETE /api/account/hackatime (session or editor): disconnects, and revokes the token at Hackatime. */
export async function disconnect(ctx) {
  const user = requireUser(ctx, { editor: true });
  const token = user.hackatime_token ? decryptToken(ctx.config, user.id, user.hackatime_token) : null;
  const was = Boolean(user.hackatime_id);
  await clearLink(user.id);
  if (token) await revokeAt(ctx.config, token);
  return json({ ok: true, disconnected: was });
}

/**
 * The person's Hackatime API key, fetched from Hackatime with their access
 * token each time (the site never keeps it): for sending the heartbeats the
 * site keeps (heartbeats.js). Throws an HttpError: not connected (also when
 * Hackatime says the token was revoked, which clears the link), banned, or
 * Hackatime is down.
 */
export async function apiKey(config, user) {
  if (!config.hackatime) throw turnedOff();
  const token = await storedToken(config, user);
  if (!token) throw notConnected();
  let r;
  try {
    r = await getApi(config, '/api/v1/authenticated/api_keys', token);
  } catch (e) {
    console.error('Hackatime: fetching an API key failed:', e.name === 'TimeoutError' ? 'timed out' : e.message);
    throw unreachable();
  }
  if (refusedStatus(r.status)) await refused(config, user, token, r);
  const key = r.data?.token;
  if (r.status !== 200 || typeof key !== 'string' || !key) {
    console.error(`Hackatime: fetching an API key answered ${r.status}`);
    throw unreachable();
  }
  return key;
}

/** GET /api/account/hackatime-projects (session or editor): the person's Hackatime projects, to link to games. */
export async function listProjects(ctx) {
  const { config } = ctx;
  if (!config.hackatime) throw turnedOff();
  const user = requireUser(ctx, { editor: true });
  const token = await storedToken(config, user);
  if (!token) throw notConnected();
  await rateLimit(`hackatime-projects:u:${user.id}`, 120, 'listed your Hackatime projects');
  let r;
  try {
    r = await getApi(config, projectsPath(config, null), token);
  } catch {
    throw unreachable();
  }
  if (refusedStatus(r.status)) await refused(config, user, token, r);
  if (r.status !== 200 || !Array.isArray(r.data?.projects)) throw unreachable();
  const linked = new Map();
  for (const g of await db.all('SELECT id, title, hackatime_projects FROM games WHERE owner_id = $1', user.id)) {
    for (const name of projectsOf(g)) linked.set(name, { id: g.id, title: g.title });
  }
  const projects = r.data.projects
    .filter((p) => typeof p?.name === 'string' && p.name)
    .map((p) => ({ name: p.name.slice(0, 200), seconds: Math.max(0, Math.round(Number(p.total_seconds) || 0)), lastHeartbeat: p.most_recent_heartbeat || null, game: linked.get(p.name) || null }))
    .sort((a, b) => b.seconds - a.seconds)
    .slice(0, 300);
  return json({ projects });
}

/**
 * Hackatime's trust level for a user ('blue', 'green', 'yellow', 'red'),
 * asked now when Hackatime answers (and kept), else the one kept; null
 * when unknown. Hackatime shows other apps blue for a level it keeps to
 * itself.
 */
export async function trustLevel(config, user) {
  const kept = user.hackatime_trust || null;
  if (!config.hackatime) return kept;
  const token = await storedToken(config, user);
  if (!token) return kept;
  try {
    const r = await getApi(config, '/api/v1/authenticated/me', token);
    if (r.status === 401 && r.data?.error === 'Unauthorized') {
      await noteTrust(user.id, 'red');
      return 'red';
    }
    const level = r.data?.trust_factor?.trust_level;
    if (r.status !== 200 || !TRUST_LEVELS.includes(level)) return kept;
    if (level !== kept) await noteTrust(user.id, level);
    return level;
  } catch {
    return kept;
  }
}

// ---------------------------------------------------------------------------
// Game hours: the time Hackatime tracked for the game's projects, cached on
// the game (hackatime_seconds, hackatime_breakdown, hackatime_checked_at)
// and refreshed in the background at most once an hour per game (and right
// after publishing or linking). Ships and reviews ask for fresh numbers.

const refreshing = new Set();
const lastFailure = new Map();

function gameOwnerRow(gameId) {
  return db.get(`SELECT g.id, g.hackatime_projects, g.hackatime_checked_at, u.id AS user_id, u.hackatime_id, u.hackatime_token, u.hackatime_trust
    FROM games g JOIN users u ON u.id = g.owner_id WHERE g.id = $1`, gameId);
}

/**
 * Where a game's new time starts: the moment its last approved ship was
 * shipped (that ship counted the time before it), or HOURS_SINCE; null for
 * all the time.
 */
export async function countFrom(config, gameId) {
  const last = (await db.get("SELECT MAX(created_at) AS t FROM ships WHERE game_id = $1 AND status = 'approved'", gameId))?.t || 0;
  const since = config.ysws.hoursSince ? Date.parse(`${config.ysws.hoursSince}T00:00:00Z`) : 0;
  return Math.max(last, since) || null;
}

/**
 * Fresh hours for a game, now: projectStats() for its projects since its
 * last approved ship (see there for opts), also cached on the game
 * (hackatime_seconds: all the time; hackatime_new_seconds and
 * hackatime_breakdown: since the last approved ship). Throws an HttpError
 * (no projects, not connected, banned, down).
 */
export async function fetchGameHours(config, gameId, opts = {}) {
  const row = await gameOwnerRow(gameId);
  if (!row) throw new HttpError(404, "This game doesn't exist.");
  const names = projectsOf(row);
  if (!names.length) {
    throw new HttpError(409, 'This game has no Hackatime project linked yet. Publish it from the editor with Hackatime turned on, or link a project on the game’s page.', { code: 'no-projects' });
  }
  const since = await countFrom(config, gameId);
  const owner = { id: row.user_id, hackatime_id: row.hackatime_id, hackatime_token: row.hackatime_token, hackatime_trust: row.hackatime_trust };
  const stats = await projectStats(config, owner, names, { ...opts, since });
  await db.run(`UPDATE games SET hackatime_seconds = $1, hackatime_new_seconds = $2, hackatime_breakdown = $3, hackatime_checked_at = $4
                WHERE id = $5 AND hackatime_projects = $6 AND owner_id = $7`,
  stats.allTime, stats.seconds, JSON.stringify(stats.projects), Date.now(), gameId, row.hackatime_projects, row.user_id);
  lastFailure.delete(gameId);
  return stats;
}

/**
 * Refreshes a game's hours from Hackatime, in the background: never throws,
 * and the request that asks doesn't wait for it. force: right after
 * publishing or linking. Returns a promise for when it's done (or skipped).
 */
export function refreshGameHours(config, gameId, { force = false } = {}) {
  if (!config.hackatime || refreshing.has(gameId)) return Promise.resolve();
  refreshing.add(gameId);
  return new Promise((done) => background(async () => {
    try {
      const row = await gameOwnerRow(gameId);
      if (!row || !projectsOf(row).length || !row.hackatime_id) return;
      const now = Date.now();
      if (!force && (now - (row.hackatime_checked_at || 0) < HOUR || now - (lastFailure.get(gameId) || 0) < HOUR)) return;
      await fetchGameHours(config, gameId);
    } catch (e) {
      lastFailure.set(gameId, Date.now());
      if (lastFailure.size > 10_000) lastFailure.clear();
      if (!(e instanceof HttpError)) console.error(`Hackatime: refreshing game ${gameId}'s hours failed:`, e.message);
    } finally {
      refreshing.delete(gameId);
      done();
    }
  }));
}

/** Refreshes every game of a user that has projects (after connecting). */
function refreshUserGames(config, userId) {
  background(async () => {
    const games = await db.all("SELECT id FROM games WHERE owner_id = $1 AND hackatime_projects <> '[]' ORDER BY updated_at DESC LIMIT 100", userId);
    for (const { id } of games) await refreshGameHours(config, id, { force: true });
  });
}

/** What a game's public view shows: {seconds, checkedAt}, or null. */
export function gameHours(row) {
  if (!row.owner_hackatime || !(row.hackatime_seconds > 0)) return null;
  return { seconds: row.hackatime_seconds, checkedAt: row.hackatime_checked_at };
}
