// Notifications: the list under the envelope in the site's banner. The
// shape and the rules are Stardance's (app/models/notification.rb and
// my/notifications_controller.rb):
// - a row per thing that happened to someone: the recipient, who did it
//   (if anyone), a type and its params;
// - nobody is told about something they did themselves;
// - seen and read are one state: opening the list marks everything read;
// - likes on one game gather into one unread row (group_key), with the
//   people who liked it in params.actorIds and their number in group_count.
// A row goes with its game or comment (ON DELETE CASCADE, migration 0017),
// and a comment that's hidden, or whose author is banned, isn't listed.
// The Slack DMs (src/slack.js) stay as they are; this is the site's copy.
//
// Types and their params:
//   ship-approved  {title, coins, feedback} game_id
//   ship-returned  {title, feedback}      game_id
//   ship-rejected  {title, feedback}      game_id (rejected for good)
//   comment        {title, body}          game_id, comment_id, actor
//   like           {title, actorIds}      game_id, actor (the latest), group_count
//   order-sent     {item, note, grant} (grant: sent as an HCB card grant)
//   order-refused  {item, note, refund}
//   coins          {delta, note}
//   review-paid    {title, coins, highQuality} group_count reviews (one unread row)
//   review-declined {title, feedback, returned}

import { db } from './db.js';
import { avatarUrl, requireUser } from './auth.js';
import { json } from './http.js';

export const LIST_LIMIT = 20;
const PREVIEW = 140;

const clip = (text, n = PREVIEW) => {
  const s = String(text ?? '').replace(/\s+/g, ' ').trim();
  return s.length > n ? `${s.slice(0, n - 1)}…` : s;
};

/**
 * Adds a notification for userId. Call it inside the db.tx() of the change
 * it's about, so both happen or neither does.
 */
export async function notify(userId, type, { actorId = null, gameId = null, commentId = null, params = {} } = {}) {
  if (!userId || (actorId && actorId === userId)) return;
  await db.run(`INSERT INTO notifications (user_id, actor_id, type, params, game_id, comment_id, created_at)
    VALUES ($1, $2, $3, $4::jsonb, $5, $6, $7)`, userId, actorId, type, JSON.stringify(params), gameId, commentId, Date.now());
}

/**
 * Someone liked a game: the owner is told once per person and game (liking
 * it again after an unlike says nothing), and likes that come in before the
 * owner opens the list join one row.
 */
export async function notifyLike(ownerId, actorId, game) {
  if (!ownerId || ownerId === actorId) return;
  const told = await db.get(`SELECT 1 FROM notifications WHERE user_id = $1 AND type = 'like' AND game_id = $2
    AND params->'actorIds' @> $3::jsonb LIMIT 1`, ownerId, game.id, JSON.stringify([actorId]));
  if (told) return;
  await db.run(`INSERT INTO notifications (user_id, actor_id, type, params, game_id, group_key, created_at)
      VALUES ($1, $2, 'like', $3::jsonb, $4, $5, $6)
    ON CONFLICT (user_id, type, group_key) WHERE read_at IS NULL AND group_key IS NOT NULL
    DO UPDATE SET actor_id = EXCLUDED.actor_id, created_at = EXCLUDED.created_at, group_count = notifications.group_count + 1,
      params = jsonb_set(notifications.params, '{actorIds}', COALESCE(notifications.params->'actorIds', '[]'::jsonb) || (EXCLUDED.params->'actorIds'))`,
  ownerId, actorId, JSON.stringify({ title: game.title, actorIds: [actorId] }), game.id, `like:${game.id}`, Date.now());
}

/**
 * A reviewer was paid for a review. Payouts that come in before they open
 * the list join one unread row, as likes do: the coins add up, group_count
 * counts the reviews, and highQuality counts the high quality ones. Inside
 * the db.tx() of the payout.
 */
