// Approved ships go to Cupid's own Airtable ("YSWS - Cupid", its "YSWS
// Project Submission" table), and only there: Cupid never writes to the
// unified YSWS database (it only reads it, to look for duplicates). On when
// AIRTABLE_TOKEN and AIRTABLE_BASE_ID are set; approvals queue up in
// sync_queue either way, so turning it on later sends what waited.
//
// One record per approved ship, an update too, as Save Point, tty, Survive
// and Battletown make them: each claims only its own hours (a ship counts
// the time since the game's last approved ship), and an update says which
// earlier records it follows in its duplicate justification, which the
// unified database's automation asks for when a Code URL is there already.
// The record's id is kept on the ship's queue job (sync_queue.record_id), so
// sending it again updates it. Field names follow the YSWS template
// ("Optional - Override Hours Spent", "Justification - …").
//
// Name, email, birthday and address come live from Hack Club Auth when the
// record is made, and go nowhere else. Failures retry with backoff
// (AIRTABLE_RETRY_BASE_MS, ×4 each time, 8 tries) and are logged by queue
// id and reason only, never with personal data.
//
// More than one pod can run the worker: a job is leased (locked_until) by
// an UPDATE that picks it with FOR UPDATE SKIP LOCKED, so two workers never
// take the same one, and a game's later job waits while an earlier one of
// the same game is still waiting, so its records go in in order. A lease that
// runs out (the pod died mid-send) lets another worker take the job again.

import { db } from './db.js';
import { fetchIdentity, hasFullAddress } from './hackclub.js';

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
 * Why a ship's approved hours are fewer than Hackatime tracked
 * ("Deflated from 13 hours to 7 hours. Reason"), or null when they aren't.
 */
function deflationOf(s) {
  const t = airtableHours(s.new_seconds);
  const a = airtableHours(s.approved_seconds);
  if (a >= t) return null;
  return [`Deflated from ${t} hours to ${a} hours.`, s.justification].filter(Boolean).join(' ');
}

/** Why a ship's approved hours are more than Hackatime tracked, or null. */
function raisedOf(s) {
  const t = airtableHours(s.new_seconds);
  const a = airtableHours(s.approved_seconds);
  return a > t ? `Approved ${a} hours, more than the ${t} hours that Hackatime tracked: ${s.justification || 'no reason given.'}` : null;
}

/**
 * A ship's justification, in the YSWS template's separate "Justification -
 * …" fields, as Ari sends a review's (hackatime_projects, hackatime_user_id,
 * technical_features, deflation_reason) and as other Hack Club YSWS programs
 * fill them in (Survive's app/services/airtable/submission.rb, tty's
 * server/unified.mjs). Airtable's "Automation - Unified Justification"
 * formula joins them for the YSWS database. Only reviewers and the YSWS
 * database see them, never the maker.
 *
 * Each Hackatime project with its dates, the maker's Hackatime user ID, the
 * specific technical features, the deflation justification (only when fewer
 * hours were approved than Hackatime tracked, in tty's words), and as the
 * additional justification the hours and who approved them, for an update
 * tty's update statement, the reviewer's justification notes, and the game's
 * page and number of devlogs. For an update, the duplicate justification
 * names the earlier approved ships of the game and says that this record
 * claims only the hours since then (Save Point's app/models/airtable_fields.rb).
 * Empty fields are null.
 */
