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
//
// An item with a grant (grant_cents) is sent as an HCB card grant
// (src/hcb.js) when an admin sends the order, as in Stardance: the person
// gets one card for the item, made by their first order and topped up by
// the next ones, and their other waiting orders of it go on the same grant
// at the same time.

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
import { notify } from './notifications.js';
import { createGrant, grantLocks, grantUrl, hcbStatus, isClosedGrant, showGrant, topUpGrant, updateGrant } from './hcb.js';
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
    grantCents: row.grant_cents ?? null,
  };
}

/** itemView, with what only admins see. */
const adminItemView = (row, origin) => ({
  ...itemView(row, origin),
  hcbMerchantLock: row.hcb_merchant_lock || '',
  hcbCategoryLock: row.hcb_category_lock || '',
  hcbKeywordLock: row.hcb_keyword_lock || '',
  hcbOneTimeUse: Boolean(row.hcb_one_time_use),
  hcbPreauth: Boolean(row.hcb_preauth),
  hcbPreauthInstructions: row.hcb_preauth_instructions || '',
});

export function orderView(row) {
  return {
    id: row.id,
    itemId: row.item_id,
    itemName: row.item_name,
    sku: row.sku || null,
    quantity: row.quantity ?? 1,
    price: row.price,
    status: row.status,
    grantCents: row.grant_cents ?? null,
    grantState: row.grant_state || null,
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
  // The names on the address when it has them, else the account's.
  const firstName = (!item.digital && identity.address.firstName) || identity.firstName || null;
  const lastName = (!item.digital && identity.address.lastName) || identity.lastName || null;
  const name = [firstName, lastName].filter(Boolean).join(' ');
  const address = item.digital ? { name, firstName, lastName, email: identity.email } : {
    ...identity.address,
    name,
    firstName,
    lastName,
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
    const row = await db.get(`INSERT INTO orders (user_id, item_id, item_name, sku, price, grant_cents, created_at, updated_at) VALUES ($1, $2, $3, $4, $5, $6, $7, $7) RETURNING *`,
      user.id, it.id, it.name, it.sku, price, it.grant_cents ?? null, now);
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
  if (!partial || has('grant')) {
    const v = body.grant;
    if (v === null || v === undefined || v === '') out.grant_cents = null;
    else {
      const cents = Math.round(Number(v) * 100);
      if (!Number.isFinite(Number(v)) || cents < 1 || cents > 1_000_000) throw new HttpError(422, 'The grant must be an amount in dollars, like 60 or 12.50 (or empty if it isn’t a grant).', { field: 'grant' });
      out.grant_cents = cents;
    }
  }
  // Merchant and category lists grow with every country's shops (Stardance's hardware list is ~200 ids).
  const lock = (k, field, label, max) => {
    if (!partial || has(k)) out[field] = cleanLine(k, body[k] ?? '', max, { required: false, label, words: false });
  };
  lock('hcbMerchantLock', 'hcb_merchant_lock', 'merchant lock', 4000);
  lock('hcbCategoryLock', 'hcb_category_lock', 'category lock', 4000);
  lock('hcbKeywordLock', 'hcb_keyword_lock', 'keyword lock', 500);
  if (!partial || has('hcbOneTimeUse')) out.hcb_one_time_use = body.hcbOneTimeUse === true;
  if (!partial || has('hcbPreauth')) out.hcb_preauth = body.hcbPreauth === true;
  if (!partial || has('hcbPreauthInstructions')) {
    out.hcb_preauth_instructions = cleanText('hcbPreauthInstructions', body.hcbPreauthInstructions ?? '', 2000, { required: false, label: 'instructions', words: false });
  }
  return out;
}

const LOCK_FIELDS = ['hcb_merchant_lock', 'hcb_category_lock', 'hcb_keyword_lock', 'hcb_one_time_use', 'hcb_preauth_instructions'];

/**
 * After an item's locks change, the open card grants for it get the new
 * ones too (Stardance's UpdateHCBLocksJob). Best effort, in the background.
 */
function updateGrantLocks(config, item) {
  if (!config.hcb) return;
  (async () => {
    const grants = await db.all('SELECT hcb_id FROM card_grants WHERE item_id = $1 AND NOT closed AND hcb_id IS NOT NULL', item.id);
    const locks = grantLocks(item);
    for (const g of grants) {
      await updateGrant(config, g.hcb_id, {
        merchant_lock: locks.merchant_lock ?? '', category_lock: locks.category_lock ?? '', keyword_lock: locks.keyword_lock ?? '', one_time_use: Boolean(item.hcb_one_time_use),
        // HCB can't turn pre-authorization on or off later, only change its instructions.
        ...(item.hcb_preauth ? { instructions: item.hcb_preauth_instructions } : {}),
      }).catch((e) => console.error(`HCB: couldn't update the locks on ${g.hcb_id}:`, e.message));
    }
  })().catch((e) => console.error('HCB: updating grant locks failed:', e.message));
}

/** GET /api/admin/shop: every item, on sale or not, with how many were ordered. */
export async function adminShop(ctx) {
  requireRole(ctx, 'admin');
  const counts = Object.fromEntries((await db.all("SELECT item_id, COUNT(*) AS n FROM orders WHERE status <> 'rejected' GROUP BY item_id")).map((r) => [r.item_id, r.n]));
  const items = (await db.all('SELECT * FROM shop_items ORDER BY active DESC, pinned DESC, price ASC, name ASC, id ASC')).map((r) => ({ ...adminItemView(r, ctx.origin), ordered: counts[r.id] || 0 }));
  return json({ items, colors: COLORS, pricing: pricingOf(ctx.config), hcb: await hcbStatus(ctx.config) });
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
  const keys = Object.keys(f);
  const row = await db.get(`INSERT INTO shop_items (${keys.join(', ')}, created_at, updated_at)
    VALUES (${keys.map((k, i) => `$${i + 1}`).join(', ')}, $${keys.length + 1}, $${keys.length + 1}) RETURNING *`, ...keys.map((k) => f[k]), Date.now());
  await logAction(actor, 'shop-create', `item:${row.id}`, `${f.name} (${f.price})`);
  return json({ item: adminItemView(row, ctx.origin) }, 201);
}

export async function adminUpdateItem(ctx, id) {
  const { actor } = requireRole(ctx, 'admin');
  const f = cleanItem(await readJson(ctx.request), true);
  const keys = Object.keys(f);
  const sets = [...keys.map((k, i) => `${k} = $${i + 1}`), `updated_at = $${keys.length + 1}`];
  const row = await db.get(`UPDATE shop_items SET ${sets.join(', ')} WHERE id = $${keys.length + 2} RETURNING *`, ...keys.map((k) => f[k]), Date.now(), Number(id));
  if (!row) throw new HttpError(404, 'That item doesn’t exist.');
  await logAction(actor, 'shop-update', `item:${row.id}`, keys.join(', '));
  if (keys.some((k) => LOCK_FIELDS.includes(k))) updateGrantLocks(ctx.config, row);
  return json({ item: adminItemView(row, ctx.origin) });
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
  return json({ item: adminItemView(item, ctx.origin) });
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
  const parcels = await db.get(`SELECT COUNT(*) AS n FROM orders o ${FOR_THESEUS}`);
  return json({
    orders: rows.map((r) => ({ ...orderView(r), user: { username: r.username, displayName: r.display_name }, handledBy: r.handled_by })),
    counts: { pending: counts.pending || 0, fulfilled: counts.fulfilled || 0, rejected: counts.rejected || 0 },
    parcels: parcels.n || 0,
  });
}

// The orders Theseus sends: waiting, and a parcel (not a grant, not digital).
const FOR_THESEUS = `LEFT JOIN shop_items i ON i.id = o.item_id
  WHERE o.status = 'pending' AND o.grant_cents IS NULL AND NOT COALESCE(i.digital, false)`;

// A spreadsheet cell: quoted when it has to be, and text that starts like a
// formula (=, +, -, @) gets a leading ' so a spreadsheet shows it as text.
function csvCell(value) {
  let text = value == null ? '' : String(value);
  if (/^[=+\-@\t\r]/.test(text)) text = `'${text}`;
  return /[",\n\r]/.test(text) ? `"${text.replace(/"/g, '""')}"` : text;
}

const CSV_COLUMNS = ['Order ID', 'First Name', 'Last Name', 'Email', 'Address Line 1', 'Address Line 2', 'City', 'State/Province', 'Postal Code', 'Country', 'Item', 'SKU', 'Quantity'];

/**
 * An order's first and last name. Orders from before both were kept have
 * the address's own names, or only the full name: that splits at its first
 * space.
 */
function namesOf(a) {
  if (a.firstName || a.lastName) return [a.firstName || '', a.lastName || ''];
  const full = String(a.name || '').trim();
  const at = full.indexOf(' ');
  return at < 0 ? [full, ''] : [full.slice(0, at), full.slice(at + 1).trim()];
}

/**
 * GET /api/admin/orders.csv: the pending orders with their addresses, for
 * Theseus (Hack Club's fulfillment), oldest first. Only parcels: grants go
 * out through HCB, and digital items by email. Admins only; each export
 * goes in the log.
 */
export async function adminOrdersCsv(ctx) {
  const { actor } = requireRole(ctx, 'admin');
  const rows = await db.all(`SELECT o.* FROM orders o ${FOR_THESEUS} ORDER BY o.created_at ASC, o.id ASC`);
  const lines = [CSV_COLUMNS.map(csvCell).join(',')];
  for (const o of rows) {
    const a = unsealJson(ctx.config, 'order-address', o.id, o.address) || {};
    const [first, last] = namesOf(a);
    lines.push([o.id, first, last, a.email, a.line1, a.line2, a.city, a.state, a.postalCode, a.country, o.item_name, o.sku || '', o.quantity ?? 1].map(csvCell).join(','));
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
  return json({ order: { ...orderView(row), user: { username: row.username, displayName: row.display_name, slackId: row.slack_id }, handledBy: row.handled_by, address, grant: await grantPlan(ctx.config, row) } });
}

/**
 * For a grant order: what sending it would do. An open card grant for the
 * person and item is topped up; otherwise a new one is made.
 */
async function grantPlan(config, row) {
  if (!row.grant_cents) return null;
  const card = row.card_grant_id
    ? await db.get('SELECT * FROM card_grants WHERE id = $1', row.card_grant_id)
    : await db.get('SELECT * FROM card_grants WHERE user_id = $1 AND item_id = $2 AND NOT closed', row.user_id, row.item_id);
  const item = row.item_id ? await db.get('SELECT hcb_preauth FROM shop_items WHERE id = $1', row.item_id) : null;
  return {
    hcb: await hcbStatus(config),
    cents: row.grant_cents,
    preauth: Boolean(item?.hcb_preauth),
    card: card ? { hcbId: card.hcb_id, cents: card.amount_cents, url: grantUrl(config, card.hcb_id), unfinished: !card.hcb_id } : null,
  };
}

const dollars = (cents) => `$${(cents / 100).toFixed(cents % 100 ? 2 : 0)}`;

/**
 * Marks an order fulfilled or rejected, only from pending, in the UPDATE
 * itself, so two admins at once can't both refund. Once handled, the
 * address isn't needed. sending: the order was claimed for its grant.
 */
async function finishOrder(ctx, row, status, note, actor, { cardGrantId = null, sending = false, grant = null } = {}) {
  return db.tx(async () => {
    const order = await db.get(`UPDATE orders SET status = $1, admin_note = $2, handled_by = $3, updated_at = $4, address = NULL,
      card_grant_id = COALESCE($5, card_grant_id), grant_state = NULL
      WHERE id = $6 AND status = 'pending' AND ${sending ? 'grant_state IS NOT NULL' : 'grant_state IS NULL'} RETURNING *`,
    status, note, actor, Date.now(), cardGrantId, row.id);
    if (!order) throw new HttpError(409, 'Someone already handled this order.');
    if (status === 'rejected') {
      if (order.price > 0) await addEntry(order.user_id, order.price, 'refund', { ref: `order:${order.id}`, note: `Refund for ${order.item_name}`, actor });
      if (order.item_id) await db.run('UPDATE shop_items SET stock = stock + 1 WHERE id = $1 AND stock IS NOT NULL', order.item_id);
    }
    await logAction(actor, status === 'fulfilled' ? 'order-fulfil' : 'order-reject', `order:${order.id}`,
      `${grant ? `${grant} ` : ''}${note}`.trim().slice(0, 200));
    await notify(order.user_id, status === 'fulfilled' ? 'order-sent' : 'order-refused', {
      params: { item: order.item_name, note, ...(status === 'rejected' && order.price > 0 ? { refund: order.price } : {}), ...(grant ? { grant: true } : {}) },
    });
    const said = note ? `\n${quote(note)}` : '';
    await dmUser(ctx.config, order.user_id, status === 'rejected'
      ? `Your order of ${esc(order.item_name)} couldn’t be sent${order.price > 0 ? `, so you got your ${order.price} coins back` : ''}.${said}`
      : grant
        ? `Your ${esc(order.item_name)} grant was sent! Check your email for your HCB card.${said}`
        : `Your order of ${esc(order.item_name)} is on its way!${said}`);
    return order;
  });
}

async function decide(ctx, id, status) {
  const { actor } = requireRole(ctx, 'admin');
  const body = await readOptionalJson(ctx.request);
  const note = cleanText('note', body.note, 500, { label: 'note', words: false, required: status === 'rejected' });
  const row = await db.get('SELECT * FROM orders WHERE id = $1', Number(id));
  if (!row) throw new HttpError(404, 'That order doesn’t exist.');
  if (row.status !== 'pending') throw new HttpError(409, `This order was already ${row.status}.`);
  if (row.grant_state === 'sending') throw new HttpError(409, 'This grant is being sent right now.');
  if (row.grant_state === 'unknown') throw new HttpError(409, 'Sending this grant didn’t finish. Check HCB, then say whether it went.', { code: 'grant-unknown' });
  if (status === 'fulfilled' && row.grant_cents) return json(await sendGrant(ctx, row, note, actor));
  return json({ order: orderView(await finishOrder(ctx, row, status, note, actor)) });
}

/**
 * Sends a grant order through HCB: a new card grant for the person and
 * item, or a top-up of the one they have (Stardance's
 * Shop::HCBGrantFulfillable). Each order is its own payment. In three
 * steps, so money only moves once:
 *   1. claim the order (grant_state 'sending') and, for a new card grant,
 *      a card_grants row without an HCB id;
 *   2. ask HCB (nothing is locked meanwhile);
 *   3. mark the order fulfilled on that card grant.
 * If HCB refuses, nothing happened: the claim goes. If HCB never answers,
 * the money may have moved: the order waits as 'unknown' for an admin to
 * check HCB (adminGrantOutcome), and a new card grant's row stays without
 * an id, so no second card is made for the item meanwhile.
 */
async function sendGrant(ctx, row, note, actor) {
  const { config } = ctx;
  const hcb = await hcbStatus(config);
  if (!hcb.on) throw new HttpError(503, 'HCB isn’t set up on this site, so grants can’t be sent (HCB_CLIENT_ID, HCB_CLIENT_SECRET and HCB_ORG).', { code: 'hcb-off' });
  if (!hcb.connected) throw new HttpError(409, 'HCB isn’t connected, so grants can’t be sent. Connect it in Admin › Shop first.', { code: 'hcb-off' });
  const email = unsealJson(config, 'order-address', row.id, row.address)?.email;
  if (!email) throw new HttpError(409, 'This order has no email to send the grant to.');
  const item = await db.get('SELECT * FROM shop_items WHERE id = $1', row.item_id);
  if (!item) throw new HttpError(409, 'This order’s item is gone, so its grant can’t be sent.');
  const cents = row.grant_cents;

  // 1. Claim. Locking the item's row keeps two admins from making two cards.
  const card = await db.tx(async () => {
    await db.get('SELECT id FROM shop_items WHERE id = $1 FOR NO KEY UPDATE', item.id);
    const open = await db.get('SELECT * FROM card_grants WHERE user_id = $1 AND item_id = $2 AND NOT closed', row.user_id, row.item_id);
    if (open && !open.hcb_id) {
      throw new HttpError(409, 'An earlier grant for this person and item didn’t finish. Check HCB for it, then answer on that order first.', { code: 'grant-unknown' });
    }
    const claimed = await db.get(`UPDATE orders SET grant_state = 'sending', updated_at = $2 WHERE id = $1 AND status = 'pending' AND grant_state IS NULL RETURNING id`, row.id, Date.now());
    if (!claimed) throw new HttpError(409, 'Someone already handled this order.');
    return open;
  });
  const release = () => db.run(`UPDATE orders SET grant_state = NULL WHERE id = $1 AND grant_state = 'sending'`, row.id);

  // 2. Ask HCB.
  let grantRow = card;
  let toppedUp = false;
  try {
    if (grantRow) {
      // A card the person or HCB closed can't be topped up: they get a new one.
      // Nothing has moved yet, so any failure here just lets the order wait.
      const now = await showGrant(config, grantRow.hcb_id).catch((e) => {
        if (e.status === 404) return { status: 'canceled' };
        throw new HttpError(502, `We couldn’t check their card grant on HCB, so nothing was sent: ${e.message}`, { code: 'hcb-refused' });
      });
      if (isClosedGrant(now)) {
        await db.run('UPDATE card_grants SET closed = true, updated_at = $1 WHERE id = $2', Date.now(), grantRow.id);
        grantRow = null;
      }
    }
    if (!grantRow) {
      grantRow = await db.get('INSERT INTO card_grants (user_id, item_id, created_at, updated_at) VALUES ($1, $2, $3, $3) RETURNING *', row.user_id, row.item_id, Date.now())
        .catch(() => { throw new HttpError(409, 'Another grant for this person and item is being sent. Try again in a minute.'); });
      let made;
      try {
        made = await createGrant(config, { email, cents, item });
      } catch (e) {
        if (e.answered) await db.run('DELETE FROM card_grants WHERE id = $1 AND hcb_id IS NULL', grantRow.id);
        throw e;
      }
      if (!made?.id) throw Object.assign(new Error('HCB made the grant but sent no id'), { answered: false });
      console.log(`HCB: made card grant ${made.id} for card_grants ${grantRow.id}`);
      grantRow = await db.get('UPDATE card_grants SET hcb_id = $1, amount_cents = $2, updated_at = $3 WHERE id = $4 RETURNING *', String(made.id), cents, Date.now(), grantRow.id);
    } else {
      await topUpGrant(config, grantRow.hcb_id, cents);
      toppedUp = true;
      grantRow = await db.get('UPDATE card_grants SET amount_cents = amount_cents + $1, updated_at = $2 WHERE id = $3 RETURNING *', cents, Date.now(), grantRow.id);
    }
  } catch (e) {
    if (e instanceof HttpError) {
      await release();
      throw e;
    }
    if (e.answered) {
      await release();
      throw new HttpError(502, `HCB didn’t send the grant: ${e.message}`, { code: 'hcb-refused' });
    }
    await db.run(`UPDATE orders SET grant_state = 'unknown', card_grant_id = $2 WHERE id = $1 AND grant_state = 'sending'`, row.id, grantRow?.id ?? null);
    console.error(`HCB: sending ${dollars(cents)} for order ${row.id} didn't finish:`, e.message);
    await logAction(actor, 'grant-unknown', `order:${row.id}`, `${dollars(cents)}: ${e.message}`);
    throw new HttpError(502, `We don’t know whether HCB sent the ${dollars(cents)} grant (${e.message}). Check HCB, then say whether it went.`, { code: 'grant-unknown' });
  }

  // 3. Done.
  const what = `${toppedUp ? 'topped up' : 'sent'} ${dollars(cents)} on ${grantRow.hcb_id}`;
  const done = await finishOrder(ctx, row, 'fulfilled', note, actor, { cardGrantId: grantRow.id, sending: true, grant: what });
  return { order: orderView(done), grant: { cents, toppedUp, hcbId: grantRow.hcb_id, url: grantUrl(config, grantRow.hcb_id) } };
}

/**
 * POST /api/admin/orders/<id>/grant {went, hcbId?, note?}: after a grant
 * HCB never answered about, an admin checked HCB. went: the order is
 * fulfilled (a new card grant gets the HCB id they give, or is closed
 * without one, so the next order makes another). Not went: the order waits
 * again, as if nothing had happened.
 */
export async function adminGrantOutcome(ctx, id) {
  const { actor } = requireRole(ctx, 'admin');
  const body = await readJson(ctx.request);
  const row = await db.get('SELECT * FROM orders WHERE id = $1', Number(id));
  if (!row) throw new HttpError(404, 'That order doesn’t exist.');
  if (row.status !== 'pending' || row.grant_state !== 'unknown') throw new HttpError(409, 'This order isn’t waiting for an answer about its grant.');
  const cents = row.grant_cents;
  const card = row.card_grant_id ? await db.get('SELECT * FROM card_grants WHERE id = $1', row.card_grant_id) : null;
  if (body.went !== true) {
    await db.tx(async () => {
      await db.run(`UPDATE orders SET grant_state = NULL, card_grant_id = NULL WHERE id = $1 AND grant_state = 'unknown'`, row.id);
      if (card && !card.hcb_id) await db.run('DELETE FROM card_grants WHERE id = $1 AND hcb_id IS NULL', card.id);
      await logAction(actor, 'grant-not-sent', `order:${row.id}`, dollars(cents));
    });
    return json({ order: orderView(await db.get('SELECT * FROM orders WHERE id = $1', row.id)) });
  }
  const hcbId = typeof body.hcbId === 'string' && /^cdg_[A-Za-z0-9]{1,40}$/.test(body.hcbId.trim()) ? body.hcbId.trim() : null;
  if (card && !card.hcb_id) {
    await db.run('UPDATE card_grants SET hcb_id = $1, amount_cents = $2, closed = $3, updated_at = $4 WHERE id = $5', hcbId, cents, !hcbId, Date.now(), card.id);
  } else if (card) {
    await db.run('UPDATE card_grants SET amount_cents = amount_cents + $1, updated_at = $2 WHERE id = $3', cents, Date.now(), card.id);
  }
  const note = cleanText('note', body.note, 500, { label: 'note', words: false });
  const done = await finishOrder(ctx, row, 'fulfilled', note, actor, { cardGrantId: card?.id ?? null, sending: true, grant: `checked on HCB: ${dollars(cents)} went` });
  return json({ order: orderView(done) });
}

export const adminFulfilOrder = (ctx, id) => decide(ctx, id, 'fulfilled');
export const adminRejectOrder = (ctx, id) => decide(ctx, id, 'rejected');

/** The account's orders. */
export const ordersOf = async (userId) => (await db.all('SELECT * FROM orders WHERE user_id = $1 ORDER BY created_at DESC, id DESC LIMIT 200', userId)).map(orderView);
