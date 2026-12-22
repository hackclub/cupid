// Staff endpoints. Admins (users.role = 'admin', signed in on the site) and
// ADMIN_TOKEN (Authorization: Bearer, for scripts/admin.mjs). Reviewers
// have their own endpoints (ships.js). Everything is written to admin_log.

import { HttpError, decodePart, json, readJson, readOptionalJson } from './http.js';
import { db } from './db.js';
import { ROLES, ipHashOf, lockUser, publicUser, requireRole, verificationOf } from './auth.js';
import { DEFAULT_BAN_DAYS, addressesOf, banAddresses, listAddressBans, unbanAddresses } from './bans.js';
import { galleryState, getRow, publicGame, removeGame, setGalleryOpen } from './games.js';
import { deleteUser, removeAvatar } from './account.js';
import { fetchIdentity } from './hackclub.js';
import { addEntry, balanceOf } from './ledger.js';
import { notify } from './notifications.js';
import { logAction } from './log.js';
import { runSyncOnce } from './airtable.js';
import { dauStats } from './heartbeats.js';
import { storageBackend } from './storage.js';

const requireAdmin = (ctx) => requireRole(ctx, 'admin');

async function requireGame(id) {
  const row = await getRow(id);
  if (!row) throw new HttpError(404, 'There’s no game with that id.');
  return row;
}

async function requireAccount(username) {
  const name = decodePart(username);
  const user = name === null ? null : await db.get('SELECT * FROM users WHERE username = $1', name.toLowerCase());
  if (!user) throw new HttpError(404, 'There’s no account with that username.');
  return user;
}

/** GET /api/admin/stats: the numbers on top of /admin. */
export async function adminStats(ctx) {
  requireAdmin(ctx);
  const n = await db.get(`SELECT
    (SELECT COUNT(*) FROM users) AS users,
    (SELECT COUNT(*) FROM users WHERE verification_status = 'verified' AND ysws_eligible) AS verified,
    (SELECT COUNT(*) FROM games WHERE status = 'public') AS games,
    (SELECT COUNT(*) FROM devlogs) AS devlogs,
    (SELECT COUNT(*) FROM ships WHERE status = 'pending') AS ships_pending,
    (SELECT COUNT(*) FROM ships WHERE status = 'pending' AND hold IS NOT NULL) AS ships_held,
    (SELECT COUNT(*) FROM ships WHERE status = 'approved') AS ships_approved,
    (SELECT COALESCE(SUM(approved_seconds), 0) FROM ships WHERE status = 'approved') AS seconds_approved,
    (SELECT COALESCE(SUM(delta), 0) FROM ledger WHERE reason IN ('ship', 'bonus', 'adjust') AND delta > 0) AS coins_out,
    (SELECT COALESCE(SUM(delta), 0) FROM ledger WHERE reason IN ('order', 'refund')) AS coins_spent,
    (SELECT COUNT(*) FROM orders WHERE status = 'pending') AS orders_pending,
    (SELECT COUNT(DISTINCT game_id) FROM reports WHERE NOT resolved) AS reports_open,
    (SELECT COUNT(*) FROM comments WHERE status = 'hidden' OR id IN (SELECT comment_id FROM comment_reports WHERE NOT resolved)) AS comments_reported,
    (SELECT COUNT(*) FROM sync_queue WHERE status = 'waiting') AS sync_waiting,
    (SELECT COUNT(*) FROM sync_queue WHERE status = 'failed') AS sync_failed,
    (SELECT COUNT(*) FROM files) AS files,
    (SELECT COALESCE(SUM(size), 0) FROM files) AS file_bytes,
    (SELECT COUNT(*) FROM ships WHERE flag IS NOT NULL) AS ships_flagged,
    (SELECT COUNT(*) FROM ships WHERE nps IS NOT NULL) AS nps_answers,
    (SELECT COUNT(*) FROM ships WHERE nps >= 9) AS nps_promoters,
    (SELECT COUNT(*) FROM ships WHERE nps <= 6) AS nps_detractors`);
  return json({
    users: n.users,
    verified: n.verified,
    games: n.games,
    devlogs: n.devlogs,
    shipsPending: n.ships_pending,
    shipsHeld: n.ships_held,
    shipsApproved: n.ships_approved,
    hoursApproved: Math.round((n.seconds_approved / 3600) * 10) / 10,
    coinsOut: n.coins_out,
    coinsSpent: -n.coins_spent,
    ordersPending: n.orders_pending,
    reportsOpen: n.reports_open,
    commentsReported: n.comments_reported,
    syncWaiting: n.sync_waiting,
    syncFailed: n.sync_failed,
    airtable: Boolean(ctx.config.airtable),
    files: { count: n.files, bytes: n.file_bytes, storage: storageBackend() },
    shipsFlagged: n.ships_flagged,
    gallery: await galleryState(),
    dau: await dauStats(),
    // "How likely are you to recommend Cupid to a friend?" from the ship form:
    // the share of 9s and 10s minus the share of 0 to 6, in percent.
    nps: {
      score: n.nps_answers ? Math.round(((n.nps_promoters - n.nps_detractors) / n.nps_answers) * 100) : null,
      answers: n.nps_answers,
      promoters: n.nps_promoters,
      detractors: n.nps_detractors,
    },
  });
}

