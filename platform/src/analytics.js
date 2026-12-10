// The admin analytics (Admin › Overview): four views, each one request,
// for a range of UTC days (?from=YYYY-MM-DD&to=YYYY-MM-DD, the last 30 days
// by default). Modelled on Terra's admin overview (This week, Growth,
// Review pipeline, Economy). Counts only active accounts (not banned).
//
// Weeks run Monday to Sunday, UTC, like the days in daily_activity. Panels
// that follow every program week (the weekly loop, retention, cohorts,
// churn, coins per week, NPS per week) ignore the range.

import { HttpError, json } from './http.js';
import { db } from './db.js';
import { requireRole } from './auth.js';
import { DAU_MIN_MS, dayOf } from './heartbeats.js';
import { pricingOf } from './shop.js';

const DAY = 86400_000;
const HOUR = 3600_000;
const DAY_RE = /^\d{4}-\d{2}-\d{2}$/;
const MAX_DAYS = 400;

const startOf = (day) => Date.parse(`${day}T00:00:00Z`);
const addDays = (day, n) => dayOf(startOf(day) + n * DAY);
const round1 = (n) => Math.round(n * 10) / 10;
const hours = (ms) => round1(ms / HOUR);

function median(values) {
  if (!values.length) return null;
  const s = [...values].sort((a, b) => a - b);
  const mid = Math.floor(s.length / 2);
  return s.length % 2 ? s[mid] : (s[mid - 1] + s[mid]) / 2;
}

function quantile(values, q) {
  if (!values.length) return null;
  const s = [...values].sort((a, b) => a - b);
  return s[Math.min(s.length - 1, Math.floor(q * s.length))];
}

/** The Monday (YYYY-MM-DD) of the UTC week that a time or day falls in. */
export function weekOf(msOrDay) {
  const ms = typeof msOrDay === 'string' ? startOf(msOrDay) : Math.floor(msOrDay / DAY) * DAY;
  return dayOf(ms - ((new Date(ms).getUTCDay() + 6) % 7) * DAY);
}

/** Every day from `from` to `to`, inclusive. */
function daysBetween(from, to) {
  const out = [];
  for (let d = from; d <= to; d = addDays(d, 1)) out.push(d);
  return out;
}

/** The first day anything happened: the first account. */
async function firstDay(now) {
  const r = await db.get('SELECT MIN(created_at) AS at FROM users');
  return dayOf(r?.at ?? now);
}

/**
 * The range from ?from= and ?to= (UTC days, inclusive): the last 30 days by
 * default, never past today. Also the period of the same length just
 * before it, for comparisons.
 */
export async function parseRange(url, now = Date.now()) {
  const today = dayOf(now);
  const p = url.searchParams;
  const read = (name) => {
    const v = p.get(name);
    if (v === null || v === '') return null;
    if (!DAY_RE.test(v) || Number.isNaN(startOf(v)) || dayOf(startOf(v)) !== v) throw new HttpError(422, `${name} must be a day, as YYYY-MM-DD.`, { field: name });
    return v;
  };
  let to = read('to') || today;
  if (to > today) to = today;
  let from = read('from') || addDays(to, -29);
  if (from > to) throw new HttpError(422, 'The range starts after it ends.', { field: 'from' });
  if ((startOf(to) - startOf(from)) / DAY + 1 > MAX_DAYS) from = addDays(to, -(MAX_DAYS - 1));
  const length = (startOf(to) - startOf(from)) / DAY + 1;
  const prevTo = addDays(from, -1);
  const prevFrom = addDays(prevTo, -(length - 1));
  return {
    from, to, today, length,
    start: startOf(from), end: startOf(to) + DAY,
    days: daysBetween(from, to),
    prev: { from: prevFrom, to: prevTo, start: startOf(prevFrom), end: startOf(prevTo) + DAY },
    firstDay: await firstDay(now),
  };
}

/** Every program week from the first account's week to this one: [{start, end, current}]. */
function programWeeks(first, today) {
  const out = [];
  for (let w = weekOf(first); w <= today; w = addDays(w, 7)) {
    out.push({ start: w, end: addDays(w, 6), current: w <= today && today <= addDays(w, 6) });
  }
  return out;
}

export const rangeOut = (r) => ({ from: r.from, to: r.to, today: r.today, days: r.length, firstDay: r.firstDay, prev: { from: r.prev.from, to: r.prev.to } });

/** Adds a user to the set kept under key. */
function addTo(map, key, user) {
  let s = map.get(key);
  if (!s) map.set(key, (s = new Set()));
  s.add(user);
}

// ---------------------------------------------------------------------------
// This week: who's active

/**
 * GET /api/admin/analytics/activity: daily active users (DAU_MIN_MS or more
 * of coding time in a UTC day), everyone who coded at all, the hours, the
 * people who played games, and the weekly loop.
 */
