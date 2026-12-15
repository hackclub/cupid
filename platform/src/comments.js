// Comments under a game: plain text (1 to 1000 characters) from people who
// are signed in on the site, newest first, a page at a time. The author, the
// game's owner and admins can delete a comment. Anyone signed in can report
// one, like a game: REPORT_THRESHOLD open reports from different people hide
// it until an admin restores or deletes it (admin.js). Accounts that
// Hackatime banned can't comment, and comments by banned accounts don't
// show. People like comments as they like games (one like each, never their
// own, and never for coins).

import { HttpError, json, readJson, readOptionalJson } from './http.js';
import { db, rateLimit } from './db.js';
import { notify } from './notifications.js';
import { avatarUrl, currentUser, hasRole, ipHash, isAdminToken, requireUser } from './auth.js';
import { visibleRow } from './games.js';
import { checkAddress } from './bans.js';
import { logAction } from './log.js';
import { LIMITS, REPORT_REASONS, cleanNote, cleanText } from './validate.js';

const PAGE = 20;
const MAX_PAGE = 50;

export const SELECT_COMMENT = `SELECT c.*, u.username, u.display_name, u.avatar, u.status AS user_status, g.owner_id AS game_owner
  FROM comments c JOIN users u ON u.id = c.user_id JOIN games g ON g.id = c.game_id`;

/** Whether this request may delete the comment: its author, the game's owner, or an admin. */
function mayDelete(ctx, row) {
  if (isAdminToken(ctx)) return true;
  const user = currentUser(ctx);
  return Boolean(user && (row.user_id === user.id || row.game_owner === user.id || hasRole(user, 'admin')));
}

/** A comment as pages see it. yours, canDelete and liked are about whoever asks. */
export function commentView(row, ctx, liked = false) {
  const user = currentUser(ctx);
  return {
    id: row.id,
    gameId: row.game_id,
    body: row.body,
    createdAt: row.created_at,
    likes: row.likes ?? 0,
    liked: Boolean(user && liked),
    author: { username: row.username, displayName: row.display_name, avatar: avatarUrl(row, ctx.origin) },
    yours: Boolean(user && row.user_id === user.id),
    canDelete: mayDelete(ctx, row),
  };
}

async function commentRow(id) {
  const n = Number(id);
  if (!Number.isSafeInteger(n)) return null;
  return db.get(`${SELECT_COMMENT} WHERE c.id = $1`, n);
}

/**
 * GET /api/games/<id>/comments?cursor=&limit=: newest first, at most 50 at a
 * time. cursor is the `next` of the page before (the id to go below).
 * Answers {comments, next}.
 */
export async function listComments(ctx, id) {
  await visibleRow(ctx, id);
  const limit = Math.min(MAX_PAGE, Math.max(1, Number.parseInt(ctx.url.searchParams.get('limit'), 10) || PAGE));
  const cursor = Number.parseInt(ctx.url.searchParams.get('cursor'), 10);
  const before = Number.isSafeInteger(cursor) && cursor > 0 ? cursor : null;
  const rows = await db.all(`${SELECT_COMMENT} WHERE c.game_id = $1 AND c.status = 'public' AND u.status = 'active'
    ${before ? 'AND c.id < $3' : ''} ORDER BY c.id DESC LIMIT $2`, id, limit + 1, ...(before ? [before] : []));
  const page = rows.slice(0, limit);
  const user = currentUser(ctx);
  const liked = new Set();
  if (user && page.length) {
    const mine = await db.all(`SELECT comment_id FROM comment_likes WHERE user_id = $1 AND comment_id IN (${page.map((_, i) => `$${i + 2}`).join(', ')})`,
      user.id, ...page.map((r) => r.id));
    for (const m of mine) liked.add(String(m.comment_id));
  }
  return json({
    comments: page.map((r) => commentView(r, ctx, liked.has(String(r.id)))),
    next: rows.length > limit ? String(page.at(-1).id) : null,
  });
}

/** POST /api/games/<id>/comments {body}: on the site only. Answers {comment}. */
export async function postComment(ctx, id) {
  const user = requireUser(ctx);
  const body = await readJson(ctx.request);
  const text = cleanText('body', body.body, LIMITS.comment, { required: true, label: 'comment' });
  const game = await visibleRow(ctx, id);
  if (game.status !== 'public') throw new HttpError(409, 'This game is hidden right now, so nobody can comment on it.', { code: 'hidden' });
  if (user.hackatime_trust === 'red') {
    throw new HttpError(403, 'Hackatime has banned this account, so it can’t comment here.', { code: 'hackatime-banned' });
  }
  await checkAddress(ctx, 'comment');
  await rateLimit(`comment:u:${user.id}`, ctx.config.commentLimit, 'commented');
  let added;
  try {
    added = await db.tx(async () => {
      const row = await db.get('INSERT INTO comments (game_id, user_id, body, created_at) VALUES ($1, $2, $3, $4) RETURNING id', id, user.id, text, Date.now());
      await notify(game.owner_id, 'comment', { actorId: user.id, gameId: id, commentId: row.id, params: { title: game.title } });
      return row;
    });
  } catch (e) {
    if (e.code === '23503') throw new HttpError(404, "This game doesn't exist, or it was deleted.");
    throw e;
  }
  return json({ comment: commentView(await commentRow(added.id), ctx) }, 201);
}

