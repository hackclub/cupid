// Approved ships go to the program's Airtable, the "YSWS Project
// Submission" table that feeds Hack Club's unified YSWS database. On when
// AIRTABLE_TOKEN and AIRTABLE_BASE_ID are set; approvals queue up in
// sync_queue either way, so turning it on later sends what waited.
//
// One record per game: the first approved ship creates it (and its id is
// kept on the game); later approved ships update its hours and the
// justification's audit trail. Field names follow the YSWS template
// (AIRTABLE_FIELDS=program, the default: "Optional - Override Hours
// Spent", …) or the unified database itself (AIRTABLE_FIELDS=unified:
// "Override Hours Spent", plus the "YSWS" link to AIRTABLE_YSWS_RECORD_ID),
// as hackclub/bonfire's docs/UNIFIED_DB_SPEC.md describes.
//
// Name, email, birthday and address come live from Hack Club Auth when the
// record is made, and go nowhere else. Failures retry with backoff
// (AIRTABLE_RETRY_BASE_MS, ×4 each time, 8 tries) and are logged by queue
// id and reason only, never with personal data.
//
// More than one pod can run the worker: a job is leased (locked_until) by
// an UPDATE that picks it with FOR UPDATE SKIP LOCKED, so two workers never
// take the same one, and a game's later job waits while an earlier one of
// the same game is still waiting (its record must exist first). A lease that
// runs out (the pod died mid-send) lets another worker take the job again.

import { db } from './db.js';
import { fetchIdentity } from './hackclub.js';
import { cappedSeconds } from './hours.js';

const MAX_ATTEMPTS = 8;
const TICK_MS = 2000;
const LEASE_MS = 5 * 60_000;
let timer = null;
let running = false;

/** Hours as Airtable wants them: one decimal, and whole numbers as integers (it refuses 0.0). */
export function airtableHours(seconds) {
  const h = Math.round(((seconds || 0) / 3600) * 10) / 10;
  return Number.isInteger(h) ? Math.trunc(h) : h;
}

const stamp = (t) => `${new Date(t).toISOString().replace('T', ' ').slice(0, 19)} UTC`;

/** The GitHub username in a repository link, or null. */
export function githubUser(url) {
  try {
    const u = new URL(url);
    if (!/(^|\.)github\.com$/i.test(u.hostname)) return null;
    return u.pathname.split('/').filter(Boolean)[0] || null;
  } catch {
    return null;
  }
}

function parse(text) {
  try {
    return JSON.parse(text || '{}') || {};
  } catch {
    return {};
  }
}

/** An ISO day (2026-07-20) the American way (7/20/2026), as the YSWS record has dates. */
const usDay = (day) => {
  const [y, m, d] = String(day || '').split('-').map(Number);
  return y && m && d ? `${m}/${d}/${y}` : '?';
};

/**
 * The caps that a ship's hours had, in words. Ships from before only coding
 * counted (when art and sound could be up to 30% of the total) keep the
 * rule that they were approved under: their kept cap tells which.
 */
function capsRule(s) {
  const c = parse(s.categories);
  const codingOnly = !('coding' in c) || s.capped_seconds == null
    || Math.abs(s.capped_seconds - cappedSeconds(s.new_seconds, c)) <= 1;
  return codingOnly
    ? { short: 'designing time not counted, AI coding counted at a third', long: 'Only coding counts: designing time (art and sound) is left out, and AI coding counts at a third' }
    : { short: 'art and sound at most 30% of the total, AI coding counted at a third', long: 'With art at most 30% of the total and AI coding counted at a third' };
}

/** Why the approved hours are below what was tracked or allowed, or "None". */
function deflationOf(s) {
  const tracked = s.new_seconds;
  const capped = s.capped_seconds ?? tracked;
  const approved = s.approved_seconds;
  const t = airtableHours(tracked);
  const c = airtableHours(capped);
  const a = airtableHours(approved);
  if (a > c) return `Approved ${a} hours, more than the ${c} hours that the caps allow: ${s.justification || 'no reason given.'}`;
  if (a >= t) return 'None: the approved hours are the hours that Hackatime tracked.';
  const parts = [`Deflated to ${a} hours from ${t} hours tracked.`];
  if (c < t) parts.push(`The caps allow ${c} hours (${capsRule(s).short}).`);
  if (s.justification) parts.push(`Reviewer: ${s.justification}`);
  return parts.join(' ');
}

/**
 * The evidence for a game's record ("Optional - Override Hours Spent
 * Justification"), newest ship first, up to and including uptoShipId. Only
 * reviewers and the YSWS database see it, never the maker. For each
 * approved ship: the hours and who approved them (bonfire's format), the
 * Hackatime projects with their dates, the maker's Hackatime user ID, the
 * time by category and the caps, the specific technical features, the
 * deflation justification, for a re-ship what it updates, and any
 * additional justification with the game's page and number of devlogs.
 */
