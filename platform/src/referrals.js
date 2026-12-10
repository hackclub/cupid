// Referral links: where people come from, as in pyramid-scheme-v3
// (signup_ref_source and ref_source_clicks). An admin makes a link, the site
// with ?ref=<code>. A page opened with one tells POST /api/ref, which counts
// the visit and keeps the code in a cookie for 30 days; an account made
// meanwhile keeps the code (users.signup_ref). Pages call it from the
// browser, so link previews (Slack's unfurls) don't count as visits.
//
// Accounts made before counting began (settings.referrals_since) have no
// link. The analytics split them by BEFORE_LINKS, and say it's an estimate.

import { HttpError, cookie, json, readCookie, readJson } from './http.js';
import { db } from './db.js';
import { actorKey, requireRole } from './auth.js';
import { logAction } from './log.js';
import { dayOf } from './heartbeats.js';
import { parseRange, rangeOut } from './analytics.js';

export const REF_COOKIE = 'cupid_ref';
const REF_DAYS = 30;
const CODE_RE = /^[a-z0-9][a-z0-9-]{0,47}$/;

/**
 * Where the accounts from before referral links came from, by the
 * organizers' estimate (December 2026): most from #ysws-announcements, the
 * rest from the YSWS programs page or no link at all (code null).
 */
export const BEFORE_LINKS = [
  { code: 'ysws-announcements', share: 0.8 },
  { code: 'programs-page', share: 0.1 },
  { code: null, share: 0.1 },
];

const cleanCode = (v) => {
  const code = String(v ?? '').trim().toLowerCase();
  return CODE_RE.test(code) ? code : null;
};

/** The link code a new account came with (its cookie), or null. */
export function signupRef(request) {
  return cleanCode(readCookie(request, REF_COOKIE));
}

/** A Set-Cookie value that forgets the code (once an account has it). */
export const clearRefCookie = (config) => cookie(config, REF_COOKIE, '', { maxAge: 0 });

/**
 * POST /api/ref {code}: a page was opened from a referral link. Counts a
 * visit (once a day per person and link) and keeps the code. A code that
 * isn't a link counts nothing. Answers {counted}.
 */
export async function noteVisit(ctx) {
  const body = await readJson(ctx.request, 1024);
  const code = cleanCode(body.code);
  if (!code || !(await db.get('SELECT code FROM referral_links WHERE code = $1', code))) return json({ counted: false });
  const now = Date.now();
  await db.run('INSERT INTO referral_visits (code, visitor, day, at) VALUES ($1, $2, $3, $4) ON CONFLICT DO NOTHING', code, actorKey(ctx), dayOf(now), now);
  return json({ counted: true }, 200, { 'Set-Cookie': cookie(ctx.config, REF_COOKIE, code, { maxAge: REF_DAYS * 86400 }) });
}

// ---------------------------------------------------------------------------
// Admin

const linkUrl = (config, code) => `${config.publicOrigin}/?ref=${code}`;

/** POST /api/admin/referral-links {code, label}: a new link. */
export async function adminCreateLink(ctx) {
  const { actor } = requireRole(ctx, 'admin');
  const body = await readJson(ctx.request);
  const code = cleanCode(body.code);
  if (!code) throw new HttpError(422, 'The code can have lowercase letters, numbers and dashes, like ysws-announcements (48 at most).', { field: 'code' });
  const label = String(body.label ?? '').trim().replace(/\s+/g, ' ');
  if (!label) throw new HttpError(422, 'Say where the link will be posted.', { field: 'label' });
  if ([...label].length > 100) throw new HttpError(422, 'Keep it under 100 characters.', { field: 'label' });
  const row = await db.get('INSERT INTO referral_links (code, label, created_by, created_at) VALUES ($1, $2, $3, $4) ON CONFLICT DO NOTHING RETURNING *', code, label, actor, Date.now());
  if (!row) throw new HttpError(409, 'There’s already a link with that code.', { field: 'code' });
  await logAction(actor, 'referral-link', `ref:${code}`, label);
  return json({ link: { code, label, url: linkUrl(ctx.config, code) } }, 201);
}

/** DELETE /api/admin/referral-links/<code>: only a link nobody has used yet (a typo), and not one the estimate uses. */
export async function adminDeleteLink(ctx, code) {
  const { actor } = requireRole(ctx, 'admin');
  if (BEFORE_LINKS.some((b) => b.code === code)) throw new HttpError(409, 'The estimate for accounts from before links uses this link, so it stays.');
  try {
    const gone = await db.run('DELETE FROM referral_links WHERE code = $1', code);
    if (!gone.rowCount) throw new HttpError(404, 'That link doesn’t exist.');
  } catch (e) {
    if (e.code === '23503') throw new HttpError(409, 'People have used this link already, so it stays.');
    throw e;
  }
  await logAction(actor, 'referral-link-delete', `ref:${code}`);
  return json({ deleted: true });
}

