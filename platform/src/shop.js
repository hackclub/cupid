// The shop: things to spend coins on. Admins manage the items (admin
// pages, below). Ordering takes the coins right away (the ledger); an
// admin then fulfils the order (sends it, maybe with a tracking note) or
// rejects it, which gives the coins back.
//
// Only verified, YSWS-eligible people can order. The shipping address is
// fetched from Hack Club Auth when ordering and sealed onto the order: the
// only place an address is ever kept, for whoever sends the parcel. A
// digital item (a gift card, a licence, a grant) needs no address: its
// order keeps only the name and email. Some items need an approved ship
// first, like the free sticker pack for your first ship.

import { HttpError, json, readJson, readOptionalJson } from './http.js';
import { db, rateLimit } from './db.js';
import { currentUser, isEligible, lockUser, requireRole, requireUser, verificationOf } from './auth.js';
import { balanceOf, addEntry, spend } from './ledger.js';
import { fetchIdentity } from './hackclub.js';
import { sealJson, unsealJson } from './seal.js';
import { save, serveFile, storeWith, sweepSoon } from './storage.js';
import { bannedError, trustLevel } from './hackatime.js';
import { logAction } from './log.js';
import { dmUser, esc, post, quote } from './slack.js';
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
    sku: row.sku || null,
    stock: row.stock,
    maxPerUser: row.max_per_user,
    regions: row.regions,
    color: row.color,
    active: Boolean(row.active),
    pinned: Boolean(row.pinned),
    needsShip: Boolean(row.needs_ship),
    firstFree: Boolean(row.first_free),
    digital: Boolean(row.digital),
  };
}

export function orderView(row) {
  return {
    id: row.id,
    itemId: row.item_id,
    itemName: row.item_name,
    sku: row.sku || null,
    quantity: row.quantity ?? 1,
    price: row.price,
    status: row.status,
    note: row.admin_note || null,
    createdAt: row.created_at,
    updatedAt: row.updated_at,
  };
}

/** GET /api/shop: the items on sale, and (signed in) your coins and what you ordered of each. */
export async function listShop(ctx) {
  const user = currentUser(ctx);
  const items = (await db.all('SELECT * FROM shop_items WHERE active ORDER BY pinned DESC, price ASC, name ASC, id ASC')).map((r) => itemView(r, ctx.origin));
  const out = { items };
  if (user) {
    const mine = Object.fromEntries((await db.all("SELECT item_id, COUNT(*) AS n FROM orders WHERE user_id = $1 AND status <> 'rejected' GROUP BY item_id", user.id))
      .map((r) => [r.item_id, r.n]));
    const shipped = await hasApprovedShip(user.id);
    out.me = {
      coins: await balanceOf(user.id), eligible: isEligible(ctx.config, user), verification: verificationOf(user), ordered: mine,
      hackatimeBanned: user.hackatime_trust === 'red',
      shipped,
      // The items that cost nothing for this person right now.
      free: shipped ? items.filter((it) => it.firstFree && !mine[it.id]).map((it) => it.id) : [],
      pins: (await db.all('SELECT item_id FROM shop_pins WHERE user_id = $1 ORDER BY created_at', user.id)).map((r) => r.item_id),
    };
  }
  return json(out);
}

/**
 * What an item costs this person now: nothing for the first one of a
 * first_free item once they have an approved ship, else its price. (The
 * first one can't be had before a ship is approved: orderItem refuses it.)
 */
async function priceFor(userId, item, shipped) {
  if (!item.first_free || !shipped) return item.price;
  const n = (await db.get("SELECT COUNT(*) AS n FROM orders WHERE user_id = $1 AND item_id = $2 AND status <> 'rejected'", userId, item.id)).n;
  return n ? item.price : 0;
}

async function orderedBefore(userId, itemId) {
  return Boolean(await db.get("SELECT 1 FROM orders WHERE user_id = $1 AND item_id = $2 AND status <> 'rejected' LIMIT 1", userId, itemId));
}