export async function justificationFor(gameId, uptoShipId, origin = '') {
  const approved = await db.all(`SELECT s.*, (SELECT COUNT(*) FROM devlogs d WHERE d.game_id = s.game_id AND d.created_at <= s.created_at) AS devlog_count
    FROM ships s WHERE s.game_id = $1 AND s.status = 'approved' AND s.id <= $2 ORDER BY s.reviewed_at ASC, s.id ASC`, gameId, uptoShipId);
  let total = 0;
  const entries = approved.map((s, i) => {
    const before = total;
    total += s.approved_seconds;
    const h = airtableHours(s.approved_seconds);
    const ranges = parse(s.ranges);
    const projects = Object.keys(ranges).length
      ? Object.entries(ranges).map(([n, r]) => `${n} ${usDay(r.from)}-${usDay(r.to)}`).join(', ')
      : Object.keys(parse(s.breakdown)).join(', ') || 'none linked';
    const c = parse(s.categories);
    const lines = [
      approved.length === 1
        ? `${h} hours approved on ${stamp(s.reviewed_at)} by ${s.reviewer_name}.`
        : `${h} new hours approved on ${stamp(s.reviewed_at)} by ${s.reviewer_name}, for a total of ${airtableHours(total)} hours.`,
      `Hackatime projects: ${projects}.`,
      `Hackatime user ID: ${s.hackatime_user || 'unknown'}.`,
      'coding' in c
        ? `Hackatime tracked ${airtableHours(s.new_seconds)} hours of new time for this ship: ${airtableHours(c.coding)} coding, ${airtableHours(c.designing)} designing (art and sound), ${airtableHours(c.ai)} AI coding. ${capsRule(s).long}, so the caps allow ${airtableHours(s.capped_seconds ?? s.new_seconds)} hours.`
        : `Hackatime tracked ${airtableHours(s.new_seconds)} hours of new time for this ship.`,
      `Specific technical features: ${s.features || 'not recorded.'}`,
      `Deflation justification: ${deflationOf(s)}`,
    ];
    if (i > 0) {
      lines.push(`This updates a project that was submitted to this program before, with ${airtableHours(before)} hours approved then. What the update consists of, from the maker: ${s.note || 'no note.'}`);
    }
    lines.push(`Additional justification: ${s.additional || 'none.'} Game page: ${origin}/play/${gameId}. Devlogs: ${s.devlog_count}.`);
    return lines.join('\n');
  }).reverse();
  const head = approved.length > 1 ? `${airtableHours(total)}h total tracked via Hackatime. ${approved.length} updates submitted.\n---\n` : '';
  return { text: head + entries.join('\n---\n'), totalSeconds: total };
}

/** The fields for a ship's record. identity: from Hack Club Auth (hackclub.js). */
export async function recordFields(config, { ship, game, identity, create }) {
  const unified = config.airtable?.fields === 'unified';
  const hoursField = unified ? 'Override Hours Spent' : 'Optional - Override Hours Spent';
  const justField = unified ? 'Override Hours Spent Justification' : 'Optional - Override Hours Spent Justification';
  const { text, totalSeconds } = await justificationFor(game.id, ship.id, config.publicOrigin);
  const fields = { [hoursField]: airtableHours(totalSeconds), [justField]: text };
  if (!create) return fields;

  const origin = config.publicOrigin;
  // The public repository (required to ship). The site's source page isn't a Code URL.
  const codeUrl = ship.repo_url || game.github_url || null;
  const a = identity?.address || {};
  const survey = JSON.parse(ship.survey || '{}');
  Object.assign(fields, {
    'Code URL': codeUrl,
    'Playable URL': `${origin}/play/${game.id}`,
    Description: `${game.title}\n\n${game.description || ''}`.trim(),
    'First Name': identity?.firstName,
    'Last Name': identity?.lastName,
    Email: identity?.email,
    'GitHub Username': codeUrl ? githubUser(codeUrl) : null,
    Birthday: identity?.birthday,
    'Address (Line 1)': a.line1,
    'Address (Line 2)': a.line2,
    City: a.city,
    'State / Province': a.state,
    'ZIP / Postal Code': a.postalCode,
    Country: a.country,
  });
  if (game.has_thumbnail) fields.Screenshot = [{ url: `${origin}/api/games/${game.id}/thumbnail.png?v=${game.version}`, filename: `${game.id}.png` }];
  if (unified) {
    if (config.airtable?.yswsRecordId) fields.YSWS = [config.airtable.yswsRecordId];
  } else {
    if (survey.heard) fields['How did you hear about this?'] = survey.heard;
    if (survey.doingWell) fields['What are we doing well?'] = survey.doingWell;
    if (survey.improve) fields['How can we improve?'] = survey.improve;
  }
  // Airtable wants missing values left out, not null.
  for (const [k, v] of Object.entries(fields)) if (v === null || v === undefined || v === '') delete fields[k];
  return fields;
}