export async function analyticsActivity(ctx) {
  requireRole(ctx, 'admin');
  const now = Date.now();
  const r = await parseRange(ctx.url, now);
  const weeks = programWeeks(r.firstDay, r.today);
  // Everything back to the earliest of: the range, the period before it,
  // the 28 days before today (MAU) and the first program week.
  const lo = [r.prev.from, addDays(r.today, -27), weeks[0]?.start ?? r.from].sort()[0];
  const rows = await db.all(
    `SELECT d.day, d.user_id, d.ms FROM daily_activity d JOIN users u ON u.id = d.user_id
     WHERE d.day >= $1 AND d.day <= $2 AND u.status = 'active'`,
    lo, r.today,
  );
  const dau = new Map();
  const coders = new Map();
  const msOn = new Map();
  for (const row of rows) {
    if (row.ms > 0) addTo(coders, row.day, row.user_id);
    if (row.ms >= DAU_MIN_MS) addTo(dau, row.day, row.user_id);
    msOn.set(row.day, (msOn.get(row.day) || 0) + row.ms);
  }
  const count = (map, day) => map.get(day)?.size ?? 0;
  const distinct = (map, from, to) => {
    const s = new Set();
    for (const [day, users] of map) if (day >= from && day <= to) for (const u of users) s.add(u);
    return s.size;
  };

  const dayNum = (day) => Math.floor(startOf(day) / DAY);
  const played = await db.all(
    'SELECT day, COUNT(DISTINCT viewer)::int AS players, COUNT(*)::int AS plays FROM plays WHERE day >= $1 AND day <= $2 GROUP BY day',
    dayNum(r.prev.from < r.from ? r.prev.from : r.from), dayNum(r.to),
  );
  const playsOn = new Map(played.map((p) => [dayOf(p.day * DAY), p]));
  // Each player once, however many days they played.
  const playersInRange = (await db.get('SELECT COUNT(DISTINCT viewer)::int AS n FROM plays WHERE day >= $1 AND day <= $2', dayNum(r.from), dayNum(r.to))).n;

  const days = r.days.map((day) => ({
    day,
    active: count(dau, day),
    coded: count(coders, day),
    hours: hours(msOn.get(day) || 0),
    players: playsOn.get(day)?.players ?? 0,
    plays: playsOn.get(day)?.plays ?? 0,
    states: null,
  }));
  const finished = days.filter((d) => d.day < r.today);
  const avg = (list, key) => (list.length ? round1(list.reduce((s, d) => s + d[key], 0) / list.length) : null);
  const prevDays = daysBetween(r.prev.from, r.prev.to).filter((d) => d < r.today);
  const prevAvgDau = prevDays.length ? round1(prevDays.reduce((s, d) => s + count(dau, d), 0) / prevDays.length) : null;
  const sumHours = (list) => hours(list.reduce((s, d) => s + (msOn.get(d) || 0), 0));

  const yesterday = addDays(r.today, -1);
  const last7 = daysBetween(addDays(r.today, -7), yesterday);
  const mau = distinct(dau, addDays(r.today, -27), r.today);
  const avg7 = last7.reduce((s, d) => s + count(dau, d), 0) / last7.length;

  // The weekly loop: who did each step in each program week.
  const stageUsers = await weeklySteps(weeks);
  for (const w of weeks) addAll(stageUsers.coded, w.start, dau, w.start, w.end);

  // User states, as Stardance (after Duolingo) counts them: every DAU day
  // ever, so "new" means a first DAU day.
  const everDays = await db.all(
    `SELECT d.user_id, d.day FROM daily_activity d JOIN users u ON u.id = d.user_id
     WHERE d.ms >= $1 AND d.day <= $2 AND u.status = 'active' ORDER BY d.user_id, d.day`,
    DAU_MIN_MS, r.to,
  );
  const states = userStates(everDays, r.days);

  return json({
    range: rangeOut(r),
    minMinutes: Math.round(DAU_MIN_MS / 60_000),
    kpis: {
      today: { day: r.today, active: count(dau, r.today), coded: count(coders, r.today), hours: hours(msOn.get(r.today) || 0) },
      lastDay: { day: yesterday, active: count(dau, yesterday), hours: hours(msOn.get(yesterday) || 0) },
      weekAgo: { day: addDays(yesterday, -7), active: count(dau, addDays(yesterday, -7)), hours: hours(msOn.get(addDays(yesterday, -7)) || 0) },
      wau: distinct(dau, addDays(r.today, -6), r.today),
      wauPrev: distinct(dau, addDays(r.today, -13), addDays(r.today, -7)),
      mau,
      stickiness: mau ? Math.round((avg7 / mau) * 1000) / 1000 : null,
      avgDau: avg(finished, 'active'),
      avgDauPrev: prevAvgDau,
      hours: sumHours(r.days),
      hoursPrev: sumHours(daysBetween(r.prev.from, r.prev.to)),
      coders: distinct(coders, r.from, r.to),
      codersPrev: distinct(coders, r.prev.from, r.prev.to),
      players: playersInRange,
    },
    days: days.map((d) => ({ ...d, states: states.get(d.day) })),
    weeks: weeks.map((w) => {
      const own = daysBetween(w.start, w.end).filter((d) => d < r.today);
      return {
        ...w,
        active: stageUsers.coded.get(w.start)?.size ?? 0,
        avgDau: own.length ? round1(own.reduce((s, d) => s + count(dau, d), 0) / own.length) : null,
        hours: sumHours(daysBetween(w.start, w.end)),
        ...loopRow(stageUsers, w.start),
      };
    }),
  });
}

/**
 * For each day: the people active that day by how they came back (new: a
 * first DAU day; current: active in the 6 days before; reactivated: last
 * active 7 to 29 days before; resurrected: 30 or more), and those who
 * weren't (at risk of leaving the WAU: active in the 6 days before; of
 * leaving the MAU: 7 to 29 days before; dormant: 30 or more).
 */
