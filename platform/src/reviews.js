// Reviews of reviews. A reviewer's decision on a ship (src/ships.js) doesn't
// go to the maker: it waits as a pending review until an admin opens the
// ship, changes what they want (the hours, the feedback, even the decision),
// sends it out, and grades the review. As Terra grades past decisions
// (review_spot_checks: feedback the reviewer sees, a note they don't) and
// Stardance keeps what each review earned on it (stardust_earned).
//
// Grades: 'accepted' and 'high-quality' count, and pay the reviewer
// config.ysws.reviewPay: a coin, one more when the ship was over longHours
// of new time, one more for high quality. 'declined' doesn't count. An
// admin can also put the ship back in the queue ('returned'), with feedback.
// An admin's own decisions go out at once ('direct') and pay nothing.
//
// A reviewer who sends a ship to an admin or reports possible fraud did
// some of the work too: the hold waits as a review ('held'), graded and
// paid the same way when the admin sends the ship back to the queue
// (sent_decision 'released') or decides it. 'declined' is for holds that
// weren't needed.

import { HttpError, json, readJson } from './http.js';
import { db } from './db.js';
import { addEntry } from './ledger.js';
import { logAction } from './log.js';
import { LIMITS, cleanLine, cleanText } from './validate.js';
import { notify, notifyReviewPaid } from './notifications.js';
import { hoursOf as hours } from './hours.js';

export const GRADES = ['accepted', 'high-quality', 'declined'];

const parse = (text, fallback) => {
  try {
    return JSON.parse(text);
  } catch {
    return fallback;
  }
};

/** What a review with this grade earns, for a ship with this many hours of new time. */
export function reviewPay(config, grade, shipHours) {
  if (!GRADES.includes(grade) || grade === 'declined') return 0;
  const pay = config.ysws.reviewPay;
  return pay.coins + (shipHours > pay.longHours ? pay.longBonus : 0) + (grade === 'high-quality' ? pay.qualityBonus : 0);
}

/** The ship's review that waits for an admin, or undefined. */
export const pendingReview = (shipId) => db.get("SELECT * FROM reviews WHERE ship_id = $1 AND status = 'pending'", shipId);

/**
 * An admin's grade for a pending review, from the decision's body
 * ({check: {grade, feedback, note}}): null when there's no review to grade.
 * Not accepting one needs feedback, so the reviewer learns why.
 */
export function readCheck(body, review) {
  if (!review) return null;
  const check = body.check && typeof body.check === 'object' ? body.check : {};
  if (!GRADES.includes(check.grade)) {
    throw new HttpError(422, 'Grade the review first: accepted, high quality, or not accepted.', { field: 'grade' });
  }
  const feedback = cleanText('checkFeedback', check.feedback, LIMITS.feedback, { label: 'feedback for the reviewer', required: check.grade === 'declined', words: false });
  const note = cleanText('checkNote', check.note, LIMITS.feedback, { label: 'note', words: false });
  return { grade: check.grade, feedback: feedback || null, note: note || null };
}

/** A reviewer's decision, waiting for an admin. Call inside db.tx(), after taking the ship from the queue. */
export async function addPendingReview(ship, user, decision, draft) {
  return db.get(`INSERT INTO reviews (ship_id, reviewer_id, reviewer_name, decision, draft, created_at)
    VALUES ($1, $2, $3, $4, $5, $6) RETURNING *`, ship.id, user.id, user.display_name || user.username, decision, JSON.stringify(draft), Date.now());
}

/** An admin's own decision: kept with the others, graded by nobody. Inside db.tx(). */
export async function addDirectReview(ship, user, decision, sent) {
  return db.get(`INSERT INTO reviews (ship_id, reviewer_id, reviewer_name, decision, status, sent_decision, checked_by, checked_at, created_at)
    VALUES ($1, $2, $3, $4, 'direct', $5, $3, $6, $6) RETURNING *`, ship.id, user?.id ?? null, user ? user.display_name || user.username : 'admin token', decision, sent, Date.now());
}

/**
 * Grades a pending review once its ship's decision went out (sent:
 * 'approved', 'rejected' or 'final'), and pays the reviewer what it earned.
 * Inside the decision's db.tx().
 */
export async function closeReview(config, review, ship, check, { sent, admin, actor }) {
  const coins = reviewPay(config, check.grade, hours(ship.new_seconds));
  const row = await db.get(`UPDATE reviews SET status = $1, high_quality = $2, check_feedback = $3, check_note = $4, checked_by = $5,
      checked_at = $6, sent_decision = $7, coins = $8
    WHERE id = $9 AND status = 'pending' RETURNING *`,
  check.grade === 'declined' ? 'declined' : 'accepted', check.grade === 'high-quality', check.feedback, check.note, admin, Date.now(), sent, coins, review.id);
  if (!row) throw new HttpError(409, 'Someone else checked this review just now. Reload the ship.', { code: 'changed' });
  if (coins > 0 && row.reviewer_id) {
    const note = `Your review of “${ship.title}”${check.grade === 'high-quality' ? ' (high quality)' : ''}`;
    await addEntry(row.reviewer_id, coins, 'review', { ref: `review:${row.id}`, note, actor });
    await notifyReviewPaid(row.reviewer_id, { title: ship.title, coins, highQuality: check.grade === 'high-quality' });
  } else if (check.grade === 'declined') {
    await notify(row.reviewer_id, 'review-declined', { params: { title: ship.title, feedback: check.feedback } });
  }
  await logAction(actor, 'grade-review', `review:${row.id}`, `${check.grade}, ${coins} coins`);
  return row;
}

