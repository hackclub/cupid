// Coding time, kept by the site before it goes to Hackatime (as Shadergator
// does it). The editor sends its heartbeats here, never to Hackatime. The
// site stamps each one with its own clock (the browser sends no times),
// checks it and keeps it: under the account when the editor is signed in,
// and under a guest otherwise, so time before signing in counts too. A guest
// is a random token that the editor keeps in its browser; only its SHA-256
// is stored. Signing in hands the token over, and the guest's heartbeats
// move to the account (claimGuest).
//
// Every 2 minutes a worker sends each connected person's heartbeats that
// are at least 2 minutes old to Hackatime, oldest first, 100 to a request,
// with the API key their Hackatime connection gives (hackatime.js).
// Heartbeats of someone who hasn't connected Hackatime wait for it.
//
// The checks:
//   - The same file again within REPEAT_MS (WRITE_REPEAT_MS for a save) is
//     ignored. Hackatime counts the time between heartbeats, so it would add
//     nothing.
//   - Past BURST heartbeats in BURST_WINDOW_MS for one person or guest, a
//     heartbeat is kept with the flag 'burst' and never sent.
//   - Addresses, people and guests have hourly limits, and a guest keeps at
//     most GUEST_MAX heartbeats.
//
// What the sender does with Hackatime's answer, which has one
// [heartbeat or error, status] per heartbeat:
//   201 or 202 for a heartbeat            sent_at is set
//   any other status for a heartbeat      refused: never sent again
//   every heartbeat refused               tried again later (Hackatime fails a
//                                         whole request this way when its
//                                         database does)
//   401 or 403                            sending stops for the person until
//                                         they connect Hackatime again
//   400, 413 or 422                       the whole batch is refused
//   429, 5xx, anything else, no answer    tried again later, after 2 minutes,
//                                         doubling up to an hour (or Retry-After)
// Hackatime keeps one row per identical heartbeat, so a batch that it took
// in before the answer got lost counts once when it's sent again.
//
// Sent heartbeats are kept for a week (the editor shows today's time from
// them); others for 60 days, so a guest who never signs in leaves nothing.

import { HttpError, json, readJson } from './http.js';
import { auth, ipHash, requireSameOrigin, requireUser } from './auth.js';
import { db, rateLimit, sha256 } from './db.js';
import { apiKey, hackatimeName, projectStats } from './hackatime.js';

export const REPEAT_MS = 60_000;
export const WRITE_REPEAT_MS = 10_000;
/** An edit and a save this close together, at the same spot, look like an auto-typer to Telescreen. */
export const TWIN_MS = 6000;
export const BURST = 40;
export const BURST_WINDOW_MS = 10 * 60_000;
export const GUEST_MAX = 5000;
/** A heartbeat waits this long before it goes, as Hackatime's own plugins batch them. */
export const MIN_AGE_MS = 2 * 60_000;
const SEND_EVERY_MS = 2 * 60_000;
const BATCH = 100;
const BATCHES_PER_RUN = 10;
const SENDING_FOR_MS = 5 * 60_000;
const RETRY_BASE_MS = 2 * 60_000;
const RETRY_MAX_MS = 3600_000;
const KEEP_SENT_MS = 7 * 86400_000;
const KEEP_MS = 60 * 86400_000;
const DAY_MS = 86400_000;
/** Hackatime caps the time between two heartbeats at 2 minutes; so does today's total here. */
const GAP_MS = 120_000;
/** A user counts toward DAU for a day once they log at least 15 minutes of coding time. */
export const DAU_MIN_MS = 15 * 60_000;
const TIMEOUT_MS = 30_000;

export const dayOf = (ms) => new Date(ms).toISOString().slice(0, 10);

const VERSION = '1.0.0';
// Hackatime reads the editor from a WakaTime user agent: "wakatime/<cli>
// (<os>) <editor>/<version> <editor>-wakatime/<version>". It shows "Cupid".
export const USER_AGENT = `wakatime/unset (web) cupid/${VERSION} cupid-wakatime/${VERSION}`;
export const BULK_PATH = '/api/hackatime/v1/users/current/heartbeats.bulk';

const GUEST_TOKEN = /^[A-Za-z0-9_-]{32,64}$/;

