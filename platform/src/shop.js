// The shop: things to spend hearts on. Admins manage the items (admin
// pages, below). Ordering takes the hearts right away (the ledger); an
// admin then fulfils the order (sends it, maybe with a tracking note) or
// rejects it, which gives the hearts back.
//
// Only verified, YSWS-eligible people can order. The shipping address is
// fetched from Hack Club Auth when ordering and sealed onto the order: the
// only place an address is ever kept, for whoever sends the parcel.

import { HttpError, json, readJson, readOptionalJson } from './http.js';
import { db, rateLimit } from './db.js';
import { currentUser, isEligible, requireRole, requireUser, verificationOf } from './auth.js';
import { balanceOf, addEntry, spend } from './ledger.js';
import { fetchIdentity } from './hackclub.js';
import { sealJson, unsealJson } from './seal.js';
import { readImage, removeImage, storeImage } from './storage.js';
import { logAction } from './log.js';
import { LIMITS, cleanImageUrl, cleanLine, cleanText, inspectImage } from './validate.js';

const COLORS = ['pink', 'yellow', 'blue', 'green', 'violet', 'orange'];
const IMAGE_TYPES = { png: 'image/png', jpg: 'image/jpeg', gif: 'image/gif', webp: 'image/webp' };

function itemView(row, origin) {
  return {
    id: row.id,
    name: row.name,
    description: row.description,
    image: row.image_ext ? `${origin}/api/shop/items/${row.id}/image.${row.image_ext}?v=${row.updated_at}` : row.image_url || null,
    price: row.price,
    stock: row.stock,
    maxPerUser: row.max_per_user,
    regions: row.regions,
    color: row.color,
    active: Boolean(row.active),
    sort: row.sort,
  };
}

export function orderView(row) {
  return {
    id: row.id,
    itemId: row.item_id,
    itemName: row.item_name,
    price: row.price,
    status: row.status,
    note: row.admin_note || null,
    createdAt: row.created_at,
    updatedAt: row.updated_at,
  };
}

/** GET /api/shop: the items on sale, and (signed in) your hearts and what you ordered of each. */
export function listShop(ctx) {
  const user = currentUser(ctx);
  const items = db.all('SELECT * FROM shop_items WHERE active = 1 ORDER BY sort ASC, price ASC, id ASC').map((r) => itemView(r, ctx.origin));
  const out = { items };
  if (user) {
    const mine = Object.fromEntries(db.all("SELECT item_id, COUNT(*) AS n FROM orders WHERE user_id = ? AND status != 'rejected' GROUP BY item_id", user.id)
      .map((r) => [r.item_id, r.n]));
    out.me = { hearts: balanceOf(user.id), eligible: isEligible(ctx.config, user), verification: verificationOf(user), ordered: mine };
  }
  return json(out);
}

export async function getItemImage(ctx, id) {
  const row = db.get('SELECT * FROM shop_items WHERE id = ?', Number(id));
  if (!row?.image_ext) throw new HttpError(404, 'That picture doesn’t exist.');
  const file = await readImage('shop', row.id, row.image_ext, ctx.request);
  if (!file) throw new HttpError(404, 'That picture doesn’t exist.');
  const headers = new Headers({ 'Content-Type': IMAGE_TYPES[row.image_ext], ETag: file.etag, 'Cache-Control': 'public, max-age=86400' });
  if (file.notModified) return new Response(null, { status: 304, headers });
  headers.set('Content-Length', String(file.size));
  return new Response(file.body, { headers });
}