/** PUT or DELETE /api/shop/items/<id>/pin: pin an item you want, or unpin it. */
export async function pinItem(ctx, id) {
  const user = requireUser(ctx);
  await readOptionalJson(ctx.request);
  const pinned = ctx.request.method === 'PUT';
  if (pinned) {
    if (!await db.get('SELECT 1 FROM shop_items WHERE id = $1 AND active', Number(id))) throw new HttpError(404, "That item isn't in the shop anymore.");
    await rateLimit(`pin:u:${user.id}`, 300, 'pinned');
    await db.run('INSERT INTO shop_pins (user_id, item_id, created_at) VALUES ($1, $2, $3) ON CONFLICT DO NOTHING', user.id, Number(id), Date.now());
  } else {
    await db.run('DELETE FROM shop_pins WHERE user_id = $1 AND item_id = $2', user.id, Number(id));
  }
  return json({ pinned });
}

/** Whether someone has had a ship approved (some items need one). */
async function hasApprovedShip(userId) {
  return Boolean(await db.get("SELECT 1 FROM ships WHERE user_id = $1 AND status = 'approved' LIMIT 1", userId));
}

export async function getItemImage(ctx, id) {
  const row = await db.get('SELECT * FROM shop_items WHERE id = $1', Number(id));
  if (!row?.image_ext) throw new HttpError(404, 'That picture doesn’t exist.');
  const res = await serveFile('shop', row.id, ctx.request, { 'Content-Type': IMAGE_TYPES[row.image_ext], 'Cache-Control': 'public, max-age=86400' });
  if (!res) throw new HttpError(404, 'That picture doesn’t exist.');
  return res;
}

/** POST /api/shop/items/<id>/order: on the site only. */
export async function orderItem(ctx, id) {
  const { config } = ctx;
  const user = requireUser(ctx);
  await readOptionalJson(ctx.request);
  const item = await db.get('SELECT * FROM shop_items WHERE id = $1 AND active', Number(id));
  if (!item) throw new HttpError(404, "That item isn't in the shop anymore.");
  await rateLimit(`order:u:${user.id}`, config.orderLimit, 'ordered');
  // Cheap checks first, so nobody waits on Hack Club for an order that can't
  // happen. They're asked again, for real, in the transaction below.
  const coins = await balanceOf(user.id);
  const shipped = await hasApprovedShip(user.id);
  const cost = await priceFor(user.id, item, shipped);
  if (coins < cost) throw new HttpError(409, `That costs ${cost} coins, but you only have ${coins}.`, { code: 'not-enough-coins', balance: coins });
  if (item.stock !== null && item.stock <= 0) throw new HttpError(409, 'That one is sold out.', { code: 'sold-out' });
  // A first_free item's first one waits for an approved ship, so nobody pays
  // for what would have been free.
  if (!shipped && (item.needs_ship || (item.first_free && !await orderedBefore(user.id, item.id)))) {
    throw new HttpError(409, 'You can get this once a reviewer approves one of your ships.', { code: 'needs-ship' });
  }
  // Hackatime's word on the account, asked now when it's connected.
  if (await trustLevel(config, user) === 'red') throw bannedError();

  const identity = await fetchIdentity(config, user);
  const fresh = await db.get('SELECT * FROM users WHERE id = $1', user.id);
  if (!isEligible(config, fresh)) {
    throw new HttpError(403, 'Only people who are verified with Hack Club and eligible for YSWS can order. Check your verification status on auth.hackclub.com.', { code: 'not-eligible', verification: verificationOf(fresh) });
  }
  if (!item.digital && !identity.address) {
    throw new HttpError(409, 'Add a shipping address to your Hack Club account (auth.hackclub.com) first, so we know where to send it.', { code: 'no-address' });
  }
  const address = item.digital ? {
    name: [identity.firstName, identity.lastName].filter(Boolean).join(' '),
    email: identity.email,
  } : {
    name: [identity.address.firstName || identity.firstName, identity.address.lastName || identity.lastName].filter(Boolean).join(' '),
    ...identity.address,
    email: identity.email,
  };

  // The order for real, in one transaction that locks the person's row
  // (so their orders, on any pod, go one at a time and each sees the coins
  // the one before spent) and then the item's row (so its stock and the
  // limit per person are counted one order at a time). Stock can't go below
  // zero (a CHECK), and the decrement only matches while there's some left.
  const now = Date.now();
  const order = await db.tx(async () => {
    if (!await lockUser(user.id)) throw new HttpError(401, 'You need to sign in first.', { code: 'sign-in' });
    const it = await db.get('SELECT * FROM shop_items WHERE id = $1 AND active FOR NO KEY UPDATE', item.id);
    if (!it) throw new HttpError(404, "That item isn't in the shop anymore.");
    if (it.stock !== null && it.stock <= 0) throw new HttpError(409, 'That one is sold out.', { code: 'sold-out' });
    if (it.max_per_user !== null) {
      const n = (await db.get("SELECT COUNT(*) AS n FROM orders WHERE user_id = $1 AND item_id = $2 AND status <> 'rejected'", user.id, it.id)).n;
      if (n >= it.max_per_user) throw new HttpError(409, `You can get at most ${it.max_per_user} of these.`, { code: 'limit' });
    }
    // Counted again here, under the lock, so two orders can't both be the free one.
    const price = await priceFor(user.id, it, shipped);
    const row = await db.get(`INSERT INTO orders (user_id, item_id, item_name, sku, price, created_at, updated_at) VALUES ($1, $2, $3, $4, $5, $6, $6) RETURNING *`,
      user.id, it.id, it.name, it.sku, price, now);
    await db.run('UPDATE orders SET address = $1 WHERE id = $2', sealJson(config, 'order-address', row.id, address), row.id);
    if (price > 0) await spend(user.id, price, 'order', { ref: `order:${row.id}`, note: it.name });
    if (it.stock !== null && !await db.get('UPDATE shop_items SET stock = stock - 1 WHERE id = $1 AND stock > 0 RETURNING stock', it.id)) {
      throw new HttpError(409, 'That one is sold out.', { code: 'sold-out' });
    }
    await post(config, 'adminChannel', `New order: ${esc(it.name)} for @${esc(user.username)}. ${config.publicOrigin}/admin`);
    return row;
  });
  return json({ order: orderView(order), coins: await balanceOf(user.id) }, 201);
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
    if (!Number.isInteger(p) || p < 0 || p > 1_000_000) throw new HttpError(422, 'The price must be a whole number of coins (0 for free).', { field: 'price' });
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
  if (!partial || has('sku')) out.sku = cleanLine('sku', body.sku ?? '', 64, { required: false, label: 'SKU', words: false }) || null;
  if (!partial || has('regions')) out.regions = cleanLine('regions', body.regions ?? '', 200, { required: false, label: 'note about where it ships', words: false });
  if (!partial || has('imageUrl')) out.image_url = cleanImageUrl(body.imageUrl);
  if (!partial || has('color')) out.color = COLORS.includes(body.color) ? body.color : 'pink';
  if (!partial || has('active')) out.active = body.active !== false;
  if (!partial || has('pinned')) out.pinned = body.pinned === true;
  if (!partial || has('needsShip')) out.needs_ship = body.needsShip === true;
  if (!partial || has('firstFree')) out.first_free = body.firstFree === true;
  if (!partial || has('digital')) out.digital = body.digital === true;
  return out;
}