export function userStates(rows, days) {
  const byUser = new Map();
  for (const row of rows) {
    if (!byUser.has(row.user_id)) byUser.set(row.user_id, []);
    byUser.get(row.user_id).push(startOf(row.day) / DAY);
  }
  const out = new Map();
  for (const day of days) {
    const d = startOf(day) / DAY;
    const s = { new: 0, current: 0, reactivated: 0, resurrected: 0, atRiskWau: 0, atRiskMau: 0, dormant: 0 };
    for (const list of byUser.values()) {
      if (list[0] > d) continue;
      // The last active day before d (list is sorted).
      let lo = 0;
      let hi = list.length;
      while (lo < hi) {
        const mid = (lo + hi) >> 1;
        if (list[mid] < d) lo = mid + 1;
        else hi = mid;
      }
      const activeToday = list[lo] === d;
      const before = lo > 0 ? list[lo - 1] : null;
      const gap = before === null ? null : d - before;
      if (activeToday) {
        if (before === null) s.new++;
        else if (gap <= 6) s.current++;
        else if (gap <= 29) s.reactivated++;
        else s.resurrected++;
      } else if (gap !== null) {
        if (gap <= 6) s.atRiskWau++;
        else if (gap <= 29) s.atRiskMau++;
        else s.dormant++;
      }
    }
    out.set(day, s);
  }
  return out;
}

function addAll(target, key, map, from, to) {
  for (const [day, users] of map) if (day >= from && day <= to) for (const u of users) addTo(target, key, u);
}

const LOOP = [
  ['coded', 'Coded 15+ min'],
  ['devlog', 'Wrote a devlog'],
  ['published', 'Made a game'],
  ['shipped', 'Shipped'],
  ['approved', 'Got hours approved'],
  ['ordered', 'Ordered'],
];

/** For each program week, the people who did each step of the loop (other than coding). */
async function weeklySteps(weeks) {
  const out = Object.fromEntries(LOOP.map(([k]) => [k, new Map()]));
  if (!weeks.length) return out;
  const from = startOf(weeks[0].start);
  const events = await db.all(
    `SELECT 'devlog' AS k, d.user_id, d.created_at AS at FROM devlogs d JOIN users u ON u.id = d.user_id WHERE u.status = 'active' AND d.created_at >= $1
     UNION ALL SELECT 'published', g.owner_id, g.created_at FROM games g JOIN users u ON u.id = g.owner_id WHERE u.status = 'active' AND g.created_at >= $1
     UNION ALL SELECT 'shipped', s.user_id, s.created_at FROM ships s JOIN users u ON u.id = s.user_id WHERE u.status = 'active' AND s.created_at >= $1
     UNION ALL SELECT 'approved', s.user_id, s.reviewed_at FROM ships s JOIN users u ON u.id = s.user_id WHERE u.status = 'active' AND s.status = 'approved' AND s.reviewed_at >= $1
     UNION ALL SELECT 'ordered', o.user_id, o.created_at FROM orders o JOIN users u ON u.id = o.user_id WHERE u.status = 'active' AND o.created_at >= $1`,
    from,
  );
  for (const e of events) addTo(out[e.k], weekOf(e.at), e.user_id);
  return out;
}

function loopRow(stageUsers, week) {
  const engaged = new Set();
  const stages = LOOP.map(([key, name]) => {
    const s = stageUsers[key].get(week);
    if (s) for (const u of s) engaged.add(u);
    return { key, name, count: s?.size ?? 0 };
  });
  return { engaged: engaged.size, stages };
}

// ---------------------------------------------------------------------------
// Growth

const FUNNEL = [
  { key: 'signed_up', name: 'Signed up' },
  { key: 'coded_at', name: 'Coded in the editor' },
  { key: 'published_at', name: 'Made a game' },
  { key: 'devlog_at', name: 'Wrote a devlog' },
  { key: 'hackatime_at', name: 'Linked Hackatime' },
  { key: 'verified', name: 'Verified for YSWS' },
  { key: 'shipped_at', name: 'Shipped' },
  { key: 'approved_at', name: 'Hours approved' },
  { key: 'ordered_at', name: 'Ordered from the shop' },
  { key: 'second_approved_at', name: 'Approved twice' },
];

/**
 * A strict funnel, as in Terra: a step counts the people who reached it and
 * every step before it, with the median days from signing up and from the
 * step before. reachedAnyOrder counts everyone who reached it at all.
 */
function buildFunnel(rows) {
  let prev = null;
  return FUNNEL.map((stage, i) => {
    const reached = (row) => row[stage.key] !== null && row[stage.key] !== false;
    const hit = (prev ?? rows).filter(reached);
    const before = i > 0 ? FUNNEL[i - 1].key : null;
    const fromSignup = [];
    const fromPrevious = [];
    for (const row of hit) {
      const at = typeof row[stage.key] === 'number' ? row[stage.key] : null;
      if (at === null || i === 0) continue;
      fromSignup.push(Math.max(0, (at - row.signed_up) / DAY));
      const prevAt = typeof row[before] === 'number' ? row[before] : null;
      if (prevAt !== null && at >= prevAt) fromPrevious.push((at - prevAt) / DAY);
    }
    const out = {
      key: stage.key,
      name: stage.name,
      count: hit.length,
      reachedAnyOrder: rows.filter(reached).length,
      ofTotal: rows.length ? hit.length / rows.length : 0,
      fromPrevious: prev ? (prev.length ? hit.length / prev.length : 0) : null,
      medianDaysFromSignup: i === 0 ? null : median(fromSignup),
      medianDaysFromPrevious: i === 0 ? null : median(fromPrevious),
      timed: fromSignup.length,
    };
    prev = hit;
    return out;
  });
}