/** The stored id of a guest token, or null when there's none. Throws on a malformed one. */
export function guestIdOf(token) {
  if (token === undefined || token === null || token === '') return null;
  if (typeof token !== 'string' || !GUEST_TOKEN.test(token)) throw new HttpError(400, 'That guest token isn’t valid.');
  return sha256(`guest|${token}`);
}

const text = (v, max, name, { required = false } = {}) => {
  if (v === undefined || v === null || v === '') {
    if (required) throw new HttpError(400, `The heartbeat needs a ${name}.`);
    return null;
  }
  if (typeof v !== 'string' || v.length > max || /[\u0000-\u001f]/.test(v)) throw new HttpError(400, `The heartbeat's ${name} isn't valid.`);
  return v;
};
const count = (v, name) => {
  if (v === undefined || v === null) return null;
  if (!Number.isInteger(v) || v < 0 || v > 10_000_000) throw new HttpError(400, `The heartbeat's ${name} isn't valid.`);
  return v;
};

/** The project name a heartbeat is kept and sent under (see hackatimeName). */
function projectOf(name) {
  const clean = hackatimeName(name);
  if (!clean) throw new HttpError(400, 'The heartbeat needs a project.');
  return clean;
}

/** A heartbeat from the editor, checked: {project, entity, category, language, isWrite, lineno, cursorpos, lines}. */
export function parseHeartbeat(h) {
  if (!h || typeof h !== 'object' || Array.isArray(h)) throw new HttpError(400, 'Send a heartbeat.');
  // The editor only sends coding time.
  const category = h.category ?? 'coding';
  if (category !== 'coding') throw new HttpError(400, "The heartbeat's category isn't valid.");
  return {
    project: projectOf(text(h.project, 200, 'project', { required: true })),
    entity: text(h.entity, 300, 'file', { required: true }),
    category,
    language: text(h.language, 40, 'language'),
    isWrite: h.isWrite === true,
    lineno: count(h.lineno, 'line'),
    cursorpos: count(h.cursorpos, 'cursor position'),
    lines: count(h.lines, 'line count'),
  };
}

/** Who a request's heartbeats belong to: {user, guestId}, either may be null. */
function who(ctx, body) {
  const a = auth(ctx);
  if (a?.via === 'web') requireSameOrigin(ctx);
  const user = a?.user?.status === 'active' ? a.user : null;
  if (a?.user && !user) throw new HttpError(403, 'This account is banned.');
  const guestId = guestIdOf(body.guest);
  if (!user && !guestId) {
    if (ctx.badToken) throw new HttpError(401, "You've been signed out of the site. Sign in again to carry on.", { code: 'signed-out' });
    throw new HttpError(400, 'Send a guest token, or sign in.');
  }
  return { user, guestId };
}

const ownerOf = ({ user, guestId }) => (user ? { col: 'user_id', id: user.id } : { col: 'guest_id', id: guestId });

async function noteDailyActivity(userId, at) {
  const day = dayOf(at);
  await db.run(
    `INSERT INTO daily_activity (day, user_id, ms, last_at)
     VALUES ($1, $2, 0, $3)
     ON CONFLICT (day, user_id) DO UPDATE SET
       ms = daily_activity.ms + CASE
         WHEN EXCLUDED.last_at > daily_activity.last_at
         THEN LEAST($4::bigint, EXCLUDED.last_at - daily_activity.last_at)
         ELSE 0
       END,
       last_at = GREATEST(daily_activity.last_at, EXCLUDED.last_at)`,
    day, userId, at, GAP_MS,
  );
}

/** Recomputes a user's gap-capped coding time for one UTC day from stored heartbeats and rolls it into daily_activity. */
async function syncDailyActivity(userId, day) {
  const start = Date.parse(`${day}T00:00:00Z`);
  if (!Number.isFinite(start)) return;
  const rows = await db.all(
    `SELECT at FROM heartbeats
     WHERE user_id = $1 AND at >= $2 AND at < $3 AND flag IS NULL AND NOT refused
     ORDER BY at`,
    userId, start, start + DAY_MS,
  );
  if (!rows.length) return;
  let ms = 0;
  for (let i = 1; i < rows.length; i++) ms += Math.min(GAP_MS, Math.max(0, rows[i].at - rows[i - 1].at));
  const lastAt = rows.at(-1).at;
  await db.run(
    `INSERT INTO daily_activity (day, user_id, ms, last_at)
     VALUES ($1, $2, $3, $4)
     ON CONFLICT (day, user_id) DO UPDATE SET
       ms = GREATEST(daily_activity.ms, EXCLUDED.ms),
       last_at = GREATEST(daily_activity.last_at, EXCLUDED.last_at)`,
    day, userId, ms, lastAt,
  );
}