/** GET /api/admin/shop: every item, on sale or not, with how many were ordered. */
export async function adminShop(ctx) {
  requireRole(ctx, 'admin');
  const counts = Object.fromEntries((await db.all("SELECT item_id, COUNT(*) AS n FROM orders WHERE status <> 'rejected' GROUP BY item_id")).map((r) => [r.item_id, r.n]));
  const items = (await db.all('SELECT * FROM shop_items ORDER BY active DESC, pinned DESC, price ASC, name ASC, id ASC')).map((r) => ({ ...itemView(r, ctx.origin), ordered: counts[r.id] || 0 }));
  return json({ items, colors: COLORS, pricing: pricingOf(ctx.config) });
}

/**
 * How to price items: programs spend about $5 on prizes for each approved
 * hour, so with COINS_PER_HOUR coins an hour, a dollar of cost (shipping
 * included) is worth COINS_PER_HOUR / 5 coins.
 */
export function pricingOf(config) {
  const dollarsPerHour = 5;
  return { dollarsPerHour, coinsPerHour: config.ysws.coinsPerHour, coinsPerDollar: Math.round((config.ysws.coinsPerHour / dollarsPerHour) * 100) / 100 };
}

export async function adminCreateItem(ctx) {
  const { actor } = requireRole(ctx, 'admin');
  const f = cleanItem(await readJson(ctx.request), false);
  const now = Date.now();
  const row = await db.get(`INSERT INTO shop_items (name, description, image_url, price, stock, max_per_user, regions, color, active, pinned, sku, needs_ship, digital, first_free, created_at, updated_at)
    VALUES ($1, $2, $3, $4, $5, $6, $7, $8, $9, $10, $11, $12, $13, $14, $15, $15) RETURNING *`,
  f.name, f.description, f.image_url, f.price, f.stock, f.max_per_user, f.regions, f.color, f.active, f.pinned, f.sku, f.needs_ship, f.digital, f.first_free, now);
  await logAction(actor, 'shop-create', `item:${row.id}`, `${f.name} (${f.price})`);
  return json({ item: itemView(row, ctx.origin) }, 201);
}