/** "slack!" and " Slack " are the same answer. */
const normalizeAnswer = (s) => String(s).toLowerCase().replace(/[^\p{L}\p{N}]+/gu, ' ').trim().slice(0, 60);

/**
 * GET /api/admin/analytics/growth: totals, what was made each day, the
 * signup funnel, retention and churn by week, signup cohorts, where people
 * heard about Cupid, and the games people played.
 */
export async function analyticsGrowth(ctx) {
  requireRole(ctx, 'admin');
  const now = Date.now();
  const r = await parseRange(ctx.url, now);
  const weeks = programWeeks(r.firstDay, r.today);

  const totals = await db.get(`SELECT
    (SELECT COUNT(*) FROM users WHERE status = 'active')::int AS users,
    (SELECT COUNT(*) FROM users WHERE status = 'active' AND verification_status = 'verified' AND ysws_eligible)::int AS verified,
    (SELECT COUNT(*) FROM games g JOIN users u ON u.id = g.owner_id WHERE u.status = 'active')::int AS games,
    (SELECT COUNT(*) FROM devlogs d JOIN users u ON u.id = d.user_id WHERE u.status = 'active')::int AS devlogs,
    (SELECT COUNT(*) FROM ships s JOIN users u ON u.id = s.user_id WHERE u.status = 'active')::int AS ships`);

  const made = await db.all(
    `SELECT 'signups' AS k, created_at AS at FROM users WHERE status = 'active' AND created_at >= $1 AND created_at < $2
     UNION ALL SELECT 'games', g.created_at FROM games g JOIN users u ON u.id = g.owner_id WHERE u.status = 'active' AND g.created_at >= $1 AND g.created_at < $2
     UNION ALL SELECT 'devlogs', d.created_at FROM devlogs d JOIN users u ON u.id = d.user_id WHERE u.status = 'active' AND d.created_at >= $1 AND d.created_at < $2
     UNION ALL SELECT 'ships', s.created_at FROM ships s JOIN users u ON u.id = s.user_id WHERE u.status = 'active' AND s.created_at >= $1 AND s.created_at < $2`,
    Math.min(r.prev.start, r.start), r.end,
  );
  const per = new Map(r.days.map((d) => [d, { day: d, signups: 0, games: 0, devlogs: 0, ships: 0, users: 0 }]));
  const prevTotals = { signups: 0, games: 0, devlogs: 0, ships: 0 };
  for (const m of made) {
    if (m.at < r.start) prevTotals[m.k]++;
    else per.get(dayOf(m.at))[m.k]++;
  }
  const usersBefore = (await db.get("SELECT COUNT(*)::int AS n FROM users WHERE status = 'active' AND created_at < $1", r.start)).n;
  let running = usersBefore;
  const days = r.days.map((d) => {
    const row = per.get(d);
    running += row.signups;
    return { ...row, users: running };
  });
  const sum = (k) => days.reduce((s, d) => s + d[k], 0);

  // Everyone, with when they first reached each step (for the funnel, retention and cohorts).
  const people = await db.all(`
    SELECT u.id, u.created_at AS signed_up,
      (u.verification_status = 'verified' AND COALESCE(u.ysws_eligible, false)) AS verified,
      u.hackatime_connected_at AS hackatime_at,
      g.at AS published_at, dl.at AS devlog_at, s.at AS shipped_at,
      a.at AS approved_at, a.second_at AS second_approved_at, a.seconds AS approved_seconds,
      o.at AS ordered_at, c.coins AS coins_earned
    FROM users u
    LEFT JOIN (SELECT owner_id, MIN(created_at) AS at FROM games GROUP BY owner_id) g ON g.owner_id = u.id
    LEFT JOIN (SELECT user_id, MIN(created_at) AS at FROM devlogs GROUP BY user_id) dl ON dl.user_id = u.id
    LEFT JOIN (SELECT user_id, MIN(created_at) AS at FROM ships GROUP BY user_id) s ON s.user_id = u.id
    LEFT JOIN (
      SELECT user_id, MIN(reviewed_at) AS at, (ARRAY_AGG(reviewed_at ORDER BY reviewed_at))[2] AS second_at, SUM(approved_seconds) AS seconds
      FROM ships WHERE status = 'approved' GROUP BY user_id
    ) a ON a.user_id = u.id
    LEFT JOIN (SELECT user_id, MIN(created_at) AS at FROM orders GROUP BY user_id) o ON o.user_id = u.id
    LEFT JOIN (SELECT user_id, SUM(delta) AS coins FROM ledger WHERE reason IN ('ship', 'bonus') OR (reason = 'adjust' AND delta > 0) GROUP BY user_id) c ON c.user_id = u.id
    WHERE u.status = 'active'`);
  const activity = await db.all(
    "SELECT d.user_id, d.day, d.ms FROM daily_activity d JOIN users u ON u.id = d.user_id WHERE u.status = 'active' AND d.ms > 0",
  );
  const firstCoded = new Map();
  const activeWeeks = new Map(); // user -> Set of week starts with a DAU day
  for (const a of activity) {
    const at = startOf(a.day);
    if (!firstCoded.has(a.user_id) || at < firstCoded.get(a.user_id)) firstCoded.set(a.user_id, at);
    if (a.ms >= DAU_MIN_MS) addTo(activeWeeks, a.user_id, weekOf(a.day));
  }
  for (const p of people) p.coded_at = firstCoded.get(p.id) ?? null;

  const cohort = people.filter((p) => p.signed_up >= r.start && p.signed_up < r.end);

  // Retention: of each week's signups, the share active (a DAU day) in each later week.
  const weekIndex = new Map(weeks.map((w, i) => [w.start, i]));
  const retention = weeks.map((w, i) => {
    const members = people.filter((p) => weekOf(p.signed_up) === w.start);
    const active = weeks.slice(i).map((later) => members.filter((p) => activeWeeks.get(p.id)?.has(later.start)).length);
    return { week: w.start, size: members.length, active };
  });

  // Churn, as Terra counts it: active in a week, then two full weeks with
  // no DAU day. Only finished weeks count.
  const done = weeks.filter((w) => !w.current);
  const churn = done.map((w, i) => {
    const activeIn = (week) => (week ? people.filter((p) => activeWeeks.get(p.id)?.has(week.start)) : []);
    const now = activeIn(w);
    const base = i >= 2 ? activeIn(done[i - 2]) : [];
    const churned = i >= 2 ? base.filter((p) => !activeWeeks.get(p.id).has(done[i - 1].start) && !activeWeeks.get(p.id).has(w.start)).length : null;
    const returned = i >= 1
      ? now.filter((p) => !activeWeeks.get(p.id).has(done[i - 1].start) && [...activeWeeks.get(p.id)].some((s) => (weekIndex.get(s) ?? Infinity) < i - 1)).length
      : 0;
    return { week: w.start, active: now.length, base: base.length, churned, returned };
  });

  const cohorts = weeks.map((w) => {
    const members = people.filter((p) => weekOf(p.signed_up) === w.start);
    const n = (key) => members.filter((p) => p[key] !== null && p[key] !== false).length;
    return {
      week: w.start,
      signups: members.length,
      verified: n('verified'),
      coded: n('coded_at'),
      shipped: n('shipped_at'),
      approved: n('approved_at'),
      approvedHours: hours(members.reduce((s, p) => s + (p.approved_seconds || 0) * 1000, 0)),
      coins: members.reduce((s, p) => s + (p.coins_earned || 0), 0),
    };
  }).reverse();

  // "How did you hear about Cupid?" from each person's first ship that answered it.
  const answers = await db.all(`SELECT DISTINCT ON (s.user_id) s.survey FROM ships s JOIN users u ON u.id = s.user_id
    WHERE u.status = 'active' AND s.survey LIKE '%"heard"%' ORDER BY s.user_id, s.created_at`);
  const heardCounts = new Map();
  for (const a of answers) {
    let heard = '';
    try { heard = JSON.parse(a.survey).heard || ''; } catch { /* not JSON */ }
    const key = normalizeAnswer(heard);
    if (key) heardCounts.set(key, (heardCounts.get(key) || 0) + 1);
  }
  const heardSorted = [...heardCounts].sort((a, b) => b[1] - a[1] || a[0].localeCompare(b[0]));
  const heard = heardSorted.slice(0, 10).map(([answer, n]) => ({ answer, count: n }));
  const heardOther = heardSorted.slice(10).reduce((s, [, n]) => s + n, 0);

  return json({
    range: rangeOut(r),
    totals: { ...totals, signupsInRange: sum('signups'), gamesInRange: sum('games'), devlogsInRange: sum('devlogs'), shipsInRange: sum('ships'), prev: prevTotals },
    days,
    funnel: { total: cohort.length, stages: buildFunnel(cohort) },
    retention,
    churn: {
      everActive: people.filter((p) => activeWeeks.has(p.id)).length,
      weeks: churn,
    },
    cohorts,
    heard: { answers: heardSorted.reduce((s, [, n]) => s + n, 0), top: heard, other: heardOther },
    games: await topGames(r),
  });
}