/**
 * POST /api/review/ships/<id>/return {feedback, note}: an admin puts a ship
 * with a pending review back in the queue, for another reviewer. The
 * review doesn't count; the feedback tells the reviewer why.
 */
export async function returnReview(ctx, id, { requireAdmin }) {
  const { user, actor } = await requireAdmin(ctx);
  const body = await readJson(ctx.request);
  const feedback = cleanText('checkFeedback', body.feedback, LIMITS.feedback, { label: 'feedback for the reviewer', required: true, words: false });
  const note = cleanText('checkNote', body.note, LIMITS.feedback, { label: 'note', words: false });
  const row = await db.get(`UPDATE reviews SET status = 'returned', check_feedback = $1, check_note = $2, checked_by = $3, checked_at = $4
    WHERE ship_id = $5 AND status = 'pending' AND decision <> 'held' RETURNING *`, feedback, note || null, user ? user.display_name || user.username : 'admin token', Date.now(), Number(id));
  if (!row) throw new HttpError(409, 'This ship has no review waiting for you.', { code: 'no-review' });
  const ship = await db.get('SELECT title FROM ships WHERE id = $1', row.ship_id);
  await notify(row.reviewer_id, 'review-declined', { params: { title: ship?.title, feedback, returned: true } });
  await logAction(actor, 'return-review', `review:${row.id}`, feedback.slice(0, 200));
  return json({ returned: true });
}

/** What the reviewer sees of a review: never the admin's private note. */
function reviewView(r, origin, admin) {
  const draft = parse(r.draft, {});
  return {
    id: r.id,
    shipId: r.ship_id,
    gameId: r.game_id,
    gameTitle: r.title,
    thumbnail: r.has_thumbnail ? `${origin}/api/games/${r.game_id}/thumbnail.png?v=${r.thumbnail_v || r.version}` : null,
    reviewer: r.reviewer_name,
    decision: r.decision,
    status: r.status,
    highQuality: r.high_quality,
    feedback: r.check_feedback,
    ...(admin ? { note: r.check_note } : {}),
    checkedBy: r.checked_by,
    checkedAt: r.checked_at,
    coins: r.coins,
    createdAt: r.created_at,
    // What the reviewer wrote, and what went to the maker, to compare.
    yours: { hours: draft.hours ?? null, multiplier: draft.multiplier ?? null, feedback: draft.feedback ?? null, kind: draft.kind ?? null, reason: draft.reason ?? null },
    sent: r.sent_decision ? {
      decision: r.sent_decision,
      hours: r.ship_status === 'approved' ? hours(r.approved_seconds) : null,
      feedback: r.ship_feedback,
    } : null,
    shipHours: hours(r.new_seconds),
  };
}

const REVIEW_ROWS = `SELECT r.*, s.game_id, s.title, s.new_seconds, s.approved_seconds, s.status AS ship_status, s.feedback AS ship_feedback,
    g.has_thumbnail, g.thumbnail_v, g.version
  FROM reviews r JOIN ships s ON s.id = r.ship_id LEFT JOIN games g ON g.id = s.game_id`;

/** The counts of reviews r (a table alias). */
const stats = (r) => `COUNT(*) FILTER (WHERE ${r}.status <> 'direct') AS total,
  COUNT(*) FILTER (WHERE ${r}.status = 'pending') AS waiting,
  COUNT(*) FILTER (WHERE ${r}.status = 'accepted') AS accepted,
  COUNT(*) FILTER (WHERE ${r}.status = 'accepted' AND ${r}.high_quality) AS high_quality,
  COUNT(*) FILTER (WHERE ${r}.status = 'declined') AS declined,
  COUNT(*) FILTER (WHERE ${r}.status = 'returned') AS returned,
  COALESCE(SUM(${r}.coins), 0) AS coins`;

const statsView = (s) => ({
  total: Number(s?.total || 0),
  waiting: Number(s?.waiting || 0),
  accepted: Number(s?.accepted || 0),
  highQuality: Number(s?.high_quality || 0),
  declined: Number(s?.declined || 0),
  returned: Number(s?.returned || 0),
  coins: Number(s?.coins || 0),
});