export async function adminUpdateItem(ctx, id) {
  const { actor } = requireRole(ctx, 'admin');
  const f = cleanItem(await readJson(ctx.request), true);
  const keys = Object.keys(f);
  const sets = [...keys.map((k, i) => `${k} = $${i + 1}`), `updated_at = $${keys.length + 1}`];
  const row = await db.get(`UPDATE shop_items SET ${sets.join(', ')} WHERE id = $${keys.length + 2} RETURNING *`, ...keys.map((k) => f[k]), Date.now(), Number(id));
  if (!row) throw new HttpError(404, 'That item doesn’t exist.');
  await logAction(actor, 'shop-update', `item:${row.id}`, keys.join(', '));
  return json({ item: itemView(row, ctx.origin) });
}

/**
 * Stores bytes (PNG, JPEG, GIF or WebP) as an item's picture, replacing the
 * old one (whose R2 object is deleted after). Also used by
 * scripts/stock-shop.mjs. Returns the item's row.
 */
export async function setItemPicture(itemId, bytes, actor) {
  const { type, ext } = inspectImage(bytes);
  return storeWith([['shop', itemId, bytes, type, ext]], async ([file]) => {
    const updated = await db.get('UPDATE shop_items SET image_ext = $1, updated_at = $2 WHERE id = $3 RETURNING *', ext, Date.now(), itemId);
    if (!updated) throw new HttpError(404, 'That item doesn’t exist.');
    await save(file);
    await logAction(actor, 'shop-image', `item:${itemId}`);
    return updated;
  });
}

/** PUT /api/admin/shop/items/<id>/image: the picture as the body (PNG, JPEG, GIF or WebP, 2 MB). */
export async function adminItemImage(ctx, id) {
  const { actor } = requireRole(ctx, 'admin');
  const row = await db.get('SELECT * FROM shop_items WHERE id = $1', Number(id));
  if (!row) throw new HttpError(404, 'That item doesn’t exist.');
  const bytes = new Uint8Array(await ctx.request.arrayBuffer().catch(() => {
    throw new HttpError(413, 'The picture can be at most 2 MB.');
  }));
  if (bytes.length > 2 * 1024 * 1024) throw new HttpError(413, 'The picture can be at most 2 MB.');
  const item = await setItemPicture(row.id, bytes, actor);
  return json({ item: itemView(item, ctx.origin) });
}

/** DELETE /api/admin/shop/items/<id>: gone if nobody ordered it, otherwise taken off sale. */
export async function adminDeleteItem(ctx, id) {
  const { actor } = requireRole(ctx, 'admin');
  const row = await db.get('SELECT * FROM shop_items WHERE id = $1', Number(id));
  if (!row) throw new HttpError(404, 'That item doesn’t exist.');
  // Checked in the DELETE itself, so an order placed meanwhile keeps it.
  const gone = await db.run('DELETE FROM shop_items WHERE id = $1 AND NOT EXISTS (SELECT 1 FROM orders WHERE item_id = $1)', row.id);
  if (!gone.rowCount) {
    await db.run('UPDATE shop_items SET active = false, updated_at = $1 WHERE id = $2', Date.now(), row.id);
    await logAction(actor, 'shop-retire', `item:${row.id}`, row.name);
    return json({ id: row.id, deleted: false, active: false });
  }
  sweepSoon();
  await logAction(actor, 'shop-delete', `item:${row.id}`, row.name);
  return json({ id: row.id, deleted: true });
}

// ---------------------------------------------------------------------------
// Admins: orders

