// Cupid's Slack bot. It DMs people when a reviewer decides on their ship and
// when an admin sends or turns down their order, adds new people to the
// program's channel and welcomes them, tells reviewers when a ship is
// waiting and admins when there's an order to send.
//
// Every message is queued (slack_queue) in the same transaction as what
// it's about, so it goes only if that happened, and a worker sends them
// one at a time, about one a second (Slack's limit). If Slack is down or
// busy, a message waits and tries again, up to 8 times over a few hours.
// Without SLACK_BOT_TOKEN nothing is queued. A DM goes to the person's
// Slack id (from Hack Club Auth) as the channel; Slack opens the DM itself.

import { db } from './db.js';

const TICK_MS = 3000;
const MAX_ATTEMPTS = 8;
// Errors worth trying again later; any other error is final.
const RETRY = new Set(['ratelimited', 'internal_error', 'fatal_error', 'service_unavailable', 'request_timeout', 'timeout', 'network']);
// Errors that mean it already happened.
const DONE = new Set(['already_in_channel']);

let timer = null;
let running = false;

async function queue(config, method, body) {
  if (!config.slack) return;
  const now = Date.now();
  await db.run('INSERT INTO slack_queue (method, body, next_at, created_at, updated_at) VALUES ($1, $2, $3, $3, $3)', method, JSON.stringify(body), now);
}

const message = (channel, text) => ({ channel, text, unfurl_links: false, unfurl_media: false });

/** A DM to someone, by their Slack id (people without one get nothing). */
export async function dm(config, slackId, text) {
  if (slackId) await queue(config, 'chat.postMessage', message(slackId, text));
}

/** A post in one of the bot's channels: 'channel', 'reviewChannel' or 'adminChannel' (when it's set). */
export async function post(config, which, text) {
  const channel = config.slack?.[which];
  if (channel) await queue(config, 'chat.postMessage', message(channel, text));
}

/** A DM to an account, by its id. */
export async function dmUser(config, userId, text) {
  if (!config.slack || !userId) return;
  const u = await db.get('SELECT slack_id FROM users WHERE id = $1', userId);
  await dm(config, u?.slack_id, text);
}

/** Text for Slack: &, < and > escaped, so names and feedback can't make links or pings. */
export const esc = (text) => String(text ?? '').replace(/&/g, '&amp;').replace(/</g, '&lt;').replace(/>/g, '&gt;');

/** Someone's words as a quote. */
export const quote = (text) => esc(text).split('\n').map((l) => `> ${l}`).join('\n');

/** Adds someone to the program's channel. */
export async function invite(config, slackId) {
  if (slackId && config.slack?.channel) await queue(config, 'conversations.invite', { channel: config.slack.channel, users: slackId });
}

async function call(config, method, body) {
  let res;
  try {
    res = await fetch(`${config.slack.url}/${method}`, {
      method: 'POST',
      headers: { Authorization: `Bearer ${config.slack.token}`, 'Content-Type': 'application/json; charset=utf-8' },
      body: JSON.stringify(body),
      signal: AbortSignal.timeout(10_000),
    });
  } catch (e) {
    return { ok: false, error: e?.name === 'TimeoutError' ? 'timeout' : 'network' };
  }
  if (res.status === 429) return { ok: false, error: 'ratelimited', retryAfter: Number(res.headers.get('retry-after')) || 30 };
  if (res.status >= 500) return { ok: false, error: 'service_unavailable' };
  try {
    return await res.json();
  } catch {
    return { ok: false, error: `http_${res.status}` };
  }
}

/** Sends what's due, one at a time. */
export async function runSlackOnce(config) {
  if (!config.slack || running) return;
  running = true;
  try {
    for (;;) {
      const now = Date.now();
      const job = await db.get(`UPDATE slack_queue SET locked_until = $2 WHERE id = (
          SELECT id FROM slack_queue WHERE status = 'waiting' AND next_at <= $1 AND (locked_until IS NULL OR locked_until < $1)
          ORDER BY id LIMIT 1 FOR UPDATE SKIP LOCKED)
        RETURNING *`, now, now + 60_000);
      if (!job) return;
      const r = await call(config, job.method, JSON.parse(job.body));
      const attempts = job.attempts + 1;
      const at = Date.now();
      if (r.ok || DONE.has(r.error)) {
        await db.run("UPDATE slack_queue SET status = 'done', attempts = $1, locked_until = NULL, last_error = NULL, updated_at = $2 WHERE id = $3", attempts, at, job.id);
      } else if (RETRY.has(r.error) && attempts < MAX_ATTEMPTS) {
        const wait = r.retryAfter ? r.retryAfter * 1000 : Math.min(3600, 10 * 2 ** attempts) * 1000;
        await db.run('UPDATE slack_queue SET attempts = $1, next_at = $2, locked_until = NULL, last_error = $3, updated_at = $4 WHERE id = $5', attempts, at + wait, r.error, at, job.id);
      } else {
        await db.run("UPDATE slack_queue SET status = 'failed', attempts = $1, locked_until = NULL, last_error = $2, updated_at = $3 WHERE id = $4", attempts, String(r.error || 'unknown'), at, job.id);
        console.error(`Slack ${job.method} failed: ${r.error}`);
      }
      if (config.slack.spacingMs) await new Promise((done) => setTimeout(done, config.slack.spacingMs));
    }
  } finally {
    running = false;
  }
}

export function startSlackWorker(config) {
  if (!config.slack || timer) return;
  timer = setInterval(() => { runSlackOnce(config).catch((e) => console.error('Slack:', e.message)); }, TICK_MS);
  timer.unref?.();
}

export function stopSlackWorker() {
  clearInterval(timer);
  timer = null;
}