/**
 * GET /api/review/home: the reviewer's page. Their numbers, their reviews
 * (newest first) with each one's grade and the admin's feedback, and what
 * the queue holds. Admins also get every reviewer's numbers and the reviews
 * waiting for them.
 */
export async function reviewHome(ctx, { requireReviewer, isAdmin }) {
  const { config } = ctx;
  const { user } = await requireReviewer(ctx);
  const admin = isAdmin(user);
  const mine = user
    ? (await db.all(`${REVIEW_ROWS} WHERE r.reviewer_id = $1 AND r.status <> 'direct' ORDER BY r.created_at DESC LIMIT 200`, user.id))
    : [];
  const own = user ? await db.get(`SELECT ${stats('r')} FROM reviews r WHERE r.reviewer_id = $1`, user.id) : null;
  const queue = await db.get(`SELECT
      COUNT(*) FILTER (WHERE s.hold IS NULL AND NOT EXISTS (SELECT 1 FROM reviews r WHERE r.ship_id = s.id AND r.status = 'pending')) AS open,
      COUNT(*) FILTER (WHERE EXISTS (SELECT 1 FROM reviews r WHERE r.ship_id = s.id AND r.status = 'pending')) AS checking,
      COUNT(*) FILTER (WHERE s.hold IS NOT NULL) AS held
    FROM ships s WHERE s.status = 'pending'`);
  const out = {
    stats: statsView(own),
    reviews: mine.map((r) => reviewView(r, ctx.origin, false)),
    queue: { open: Number(queue.open || 0), checking: Number(queue.checking || 0), held: admin ? Number(queue.held || 0) : 0 },
    pay: config.ysws.reviewPay,
    admin,
  };
  if (admin) {
    const waiting = await db.all(`${REVIEW_ROWS} WHERE r.status = 'pending' ORDER BY r.created_at ASC LIMIT 200`);
    const reviewers = await db.all(`SELECT r.reviewer_id, MAX(r.reviewer_name) AS name, u.username, ${stats('r')}
      FROM reviews r LEFT JOIN users u ON u.id = r.reviewer_id WHERE r.status <> 'direct'
      GROUP BY r.reviewer_id, u.username ORDER BY MAX(r.created_at) DESC LIMIT 200`);
    out.toCheck = waiting.map((r) => reviewView(r, ctx.origin, true));
    out.reviewers = reviewers.map((r) => ({ name: r.name, username: r.username, ...statsView(r) }));
  }
  return json(out);
}

/** The ship's review that waits for an admin, as the ship's review page shows it. */
export function pendingView(review, user, admin) {
  if (!review) return null;
  const yours = Boolean(user && review.reviewer_id === user.id);
  return {
    id: review.id,
    by: review.reviewer_name,
    yours,
    decision: review.decision,
    createdAt: review.created_at,
    ...(admin || yours ? { draft: parse(review.draft, {}) } : {}),
  };
}

// ---------------------------------------------------------------------------
// Feedback presets: each reviewer's own buttons under the feedback box
// (migrations/0026). The review page gets them with the ship, and saving
// replaces the whole list in one go.

const PRESETS_MAX = 30;
const PRESET_LABEL_MAX = 60;

const presetView = (r) => ({ label: r.label, body: r.body });

/** A reviewer's presets in their order ([] for the admin token, which has no account). */
export async function listPresets(user) {
  if (!user) return [];
  return (await db.all('SELECT label, body FROM review_presets WHERE user_id = $1 ORDER BY sort_order, id', user.id)).map(presetView);
}

/** PUT /api/review/presets {presets: [{label, body}]}: replaces the reviewer's list. */
export async function savePresets(ctx, { requireReviewer }) {
  const { user } = await requireReviewer(ctx);
  if (!user) throw new HttpError(400, 'Presets belong to a reviewer’s account, so sign in to save them.');
  const body = await readJson(ctx.request);
  const list = Array.isArray(body?.presets) ? body.presets : null;
  if (!list) throw new HttpError(422, 'Send the presets as a list.', { field: 'presets' });
  if (list.length > PRESETS_MAX) throw new HttpError(422, `You can keep ${PRESETS_MAX} presets at most.`, { field: 'presets' });
  const clean = list.map((p, i) => ({
    label: cleanLine(`preset-${i}-label`, p?.label ?? '', PRESET_LABEL_MAX, { required: false, label: 'preset’s name', words: false }),
    body: cleanText(`preset-${i}-body`, p?.body ?? '', LIMITS.feedback, { required: true, label: 'preset’s text', words: false }),
  }));
  const now = Date.now();
  await db.tx(async () => {
    await db.run('DELETE FROM review_presets WHERE user_id = $1', user.id);
    for (const [i, p] of clean.entries()) {
      await db.run('INSERT INTO review_presets (user_id, label, body, sort_order, created_at, updated_at) VALUES ($1, $2, $3, $4, $5, $5)', user.id, p.label, p.body, i, now);
    }
  });
  return json({ presets: clean });
}