/** GET /api/admin/orders?status=pending|fulfilled|rejected|all */
export async function adminOrders(ctx) {
  requireRole(ctx, 'admin');
  const status = ctx.url.searchParams.get('status') || 'pending';
  const where = ['pending', 'fulfilled', 'rejected'].includes(status) ? 'WHERE o.status = $1' : '';
  const dir = status === 'pending' ? 'ASC' : 'DESC';
  const rows = await db.all(`SELECT o.*, u.username, u.display_name FROM orders o JOIN users u ON u.id = o.user_id ${where}
    ORDER BY o.created_at ${dir}, o.id ${dir} LIMIT 300`, ...(where ? [status] : []));
  const counts = await db.get(`SELECT COUNT(*) FILTER (WHERE status = 'pending') AS pending, COUNT(*) FILTER (WHERE status = 'fulfilled') AS fulfilled,
    COUNT(*) FILTER (WHERE status = 'rejected') AS rejected FROM orders`);
  return json({
    orders: rows.map((r) => ({ ...orderView(r), user: { username: r.username, displayName: r.display_name }, handledBy: r.handled_by })),
    counts: { pending: counts.pending || 0, fulfilled: counts.fulfilled || 0, rejected: counts.rejected || 0 },
  });
}

// A spreadsheet cell: quoted when it has to be, and text that starts like a
// formula (=, +, -, @) gets a leading ' so a spreadsheet shows it as text.
function csvCell(value) {
  let text = value == null ? '' : String(value);
  if (/^[=+\-@\t\r]/.test(text)) text = `'${text}`;
  return /[",\n\r]/.test(text) ? `"${text.replace(/"/g, '""')}"` : text;
}

const CSV_COLUMNS = ['Order ID', 'Name', 'Email', 'Address Line 1', 'Address Line 2', 'City', 'State/Province', 'Postal Code', 'Country', 'Item', 'SKU', 'Quantity'];

/**
 * GET /api/admin/orders.csv: the pending orders with their addresses, for
 * Theseus (Hack Club's fulfillment), oldest first. Admins only; each export
 * goes in the log.
 */
export async function adminOrdersCsv(ctx) {
  const { actor } = requireRole(ctx, 'admin');
  const rows = await db.all("SELECT * FROM orders WHERE status = 'pending' ORDER BY created_at ASC, id ASC");
  const lines = [CSV_COLUMNS.map(csvCell).join(',')];
  for (const o of rows) {
    const a = unsealJson(ctx.config, 'order-address', o.id, o.address) || {};
    lines.push([o.id, a.name, a.email, a.line1, a.line2, a.city, a.state, a.postalCode, a.country, o.item_name, o.sku || '', o.quantity ?? 1].map(csvCell).join(','));
  }
  await logAction(actor, 'export-orders', 'orders', `${rows.length} pending order${rows.length === 1 ? '' : 's'}, as CSV`);
  const day = new Date().toISOString().slice(0, 10);
  return new Response(`${lines.join('\r\n')}\r\n`, {
    headers: {
      'Content-Type': 'text/csv; charset=utf-8',
      'Content-Disposition': `attachment; filename="cupid-orders-${day}.csv"`,
      'Cache-Control': 'no-store',
    },
  });
}

/** GET /api/admin/orders/<id>: with the shipping address (logged). */
export async function adminOrder(ctx, id) {
  const { actor } = requireRole(ctx, 'admin');
  const row = await db.get('SELECT o.*, u.username, u.display_name, u.slack_id FROM orders o JOIN users u ON u.id = o.user_id WHERE o.id = $1', Number(id));
  if (!row) throw new HttpError(404, 'That order doesn’t exist.');
  const address = unsealJson(ctx.config, 'order-address', row.id, row.address);
  await logAction(actor, 'view-address', `order:${row.id}`);
  return json({ order: { ...orderView(row), user: { username: row.username, displayName: row.display_name, slackId: row.slack_id }, handledBy: row.handled_by, address } });
}

async function decide(ctx, id, status) {
  const { actor } = requireRole(ctx, 'admin');
  const body = await readOptionalJson(ctx.request);
  const note = cleanText('note', body.note, 500, { label: 'note', words: false, required: status === 'rejected' });
  const row = await db.get('SELECT * FROM orders WHERE id = $1', Number(id));
  if (!row) throw new HttpError(404, 'That order doesn’t exist.');
  if (row.status !== 'pending') throw new HttpError(409, `This order was already ${row.status}.`);
  // The status changes only from pending, in the UPDATE itself: two admins
  // at once can't both refund. Once handled, the address isn't needed.
  const done = await db.tx(async () => {
    const order = await db.get(`UPDATE orders SET status = $1, admin_note = $2, handled_by = $3, updated_at = $4, address = NULL
      WHERE id = $5 AND status = 'pending' RETURNING *`, status, note, actor, Date.now(), row.id);
    if (!order) throw new HttpError(409, 'Someone already handled this order.');
    if (status === 'rejected') {
      if (order.price > 0) await addEntry(order.user_id, order.price, 'refund', { ref: `order:${order.id}`, note: `Refund for ${order.item_name}`, actor });
      if (order.item_id) await db.run('UPDATE shop_items SET stock = stock + 1 WHERE id = $1 AND stock IS NOT NULL', order.item_id);
    }
    const said = note ? `\n${quote(note)}` : '';
    await dmUser(ctx.config, order.user_id, status === 'fulfilled'
      ? `Your order of ${esc(order.item_name)} is on its way!${said}`
      : `Your order of ${esc(order.item_name)} couldn’t be sent${order.price > 0 ? `, so you got your ${order.price} coins back` : ''}.${said}`);
    await logAction(actor, status === 'fulfilled' ? 'order-fulfil' : 'order-reject', `order:${order.id}`, note.slice(0, 200));
    return order;
  });
  return json({ order: orderView(done) });
}

export const adminFulfilOrder = (ctx, id) => decide(ctx, id, 'fulfilled');
export const adminRejectOrder = (ctx, id) => decide(ctx, id, 'rejected');

/** The account's orders. */
export const ordersOf = async (userId) => (await db.all('SELECT * FROM orders WHERE user_id = $1 ORDER BY created_at DESC, id DESC LIMIT 200', userId)).map(orderView);

// ---------------------------------------------------------------------------
// Votes on new items. An admin picks what's on the ballot; each verified,
// eligible person with at least half an hour of coding time has one vote,
// and voting for another item moves it. Coding time is the larger of the
// time logged in the editor and the Hackatime time on their games.

export const VOTE_MIN_SECONDS = 30 * 60;

async function codingSecondsOf(userId) {
  const r = await db.get(`SELECT
    COALESCE((SELECT SUM(ms) FROM daily_activity WHERE user_id = $1), 0) AS editor_ms,
    COALESCE((SELECT SUM(hackatime_seconds) FROM games WHERE owner_id = $1), 0) AS hackatime`, userId);
  return Math.max(Math.floor(Number(r.editor_ms) / 1000), Number(r.hackatime));
}

/** Why someone can't vote yet ('verify', 'banned' or 'time'), or null when they can. */
async function whyNoVote(config, user) {
  if (!isEligible(config, user)) return 'verify';
  if (user.hackatime_trust === 'red') return 'banned';
  if (await codingSecondsOf(user.id) < VOTE_MIN_SECONDS) return 'time';
  return null;
}

const proposalView = (r) => ({
  id: Number(r.id), name: r.name, description: r.description, image: r.image_url || null, open: Boolean(r.open), votes: Number(r.votes || 0),
});

const PROPOSALS_SQL = 'SELECT p.*, (SELECT COUNT(*) FROM shop_votes v WHERE v.proposal_id = p.id) AS votes FROM shop_proposals p';

/** GET /api/shop/votes: the open proposals with their votes, and (signed in) your vote and whether you can vote. */
export async function listVotes(ctx) {
  const user = currentUser(ctx);
  const proposals = (await db.all(`${PROPOSALS_SQL} WHERE p.open ORDER BY votes DESC, p.created_at ASC, p.id ASC`)).map(proposalView);
  const out = { proposals, minMinutes: VOTE_MIN_SECONDS / 60 };
  if (user) {
    const mine = await db.get('SELECT proposal_id FROM shop_votes WHERE user_id = $1', user.id);
    const reason = await whyNoVote(ctx.config, user);
    out.me = { vote: mine ? Number(mine.proposal_id) : null, canVote: !reason, reason, verification: verificationOf(user) };
  }
  return json(out);
}

/** PUT /api/shop/proposals/<id>/vote: vote for it (moving your vote). DELETE takes your vote back. */
export async function voteProposal(ctx, id) {
  const user = requireUser(ctx);
  await readOptionalJson(ctx.request);
  if (ctx.request.method !== 'PUT') {
    await db.run('DELETE FROM shop_votes WHERE user_id = $1 AND proposal_id = $2', user.id, Number(id));
    return json({ vote: null });
  }
  const reason = await whyNoVote(ctx.config, user);
  if (reason === 'verify') throw new HttpError(403, 'Verify your identity with Hack Club to vote.', { code: 'not-eligible' });
  if (reason === 'banned') throw bannedError();
  if (reason === 'time') throw new HttpError(403, `You can vote once you’ve coded for ${VOTE_MIN_SECONDS / 60} minutes.`, { code: 'needs-time' });
  if (!await db.get('SELECT 1 FROM shop_proposals WHERE id = $1 AND open', Number(id))) throw new HttpError(404, 'Voting on that item has closed.');
  await rateLimit(`vote:u:${user.id}`, 60, 'voted');
  await db.run(`INSERT INTO shop_votes (user_id, proposal_id, created_at) VALUES ($1, $2, $3)
    ON CONFLICT (user_id) DO UPDATE SET proposal_id = EXCLUDED.proposal_id, created_at = EXCLUDED.created_at`, user.id, Number(id), Date.now());
  return json({ vote: Number(id) });
}

function cleanProposal(body, partial) {
  const out = {};
  const has = (k) => k in body;
  if (!partial || has('name')) out.name = cleanLine('name', body.name, LIMITS.itemName, { label: 'name' });
  if (!partial || has('description')) out.description = cleanText('description', body.description ?? '', LIMITS.itemDescription, { label: 'description', words: false, required: false });
  if (!partial || has('imageUrl')) out.image_url = cleanImageUrl(body.imageUrl);
  if (has('open')) out.open = body.open !== false;
  return out;
}

/** GET /api/admin/shop/proposals: every proposal, open or closed, with its votes. */
export async function adminProposals(ctx) {
  requireRole(ctx, 'admin');
  const proposals = (await db.all(`${PROPOSALS_SQL} ORDER BY p.open DESC, votes DESC, p.created_at DESC, p.id DESC`)).map(proposalView);
  const voters = Number((await db.get('SELECT COUNT(*) AS n FROM shop_votes')).n);
  return json({ proposals, voters });
}

export async function adminCreateProposal(ctx) {
  const { actor } = requireRole(ctx, 'admin');
  const f = cleanProposal(await readJson(ctx.request), false);
  const row = await db.get('INSERT INTO shop_proposals (name, description, image_url, created_at) VALUES ($1, $2, $3, $4) RETURNING *',
    f.name, f.description, f.image_url, Date.now());
  await logAction(actor, 'vote-create', `proposal:${row.id}`, f.name);
  return json({ proposal: proposalView(row) }, 201);
}

export async function adminUpdateProposal(ctx, id) {
  const { actor } = requireRole(ctx, 'admin');
  const f = cleanProposal(await readJson(ctx.request), true);
  const keys = Object.keys(f);
  if (!keys.length) throw new HttpError(422, 'Nothing to change.');
  const row = await db.get(`UPDATE shop_proposals SET ${keys.map((k, i) => `${k} = $${i + 1}`).join(', ')} WHERE id = $${keys.length + 1} RETURNING *`,
    ...keys.map((k) => f[k]), Number(id));
  if (!row) throw new HttpError(404, 'That item isn’t on the ballot.');
  await logAction(actor, 'vote-update', `proposal:${row.id}`, keys.join(', '));
  return json({ proposal: proposalView(row) });
}

/** Removes a proposal from the ballot, with its votes (those people can vote again). */
export async function adminDeleteProposal(ctx, id) {
  const { actor } = requireRole(ctx, 'admin');
  const row = await db.get('DELETE FROM shop_proposals WHERE id = $1 RETURNING *', Number(id));
  if (!row) throw new HttpError(404, 'That item isn’t on the ballot.');
  await logAction(actor, 'vote-delete', `proposal:${row.id}`, row.name);
  return json({ id: Number(row.id), deleted: true });
}
