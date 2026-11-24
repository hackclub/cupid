// Staff endpoints. Admins (users.role = 'admin', signed in on the site) and
// ADMIN_TOKEN (Authorization: Bearer, for scripts/admin.mjs). Reviewers
// have their own endpoints (ships.js). Everything is written to admin_log.

import { HttpError, decodePart, json, readJson, readOptionalJson } from './http.js';
import { db } from './db.js';
import { ROLES, ipHashOf, publicUser, requireRole, verificationOf } from './auth.js';
import { DEFAULT_BAN_DAYS, addressesOf, banAddresses, listAddressBans, unbanAddresses } from './bans.js';
import { getRow, publicGame, removeGame } from './games.js';
import { deleteUser } from './account.js';
import { addEntry, balanceOf } from './ledger.js';
import { logAction } from './log.js';
import { runSyncOnce } from './airtable.js';

const requireAdmin = (ctx) => requireRole(ctx, 'admin');

function requireGame(id) {
  const row = getRow(id);
  if (!row) throw new HttpError(404, 'There’s no game with that id.');
  return row;
}

function requireAccount(username) {
  const name = decodePart(username);
  const user = name === null ? null : db.get('SELECT * FROM users WHERE username = ?', name.toLowerCase());
  if (!user) throw new HttpError(404, 'There’s no account with that username.');
  return user;
}

/** GET /api/admin/stats: the numbers on top of /admin. */
export function adminStats(ctx) {
  requireAdmin(ctx);
  const n = (sql, ...p) => db.get(sql, ...p).n || 0;
  return json({
    users: n('SELECT COUNT(*) AS n FROM users'),
    verified: n("SELECT COUNT(*) AS n FROM users WHERE verification_status = 'verified' AND ysws_eligible = 1"),
    games: n("SELECT COUNT(*) AS n FROM games WHERE status = 'public'"),
    devlogs: n('SELECT COUNT(*) AS n FROM devlogs'),
    shipsPending: n("SELECT COUNT(*) AS n FROM ships WHERE status = 'pending'"),
    shipsApproved: n("SELECT COUNT(*) AS n FROM ships WHERE status = 'approved'"),
    hoursApproved: Math.round((n("SELECT COALESCE(SUM(approved_seconds), 0) AS n FROM ships WHERE status = 'approved'") / 3600) * 10) / 10,
    heartsOut: n("SELECT COALESCE(SUM(delta), 0) AS n FROM ledger WHERE reason IN ('ship', 'bonus', 'adjust') AND delta > 0"),
    heartsSpent: -n("SELECT COALESCE(SUM(delta), 0) AS n FROM ledger WHERE reason = 'order'") - n("SELECT COALESCE(SUM(delta), 0) AS n FROM ledger WHERE reason = 'refund'"),
    ordersPending: n("SELECT COUNT(*) AS n FROM orders WHERE status = 'pending'"),
    reportsOpen: n('SELECT COUNT(DISTINCT game_id) AS n FROM reports WHERE resolved = 0'),
    syncWaiting: n("SELECT COUNT(*) AS n FROM sync_queue WHERE status = 'waiting'"),
    syncFailed: n("SELECT COUNT(*) AS n FROM sync_queue WHERE status = 'failed'"),
    airtable: Boolean(ctx.config.airtable),
  });
}

// ---------------------------------------------------------------------------
// Games and reports