/**
 * POST /api/admin/gallery {open}: opens the gallery (the public list of
 * games and the devlogs feed), or closes it again. Answers with its state.
 */
export async function adminGallery(ctx) {
  const { actor } = requireAdmin(ctx);
  const body = await readJson(ctx.request);
  if (typeof body.open !== 'boolean') throw new HttpError(422, 'Send {"open": true} to open the gallery, or {"open": false} to close it.', { field: 'open' });
  await db.tx(async () => {
    await setGalleryOpen(body.open);
    await logAction(actor, body.open ? 'open-gallery' : 'close-gallery', 'gallery');
  });
  return json(await galleryState());
}

// ---------------------------------------------------------------------------
// Games, comments and reports

const reportView = (r) => ({ reason: r.reason, note: r.note, reporter: r.reporter.startsWith('u:') ? 'account' : 'visitor', createdAt: r.created_at });

/**
 * Comments that are hidden or have open reports, with their reports, most
 * reported first (at most 200).
 */
async function reportedComments() {
  const comments = await db.all(
    `SELECT c.*, u.username, u.display_name, u.status AS user_status, g.title AS game_title,
       COUNT(r.id) AS open_reports, MAX(r.created_at) AS last_report
     FROM comments c
     JOIN users u ON u.id = c.user_id
     JOIN games g ON g.id = c.game_id
     LEFT JOIN comment_reports r ON r.comment_id = c.id AND NOT r.resolved
     GROUP BY c.id, u.id, g.id
     HAVING c.status <> 'public' OR COUNT(r.id) > 0
     ORDER BY open_reports DESC, last_report DESC NULLS LAST
     LIMIT 200`);
  const reports = comments.length ? await db.all(`SELECT comment_id, reason, note, reporter, created_at FROM comment_reports
    WHERE comment_id = ANY($1::bigint[]) AND NOT resolved ORDER BY created_at DESC`, comments.map((c) => c.id)) : [];
  return comments.map((c) => ({
    id: c.id,
    gameId: c.game_id,
    gameTitle: c.game_title,
    body: c.body,
    author: { username: c.username, displayName: c.display_name, status: c.user_status },
    status: c.status,
    createdAt: c.created_at,
    openReports: c.open_reports,
    reports: reports.filter((r) => r.comment_id === c.id).slice(0, 50).map(reportView),
  }));
}

/**
 * Games that are hidden or have open reports, with their reports, most
 * reported first; and the same for comments: {games, comments}.
 */
export async function adminReports(ctx) {
  requireAdmin(ctx);
  const games = await db.all(
    `SELECT g.*, u.username AS owner_username, u.display_name AS owner_name, u.status AS owner_status,
       COUNT(r.id) AS open_reports, MAX(r.created_at) AS last_report
     FROM games g
     LEFT JOIN users u ON u.id = g.owner_id
     LEFT JOIN reports r ON r.game_id = g.id AND NOT r.resolved
     GROUP BY g.id, u.id
     HAVING g.status <> 'public' OR COUNT(r.id) > 0
     ORDER BY open_reports DESC, last_report DESC NULLS LAST
     LIMIT 200`);
  const reports = games.length ? await db.all(`SELECT game_id, reason, note, reporter, created_at FROM reports
    WHERE game_id = ANY($1::text[]) AND NOT resolved ORDER BY created_at DESC`, games.map((g) => g.id)) : [];
  return json({
    games: games.map((g) => ({
      ...publicGame(g, ctx.origin),
      owner: g.owner_username ? { username: g.owner_username, displayName: g.owner_name, status: g.owner_status } : null,
      status: g.status,
      hiddenBy: g.hidden_by,
      openReports: g.open_reports,
      reports: reports.filter((r) => r.game_id === g.id).slice(0, 50).map(reportView),
    })),
    comments: await reportedComments(),
  });
}