/**
 * Daily active users (signed-in active accounts with at least DAU_MIN_MS
 * logged on a UTC day) for the last `daysCount` days, newest first.
 */
export async function dauStats(now = Date.now(), daysCount = 14) {
  const todayStart = Date.parse(`${dayOf(now)}T00:00:00Z`);
  const dayKeys = Array.from({ length: daysCount }, (_, i) => dayOf(todayStart - i * DAY_MS));
  const fromDay = dayKeys.at(-1);
  const toDay = dayKeys[0];
  const rows = await db.all(
    `SELECT d.day,
       COUNT(*) FILTER (WHERE d.ms >= $3)::int AS dau,
       COALESCE(SUM(d.ms), 0)::bigint AS total_ms
     FROM daily_activity d
     JOIN users u ON u.id = d.user_id
     WHERE d.day >= $1 AND d.day <= $2 AND u.status = 'active'
     GROUP BY d.day`,
    fromDay, toDay, DAU_MIN_MS,
  );
  const byDay = new Map(rows.map((r) => [r.day, r]));
  const days = dayKeys.map((day) => {
    const r = byDay.get(day);
    return {
      day,
      users: r ? r.dau : 0,
      hours: r ? Math.round((r.total_ms / 3600_000) * 10) / 10 : 0,
    };
  });
  const avg7d = Math.round((days.slice(0, 7).reduce((sum, d) => sum + d.users, 0) / Math.min(7, days.length)) * 10) / 10;
  return {
    minMinutes: Math.round(DAU_MIN_MS / 60_000),
    today: days[0]?.users ?? 0,
    yesterday: days[1]?.users ?? 0,
    avg7d,
    days,
  };
}

/** Moves a guest's heartbeats to an account. Returns how many moved. */
export async function claimGuest(guestId, userId) {
  if (!guestId) return 0;
  return db.tx(async () => {
    await db.run('SELECT pg_advisory_xact_lock(hashtext($1))', `heartbeats|user_id|${userId}`);
    const r = await db.run('UPDATE heartbeats SET user_id = $1, guest_id = NULL WHERE guest_id = $2 RETURNING at, flag, refused', userId, guestId);
    const days = [...new Set(r.rows.filter((x) => !x.flag && !x.refused).map((x) => dayOf(x.at)))];
    for (const day of days) await syncDailyActivity(userId, day);
    return r.rowCount;
  });
}

/** Where "today" starts for the editor (its local midnight), kept within the last two days. */
function sinceOf(value, now) {
  const since = Number(value);
  if (!Number.isFinite(since)) return now - DAY_MS;
  return Math.min(now, Math.max(now - 2 * DAY_MS, since));
}

function sumGaps(rows) {
  let ms = 0;
  for (let i = 1; i < rows.length; i++) ms += Math.min(GAP_MS, rows[i].at - rows[i - 1].at);
  return Math.round(ms / 1000);
}

/** The time in an owner's heartbeats since a moment, in seconds, as Hackatime counts it; only one project's, given its name. */
export async function secondsSince(owner, since, project = null) {
  const rows = project
    ? await db.all(`SELECT at FROM heartbeats WHERE ${owner.col} = $1 AND at >= $2 AND project = $3 AND flag IS NULL AND NOT refused ORDER BY at`, owner.id, since, project)
    : await db.all(`SELECT at FROM heartbeats WHERE ${owner.col} = $1 AND at >= $2 AND flag IS NULL AND NOT refused ORDER BY at`, owner.id, since);
  return sumGaps(rows);
}

/**
 * The time on some projects, up to a moment, in heartbeats that Hackatime
 * doesn't have yet, in seconds: they wait at least 2 minutes before they go
 * (longer when Hackatime is down). Added to Hackatime's total, it makes the
 * total at that moment.
 */
export async function waitingSeconds(userId, names, until) {
  const rows = await db.all(`SELECT at, sent_at FROM heartbeats
    WHERE user_id = $1 AND project = ANY($2::text[]) AND at <= $3 AND flag IS NULL AND NOT refused ORDER BY at`, userId, names, until);
  return Math.max(0, sumGaps(rows) - sumGaps(rows.filter((r) => r.sent_at !== null)));
}