/** Games that are hidden or have open reports, with their reports, most reported first. */
export function adminReports(ctx) {
  requireAdmin(ctx);
  const games = db.all(
    `SELECT g.*, u.username AS owner_username, u.display_name AS owner_name, u.status AS owner_status,
       COUNT(r.id) AS open_reports, MAX(r.created_at) AS last_report
     FROM games g
     LEFT JOIN users u ON u.id = g.owner_id
     LEFT JOIN reports r ON r.game_id = g.id AND r.resolved = 0
     GROUP BY g.id
     HAVING g.status != 'public' OR open_reports > 0
     ORDER BY open_reports DESC, last_report DESC
     LIMIT 200`);
  return json({
    games: games.map((g) => ({
      ...publicGame(g, ctx.origin),
      owner: g.owner_username ? { username: g.owner_username, displayName: g.owner_name, status: g.owner_status } : null,
      status: g.status,
      hiddenBy: g.hidden_by,
      openReports: g.open_reports,
      reports: db.all('SELECT reason, note, reporter, created_at FROM reports WHERE game_id = ? AND resolved = 0 ORDER BY created_at DESC LIMIT 50', g.id)
        .map((r) => ({ reason: r.reason, note: r.note, reporter: r.reporter.startsWith('u:') ? 'account' : 'visitor', createdAt: r.created_at })),
    })),
  });
}

export function adminHide(ctx, id) {
  const { actor } = requireAdmin(ctx);
  requireGame(id);
  db.run("UPDATE games SET status = 'hidden', hidden_by = 'admin' WHERE id = ?", id);
  logAction(actor, 'hide', `game:${id}`);
  return json({ id, status: 'hidden' });
}

/** Makes a game public again and closes its open reports. */
export function adminRestore(ctx, id) {
  const { actor } = requireAdmin(ctx);
  requireGame(id);
  db.tx(() => {
    db.run("UPDATE games SET status = 'public', hidden_by = NULL WHERE id = ?", id);
    db.run('UPDATE reports SET resolved = 1 WHERE game_id = ? AND resolved = 0', id);
  });
  logAction(actor, 'restore', `game:${id}`);
  return json({ id, status: 'public' });
}

export async function adminDelete(ctx, id) {
  const { actor } = requireAdmin(ctx);
  const row = requireGame(id);
  await removeGame(id);
  logAction(actor, 'delete', `game:${id}`, row.title);
  return json({ id, deleted: true });
}

// ---------------------------------------------------------------------------
// Accounts

function userRow(u) {
  return {
    ...publicUser(u),
    role: u.role,
    status: u.status,
    banReason: u.ban_reason,
    verification: verificationOf(u),
    slackId: u.slack_id,
    hackatime: Boolean(u.hackatime_id),
    hearts: balanceOf(u.id),
    createdAt: u.created_at,
  };
}

/** GET /api/admin/users?q=&role=: search by username, display name or Slack id. */
export function adminUsers(ctx) {
  requireAdmin(ctx);
  const q = (ctx.url.searchParams.get('q') || '').trim().slice(0, 60);
  const role = ctx.url.searchParams.get('role');
  const where = [];
  const binds = [];
  if (q) {
    const like = `%${q.replace(/[\\%_]/g, (c) => `\\${c}`)}%`;
    where.push("(username LIKE ? ESCAPE '\\' OR display_name LIKE ? ESCAPE '\\' OR slack_id = ?)");
    binds.push(like, like, q);
  }
  if (ROLES.includes(role)) {
    where.push('role = ?');
    binds.push(role);
  }
  const rows = db.all(`SELECT * FROM users ${where.length ? `WHERE ${where.join(' AND ')}` : ''} ORDER BY created_at DESC LIMIT 100`, ...binds);
  return json({ users: rows.map(userRow) });
}

/** An account, for admins: status, role, hearts, games (hidden ones too), ships. */
export function adminUser(ctx, username) {
  requireAdmin(ctx);
  const user = requireAccount(username);
  const games = db.all(`SELECT g.*, ? AS owner_username, ? AS owner_name, ? AS owner_status FROM games g WHERE owner_id = ? ORDER BY created_at DESC`,
    user.username, user.display_name, user.status, user.id);
  return json({
    user: { ...userRow(user), sessions: db.get('SELECT COUNT(*) AS n FROM sessions WHERE user_id = ?', user.id).n },
    games: games.map((g) => ({ ...publicGame(g, ctx.origin), status: g.status, hiddenBy: g.hidden_by })),
    ships: db.all('SELECT id, game_id, title, status, new_seconds, approved_seconds, hearts, created_at FROM ships WHERE user_id = ? ORDER BY created_at DESC LIMIT 50', user.id)
      .map((s) => ({ id: s.id, gameId: s.game_id, gameTitle: s.title, status: s.status, hours: Math.round((s.new_seconds / 3600) * 10) / 10, approvedHours: s.approved_seconds != null ? Math.round((s.approved_seconds / 3600) * 10) / 10 : null, hearts: s.hearts, createdAt: s.created_at })),
  });
}