/** POST /api/admin/comments/<id>/restore: shows a hidden comment again and closes its open reports. */
export async function adminRestoreComment(ctx, id) {
  const { actor } = requireAdmin(ctx);
  const done = await db.tx(async () => {
    const row = await db.get("UPDATE comments SET status = 'public' WHERE id = $1 RETURNING id", Number(id));
    if (!row) return null;
    await db.run('UPDATE comment_reports SET resolved = true WHERE comment_id = $1 AND NOT resolved', row.id);
    await logAction(actor, 'restore-comment', `comment:${row.id}`);
    return row;
  });
  if (!done) throw new HttpError(404, 'That comment doesn’t exist.');
  return json({ id: done.id, status: 'public' });
}

export async function adminHide(ctx, id) {
  const { actor } = requireAdmin(ctx);
  await requireGame(id);
  await db.run("UPDATE games SET status = 'hidden', hidden_by = 'admin' WHERE id = $1", id);
  await logAction(actor, 'hide', `game:${id}`);
  return json({ id, status: 'hidden' });
}

/**
 * POST /api/admin/games/<id>/listed {listed}: lists a game (in the gallery
 * and on its owner's profile) or unlists it. Shipping lists a game by itself.
 */
export async function adminListGame(ctx, id) {
  const { actor } = requireAdmin(ctx);
  await requireGame(id);
  const listed = (await readOptionalJson(ctx.request)).listed !== false;
  await db.run('UPDATE games SET listed = $1 WHERE id = $2', listed, id);
  await logAction(actor, listed ? 'list' : 'unlist', `game:${id}`);
  return json({ id, listed });
}

/** Makes a game public again and closes its open reports. */
export async function adminRestore(ctx, id) {
  const { actor } = requireAdmin(ctx);
  await requireGame(id);
  await db.tx(async () => {
    await db.run("UPDATE games SET status = 'public', hidden_by = NULL WHERE id = $1", id);
    await db.run('UPDATE reports SET resolved = true WHERE game_id = $1 AND NOT resolved', id);
    await logAction(actor, 'restore', `game:${id}`);
  });
  return json({ id, status: 'public' });
}

export async function adminDelete(ctx, id) {
  const { actor } = requireAdmin(ctx);
  const row = await requireGame(id);
  await removeGame(id);
  await logAction(actor, 'delete', `game:${id}`, row.title);
  return json({ id, deleted: true });
}

// ---------------------------------------------------------------------------
// Accounts

// A user's row for admins, with their coins (u.coins, from the query).
function userRow(u, origin) {
  return {
    ...publicUser(u, origin),
    role: u.role,
    status: u.status,
    banReason: u.ban_reason,
    verification: verificationOf(u),
    slackId: u.slack_id,
    hackatime: Boolean(u.hackatime_id),
    hackatimeTrust: u.hackatime_trust || null,
    coins: u.coins,
    createdAt: u.created_at,
  };
}

const WITH_COINS = 'SELECT u.*, (SELECT COALESCE(SUM(delta), 0) FROM ledger l WHERE l.user_id = u.id) AS coins FROM users u';

