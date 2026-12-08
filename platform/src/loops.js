// Everyone who signs up for Cupid gets a row in the Users table of Cupid's
// Airtable, and Hack Club's email-tools copies its "Loops - …" fields to
// Loops. That's the only way a program may reach Loops: the YSWS docs
// ("Loops - Airtable Integration") forbid calling its API. Hack Club also
// counts a program's sign-ups from these events (the unified database's
// "Total Sign Ups" counts Loops events named after the program: cupid…).
//
// The row is Breadboard's (hackclub/breadboard src/lib/loops/airtable.ts):
// upserted on Email, the name in First Name / Last Name, the milestones as
// timestamps that are set once and never cleared, and the mailing list's id
// in "Loops List - Cupid". The queue is Stardance's (app/jobs/airtable/
// user_sync_job.rb): users.loops_due_at says who waits, the oldest first,
// and signing up, signing in, making a game and shipping set it again.
// Every send works out the milestones afresh, so it doesn't matter which of
// those set it.
//
// Cupid keeps no emails: each send asks Hack Club Auth for the person's name
// and email (fetchIdentity), as an approved ship's record does. When it
// can't (they have to sign in again), someone who has a row already gets
// their milestones on it by its id, and someone who hasn't waits until they
// next sign in. Failures retry with backoff (AIRTABLE_RETRY_BASE_MS, ×4 each
// time, 8 tries) and are logged by user id and reason only.

import { db } from './db.js';
import { fetchIdentity } from './hackclub.js';
import { tableRequest } from './airtable.js';

const TICK_MS = 2000;
const PER_TICK = 4; // Airtable takes 5 requests a second per base
const LEASE_MS = 5 * 60_000;
const MAX_ATTEMPTS = 8;
let timer = null;
let running = false;

const iso = (ms) => (ms ? new Date(Number(ms)).toISOString() : null);

/** Sends a user's row again soon: after they sign up or in, make a game or ship. */
export async function loopsDue(userId) {
  if (!userId) return;
  await db.run('UPDATE users SET loops_due_at = $2, loops_attempts = 0, loops_error = NULL WHERE id = $1', userId, Date.now());
}

/** The row's milestones and list, which need nothing from Hack Club. Empty ones are left out, so a send never clears one. */
async function milestoneFields(config, user) {
  const game = await db.get('SELECT MIN(created_at) AS at FROM games WHERE owner_id = $1', user.id);
  const ship = await db.get('SELECT MIN(created_at) AS at FROM ships WHERE user_id = $1', user.id);
  const fields = {
    'Loops - cupidSignUpAt': iso(user.created_at),
    'Loops - cupidCreatedProjectAt': iso(game?.at),
    'Loops - cupidSubmittedProjectAt': iso(ship?.at),
    'Loops List - Cupid': config.airtable.loopsList,
  };
  for (const [k, v] of Object.entries(fields)) if (!v) delete fields[k];
  return fields;
}

/** Sends one user's row. Returns its record id. */
async function sendUser(config, user) {
  const table = config.airtable.usersTable;
  const fields = await milestoneFields(config, user);
  let identity = null;
  try {
    identity = await fetchIdentity(config, user);
  } catch (e) {
    if (!['hackclub-reconnect', 'hackclub-off'].includes(e.extra?.code)) throw e;
  }
  const email = identity?.email?.trim().toLowerCase();
  if (!email) {
    // Their row, if they have one, still gets the milestones.
    if (user.loops_record_id) {
      await tableRequest(config, table, 'PATCH', `/${encodeURIComponent(user.loops_record_id)}`, { fields });
      return user.loops_record_id;
    }
    throw Object.assign(new Error(identity ? 'Hack Club gave no email' : 'they need to sign in with Hack Club again'), { final: true });
  }
  const name = [identity.firstName, identity.lastName].filter(Boolean).join(' ');
  const row = {
    Email: email,
    Name: name,
    'First Name': identity.firstName,
    'Last Name': identity.lastName,
    'Loops - Special - setFullName': name,
    'Slack ID': identity.slackId || user.slack_id,
    Username: user.username,
    ...fields,
  };
  // Airtable wants missing values left out, not null.
  for (const [k, v] of Object.entries(row)) if (!v) delete row[k];
  const data = await tableRequest(config, table, 'PATCH', '', { performUpsert: { fieldsToMergeOn: ['Email'] }, records: [{ fields: row }] });
  const id = data?.records?.[0]?.id;
  if (typeof id !== 'string') throw new Error('Airtable didn’t return a record id');
  return id;
}

/** Leases the user who has waited longest, or returns null. Safe on several pods at once (SKIP LOCKED). */
async function leaseUser() {
  const now = Date.now();
  return db.get(`UPDATE users SET loops_locked_until = $2 WHERE id = (
      SELECT id FROM users
      WHERE loops_due_at <= $1 AND (loops_locked_until IS NULL OR loops_locked_until < $1)
      ORDER BY loops_due_at LIMIT 1
      FOR UPDATE SKIP LOCKED)
    RETURNING *`, now, now + LEASE_MS);
}

/**
 * Sends the rows that are due. A user who became due again while their row
 * was on its way (loops_due_at changed) stays due, and goes again.
 */
export async function syncUsersDue(config, limit = PER_TICK) {
  let done = 0;
  for (let i = 0; i < limit; i++) {
    const user = await leaseUser();
    if (!user) break;
    try {
      const recordId = await sendUser(config, user);
      await db.run(`UPDATE users SET loops_record_id = $2, loops_attempts = 0, loops_error = NULL, loops_locked_until = NULL,
          loops_due_at = CASE WHEN loops_due_at = $3 THEN NULL ELSE loops_due_at END
        WHERE id = $1 AND loops_locked_until = $4`, user.id, recordId, user.loops_due_at, user.loops_locked_until);
      done++;
    } catch (e) {
      const attempts = user.loops_attempts + 1;
      const final = e.final || attempts >= MAX_ATTEMPTS || (e.status >= 400 && e.status < 500 && e.status !== 429 && e.status !== 408);
      const reason = String(e.message || e).slice(0, 200);
      await db.run(`UPDATE users SET loops_attempts = $2, loops_error = $3, loops_locked_until = NULL,
          loops_due_at = CASE WHEN loops_due_at = $4 THEN $5::BIGINT ELSE loops_due_at END
        WHERE id = $1 AND loops_locked_until = $6`,
      user.id, attempts, reason, user.loops_due_at, final ? null : Date.now() + config.airtable.retryBaseMs * 4 ** (attempts - 1), user.loops_locked_until);
      console.error(`Loops sync, user ${user.id}: ${reason}${final ? ' (gave up)' : ''}`);
    }
  }
  return done;
}

/** Sends what's due (once at a time in this process). */
export async function runLoopsOnce(config) {
  if (!config.airtable || running) return 0;
  running = true;
  try {
    return await syncUsersDue(config);
  } finally {
    running = false;
  }
}

export function startLoopsWorker(config) {
  if (!config.airtable || timer) return;
  timer = setInterval(() => { runLoopsOnce(config).catch((e) => console.error('Loops sync:', e.message)); }, TICK_MS);
  timer.unref?.();
}

export function stopLoopsWorker() {
  clearInterval(timer);
  timer = null;
}