/** POST /api/admin/users/<name>/role {role} */
export async function adminSetRole(ctx, username) {
  const { actor, user: me } = requireAdmin(ctx);
  const user = requireAccount(username);
  const body = await readJson(ctx.request);
  if (!ROLES.includes(body.role)) throw new HttpError(422, `The role must be one of: ${ROLES.join(', ')}.`, { field: 'role' });
  if (me && me.id === user.id && body.role !== 'admin') throw new HttpError(409, "You can't take away your own admin role. Ask another admin.");
  db.run('UPDATE users SET role = ?, updated_at = ? WHERE id = ?', body.role, Date.now(), user.id);
  logAction(actor, 'role', `user:${user.username}`, body.role);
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
  const user = requireAccount(username);
  if (me && me.id === user.id) throw new HttpError(409, "You can't ban yourself.");
  const body = await readOptionalJson(ctx.request);
  const reason = String(body.reason || '').slice(0, 500);
  db.tx(() => {
    db.run("UPDATE users SET status = 'banned', ban_reason = ?, updated_at = ? WHERE id = ?", reason, Date.now(), user.id);
    db.run('DELETE FROM sessions WHERE user_id = ?', user.id);
    db.run("UPDATE games SET status = 'hidden', hidden_by = 'ban' WHERE owner_id = ? AND status = 'public'", user.id);
    db.run(`UPDATE ships SET status = 'rejected', feedback = 'This account was suspended.', reviewer_name = 'moderators', reviewed_at = ?,
      claimed_by = NULL, claimed_until = NULL WHERE user_id = ? AND status = 'pending'`, Date.now(), user.id);
  });
  let addresses = 0;
  if (body.addresses) addresses = banAddresses(addressesOf(user.id), reason || `account ${user.username}`, banDays(body.days));
  logAction(actor, 'ban', `user:${user.username}`, addresses ? `${reason} (+${addresses} addresses)` : reason);
  return json({ username: user.username, status: 'banned', addressesBanned: addresses });
}

/** Lifts a ban; games hidden by the ban come back (others stay as they are). */
export function adminUnban(ctx, username) {
  const { actor } = requireAdmin(ctx);
  const user = requireAccount(username);
  db.tx(() => {
    db.run("UPDATE users SET status = 'active', ban_reason = NULL, updated_at = ? WHERE id = ?", Date.now(), user.id);
    db.run("UPDATE games SET status = 'public', hidden_by = NULL WHERE owner_id = ? AND hidden_by = 'ban'", user.id);
  });
  logAction(actor, 'unban', `user:${user.username}`);
  return json({ username: user.username, status: 'active' });
}

export async function adminDeleteUser(ctx, username) {
  const { actor, user: me } = requireAdmin(ctx);
  const user = requireAccount(username);
  if (me && me.id === user.id) throw new HttpError(409, "Delete your own account from your account page.");
  await deleteUser(user.id, ctx.config);
  logAction(actor, 'delete-user', `user:${user.username}`);
  return json({ username: user.username, deleted: true });
}

/** POST /api/admin/users/<name>/hearts {delta, note}: a correction, with a reason the person sees. */
export async function adminAdjustHearts(ctx, username) {
  const { actor } = requireAdmin(ctx);
  const user = requireAccount(username);
  const body = await readJson(ctx.request);
  const delta = Number(body.delta);
  if (!Number.isInteger(delta) || delta === 0 || Math.abs(delta) > 100000) throw new HttpError(422, 'Give a whole number of hearts (not 0).', { field: 'delta' });
  const note = String(body.note || '').trim().slice(0, 300);
  if (!note) throw new HttpError(422, 'Give a reason. The person will see it in their hearts history.', { field: 'note' });
  db.tx(() => addEntry(user.id, delta, 'adjust', { note, actor }));
  logAction(actor, 'hearts', `user:${user.username}`, `${delta > 0 ? '+' : ''}${delta}: ${note}`);
  return json({ username: user.username, hearts: balanceOf(user.id) });
}