async function airtableRequest(config, method, path, body) {
  const at = config.airtable;
  const res = await fetch(`${at.url}/v0/${encodeURIComponent(at.baseId)}/${encodeURIComponent(at.table)}${path}`, {
    method,
    headers: { Authorization: `Bearer ${at.token}`, 'Content-Type': 'application/json' },
    body: JSON.stringify(body),
    signal: AbortSignal.timeout(15_000),
  });
  const data = await res.json().catch(() => null);
  if (!res.ok) {
    const err = new Error(`Airtable returned error ${res.status}${data?.error?.type ? ` (${String(data.error.type).slice(0, 60)})` : ''}`);
    err.status = res.status;
    throw err;
  }
  return data;
}

/** Sends one queued ship. Returns the record id. */
async function sendJob(config, job) {
  const ship = await db.get('SELECT * FROM ships WHERE id = $1', job.ship_id);
  if (!ship || ship.status !== 'approved') throw Object.assign(new Error('the ship is no longer approved'), { final: true });
  const game = await db.get('SELECT * FROM games WHERE id = $1', ship.game_id);
  if (!game) throw Object.assign(new Error('the game was deleted'), { final: true });
  if (game.airtable_record_id) {
    await airtableRequest(config, 'PATCH', `/${encodeURIComponent(game.airtable_record_id)}`, { fields: await recordFields(config, { ship, game, create: false }) });
    return game.airtable_record_id;
  }
  const user = await db.get('SELECT * FROM users WHERE id = $1', ship.user_id);
  if (!user) throw Object.assign(new Error('the account was deleted'), { final: true });
  const identity = await fetchIdentity(config, user);
  const data = await airtableRequest(config, 'POST', '', { records: [{ fields: await recordFields(config, { ship, game, identity, create: true }) }] });
  const id = data?.records?.[0]?.id;
  if (typeof id !== 'string') throw new Error('Airtable didn’t return a record id');
  await db.run('UPDATE games SET airtable_record_id = $1 WHERE id = $2', id, game.id);
  return id;
}

/**
 * Leases the oldest job that's due, or returns null: a waiting job whose
 * lease (if any) ran out, with no earlier waiting job of the same game,
 * that no other worker is taking at this moment (SKIP LOCKED).
 */
async function leaseJob() {
  const now = Date.now();
  return db.get(`UPDATE sync_queue SET locked_until = $2 WHERE id = (
      SELECT q.id FROM sync_queue q JOIN ships s ON s.id = q.ship_id
      WHERE q.status = 'waiting' AND q.next_at <= $1 AND (q.locked_until IS NULL OR q.locked_until < $1)
        AND NOT EXISTS (SELECT 1 FROM sync_queue e JOIN ships es ON es.id = e.ship_id
          WHERE es.game_id = s.game_id AND e.id < q.id AND e.status = 'waiting')
      ORDER BY q.id LIMIT 1
      FOR UPDATE OF q SKIP LOCKED)
    RETURNING *`, now, now + LEASE_MS);
}

/** Sends due jobs, one at a time, oldest first (a game's update waits for its record). Safe to run on several pods at once. */
export async function syncDue(config, limit = 20) {
  let done = 0;
  for (let i = 0; i < limit; i++) {
    const job = await leaseJob();
    if (!job) break;
    try {
      const recordId = await sendJob(config, job);
      await db.run(`UPDATE sync_queue SET status = 'done', record_id = $1, last_error = NULL, attempts = attempts + 1, locked_until = NULL, updated_at = $2
        WHERE id = $3 AND locked_until = $4`, recordId, Date.now(), job.id, job.locked_until);
      done++;
    } catch (e) {
      const attempts = job.attempts + 1;
      const final = e.final || attempts >= MAX_ATTEMPTS || (e.status >= 400 && e.status < 500 && e.status !== 429 && e.status !== 408 && !e.extra?.code);
      const reason = String(e.message || e).slice(0, 200);
      await db.run(`UPDATE sync_queue SET status = $1, attempts = $2, last_error = $3, next_at = $4, locked_until = NULL, updated_at = $5
        WHERE id = $6 AND locked_until = $7`,
      final ? 'failed' : 'waiting', attempts, reason, Date.now() + config.airtable.retryBaseMs * 4 ** (attempts - 1), Date.now(), job.id, job.locked_until);
      console.error(`Airtable sync #${job.id}: ${reason}${final ? ' (gave up)' : ''}`);
    }
  }
  return done;
}

/** Runs the jobs that are due (once at a time in this process). */
export async function runSyncOnce(config) {
  if (!config.airtable || running) return 0;
  running = true;
  try {
    return await syncDue(config);
  } finally {
    running = false;
  }
}

export function startSyncWorker(config) {
  if (!config.airtable || timer) return;
  timer = setInterval(() => { runSyncOnce(config).catch((e) => console.error('Airtable sync:', e.message)); }, TICK_MS);
  timer.unref?.();
}

export function stopSyncWorker() {
  clearInterval(timer);
  timer = null;
}

/** A ship's sync state, for reviewers and admins. */
export async function syncStatusOf(shipId) {
  const row = await db.get('SELECT status, attempts, last_error, record_id, updated_at FROM sync_queue WHERE ship_id = $1', shipId);
  return row ? { status: row.status, attempts: row.attempts, error: row.last_error, recordId: row.record_id, updatedAt: row.updated_at } : null;
}