/** GET /api/admin/users?q=&role=: search by username, display name or Slack id (any case). */
export async function adminUsers(ctx) {
  requireAdmin(ctx);
  const q = (ctx.url.searchParams.get('q') || '').trim().slice(0, 60);
  const role = ctx.url.searchParams.get('role');
  const where = [];
  const binds = [];
  if (q) {
    binds.push(`%${q.replace(/[\\%_]/g, (c) => `\\${c}`)}%`, q);
    where.push(`(u.username ILIKE $${binds.length - 1} OR u.display_name ILIKE $${binds.length - 1} OR u.slack_id = $${binds.length})`);
  }
  if (ROLES.includes(role)) {
    binds.push(role);
    where.push(`u.role = $${binds.length}`);
  }
  const rows = await db.all(`${WITH_COINS} ${where.length ? `WHERE ${where.join(' AND ')}` : ''} ORDER BY u.created_at DESC LIMIT 100`, ...binds);
  return json({ users: rows.map((u) => userRow(u, ctx.origin)) });
}

/** An account, for admins: status, role, coins, games (hidden ones too), ships. */
export async function adminUser(ctx, username) {
  requireAdmin(ctx);
  const user = await requireAccount(username);
  const full = await db.get(`${WITH_COINS} WHERE u.id = $1`, user.id);
  const games = await db.all(`SELECT g.*, $1::text AS owner_username, $2::text AS owner_name, $3::text AS owner_status FROM games g
    WHERE owner_id = $4 ORDER BY created_at DESC`, user.username, user.display_name, user.status, user.id);
  const ships = await db.all('SELECT id, game_id, title, status, new_seconds, approved_seconds, coins, flag, created_at FROM ships WHERE user_id = $1 ORDER BY created_at DESC LIMIT 50', user.id);
  return json({
    user: { ...userRow(full, ctx.origin), sessions: (await db.get('SELECT COUNT(*) AS n FROM sessions WHERE user_id = $1', user.id)).n },
    games: games.map((g) => ({ ...publicGame(g, ctx.origin), status: g.status, hiddenBy: g.hidden_by })),
    ships: ships
      .map((s) => ({ id: s.id, gameId: s.game_id, gameTitle: s.title, status: s.status, hours: Math.round((s.new_seconds / 3600) * 10) / 10, approvedHours: s.approved_seconds != null ? Math.round((s.approved_seconds / 3600) * 10) / 10 : null, coins: s.coins, flag: s.flag || null, createdAt: s.created_at })),
  });
}

/**
 * GET /api/admin/users/<name>/email: someone's email, live from Hack Club Auth
 * (logged, without the email). Cupid keeps no emails, so there's none when
 * their Hack Club sign-in has run out.
 */
export async function adminUserEmail(ctx, username) {
  const { actor } = requireAdmin(ctx);
  const user = await requireAccount(username);
  let identity;
  try {
    identity = await fetchIdentity(ctx.config, user);
  } catch (e) {
    // Its message is for the person themselves.
    if (e.extra?.code !== 'hackclub-reconnect') throw e;
    throw new HttpError(409, `Hack Club gives their email again once @${user.username} signs in to Cupid again.`, { code: 'hackclub-reconnect' });
  }
  if (!identity.email) throw new HttpError(404, 'Hack Club has no email for this account.', { code: 'no-email' });
  await logAction(actor, 'view-email', `user:${user.username}`);
  return json({ username: user.username, email: identity.email });
}

/** POST /api/admin/users/<name>/role {role} */
export async function adminSetRole(ctx, username) {
  const { actor, user: me } = requireAdmin(ctx);
  const user = await requireAccount(username);
  const body = await readJson(ctx.request);
  if (!ROLES.includes(body.role)) throw new HttpError(422, `The role must be one of: ${ROLES.join(', ')}.`, { field: 'role' });
  if (me && me.id === user.id && body.role !== 'admin') throw new HttpError(409, "You can't take away your own admin role. Ask another admin.");
  await db.run('UPDATE users SET role = $1, updated_at = $2 WHERE id = $3', body.role, Date.now(), user.id);
  await logAction(actor, 'role', `user:${user.username}`, body.role);
  return json({ username: user.username, role: body.role });
}

/**
 * Bans an account: {reason, addresses, days}. It's signed out everywhere and
 * can't sign in, its profile is gone and its public games are hidden
 * (hidden_by 'ban'); its waiting ships are rejected. With addresses: true,
 * the addresses it was used from lately are banned too.
 */