/** The games played most in the range, with plays, players, likes and comments. */
async function topGames(r) {
  const fromDay = Math.floor(r.start / DAY);
  const toDay = Math.floor((r.end - 1) / DAY);
  const top = await db.all(
    `SELECT g.id, g.title, u.username, COUNT(*)::int AS plays, COUNT(DISTINCT p.viewer)::int AS players,
       (SELECT COUNT(*) FROM likes l WHERE l.game_id = g.id AND l.created_at >= $3 AND l.created_at < $4)::int AS likes,
       (SELECT COUNT(*) FROM comments c WHERE c.game_id = g.id AND c.created_at >= $3 AND c.created_at < $4)::int AS comments
     FROM plays p JOIN games g ON g.id = p.game_id JOIN users u ON u.id = g.owner_id
     WHERE p.day >= $1 AND p.day <= $2 AND g.status = 'public'
     GROUP BY g.id, g.title, u.username ORDER BY plays DESC, g.title LIMIT 10`,
    fromDay, toDay, r.start, r.end,
  );
  const t = await db.get(
    `SELECT (SELECT COUNT(*) FROM plays WHERE day >= $1 AND day <= $2)::int AS plays,
       (SELECT COUNT(DISTINCT viewer) FROM plays WHERE day >= $1 AND day <= $2)::int AS players,
       (SELECT COUNT(*) FROM likes WHERE created_at >= $3 AND created_at < $4)::int AS likes,
       (SELECT COUNT(*) FROM comments WHERE created_at >= $3 AND created_at < $4)::int AS comments`,
    fromDay, toDay, r.start, r.end,
  );
  return { totals: t, top };
}

// ---------------------------------------------------------------------------
// Review pipeline

/**
 * GET /api/admin/analytics/review: the queue now, ships in and out each
 * day with the queue's depth, how long a decision takes, outcomes and
 * deflation, hours by stage, each reviewer, NPS and the YSWS sync.
 */
