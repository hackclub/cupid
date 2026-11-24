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

import { db } from './db.js';
import { fetchIdentity } from './hackclub.js';

const MAX_ATTEMPTS = 8;
const TICK_MS = 2000;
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

/** The audit trail for a game, newest first, up to and including ship (bonfire's format). */
export function justificationFor(gameId, uptoShipId) {
  const approved = db.all("SELECT * FROM ships WHERE game_id = ? AND status = 'approved' AND id <= ? ORDER BY reviewed_at ASC, id ASC", gameId, uptoShipId);
  let total = 0;
  const entries = approved.map((s) => {
    total += s.approved_seconds;
    const h = airtableHours(s.approved_seconds);
    const projects = Object.entries(JSON.parse(s.breakdown || '{}')).map(([n, sec]) => `${n} (${airtableHours(sec)} h)`).join(', ');
    const lines = [
      approved.length === 1
        ? `${h} hours approved on ${stamp(s.reviewed_at)} by ${s.reviewer_name}.`
        : `${h} new hours approved on ${stamp(s.reviewed_at)} by ${s.reviewer_name}, for a total of ${airtableHours(total)} hours.`,
      `Hackatime tracked ${airtableHours(s.new_seconds)} h of new time for this ship${projects ? ` (projects, all time: ${projects})` : ''}.`,
    ];
    if (s.justification || approved.length === 1) lines.push(`Reviewer justification: ${s.justification || s.feedback || 'None provided.'}`);
    return lines.join('\n');
  }).reverse();
  const head = approved.length > 1 ? `${airtableHours(total)}h total tracked via Hackatime. ${approved.length} updates submitted.\n---\n` : '';
  return { text: head + entries.join('\n---\n'), totalSeconds: total };
}

/** The fields for a ship's record. identity: from Hack Club Auth (hackclub.js). */
export function recordFields(config, { ship, game, identity, create }) {
  const unified = config.airtable?.fields === 'unified';
  const hoursField = unified ? 'Override Hours Spent' : 'Optional - Override Hours Spent';
  const justField = unified ? 'Override Hours Spent Justification' : 'Optional - Override Hours Spent Justification';
  const { text, totalSeconds } = justificationFor(game.id, ship.id);
  const fields = { [hoursField]: airtableHours(totalSeconds), [justField]: text };
  if (!create) return fields;

  const origin = config.publicOrigin;
  const codeUrl = game.github_url || `${origin}/play/${game.id}/source`;
  const a = identity?.address || {};
  const survey = JSON.parse(ship.survey || '{}');
  Object.assign(fields, {
    'Code URL': codeUrl,
    'Playable URL': `${origin}/play/${game.id}`,
    Description: `${game.title}\n\n${game.description || ''}`.trim(),
    'First Name': identity?.firstName,
    'Last Name': identity?.lastName,
    Email: identity?.email,
    'GitHub Username': githubUser(codeUrl),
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
  const ship = db.get('SELECT * FROM ships WHERE id = ?', job.ship_id);
  if (!ship || ship.status !== 'approved') throw Object.assign(new Error('the ship is no longer approved'), { final: true });
  const game = db.get('SELECT * FROM games WHERE id = ?', ship.game_id);
  if (!game) throw Object.assign(new Error('the game was deleted'), { final: true });
  if (game.airtable_record_id) {
    await airtableRequest(config, 'PATCH', `/${encodeURIComponent(game.airtable_record_id)}`, { fields: recordFields(config, { ship, game, create: false }) });
    return game.airtable_record_id;
  }
  const user = db.get('SELECT * FROM users WHERE id = ?', ship.user_id);
  if (!user) throw Object.assign(new Error('the account was deleted'), { final: true });
  const identity = await fetchIdentity(config, user);
  const data = await airtableRequest(config, 'POST', '', { records: [{ fields: recordFields(config, { ship, game, identity, create: true }) }] });
  const id = data?.records?.[0]?.id;
  if (typeof id !== 'string') throw new Error('Airtable didn’t return a record id');
  db.run('UPDATE games SET airtable_record_id = ? WHERE id = ?', id, game.id);
  return id;
}

/** Runs the jobs that are due, one at a time, in order (a game's update waits for its record). */
export async function runSyncOnce(config) {
  if (!config.airtable || running) return 0;
  running = true;
  let done = 0;
  try {
    const due = db.all("SELECT q.*, s.game_id FROM sync_queue q JOIN ships s ON s.id = q.ship_id WHERE q.status = 'waiting' AND q.next_at <= ? ORDER BY q.id LIMIT 20", Date.now());
    for (const job of due) {
      const earlier = db.get(`SELECT 1 FROM sync_queue q JOIN ships s ON s.id = q.ship_id
        WHERE s.game_id = ? AND q.id < ? AND q.status = 'waiting'`, job.game_id, job.id);
      if (earlier) continue;
      try {
        const recordId = await sendJob(config, job);
        db.run("UPDATE sync_queue SET status = 'done', record_id = ?, last_error = NULL, attempts = attempts + 1, updated_at = ? WHERE id = ?", recordId, Date.now(), job.id);
        done++;
      } catch (e) {
        const attempts = job.attempts + 1;
        const final = e.final || attempts >= MAX_ATTEMPTS || (e.status >= 400 && e.status < 500 && e.status !== 429 && e.status !== 408 && !e.extra?.code);
        const reason = String(e.message || e).slice(0, 200);
        db.run('UPDATE sync_queue SET status = ?, attempts = ?, last_error = ?, next_at = ?, updated_at = ? WHERE id = ?',
          final ? 'failed' : 'waiting', attempts, reason, Date.now() + config.airtable.retryBaseMs * 4 ** (attempts - 1), Date.now(), job.id);
        console.error(`Airtable sync #${job.id}: ${reason}${final ? ' (gave up)' : ''}`);
      }
    }
  } finally {
    running = false;
  }
  return done;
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
export function syncStatusOf(shipId) {
  const row = db.get('SELECT status, attempts, last_error, record_id, updated_at FROM sync_queue WHERE ship_id = ?', shipId);
  return row ? { status: row.status, attempts: row.attempts, error: row.last_error, recordId: row.record_id, updatedAt: row.updated_at } : null;
}