export async function adminBan(ctx, username) {
  const { actor, user: me } = requireAdmin(ctx);
  const user = await requireAccount(username);
  if (me && me.id === user.id) throw new HttpError(409, "You can't ban yourself.");
  const body = await readOptionalJson(ctx.request);
  const reason = String(body.reason || '').slice(0, 500);
  const days = body.addresses ? banDays(body.days) : 0;
  // The account, then its ships, then its games: the same order a review
  // takes (ship, then game), so the two can't wait on each other.
  const now = Date.now();
  await db.tx(async () => {
    await db.run("UPDATE users SET status = 'banned', ban_reason = $1, updated_at = $2 WHERE id = $3", reason, now, user.id);
    await db.run('DELETE FROM sessions WHERE user_id = $1', user.id);
    await db.run(`UPDATE ships SET status = 'rejected', feedback = 'This account was suspended.', reviewer_name = 'moderators', reviewed_at = $1,
      claimed_by = NULL, claimed_until = NULL WHERE user_id = $2 AND status = 'pending'`, now, user.id);
    await db.run("UPDATE games SET status = 'hidden', hidden_by = 'ban' WHERE owner_id = $1 AND status = 'public'", user.id);
  });
  let addresses = 0;
  if (body.addresses) addresses = await banAddresses(await addressesOf(user.id), reason || `account ${user.username}`, days);
  await logAction(actor, 'ban', `user:${user.username}`, addresses ? `${reason} (+${addresses} addresses)` : reason);
  return json({ username: user.username, status: 'banned', addressesBanned: addresses });
}

/** Lifts a ban; games hidden by the ban come back (others stay as they are). */
export async function adminUnban(ctx, username) {
  const { actor } = requireAdmin(ctx);
  const user = await requireAccount(username);
  await db.tx(async () => {
    await db.run("UPDATE users SET status = 'active', ban_reason = NULL, updated_at = $1 WHERE id = $2", Date.now(), user.id);
    await db.run("UPDATE games SET status = 'public', hidden_by = NULL WHERE owner_id = $1 AND hidden_by = 'ban'", user.id);
    await logAction(actor, 'unban', `user:${user.username}`);
  });
  return json({ username: user.username, status: 'active' });
}

export async function adminDeleteUser(ctx, username) {
  const { actor, user: me } = requireAdmin(ctx);
  const user = await requireAccount(username);
  if (me && me.id === user.id) throw new HttpError(409, "Delete your own account from your account page.");
  await deleteUser(user.id, ctx.config);
  await logAction(actor, 'delete-user', `user:${user.username}`);
  return json({ username: user.username, deleted: true });
}

/** POST /api/admin/users/<name>/coins {delta, note}: a correction, with a reason the person sees. */
export async function adminAdjustCoins(ctx, username) {
  const { actor } = requireAdmin(ctx);
  const user = await requireAccount(username);
  const body = await readJson(ctx.request);
  const delta = Number(body.delta);
  if (!Number.isInteger(delta) || delta === 0 || Math.abs(delta) > 100000) throw new HttpError(422, 'Give a whole number of coins (not 0).', { field: 'delta' });
  const note = String(body.note || '').trim().slice(0, 300);
  if (!note) throw new HttpError(422, 'Give a reason. The person will see it in the history of their coins.', { field: 'note' });
  // With the person's row locked, like an order, so a correction and an
  // order at the same moment don't both count on the old balance.
  const coins = await db.tx(async () => {
    await lockUser(user.id);
    await addEntry(user.id, delta, 'adjust', { note, actor });
    await notify(user.id, 'coins', { params: { delta, note } });
    await logAction(actor, 'coins', `user:${user.username}`, `${delta > 0 ? '+' : ''}${delta}: ${note}`);
    return balanceOf(user.id);
  });
  return json({ username: user.username, coins });
}

/** DELETE /api/admin/users/<name>/avatar: takes someone's avatar down (logged). */
export async function adminRemoveAvatar(ctx, username) {
  const { actor } = requireAdmin(ctx);
  const user = await requireAccount(username);
  const removed = await removeAvatar(user.id);
  if (removed) await logAction(actor, 'remove-avatar', `user:${user.username}`);
  return json({ username: user.username, avatar: null, removed });
}

function banDays(days) {
  const n = days === undefined || days === null || days === '' ? DEFAULT_BAN_DAYS : Number(days);
  if (!Number.isFinite(n) || n < 0 || n > 3650) throw new HttpError(422, 'days must be between 0 (until lifted) and 3650.');
  return Math.round(n);
}