export async function analyticsReview(ctx) {
  requireRole(ctx, 'admin');
  const now = Date.now();
  const r = await parseRange(ctx.url, now);
  const weeks = programWeeks(r.firstDay, r.today);
  const ships = await db.all(`SELECT s.id, s.status, s.created_at, s.reviewed_at, s.new_seconds, s.approved_seconds, s.coins, s.bonus_coins,
      s.reviewer_id, s.reviewer_name, s.hold, s.claimed_until, s.nps, s.flag
    FROM ships s`);
  const pending = ships.filter((s) => s.status === 'pending');
  const waiting = pending.filter((s) => !s.hold);
  const waits = waiting.map((s) => now - s.created_at);
  const decided = ships.filter((s) => s.status !== 'pending' && s.reviewed_at);
  const inRange = (at) => at >= r.start && at < r.end;
  const inPrev = (at) => at >= r.prev.start && at < r.prev.end;

  const now_ = {
    waiting: waiting.length,
    waitingHours: hours(waiting.reduce((s, x) => s + x.new_seconds * 1000, 0)),
    held: { duplicate: 0, fraud: 0, admin: 0 },
    claimed: waiting.filter((s) => s.claimed_until > now).length,
    oldestHours: waits.length ? hours(Math.max(...waits)) : null,
    medianWaitHours: waits.length ? hours(median(waits)) : null,
  };
  for (const s of pending) if (s.hold) now_.held[s.hold]++;
  // Ships taken out of the queue because Hackatime banned their maker.
  now_.flagged = ships.filter((s) => s.flag).length;
  // Queue health over the last 7 days, as Stardance shows it: ships in,
  // decisions out, and how long the queue takes to clear at that pace.
  const weekAgo = now - 7 * DAY;
  now_.arrived7 = ships.filter((s) => s.created_at >= weekAgo).length;
  now_.decided7 = decided.filter((s) => s.reviewed_at >= weekAgo).length;
  now_.daysToClear = now_.decided7 ? round1(waiting.length / (now_.decided7 / 7)) : null;

  // Each day: ships in, decisions out, and how many were waiting at its end.
  const days = r.days.map((day) => {
    const s0 = startOf(day);
    const s1 = s0 + DAY;
    const end = Math.min(s1, now);
    return {
      day,
      shipped: ships.filter((s) => s.created_at >= s0 && s.created_at < s1).length,
      approved: decided.filter((s) => s.status === 'approved' && s.reviewed_at >= s0 && s.reviewed_at < s1).length,
      rejected: decided.filter((s) => s.status === 'rejected' && s.reviewed_at >= s0 && s.reviewed_at < s1).length,
      depth: ships.filter((s) => s.created_at < end && (!s.reviewed_at || s.reviewed_at >= end)).length,
    };
  });

  const turnaround = (list) => list.map((s) => s.reviewed_at - s.created_at);
  const decidedIn = decided.filter((s) => inRange(s.reviewed_at));
  const decidedPrev = decided.filter((s) => inPrev(s.reviewed_at));
  const approvedIn = decidedIn.filter((s) => s.status === 'approved');
  const outcome = (list) => {
    const approved = list.filter((s) => s.status === 'approved');
    const shippedSec = approved.reduce((s, x) => s + x.new_seconds, 0);
    const approvedSec = approved.reduce((s, x) => s + (x.approved_seconds || 0), 0);
    return {
      decided: list.length,
      approved: approved.length,
      rejected: list.length - approved.length,
      approvalRate: list.length ? approved.length / list.length : null,
      medianHours: list.length ? hours(median(turnaround(list))) : null,
      p90Hours: list.length ? hours(quantile(turnaround(list), 0.9)) : null,
      shippedHours: hours(shippedSec * 1000),
      approvedHours: hours(approvedSec * 1000),
      deflation: shippedSec ? Math.max(0, 1 - approvedSec / shippedSec) : null,
      deflatedShips: approved.filter((x) => (x.approved_seconds || 0) < x.new_seconds - 180).length,
      bonusShips: approved.filter((x) => x.bonus_coins > 0).length,
    };
  };

  // Hours by where they are now (every ship, any time).
  const sumSec = (list, key) => list.reduce((s, x) => s + (x[key] || 0), 0);
  const approvedAll = decided.filter((s) => s.status === 'approved');
  const unshipped = await db.get(`SELECT COALESCE(SUM(g.hackatime_new_seconds), 0) AS seconds, COUNT(*) FILTER (WHERE g.hackatime_new_seconds > 0)::int AS games
    FROM games g JOIN users u ON u.id = g.owner_id
    WHERE u.status = 'active' AND NOT EXISTS (SELECT 1 FROM ships s WHERE s.game_id = g.id AND s.status = 'pending')`);
  const stages = [
    { key: 'unshipped', name: 'Not shipped yet', hours: hours(unshipped.seconds * 1000), ships: null, games: unshipped.games },
    { key: 'waiting', name: 'Waiting for review', hours: hours(sumSec(waiting, 'new_seconds') * 1000), ships: waiting.length },
    { key: 'held', name: 'Held for an admin', hours: hours(sumSec(pending.filter((s) => s.hold), 'new_seconds') * 1000), ships: pending.length - waiting.length },
    { key: 'approved', name: 'Approved', hours: hours(sumSec(approvedAll, 'approved_seconds') * 1000), ships: approvedAll.length },
    { key: 'cut', name: 'Cut at review', hours: hours(Math.max(0, sumSec(approvedAll, 'new_seconds') - sumSec(approvedAll, 'approved_seconds')) * 1000), ships: approvedAll.filter((x) => (x.approved_seconds || 0) < x.new_seconds - 180).length },
    { key: 'rejected', name: 'Sent back', hours: hours(sumSec(decided.filter((s) => s.status === 'rejected'), 'new_seconds') * 1000), ships: decided.length - approvedAll.length },
  ];

  // Each reviewer, for decisions in the range.
  const sends = await db.all(
    `SELECT u.id, COUNT(*)::int AS n FROM admin_log l JOIN users u ON l.actor = '@' || u.username
     WHERE l.action IN ('send-admin', 'send-fraud') AND l.at >= $1 AND l.at < $2 GROUP BY u.id`,
    r.start, r.end,
  );
  const sent = new Map(sends.map((s) => [s.id, s.n]));
  const byReviewer = new Map();
  for (const s of decidedIn) {
    const key = s.reviewer_id ?? 'token';
    if (!byReviewer.has(key)) byReviewer.set(key, { id: s.reviewer_id, name: s.reviewer_name || 'admin token', list: [] });
    byReviewer.get(key).list.push(s);
  }
  for (const [id, n] of sent) {
    if (!byReviewer.has(id)) {
      const u = await db.get('SELECT display_name, username FROM users WHERE id = $1', id);
      byReviewer.set(id, { id, name: u?.display_name || u?.username || String(id), list: [] });
    }
  }
  const reviewers = [...byReviewer.values()].map(({ id, name, list }) => {
    const o = outcome(list);
    const approved = list.filter((s) => s.status === 'approved');
    const base = approved.reduce((s, x) => s + (x.coins - x.bonus_coins), 0);
    const bonus = approved.reduce((s, x) => s + x.bonus_coins, 0);
    return {
      id, name,
      decided: o.decided, approved: o.approved, rejected: o.rejected, approvalRate: o.approvalRate,
      approvedHours: o.approvedHours, deflation: o.deflation, medianHours: o.medianHours,
      multiplier: base > 0 ? Math.round(((base + bonus) / base) * 100) / 100 : null,
      sent: sent.get(id) || 0,
      lastAt: list.length ? Math.max(...list.map((s) => s.reviewed_at)) : null,
    };
  }).sort((a, b) => b.decided - a.decided || b.sent - a.sent || a.name.localeCompare(b.name));

  // NPS: answers on ships made in the range, and per program week.
  const npsOf = (list) => {
    const answered = list.filter((s) => s.nps !== null && s.nps !== undefined);
    const promoters = answered.filter((s) => s.nps >= 9).length;
    const detractors = answered.filter((s) => s.nps <= 6).length;
    return {
      answers: answered.length,
      promoters, detractors, passives: answered.length - promoters - detractors,
      score: answered.length ? Math.round(((promoters - detractors) / answered.length) * 100) : null,
      average: answered.length ? round1(answered.reduce((s, x) => s + x.nps, 0) / answered.length) : null,
      ratings: Array.from({ length: 11 }, (_, i) => answered.filter((s) => s.nps === i).length),
    };
  };
  const shippedIn = ships.filter((s) => inRange(s.created_at));

  const sync = await db.get(`SELECT COUNT(*) FILTER (WHERE status = 'waiting')::int AS waiting,
    COUNT(*) FILTER (WHERE status = 'failed')::int AS failed, COUNT(*) FILTER (WHERE status = 'done')::int AS done FROM sync_queue`);

  return json({
    range: rangeOut(r),
    now: now_,
    days,
    outcomes: { ...outcome(decidedIn), prev: outcome(decidedPrev), shipped: shippedIn.length },
    timingWeeks: weeks.map((w) => {
      const list = decided.filter((s) => s.reviewed_at >= startOf(w.start) && s.reviewed_at < startOf(w.end) + DAY);
      return { week: w.start, current: w.current, decided: list.length, medianHours: list.length ? hours(median(turnaround(list))) : null, p90Hours: list.length ? hours(quantile(turnaround(list), 0.9)) : null };
    }),
    stages,
    reviewers,
    nps: {
      ...npsOf(shippedIn),
      prev: npsOf(ships.filter((s) => inPrev(s.created_at))),
      weeks: weeks.map((w) => ({ week: w.start, current: w.current, ...npsOf(ships.filter((s) => weekOf(s.created_at) === w.start)) })),
    },
    approvedInRange: approvedIn.length,
    sync,
  });
}