export async function justificationFor(shipId, origin = '') {
  const s = await db.get(`SELECT s.*, (SELECT COUNT(*) FROM devlogs d WHERE d.game_id = s.game_id AND d.created_at <= s.created_at) AS devlog_count
    FROM ships s WHERE s.id = $1`, shipId);
  const earlier = await db.all(`SELECT id, approved_seconds, reviewed_at FROM ships WHERE game_id = $1 AND status = 'approved' AND id < $2
    ORDER BY id`, s.game_id, s.id);
  const ranges = parse(s.ranges);
  const names = Object.keys(ranges).length ? Object.keys(ranges) : Object.keys(parse(s.breakdown));
  const range = (r) => (r?.from || r?.to ? ` ${usDay(r.from)}-${usDay(r.to)}` : '');
  const h = airtableHours(s.approved_seconds);
  const before = earlier.reduce((sum, e) => sum + e.approved_seconds, 0);
  const additional = [
    `${h} hours approved on ${stamp(s.reviewed_at)} by ${s.reviewer_name}. Hackatime tracked ${airtableHours(s.new_seconds)} hours of new time for this ship.`,
  ];
  if (earlier.length) {
    additional.unshift(`This is an update to a project previously submitted to the same program. It was previously approved for ${airtableHours(before)} hours. The submitter has since: ${s.note || 'no note.'} Approving ${h} hours for the update only, tracked after the previous approval.`);
  }
  const raised = raisedOf(s);
  if (raised) additional.push(raised);
  if (s.audit_note) additional.push(`Justification notes: ${s.audit_note}`);
  additional.push(`Game page: ${origin}/play/${s.game_id}. Devlogs: ${s.devlog_count}.`);
  // Save Point's duplicate(): the earlier ships, and what this record claims.
  const duplicate = [s.dup_justification];
  if (earlier.length) {
    const days = Object.values(ranges);
    const from = days.map((r) => r.from).filter(Boolean).sort()[0];
    const to = days.map((r) => r.to).filter(Boolean).sort().at(-1) || new Date(s.created_at).toISOString().slice(0, 10);
    duplicate.push(`This updates ${earlier.length === 1 ? 'an earlier Cupid ship' : `${earlier.length} earlier Cupid ships`} of this game `
      + `(${earlier.map((e) => `${usDay(new Date(e.reviewed_at).toISOString().slice(0, 10))}, ${airtableHours(e.approved_seconds)} hours`).join('; ')}).`);
    duplicate.push(`This record claims only the ${h} hours since then${from ? `, ${usDay(from)}-${usDay(to)}` : ''}.`);
  }
  return {
    seconds: s.approved_seconds,
    fields: {
      'Justification - Hackatime Project Name(s) + Date Range(s)': names.map((n) => n + range(ranges[n])).join(', ') || null,
      'Justification - Submitter Hackatime ID': s.hackatime_user ? String(s.hackatime_user) : null,
      'Justification - Specific Technical Features': s.features || null,
      'Justification - Deflation Justification': deflationOf(s),
      'Justification - Additional Justification': additional.join('\n\n'),
      'Optional - Override Duplicate Justification': duplicate.filter(Boolean).join(' ') || null,
    },
  };
}

/** The fields for a ship's record. identity: from Hack Club Auth (hackclub.js). */
export async function recordFields(config, { ship, game, identity, create }) {
  const { fields: justification, seconds } = await justificationFor(ship.id, config.publicOrigin);
  const fields = {
    // Only this ship's hours: the time since the game's last approved ship.
    'Optional - Override Hours Spent': airtableHours(seconds),
    // Left empty, as the template intends (Survive's submission.rb): text
    // here replaces the Justification fields in the YSWS database.
    'Optional - Override Hours Spent Justification': null,
    ...justification,
  };
  // Sending it again updates these and clears the empty ones (null), as
  // Survive does, so a record never keeps what no longer applies.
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
  // The ship's screenshot of the running game; ships from before it send the cover.
  if (ship.screenshot_ext) fields.Screenshot = [{ url: `${origin}/api/games/${game.id}/ships/${ship.id}/screenshot.${ship.screenshot_ext}`, filename: `${game.id}-ship-${ship.id}.${ship.screenshot_ext}` }];
  else if (game.has_thumbnail) fields.Screenshot = [{ url: `${origin}/api/games/${game.id}/thumbnail.png?v=${game.thumbnail_v || game.version}`, filename: `${game.id}.png` }];
  if (survey.heard) fields['How did you hear about this?'] = survey.heard;
  if (survey.doingWell) fields['What are we doing well?'] = survey.doingWell;
  if (survey.improve) fields['How can we improve?'] = survey.improve;
  // Airtable wants missing values left out, not null.
  for (const [k, v] of Object.entries(fields)) if (v === null || v === undefined || v === '') delete fields[k];
  return fields;
}

async function airtableRequest(config, method, path, body) {
  return tableRequest(config, config.airtable.table, method, path, body);
}

/** One request to a table of Cupid's base (the Users table too: src/loops.js). */
export async function tableRequest(config, table, method, path, body) {
  const at = config.airtable;
  const res = await fetch(`${at.url}/v0/${encodeURIComponent(at.baseId)}/${encodeURIComponent(table)}${path}`, {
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
  // Sent before (the job was sent again): update its record.
  if (job.record_id) {
    await airtableRequest(config, 'PATCH', `/${encodeURIComponent(job.record_id)}`, { fields: await recordFields(config, { ship, game, create: false }) });
    return job.record_id;
  }
  const user = await db.get('SELECT * FROM users WHERE id = $1', ship.user_id);
  if (!user) throw Object.assign(new Error('the account was deleted'), { final: true });
  const identity = await fetchIdentity(config, user);
  // The unified database refuses a record without an address: wait (and
  // retry) until the maker adds one, rather than send one it refuses.
  if (!hasFullAddress(identity)) throw new Error('the maker has no full address on Hack Club Auth');
  const data = await airtableRequest(config, 'POST', '', { records: [{ fields: await recordFields(config, { ship, game, identity, create: true }) }] });
  const id = data?.records?.[0]?.id;
  if (typeof id !== 'string') throw new Error('Airtable didn’t return a record id');
  // Kept at once, so a failure after this can't make a second record.
  await db.run('UPDATE sync_queue SET record_id = $1 WHERE id = $2', id, job.id);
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

/** Sends due jobs, one at a time, oldest first (a game's update waits for its earlier ship). Safe to run on several pods at once. */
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