/** How sending to Hackatime stands for an account, for the editor. */
function hackatimeState(config, user) {
  if (!config.hackatime) return 'off';
  if (!user.hackatime_id) return 'not-connected';
  if (user.hackatime_trust === 'red') return 'banned';
  if (user.hackatime_send_stopped) return 'stopped';
  return 'connected';
}

/**
 * devlogSince: when the project's last devlog was posted (0 for none). With
 * it, sinceDevlog is the time on the project since then, for the editor's
 * nudge (heartbeats are kept a week, so at most a week's).
 */
async function statusOf(config, owner, user, since, project = null, devlogSince = null) {
  const waiting = user
    ? (await db.get('SELECT COUNT(*)::int AS n FROM heartbeats WHERE user_id = $1 AND sent_at IS NULL AND flag IS NULL AND NOT refused', user.id)).n
    : (await db.get('SELECT COUNT(*)::int AS n FROM heartbeats WHERE guest_id = $1', owner.id)).n;
  const out = {
    seconds: await secondsSince(owner, since, project),
    waiting,
    signedIn: Boolean(user),
    hackatime: user ? hackatimeState(config, user) : null,
  };
  if (project && devlogSince != null && Number.isFinite(Number(devlogSince))) {
    out.sinceDevlog = await secondsSince(owner, Math.max(Date.now() - 7 * DAY_MS, Number(devlogSince)), project);
  }
  return out;
}

/**
 * POST /api/heartbeats {guest?, since?, heartbeat}: one heartbeat from the
 * editor (an editor token, a session, or a guest token). With both an
 * account and a guest token, the guest's heartbeats move to the account
 * first. Answers {stored, status}: status as /api/heartbeats/status.
 */
export async function record(ctx) {
  const body = await readJson(ctx.request);
  const owners = who(ctx, body);
  const hb = parseHeartbeat(body.heartbeat);
  const owner = ownerOf(owners);
  await rateLimit(`heartbeats:ip:${ipHash(ctx)}`, 1200, 'sent coding time');
  await rateLimit(`heartbeats:${owner.col}:${owner.id}`, 600, 'sent coding time');
  if (owners.user && owners.guestId) await claimGuest(owners.guestId, owners.user.id);

  const now = Date.now();
  let stored = false;
  await db.tx(async () => {
    // One heartbeat at a time per owner, so the checks see each other's rows.
    await db.run('SELECT pg_advisory_xact_lock(hashtext($1))', `heartbeats|${owner.col}|${owner.id}`);
    const last = await db.get(`SELECT at FROM heartbeats WHERE ${owner.col} = $1 AND project = $2 AND entity = $3 AND is_write = $4 ORDER BY at DESC LIMIT 1`,
      owner.id, hb.project, hb.entity, hb.isWrite);
    if (last && now - last.at < (hb.isWrite ? WRITE_REPEAT_MS : REPEAT_MS)) return;
    // Telescreen flags an edit and a save of the same file at the same spot
    // within 5 seconds ("write twins", an auto-typer's signature), and
    // autosave makes them: a key, then the save a second later. The first
    // heartbeat already counts that time, so the twin isn't kept.
    const prev = await db.get(`SELECT at, entity, is_write, lineno, cursorpos FROM heartbeats
                               WHERE ${owner.col} = $1 AND flag IS NULL AND NOT refused ORDER BY at DESC, id DESC LIMIT 1`, owner.id);
    if (prev && now - prev.at < TWIN_MS && prev.entity === hb.entity && prev.is_write !== hb.isWrite
      && (prev.lineno ?? null) === hb.lineno && (prev.cursorpos ?? null) === hb.cursorpos) return;
    if (!owners.user) {
      const n = (await db.get('SELECT COUNT(*)::int AS n FROM heartbeats WHERE guest_id = $1', owner.id)).n;
      if (n >= GUEST_MAX) return;
    }
    const recent = (await db.get(`SELECT COUNT(*)::int AS n FROM heartbeats WHERE ${owner.col} = $1 AND at > $2`, owner.id, now - BURST_WINDOW_MS)).n;
    const flag = recent >= BURST ? 'burst' : null;
    await db.run(`INSERT INTO heartbeats (user_id, guest_id, at, project, entity, category, language, is_write, lineno, cursorpos, lines, flag)
                  VALUES ($1, $2, $3, $4, $5, $6, $7, $8, $9, $10, $11, $12)`,
    owners.user?.id ?? null, owners.user ? null : owners.guestId, now, hb.project, hb.entity, hb.category, hb.language, hb.isWrite,
    hb.lineno, hb.cursorpos, hb.lines, flag);
    if (owners.user && !flag) await noteDailyActivity(owners.user.id, now);
    stored = true;
  });
  return json({ stored, status: await statusOf(ctx.config, owner, owners.user, sinceOf(body.since, now), hb.project, body.devlogSince) });
}