/** POST /api/shop/items/<id>/order: on the site only. */
export async function orderItem(ctx, id) {
  const { config } = ctx;
  const user = requireUser(ctx);
  await readOptionalJson(ctx.request);
  const item = db.get('SELECT * FROM shop_items WHERE id = ? AND active = 1', Number(id));
  if (!item) throw new HttpError(404, "That item isn't in the shop anymore.");
  rateLimit(`order:u:${user.id}`, config.orderLimit, 'ordered');
  // Cheap checks first, so nobody waits on Hack Club for an order that can't happen.
  if (balanceOf(user.id) < item.price) throw new HttpError(409, `That costs ${item.price} ♥, but you only have ${balanceOf(user.id)} ♥.`, { code: 'not-enough-hearts' });
  if (item.stock !== null && item.stock <= 0) throw new HttpError(409, 'That one is sold out.', { code: 'sold-out' });

  const identity = await fetchIdentity(config, user);
  const fresh = db.get('SELECT * FROM users WHERE id = ?', user.id);
  if (!isEligible(config, fresh)) {
    throw new HttpError(403, 'Only people who are verified with Hack Club and eligible for YSWS can order. Check your verification status on auth.hackclub.com.', { code: 'not-eligible', verification: verificationOf(fresh) });
  }
  if (!identity.address) {
    throw new HttpError(409, 'Add a shipping address to your Hack Club account (auth.hackclub.com) first, so we know where to send it.', { code: 'no-address' });
  }
  const address = {
    name: [identity.address.firstName || identity.firstName, identity.address.lastName || identity.lastName].filter(Boolean).join(' '),
    ...identity.address,
    email: identity.email,
  };

  const now = Date.now();
  const order = db.tx(() => {
    const it = db.get('SELECT * FROM shop_items WHERE id = ? AND active = 1', item.id);
    if (!it) throw new HttpError(404, "That item isn't in the shop anymore.");
    if (it.stock !== null && it.stock <= 0) throw new HttpError(409, 'That one is sold out.', { code: 'sold-out' });
    if (it.max_per_user !== null) {
      const n = db.get("SELECT COUNT(*) AS n FROM orders WHERE user_id = ? AND item_id = ? AND status != 'rejected'", user.id, it.id).n;
      if (n >= it.max_per_user) throw new HttpError(409, `You can get at most ${it.max_per_user} of these.`, { code: 'limit' });
    }
    const row = db.get(`INSERT INTO orders (user_id, item_id, item_name, price, created_at, updated_at) VALUES (?, ?, ?, ?, ?, ?) RETURNING *`,
      user.id, it.id, it.name, it.price, now, now);
    db.run('UPDATE orders SET address = ? WHERE id = ?', sealJson(config, 'order-address', row.id, address), row.id);
    spend(user.id, it.price, 'order', { ref: `order:${row.id}`, note: it.name });
    if (it.stock !== null) db.run('UPDATE shop_items SET stock = stock - 1 WHERE id = ?', it.id);
    return row;
  });
  return json({ order: orderView(order), hearts: balanceOf(user.id) }, 201);
}

// ---------------------------------------------------------------------------
// Admins: items

function cleanItem(body, partial) {
  const out = {};
  const has = (k) => k in body;
  if (!partial || has('name')) out.name = cleanLine('name', body.name, LIMITS.itemName, { label: 'name' });
  if (!partial || has('description')) out.description = cleanText('description', body.description, LIMITS.itemDescription, { label: 'description', words: false });
  if (!partial || has('price')) {
    const p = Number(body.price);
    if (!Number.isInteger(p) || p < 1 || p > 1_000_000) throw new HttpError(422, 'The price must be a whole number of hearts, and at least 1.', { field: 'price' });
    out.price = p;
  }
  const optInt = (k, field, label) => {
    if (partial && !has(k)) return;
    const v = body[k];
    if (v === null || v === undefined || v === '') { out[field] = null; return; }
    const n = Number(v);
    if (!Number.isInteger(n) || n < 0 || n > 1_000_000) throw new HttpError(422, `${label} must be a whole number (or empty for no limit).`, { field: k });
    out[field] = n;
  };
  optInt('stock', 'stock', 'Stock');
  optInt('maxPerUser', 'max_per_user', 'The limit per person');
  if (!partial || has('regions')) out.regions = cleanLine('regions', body.regions ?? '', 200, { required: false, label: 'note about where it ships', words: false });
  if (!partial || has('imageUrl')) out.image_url = cleanImageUrl(body.imageUrl);
  if (!partial || has('color')) out.color = COLORS.includes(body.color) ? body.color : 'pink';
  if (!partial || has('active')) out.active = body.active === false ? 0 : 1;
  if (!partial || has('sort')) out.sort = Number.isInteger(Number(body.sort)) ? Number(body.sort) : 0;
  return out;
}