/** DELETE /api/comments/<id>: its author, the game's owner, or an admin (logged). */
export async function deleteComment(ctx, id) {
  const row = await commentRow(id);
  if (!row) throw new HttpError(404, 'That comment doesn’t exist.');
  let actor = null;
  if (isAdminToken(ctx)) {
    actor = 'admin token';
  } else {
    const user = requireUser(ctx);
    if (row.user_id !== user.id && row.game_owner !== user.id && !hasRole(user, 'admin')) {
      throw new HttpError(403, 'Only the person who wrote it, the owner of the game and admins can delete a comment.');
    }
    if (row.user_id !== user.id && row.game_owner !== user.id) actor = `@${user.username}`;
  }
  await db.run('DELETE FROM comments WHERE id = $1', row.id);
  if (actor) await logAction(actor, 'delete-comment', `comment:${row.id}`, `on game:${row.game_id}, by @${row.username}`);
  return json({ id: row.id, deleted: true });
}

/**
 * POST /api/comments/<id>/like {liked}: likes the comment (true) or takes
 * the like back (false); with no body, it flips. One like per account and
 * comment, and nobody likes their own. Answers {id, liked, likes}.
 */
export async function likeComment(ctx, id) {
  const user = requireUser(ctx);
  const body = await readOptionalJson(ctx.request);
  if ('liked' in body && typeof body.liked !== 'boolean') throw new HttpError(422, 'liked must be true or false.', { field: 'liked' });
  const row = await commentRow(id);
  if (!row || row.status !== 'public' || row.user_status !== 'active') throw new HttpError(404, 'That comment doesn’t exist.');
  await visibleRow(ctx, row.game_id);
  if (row.user_id === user.id) throw new HttpError(403, 'You can’t like your own comment.', { code: 'own-comment' });
  await checkAddress(ctx, 'like comments');
  await rateLimit(`comment-like:u:${user.id}`, ctx.config.likeLimit, 'liked comments');
  const liked = typeof body.liked === 'boolean' ? body.liked
    : !await db.get('SELECT 1 FROM comment_likes WHERE comment_id = $1 AND user_id = $2', row.id, user.id);
  try {
    if (liked) await db.run('INSERT INTO comment_likes (comment_id, user_id, created_at) VALUES ($1, $2, $3) ON CONFLICT DO NOTHING', row.id, user.id, Date.now());
    else await db.run('DELETE FROM comment_likes WHERE comment_id = $1 AND user_id = $2', row.id, user.id);
  } catch (e) {
    if (e.code === '23503') throw new HttpError(404, 'That comment doesn’t exist.');
    throw e;
  }
  const fresh = await db.get('SELECT likes FROM comments WHERE id = $1', row.id);
  return json({ id: row.id, liked, likes: fresh?.likes ?? 0 });
}

/**
 * POST /api/comments/<id>/report {reason, note}: anyone signed in, once
 * while their report is open. Answers {ok, hidden, alreadyReported?}.
 */
export async function reportComment(ctx, id) {
  const { config } = ctx;
  const user = requireUser(ctx);
  const body = await readJson(ctx.request);
  const reason = REPORT_REASONS.find((r) => r.id === body?.reason);
  if (!reason) throw new HttpError(422, `Pick a reason: ${REPORT_REASONS.map((r) => r.id).join(', ')}.`, { field: 'reason' });
  const note = cleanNote(body.note);

  const row = await commentRow(id);
  if (!row || row.user_status !== 'active') throw new HttpError(404, 'That comment doesn’t exist.');
  await visibleRow(ctx, row.game_id);
  if (row.status !== 'public') return json({ ok: true, hidden: true });
  if (row.user_id === user.id) throw new HttpError(409, 'That’s your own comment. You can delete it instead.', { code: 'own-comment' });

  const who = `u:${user.id}`;
  await checkAddress(ctx, 'report comments');
  await rateLimit(`report:ip:${ipHash(ctx)}`, config.reportLimit, 'sent reports');
  await rateLimit(`report:${who}`, config.reportLimit, 'sent reports');
  const added = await db.run(`INSERT INTO comment_reports (comment_id, reason, note, reporter, created_at) VALUES ($1, $2, $3, $4, $5)
    ON CONFLICT (comment_id, reporter) WHERE NOT resolved DO NOTHING`, row.id, reason.id, note, who, Date.now());
  if (!added.rowCount) return json({ ok: true, hidden: false, alreadyReported: true });
  // Counted and hidden in one statement, so the report that crosses the threshold hides it.
  const hid = await db.run(`UPDATE comments SET status = 'hidden' WHERE id = $1 AND status = 'public'
    AND (SELECT COUNT(DISTINCT reporter) FROM comment_reports WHERE comment_id = $1 AND NOT resolved) >= $2`, row.id, config.reportThreshold);
  return json({ ok: true, hidden: hid.rowCount > 0 });
}