/**
 * POST /api/heartbeats/status {guest?, since?, project?}: today's time (since
 * the editor's midnight; only that project's, given its name) {seconds, waiting (not sent yet), signedIn, hackatime:
 * 'connected' | 'not-connected' | 'stopped' | 'banned' | 'off' | null}.
 */
export async function status(ctx) {
  const body = await readJson(ctx.request);
  const owners = who(ctx, body);
  await rateLimit(`heartbeats-status:ip:${ipHash(ctx)}`, 600, 'checked your coding time');
  if (owners.user && owners.guestId) await claimGuest(owners.guestId, owners.user.id);
  return json(await statusOf(ctx.config, ownerOf(owners), owners.user, sinceOf(body.since, Date.now()), hackatimeName(text(body.project, 200, 'project')), body.devlogSince));
}

/** POST /api/heartbeats/claim {guest} (signed in): the guest's heartbeats become the account's. {moved} */
export async function claim(ctx) {
  const body = await readJson(ctx.request);
  const user = requireUser(ctx, { editor: true });
  const guestId = guestIdOf(body.guest);
  if (!guestId) throw new HttpError(400, 'Send the guest token.');
  return json({ moved: await claimGuest(guestId, user.id) });
}

/**
 * POST /api/heartbeats/projects {guest?, projects: [name, ...]}: total
 * tracked seconds per project name, combining the site's kept heartbeats
 * with Hackatime stats when connected. Answers {projects: {name: seconds}}.
 */
export async function projects(ctx) {
  const body = await readJson(ctx.request);
  const owners = who(ctx, body);
  await rateLimit(`heartbeats-projects:ip:${ipHash(ctx)}`, 300, 'checked your coding time');
  if (owners.user && owners.guestId) await claimGuest(owners.guestId, owners.user.id);
  if (!Array.isArray(body.projects)) throw new HttpError(400, 'Send a list of project names.');
  // Asked by the editor's names, kept and sent under hackatimeName's.
  const asked = new Map();
  for (const raw of body.projects.slice(0, 50)) {
    const name = text(raw, 200, 'project');
    const clean = hackatimeName(name);
    if (clean && !asked.has(name)) asked.set(name, clean);
  }
  const names = [...new Set(asked.values())];
  if (!names.length) return json({ projects: {} });

  const owner = ownerOf(owners);
  const rows = await db.all(
    `SELECT project, at, sent_at FROM heartbeats
     WHERE ${owner.col} = $1 AND project = ANY($2::text[]) AND flag IS NULL AND NOT refused
     ORDER BY project, at`,
    owner.id, names,
  );
  const byProject = new Map();
  for (const row of rows) {
    let list = byProject.get(row.project);
    if (!list) {
      list = [];
      byProject.set(row.project, list);
    }
    list.push(row);
  }

  let remote = null;
  if (owners.user && ctx.config.hackatime && owners.user.hackatime_id && owners.user.hackatime_trust !== 'red') {
    try {
      remote = (await projectStats(ctx.config, owners.user, names)).projects;
    } catch {
      // Fall back to the heartbeats the site has kept.
    }
  }

  const totals = {};
  for (const name of names) {
    const list = byProject.get(name) || [];
    const localTotal = sumGaps(list);
    const localSent = sumGaps(list.filter((r) => r.sent_at !== null));
    const localPending = Math.max(0, localTotal - localSent);
    const htSeconds = remote ? (remote[name] || 0) : 0;
    totals[name] = Math.max(localTotal, htSeconds + localPending);
  }
  return json({ projects: Object.fromEntries([...asked].map(([name, clean]) => [name, totals[clean]])) });
}

// ---------------------------------------------------------------------------
// Sending to Hackatime