/** GET /api/admin/shop: every item, on sale or not, with how many were ordered. */
export function adminShop(ctx) {
  requireRole(ctx, 'admin');
  const counts = Object.fromEntries(db.all("SELECT item_id, COUNT(*) AS n FROM orders WHERE status != 'rejected' GROUP BY item_id").map((r) => [r.item_id, r.n]));
  const items = db.all('SELECT * FROM shop_items ORDER BY active DESC, sort ASC, id ASC').map((r) => ({ ...itemView(r, ctx.origin), ordered: counts[r.id] || 0 }));
  return json({ items, colors: COLORS });
}

export async function adminCreateItem(ctx) {
  const { actor } = requireRole(ctx, 'admin');
  const f = cleanItem(await readJson(ctx.request), false);
  const now = Date.now();
  const row = db.get(`INSERT INTO shop_items (name, description, image_url, price, stock, max_per_user, regions, color, active, sort, created_at, updated_at)
    VALUES (?, ?, ?, ?, ?, ?, ?, ?, ?, ?, ?, ?) RETURNING *`,
  f.name, f.description, f.image_url, f.price, f.stock, f.max_per_user, f.regions, f.color, f.active, f.sort, now, now);
  logAction(actor, 'shop-create', `item:${row.id}`, `${f.name} (${f.price})`);
  return json({ item: itemView(row, ctx.origin) }, 201);
}

export async function adminUpdateItem(ctx, id) {
  const { actor } = requireRole(ctx, 'admin');
  const row = db.get('SELECT * FROM shop_items WHERE id = ?', Number(id));
  if (!row) throw new HttpError(404, 'That item doesn’t exist.');
  const f = cleanItem(await readJson(ctx.request), true);
  const keys = Object.keys(f);
  if (keys.length) db.run(`UPDATE shop_items SET ${keys.map((k) => `${k} = ?`).join(', ')}, updated_at = ? WHERE id = ?`, ...keys.map((k) => f[k]), Date.now(), row.id);
  logAction(actor, 'shop-update', `item:${row.id}`, keys.join(', '));
  return json({ item: itemView(db.get('SELECT * FROM shop_items WHERE id = ?', row.id), ctx.origin) });
}

/** PUT /api/admin/shop/items/<id>/image: the picture as the body (PNG, JPEG, GIF or WebP, 2 MB). */
export async function adminItemImage(ctx, id) {
  const { actor } = requireRole(ctx, 'admin');
  const row = db.get('SELECT * FROM shop_items WHERE id = ?', Number(id));
  if (!row) throw new HttpError(404, 'That item doesn’t exist.');
  const bytes = new Uint8Array(await ctx.request.arrayBuffer().catch(() => {
    throw new HttpError(413, 'The picture can be at most 2 MB.');
  }));
  if (bytes.length > 2 * 1024 * 1024) throw new HttpError(413, 'The picture can be at most 2 MB.');
  const { ext } = inspectImage(bytes);
  await storeImage('shop', row.id, ext, bytes);
  if (row.image_ext && row.image_ext !== ext) await removeImage('shop', row.id, row.image_ext);
  db.run('UPDATE shop_items SET image_ext = ?, updated_at = ? WHERE id = ?', ext, Date.now(), row.id);
  logAction(actor, 'shop-image', `item:${row.id}`);
  return json({ item: itemView(db.get('SELECT * FROM shop_items WHERE id = ?', row.id), ctx.origin) });
}

/** DELETE /api/admin/shop/items/<id>: gone if nobody ordered it, otherwise taken off sale. */
export async function adminDeleteItem(ctx, id) {
  const { actor } = requireRole(ctx, 'admin');
  const row = db.get('SELECT * FROM shop_items WHERE id = ?', Number(id));
  if (!row) throw new HttpError(404, 'That item doesn’t exist.');
  if (db.get('SELECT 1 FROM orders WHERE item_id = ?', row.id)) {
    db.run('UPDATE shop_items SET active = 0, updated_at = ? WHERE id = ?', Date.now(), row.id);
    logAction(actor, 'shop-retire', `item:${row.id}`, row.name);
    return json({ id: row.id, deleted: false, active: false });
  }
  db.run('DELETE FROM shop_items WHERE id = ?', row.id);
  await removeImage('shop', row.id, row.image_ext);
  logAction(actor, 'shop-delete', `item:${row.id}`, row.name);
  return json({ id: row.id, deleted: true });
}