/** The hashes a ban request names: {ip} (an address), {hash}, or {username} (its recent addresses). */
async function addressTargets(ctx, body) {
  if (body.ip) return [ipHashOf(ctx.config, String(body.ip).trim())];
  if (body.hash) return [String(body.hash).trim()];
  if (body.username) return addressesOf((await requireAccount(body.username)).id);
  throw new HttpError(422, 'Give an IP address, a hash or a username.');
}

export async function adminBanAddress(ctx) {
  const { actor } = requireAdmin(ctx);
  const body = await readJson(ctx.request);
  const hashes = await addressTargets(ctx, body);
  const reason = String(body.reason || '').slice(0, 500);
  const days = banDays(body.days);
  const n = await banAddresses(hashes, reason, days);
  await logAction(actor, 'ban-address', body.username ? `user:${body.username}` : body.hash ? `hash:${body.hash}` : 'ip', `${n} address(es), ${days ? `${days} days` : 'until lifted'}${reason ? `: ${reason}` : ''}`);
  return json({ banned: n, days });
}

export async function adminUnbanAddress(ctx) {
  const { actor } = requireAdmin(ctx);
  const body = await readJson(ctx.request);
  const n = await unbanAddresses(await addressTargets(ctx, body));
  await logAction(actor, 'unban-address', body.username ? `user:${body.username}` : body.hash ? `hash:${body.hash}` : 'ip', `${n} address(es)`);
  return json({ unbanned: n });
}

export async function adminAddressBans(ctx) {
  requireAdmin(ctx);
  return json({ bans: await listAddressBans() });
}

export async function adminLog(ctx) {
  requireAdmin(ctx);
  return json({ log: await db.all('SELECT at, actor, action, target, detail FROM admin_log ORDER BY id DESC LIMIT 300') });
}

// ---------------------------------------------------------------------------
// The YSWS database sync

/** GET /api/admin/sync: the Airtable queue, newest first. */
export async function adminSync(ctx) {
  requireAdmin(ctx);
  const rows = await db.all('SELECT q.*, s.title, s.game_id FROM sync_queue q JOIN ships s ON s.id = q.ship_id ORDER BY q.id DESC LIMIT 200');
  return json({
    airtable: ctx.config.airtable ? { table: ctx.config.airtable.table, fields: ctx.config.airtable.fields } : null,
    jobs: rows.map((r) => ({ id: r.id, shipId: r.ship_id, gameId: r.game_id, title: r.title, status: r.status, attempts: r.attempts, error: r.last_error, recordId: r.record_id, nextAt: r.next_at, updatedAt: r.updated_at })),
  });
}

/** POST /api/admin/sync/<id>/retry: try a failed (or waiting) one again now. */
export async function adminSyncRetry(ctx, id) {
  const { actor } = requireAdmin(ctx);
  const now = Date.now();
  const row = await db.get(`UPDATE sync_queue SET status = 'waiting', next_at = $1, attempts = CASE WHEN status = 'failed' THEN 0 ELSE attempts END, updated_at = $1
    WHERE id = $2 RETURNING id`, now, Number(id));
  if (!row) throw new HttpError(404, 'There’s no sync job with that id.');
  await logAction(actor, 'sync-retry', `sync:${Number(id)}`);
  await runSyncOnce(ctx.config);
  const fresh = await db.get('SELECT * FROM sync_queue WHERE id = $1', Number(id));
  return json({ id: fresh.id, status: fresh.status, error: fresh.last_error, recordId: fresh.record_id });
}

/**
 * What the server sees of this request: the client address it uses for rate
 * limits, and the forwarding headers. For checking a reverse proxy setup
 * (TRUST_PROXY) after deploying.
 */
export function adminRequestInfo(ctx) {
  requireAdmin(ctx);
  const h = ctx.request.headers;
  return json({
    clientIp: ctx.ip,
    peer: ctx.peer,
    trustProxy: ctx.config.trustProxy,
    xForwardedFor: h.get('X-Forwarded-For'),
    xForwardedProto: h.get('X-Forwarded-Proto'),
    host: h.get('Host'),
    publicOrigin: ctx.config.publicOrigin,
  });
}