function banDays(days) {
  const n = days === undefined || days === null || days === '' ? DEFAULT_BAN_DAYS : Number(days);
  if (!Number.isFinite(n) || n < 0 || n > 3650) throw new HttpError(422, 'days must be between 0 (until lifted) and 3650.');
  return Math.round(n);
}

/** The hashes a ban request names: {ip} (an address), {hash}, or {username} (its recent addresses). */
function addressTargets(ctx, body) {
  if (body.ip) return [ipHashOf(ctx.config, String(body.ip).trim())];
  if (body.hash) return [String(body.hash).trim()];
  if (body.username) return addressesOf(requireAccount(body.username).id);
  throw new HttpError(422, 'Give an IP address, a hash or a username.');
}

export async function adminBanAddress(ctx) {
  const { actor } = requireAdmin(ctx);
  const body = await readJson(ctx.request);
  const hashes = addressTargets(ctx, body);
  const reason = String(body.reason || '').slice(0, 500);
  const days = banDays(body.days);
  const n = banAddresses(hashes, reason, days);
  logAction(actor, 'ban-address', body.username ? `user:${body.username}` : body.hash ? `hash:${body.hash}` : 'ip', `${n} address(es), ${days ? `${days} days` : 'until lifted'}${reason ? `: ${reason}` : ''}`);
  return json({ banned: n, days });
}

export async function adminUnbanAddress(ctx) {
  const { actor } = requireAdmin(ctx);
  const body = await readJson(ctx.request);
  const n = unbanAddresses(addressTargets(ctx, body));
  logAction(actor, 'unban-address', body.username ? `user:${body.username}` : body.hash ? `hash:${body.hash}` : 'ip', `${n} address(es)`);
  return json({ unbanned: n });
}

export function adminAddressBans(ctx) {
  requireAdmin(ctx);
  return json({ bans: listAddressBans() });
}

export function adminLog(ctx) {
  requireAdmin(ctx);
  return json({ log: db.all('SELECT at, actor, action, target, detail FROM admin_log ORDER BY id DESC LIMIT 300') });
}

// ---------------------------------------------------------------------------
// The YSWS database sync

/** GET /api/admin/sync: the Airtable queue, newest first. */
export function adminSync(ctx) {
  requireAdmin(ctx);
  const rows = db.all(`SELECT q.*, s.title, s.game_id FROM sync_queue q JOIN ships s ON s.id = q.ship_id ORDER BY q.id DESC LIMIT 200`);
  return json({
    airtable: ctx.config.airtable ? { table: ctx.config.airtable.table, fields: ctx.config.airtable.fields } : null,
    jobs: rows.map((r) => ({ id: r.id, shipId: r.ship_id, gameId: r.game_id, title: r.title, status: r.status, attempts: r.attempts, error: r.last_error, recordId: r.record_id, nextAt: r.next_at, updatedAt: r.updated_at })),
  });
}

/** POST /api/admin/sync/<id>/retry: try a failed (or waiting) one again now. */
export async function adminSyncRetry(ctx, id) {
  const { actor } = requireAdmin(ctx);
  const row = db.get('SELECT * FROM sync_queue WHERE id = ?', Number(id));
  if (!row) throw new HttpError(404, 'There’s no sync job with that id.');
  db.run("UPDATE sync_queue SET status = 'waiting', next_at = ?, attempts = CASE WHEN status = 'failed' THEN 0 ELSE attempts END, updated_at = ? WHERE id = ?", Date.now(), Date.now(), row.id);
  logAction(actor, 'sync-retry', `sync:${row.id}`);
  await runSyncOnce(ctx.config);
  const fresh = db.get('SELECT * FROM sync_queue WHERE id = ?', row.id);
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