/** One WakaTime heartbeat. No machine name: every heartbeat leaves from this server. */
export function wakatimeHeartbeat(row) {
  const h = {
    entity: row.entity,
    type: 'file',
    category: row.category,
    time: row.at / 1000,
    project: row.project,
    is_write: row.is_write,
    user_agent: USER_AGENT,
  };
  if (row.language) h.language = row.language;
  if (row.lineno !== null && row.lineno !== undefined) h.lineno = row.lineno;
  if (row.cursorpos !== null && row.cursorpos !== undefined) h.cursorpos = row.cursorpos;
  if (row.lines !== null && row.lines !== undefined) h.lines = row.lines;
  return h;
}

/** Hackatime's answer to a bulk request: one status per heartbeat, or null when it can't be read. */
export function answerStatuses(body, n) {
  const responses = body && typeof body === 'object' ? body.responses : null;
  if (!Array.isArray(responses) || responses.length !== n) return null;
  const out = [];
  for (const pair of responses) {
    const status = Array.isArray(pair) ? Number(pair[1]) : NaN;
    if (!Number.isInteger(status)) return null;
    out.push(status);
  }
  return out;
}

const accepted = (status) => status === 200 || status === 201 || status === 202;

async function retryLater(userId, retryAfterSeconds = null) {
  const row = await db.get('UPDATE users SET hackatime_send_failures = hackatime_send_failures + 1 WHERE id = $1 RETURNING hackatime_send_failures AS n', userId);
  const backoff = Math.min(RETRY_MAX_MS, RETRY_BASE_MS * 2 ** Math.max(0, (row?.n || 1) - 1));
  const wait = retryAfterSeconds > 0 ? Math.min(RETRY_MAX_MS, retryAfterSeconds * 1000) : backoff;
  await db.run('UPDATE users SET hackatime_send_after = $1 WHERE id = $2', Date.now() + wait, userId);
}

const release = (ids) => db.run('UPDATE heartbeats SET sending_until = NULL WHERE id = ANY($1::bigint[])', ids);

/**
 * Sends one person's waiting heartbeats, up to BATCHES_PER_RUN requests.
 * Returns {sent, refused, requests, stopped, retrying}.
 */
export async function sendFor(config, userId, { fetchFn = fetch } = {}) {
  const out = { sent: 0, refused: 0, requests: 0, stopped: false, retrying: false };
  const user = await db.get('SELECT * FROM users WHERE id = $1', userId);
  if (!user || hackatimeState(config, user) !== 'connected' || user.status !== 'active') return out;
  let key;
  try {
    key = await apiKey(config, user);
  } catch (e) {
    // Not connected any more, banned (both noted by apiKey), or Hackatime is down.
    if (e instanceof HttpError && e.extra?.code === 'hackatime-down') {
      await retryLater(userId);
      out.retrying = true;
    }
    return out;
  }

  for (let i = 0; i < BATCHES_PER_RUN; i++) {
    const now = Date.now();
    const rows = (await db.all(`UPDATE heartbeats SET sending_until = $1 WHERE id IN (
        SELECT id FROM heartbeats
        WHERE user_id = $2 AND sent_at IS NULL AND flag IS NULL AND NOT refused AND at <= $3
          AND (sending_until IS NULL OR sending_until < $4)
        ORDER BY at, id LIMIT ${BATCH} FOR UPDATE SKIP LOCKED)
      RETURNING *`, now + SENDING_FOR_MS, userId, now - MIN_AGE_MS, now)).sort((a, b) => a.at - b.at || a.id - b.id);
    if (!rows.length) break;
    const ids = rows.map((r) => r.id);
    out.requests++;

    let res;
    let data = null;
    try {
      res = await fetchFn(`${config.hackatime.url}${BULK_PATH}`, {
        method: 'POST',
        headers: { Authorization: `Bearer ${key}`, 'Content-Type': 'application/json', Accept: 'application/json', 'User-Agent': USER_AGENT },
        body: JSON.stringify(rows.map(wakatimeHeartbeat)),
        signal: AbortSignal.timeout(TIMEOUT_MS),
      });
      data = await res.json().catch(() => null);
    } catch (e) {
      console.error('Hackatime: sending heartbeats failed:', e.name === 'TimeoutError' ? 'timed out' : e.message);
      await release(ids);
      await retryLater(userId);
      out.retrying = true;
      break;
    }

    if (res.status === 401 || res.status === 403) {
      await release(ids);
      await db.run('UPDATE users SET hackatime_send_stopped = $1 WHERE id = $2', `refused-${res.status}`, userId);
      console.error(`Hackatime: refused user ${userId}'s heartbeats (${res.status}); sending stops until they connect again`);
      out.stopped = true;
      break;
    }
    if (res.status === 400 || res.status === 413 || res.status === 422) {
      await db.run('UPDATE heartbeats SET refused = TRUE, sending_until = NULL WHERE id = ANY($1::bigint[])', ids);
      console.error(`Hackatime: refused a batch of user ${userId}'s heartbeats (${res.status})`);
      out.refused += ids.length;
      continue;
    }
    const statuses = accepted(res.status) ? answerStatuses(data, rows.length) : null;
    if (!statuses || !statuses.some(accepted)) {
      await release(ids);
      await retryLater(userId, Number(res.headers.get('retry-after')) || null);
      if (res.status !== 429) console.error(`Hackatime: heartbeats answered ${res.status}${statuses ? ', every one refused' : ''}; trying again later`);
      out.retrying = true;
      break;
    }
    const sentIds = ids.filter((_, j) => accepted(statuses[j]));
    const refusedIds = ids.filter((_, j) => !accepted(statuses[j]));
    const at = Date.now();
    await db.tx(async () => {
      await db.run('UPDATE heartbeats SET sent_at = $1, sending_until = NULL WHERE id = ANY($2::bigint[])', at, sentIds);
      if (refusedIds.length) await db.run('UPDATE heartbeats SET refused = TRUE, sending_until = NULL WHERE id = ANY($1::bigint[])', refusedIds);
      await db.run('UPDATE users SET hackatime_send_failures = 0, hackatime_send_after = NULL WHERE id = $1', userId);
    });
    out.sent += sentIds.length;
    out.refused += refusedIds.length;
    if (rows.length < BATCH) break;
  }
  return out;
}

