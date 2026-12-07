// The Hack Club NDA. Reviewers see what people make before it's public,
// their hours and their Slack accounts, so like other Hack Club programs,
// reviewing needs a signed NDA (nda.hackclub.com, which looks people up by
// their Slack id). A signature is kept on the user (users.nda_signed_at), so
// it's looked up once; a miss is asked again after a minute. Admins don't
// need it here. Off without config.ndaApiBase (development and the tests,
// unless they set NDA_API_BASE).

import { HttpError } from './http.js';
import { db } from './db.js';
import { hasRole } from './auth.js';

const misses = new Map(); // slack id → when to ask again
let backoffUntil = 0;

/** 'signed', 'unsigned', 'no-slack' or 'unknown' (the service didn't answer). */
export async function ndaStatus(config, user) {
  if (!config.ndaApiBase || !user || hasRole(user, 'admin') || user.nda_signed_at) return 'signed';
  if (!user.slack_id) return 'no-slack';
  if ((misses.get(user.slack_id) || 0) > Date.now() || backoffUntil > Date.now()) return 'unsigned';
  let status = 'unknown';
  try {
    const res = await fetch(`${config.ndaApiBase}/api/v1/nda_status/${encodeURIComponent(user.slack_id)}`, {
      headers: { accept: 'application/json' }, signal: AbortSignal.timeout(8000),
    });
    if (res.status === 429) backoffUntil = Date.now() + (Number(res.headers.get('retry-after')) || 5) * 1000;
    const body = res.ok ? await res.json().catch(() => ({})) : {};
    if (res.ok && body.status === 'signed') status = 'signed';
    else if ((res.ok && body.status === 'not_signed') || res.status === 400) status = 'unsigned';
  } catch (e) {
    console.error(`NDA: ${e.message}`);
  }
  if (status === 'signed') {
    await db.run('UPDATE users SET nda_signed_at = $1 WHERE id = $2', Date.now(), user.id);
    user.nda_signed_at = Date.now();
  } else {
    misses.set(user.slack_id, Date.now() + 60 * 1000);
  }
  return status;
}

/** Throws 403 (code 'nda') unless the person may review: signed, or an admin. */
export async function requireNda(config, user) {
  const status = await ndaStatus(config, user);
  if (status === 'signed') return;
  throw new HttpError(403, status === 'unknown'
    ? 'We couldn’t check your Hack Club NDA just now. Try again in a minute.'
    : 'Sign the Hack Club NDA at nda.hackclub.com to review. Reviewers see work that isn’t public yet.', { code: 'nda', ndaUrl: 'https://nda.hackclub.com' });
}