// ---------------------------------------------------------------------------
// Admins: orders

/** GET /api/admin/orders?status=pending|fulfilled|rejected|all */
export function adminOrders(ctx) {
  requireRole(ctx, 'admin');
  const status = ctx.url.searchParams.get('status') || 'pending';
  const where = ['pending', 'fulfilled', 'rejected'].includes(status) ? 'WHERE o.status = ?' : '';
  const rows = db.all(`SELECT o.*, u.username, u.display_name FROM orders o JOIN users u ON u.id = o.user_id ${where}
    ORDER BY o.created_at ${status === 'pending' ? 'ASC' : 'DESC'} LIMIT 300`, ...(where ? [status] : []));
  const counts = db.get("SELECT SUM(status = 'pending') AS pending, SUM(status = 'fulfilled') AS fulfilled, SUM(status = 'rejected') AS rejected FROM orders");
  return json({
    orders: rows.map((r) => ({ ...orderView(r), user: { username: r.username, displayName: r.display_name }, handledBy: r.handled_by })),
    counts: { pending: counts.pending || 0, fulfilled: counts.fulfilled || 0, rejected: counts.rejected || 0 },
  });
}

/** GET /api/admin/orders/<id>: with the shipping address (logged). */
export function adminOrder(ctx, id) {
  const { actor } = requireRole(ctx, 'admin');
  const row = db.get('SELECT o.*, u.username, u.display_name, u.slack_id FROM orders o JOIN users u ON u.id = o.user_id WHERE o.id = ?', Number(id));
  if (!row) throw new HttpError(404, 'That order doesn’t exist.');
  const address = unsealJson(ctx.config, 'order-address', row.id, row.address);
  logAction(actor, 'view-address', `order:${row.id}`);
  return json({ order: { ...orderView(row), user: { username: row.username, displayName: row.display_name, slackId: row.slack_id }, handledBy: row.handled_by, address } });
}

async function decide(ctx, id, status) {
  const { actor } = requireRole(ctx, 'admin');
  const body = await readOptionalJson(ctx.request);
  const note = cleanText('note', body.note, 500, { label: 'note', words: false, required: status === 'rejected' });
  const row = db.get('SELECT * FROM orders WHERE id = ?', Number(id));
  if (!row) throw new HttpError(404, 'That order doesn’t exist.');
  if (row.status !== 'pending') throw new HttpError(409, `This order was already ${row.status}.`);
  db.tx(() => {
    const res = db.run("UPDATE orders SET status = ?, admin_note = ?, handled_by = ?, updated_at = ? WHERE id = ? AND status = 'pending'", status, note, actor, Date.now(), row.id);
    if (!res.changes) throw new HttpError(409, 'Someone already handled this order.');
    if (status === 'rejected') {
      addEntry(row.user_id, row.price, 'refund', { ref: `order:${row.id}`, note: `Refund for ${row.item_name}`, actor });
      if (row.item_id) db.run('UPDATE shop_items SET stock = stock + 1 WHERE id = ? AND stock IS NOT NULL', row.item_id);
    }
    // A fulfilled order doesn't need its address anymore once it's sent.
    if (status === 'fulfilled' || status === 'rejected') db.run('UPDATE orders SET address = NULL WHERE id = ?', row.id);
  });
  logAction(actor, status === 'fulfilled' ? 'order-fulfil' : 'order-reject', `order:${row.id}`, note.slice(0, 200));
  return json({ order: orderView(db.get('SELECT * FROM orders WHERE id = ?', row.id)) });
}

export const adminFulfilOrder = (ctx, id) => decide(ctx, id, 'fulfilled');
export const adminRejectOrder = (ctx, id) => decide(ctx, id, 'rejected');

/** The account's orders. */
export const ordersOf = (userId) => db.all('SELECT * FROM orders WHERE user_id = ? ORDER BY created_at DESC LIMIT 200', userId).map(orderView);