export async function notifyReviewPaid(userId, { title, coins, highQuality }) {
  if (!userId) return;
  await db.run(`INSERT INTO notifications (user_id, type, params, group_key, created_at)
      VALUES ($1, 'review-paid', $2::jsonb, 'review-paid', $3)
    ON CONFLICT (user_id, type, group_key) WHERE read_at IS NULL AND group_key IS NOT NULL
    DO UPDATE SET created_at = EXCLUDED.created_at, group_count = notifications.group_count + 1,
      params = jsonb_build_object('title', EXCLUDED.params->'title',
        'coins', COALESCE((notifications.params->>'coins')::int, 0) + (EXCLUDED.params->>'coins')::int,
        'highQuality', COALESCE((notifications.params->>'highQuality')::int, 0) + (EXCLUDED.params->>'highQuality')::int)`,
  userId, JSON.stringify({ title, coins, highQuality: highQuality ? 1 : 0 }), Date.now());
}

// Rows that can be shown: not about a hidden comment, and not by a banned
// person's comment. The count of unread ones uses the same rule.
const VISIBLE = `FROM notifications n
  LEFT JOIN games g ON g.id = n.game_id
  LEFT JOIN comments c ON c.id = n.comment_id
  LEFT JOIN users a ON a.id = n.actor_id
  WHERE n.user_id = $1 AND (n.comment_id IS NULL OR (c.status = 'public' AND a.status = 'active'))`;

/** How many notifications the user hasn't read. */
export async function unreadCount(userId) {
  return Number((await db.get(`SELECT COUNT(*) AS n ${VISIBLE} AND n.read_at IS NULL`, userId)).n);
}

/** Where a notification leads on the site. */
function linkOf(n) {
  if (n.type === 'comment') return `/play/${n.game_id}#comments`;
  if (n.game_id) return `/play/${n.game_id}`;
  if (n.type === 'coins') return '/account#coins';
  if (n.type.startsWith('review-')) return '/review#my-reviews';
  if (n.type.startsWith('order-')) return '/account#orders';
  return null;
}

function view(n, origin) {
  const p = n.params || {};
  const active = n.actor_status === 'active';
  return {
    id: String(n.id),
    type: n.type,
    unread: n.read_at == null,
    createdAt: Number(n.created_at),
    link: linkOf(n),
    // The game's title as it is now, or as it was when the row was made.
    title: n.game_title ?? p.title ?? null,
    actor: n.actor_id && active
      ? { username: n.actor_username, displayName: n.actor_name, avatar: avatarUrl({ username: n.actor_username, avatar: n.actor_avatar }, origin) }
      : null,
    count: n.group_count,
    coins: p.coins ?? null,
    delta: p.delta ?? null,
    refund: p.refund ?? null,
    item: p.item ?? null,
    grant: Boolean(p.grant),
    highQuality: p.highQuality ?? null,
    returned: Boolean(p.returned),
    text: clip(n.type === 'comment' ? n.comment_body : n.type.startsWith('ship-') || n.type === 'review-declined' ? p.feedback : p.note) || null,
  };
}

/** GET /api/account/notifications: the latest ones and the unread count. Reading them is a separate POST. */
export async function listNotifications(ctx) {
  const user = requireUser(ctx);
  const rows = await db.all(`SELECT n.*, g.title AS game_title, c.body AS comment_body,
      a.username AS actor_username, a.display_name AS actor_name, a.avatar AS actor_avatar, a.status AS actor_status
    ${VISIBLE}
    ORDER BY n.created_at DESC, n.id DESC LIMIT $2`, user.id, LIST_LIMIT);
  return json({ notifications: rows.map((r) => view(r, ctx.origin)), unread: await unreadCount(user.id) });
}

/** POST /api/account/notifications/read: opening the list reads them all, as on Stardance. */
export async function readNotifications(ctx) {
  const user = requireUser(ctx);
  await db.run('UPDATE notifications SET read_at = $2 WHERE user_id = $1 AND read_at IS NULL', user.id, Date.now());
  return json({ unread: 0 });
}

/** GET /api/account/notifications/unread: only the count, which the banner asks for now and then. */
export async function countNotifications(ctx) {
  const user = requireUser(ctx);
  return json({ unread: await unreadCount(user.id) });
}