// ---------------------------------------------------------------------------
// Economy

/**
 * GET /api/admin/analytics/economy: coins earned and spent (per week and in
 * the range), what they cost per approved hour against the prize budget,
 * the shop's orders and items, and what people want.
 */
export async function analyticsEconomy(ctx) {
  requireRole(ctx, 'admin');
  const now = Date.now();
  const r = await parseRange(ctx.url, now);
  const weeks = programWeeks(r.firstDay, r.today);
  const pricing = pricingOf(ctx.config);

  const ledger = await db.all('SELECT l.delta, l.reason, l.created_at FROM ledger l JOIN users u ON u.id = l.user_id');
  const earned = (l) => (l.reason === 'ship' || l.reason === 'bonus' || (l.reason === 'adjust' && l.delta > 0) ? l.delta : 0);
  const spent = (l) => (l.reason === 'order' || l.reason === 'refund' ? -l.delta : 0);
  const sumIf = (pred, f) => ledger.reduce((s, l) => s + (pred(l.created_at) ? f(l) : 0), 0);
  const all = () => true;
  const inRange = (at) => at >= r.start && at < r.end;
  const inPrev = (at) => at >= r.prev.start && at < r.prev.end;

  const approved = await db.all("SELECT reviewed_at, approved_seconds, coins FROM ships WHERE status = 'approved' AND reviewed_at IS NOT NULL");
  const approvedHoursIf = (pred) => hours(approved.reduce((s, x) => s + (pred(x.reviewed_at) ? (x.approved_seconds || 0) * 1000 : 0), 0));
  const shipCoinsIf = (pred) => approved.reduce((s, x) => s + (pred(x.reviewed_at) ? x.coins || 0 : 0), 0);
  const perHour = (pred) => {
    const h = approvedHoursIf(pred);
    return h > 0 ? Math.round((shipCoinsIf(pred) / h) * 10) / 10 : null;
  };

  const balances = await db.get(`SELECT COUNT(*) FILTER (WHERE b > 0)::int AS holders, COALESCE(SUM(b) FILTER (WHERE b > 0), 0) AS coins
    FROM (SELECT SUM(delta) AS b FROM ledger GROUP BY user_id) t`);

  const orders = await db.all(`SELECT o.id, o.user_id, o.item_id, o.item_name, o.price, o.quantity, o.status, o.created_at, o.updated_at
    FROM orders o JOIN users u ON u.id = o.user_id`);
  const ordersIn = orders.filter((o) => inRange(o.created_at));
  const kept = (list) => list.filter((o) => o.status !== 'rejected');
  const pendingAges = orders.filter((o) => o.status === 'pending').map((o) => now - o.created_at);
  const fulfilTimes = ordersIn.filter((o) => o.status === 'fulfilled').map((o) => o.updated_at - o.created_at);
  const items = new Map();
  for (const o of kept(ordersIn)) {
    const key = o.item_id ?? `name:${o.item_name}`;
    if (!items.has(key)) items.set(key, { name: o.item_name, quantity: 0, coins: 0, buyers: new Set() });
    const it = items.get(key);
    it.quantity += o.quantity || 1;
    it.coins += o.price;
    it.buyers.add(o.user_id);
  }
  const wanted = await db.all(`SELECT i.name, COUNT(*)::int AS pins, i.price, i.active FROM shop_pins p JOIN shop_items i ON i.id = p.item_id
    GROUP BY i.id, i.name, i.price, i.active ORDER BY pins DESC, i.name LIMIT 10`);
  const votes = await db.all(`SELECT p.name, p.open, COUNT(v.user_id)::int AS votes FROM shop_proposals p LEFT JOIN shop_votes v ON v.proposal_id = p.id
    GROUP BY p.id, p.name, p.open ORDER BY p.open DESC, votes DESC, p.name LIMIT 10`);

  const orderDays = r.days.map((day) => {
    const s0 = startOf(day);
    const s1 = s0 + DAY;
    const on = (at) => at >= s0 && at < s1;
    return {
      day,
      earned: sumIf(on, earned),
      spent: sumIf(on, spent),
      ordered: orders.filter((o) => o.status !== 'rejected' && on(o.created_at)).length,
      fulfilled: orders.filter((o) => o.status === 'fulfilled' && on(o.updated_at)).length,
    };
  });

  const summary = (list) => {
    const k = kept(list);
    return { orders: k.length, coins: k.reduce((s, o) => s + o.price, 0), buyers: new Set(k.map((o) => o.user_id)).size };
  };

  return json({
    range: rangeOut(r),
    pricing,
    totals: {
      earned: sumIf(all, earned),
      spent: sumIf(all, spent),
      outstanding: balances.coins,
      holders: balances.holders,
      approvedHours: approvedHoursIf(all),
      coinsPerHour: perHour(all),
    },
    inRange: {
      earned: sumIf(inRange, earned), spent: sumIf(inRange, spent),
      approvedHours: approvedHoursIf(inRange), coinsPerHour: perHour(inRange),
      prev: { earned: sumIf(inPrev, earned), spent: sumIf(inPrev, spent), approvedHours: approvedHoursIf(inPrev), coinsPerHour: perHour(inPrev) },
    },
    days: orderDays,
    weeks: weeks.map((w) => {
      const inWeek = (at) => at >= startOf(w.start) && at < startOf(w.end) + DAY;
      return { week: w.start, current: w.current, earned: sumIf(inWeek, earned), spent: sumIf(inWeek, spent), approvedHours: approvedHoursIf(inWeek), coinsPerHour: perHour(inWeek) };
    }),
    shop: {
      ...summary(ordersIn),
      prev: summary(orders.filter((o) => inPrev(o.created_at))),
      byStatus: { pending: ordersIn.filter((o) => o.status === 'pending').length, fulfilled: ordersIn.filter((o) => o.status === 'fulfilled').length, rejected: ordersIn.filter((o) => o.status === 'rejected').length },
      pendingNow: pendingAges.length,
      oldestPendingDays: pendingAges.length ? round1(Math.max(...pendingAges) / DAY) : null,
      medianFulfilDays: fulfilTimes.length ? round1(median(fulfilTimes) / DAY) : null,
      items: [...items.values()].map((it) => ({ name: it.name, quantity: it.quantity, coins: it.coins, buyers: it.buyers.size })).sort((a, b) => b.coins - a.coins || a.name.localeCompare(b.name)).slice(0, 15),
      wanted,
      votes,
    },
  });
}