/**
 * GET /api/admin/analytics/referrals?from=&to=: each link's visits and
 * sign-ups in the range, and how far the people it brought got, all time.
 */
export async function analyticsReferrals(ctx) {
  requireRole(ctx, 'admin');
  const r = await parseRange(ctx.url);
  const since = Number((await db.get("SELECT value FROM settings WHERE name = 'referrals_since'"))?.value) || Date.now();
  const links = await db.all('SELECT * FROM referral_links ORDER BY created_at, code');

  const visitsIn = async (from, to) => new Map((await db.all(
    `SELECT code, COUNT(*)::int AS visits, COUNT(DISTINCT visitor)::int AS visitors FROM referral_visits
     WHERE day >= $1 AND day <= $2 GROUP BY code`, from, to)).map((v) => [v.code, v]));
  const visits = await visitsIn(r.from, r.to);
  const prevVisits = await visitsIn(r.prev.from, r.prev.to);
  const visitorsAll = (await db.get('SELECT COUNT(DISTINCT visitor)::int AS n FROM referral_visits WHERE day >= $1 AND day <= $2', r.from, r.to)).n;

  // Everyone, with their link and how far they got.
  const people = await db.all(`
    SELECT u.signup_ref AS code, u.created_at AS at,
      (u.verification_status = 'verified' AND COALESCE(u.ysws_eligible, false)) AS verified,
      EXISTS (SELECT 1 FROM ships s WHERE s.user_id = u.id) AS shipped,
      EXISTS (SELECT 1 FROM ships s WHERE s.user_id = u.id AND s.status = 'approved') AS approved
    FROM users u WHERE u.status = 'active'`);
  const source = (p) => (p.code ? p.code : p.at < since ? ':before' : ':none');
  const blank = () => ({ signups: 0, verified: 0, shipped: 0, approved: 0, inRange: 0, prev: 0 });
  const by = new Map();
  for (const p of people) {
    const k = source(p);
    if (!by.has(k)) by.set(k, blank());
    const s = by.get(k);
    s.signups++;
    if (p.verified) s.verified++;
    if (p.shipped) s.shipped++;
    if (p.approved) s.approved++;
    if (p.at >= r.start && p.at < r.end) s.inRange++;
    if (p.at >= r.prev.start && p.at < r.prev.end) s.prev++;
  }
  const of = (k) => by.get(k) ?? blank();
  const funnel = (s) => ({ signups: s.signups, verified: s.verified, shipped: s.shipped, approved: s.approved });

  const linkRows = links.map((l) => {
    const v = visits.get(l.code);
    const s = of(l.code);
    return {
      code: l.code, label: l.label, url: linkUrl(ctx.config, l.code), createdAt: Number(l.created_at), createdBy: l.created_by,
      visits: v?.visits ?? 0, visitors: v?.visitors ?? 0, signups: s.inRange,
      prev: { visits: prevVisits.get(l.code)?.visits ?? 0, signups: s.prev },
      allTime: funnel(s),
    };
  });
  const sum = (rows, f) => rows.reduce((n, x) => n + f(x), 0);
  const allIn = sum([...by.values()], (s) => s.inRange);
  const allPrev = sum([...by.values()], (s) => s.prev);
  const linkIn = sum(linkRows, (l) => l.signups);
  const linkPrev = sum(linkRows, (l) => l.prev.signups);
  const before = of(':before');
  const labelOf = (code) => links.find((l) => l.code === code)?.label ?? code;

  // Each day: visits, and sign-ups with a link and without.
  const perDay = new Map(r.days.map((d) => [d, { day: d, visits: 0, linkSignups: 0, otherSignups: 0 }]));
  for (const v of await db.all('SELECT day, COUNT(*)::int AS n FROM referral_visits WHERE day >= $1 AND day <= $2 GROUP BY day', r.from, r.to)) {
    if (perDay.has(v.day)) perDay.get(v.day).visits = v.n;
  }
  for (const p of people) {
    if (p.at < r.start || p.at >= r.end) continue;
    const d = perDay.get(dayOf(p.at));
    if (d) d[p.code ? 'linkSignups' : 'otherSignups']++;
  }

  return json({
    range: rangeOut(r),
    since,
    links: linkRows,
    noLink: { signups: of(':none').inRange, allTime: funnel(of(':none')) },
    before: {
      signups: before.inRange,
      allTime: funnel(before),
      estimate: BEFORE_LINKS.map((b) => ({ code: b.code, label: b.code ? labelOf(b.code) : null, share: b.share, signups: Math.round(before.signups * b.share) })),
    },
    totals: {
      visits: sum(linkRows, (l) => l.visits), visitors: visitorsAll, linkSignups: linkIn, signups: allIn,
      prev: { visits: sum(linkRows, (l) => l.prev.visits), linkSignups: linkPrev, signups: allPrev },
    },
    days: [...perDay.values()],
  });
}