let lastPurge = 0;

/** Drops heartbeats nobody needs any more (see the top). */
export async function purgeHeartbeats(now = Date.now()) {
  await db.run(`DELETE FROM heartbeats WHERE at < $1 OR (at < $2 AND (sent_at IS NOT NULL OR refused OR flag IS NOT NULL))`,
    now - KEEP_MS, now - KEEP_SENT_MS);
}

/** One run of the sender: everyone with heartbeats to send. */
export async function sendOnce(config, opts = {}) {
  if (!config.hackatime) return { people: 0, sent: 0 };
  const now = Date.now();
  if (now - lastPurge > 3600_000) {
    lastPurge = now;
    await purgeHeartbeats(now);
  }
  const people = await db.all(`SELECT DISTINCT h.user_id AS id FROM heartbeats h JOIN users u ON u.id = h.user_id
    WHERE h.user_id IS NOT NULL AND h.sent_at IS NULL AND h.flag IS NULL AND NOT h.refused AND h.at <= $1
      AND (h.sending_until IS NULL OR h.sending_until < $2)
      AND u.status = 'active' AND u.hackatime_id IS NOT NULL AND u.hackatime_send_stopped IS NULL
      AND COALESCE(u.hackatime_trust, '') <> 'red' AND COALESCE(u.hackatime_send_after, 0) <= $2
    LIMIT 200`, now - MIN_AGE_MS, now);
  let sent = 0;
  let next = 0;
  // A few people at a time: Hackatime is one server for everyone.
  await Promise.all(Array.from({ length: Math.min(4, people.length) }, async () => {
    while (next < people.length) {
      const { id } = people[next++];
      try {
        sent += (await sendFor(config, id, opts)).sent;
      } catch (e) {
        console.error(`Hackatime: sending user ${id}'s heartbeats failed:`, e.message);
      }
    }
  }));
  return { people: people.length, sent };
}

let timer = null;
let running = false;

export function startHeartbeatWorker(config) {
  if (!config.hackatime || !config.hackatimeSend || timer) return;
  timer = setInterval(async () => {
    if (running) return;
    running = true;
    try {
      await sendOnce(config);
    } catch (e) {
      console.error('Hackatime sender:', e.message);
    } finally {
      running = false;
    }
  }, SEND_EVERY_MS);
  timer.unref?.();
}

export function stopHeartbeatWorker() {
  clearInterval(timer);
  timer = null;
}
