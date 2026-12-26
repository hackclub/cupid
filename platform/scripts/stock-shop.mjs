// Stocks the shop with a starting set of items, priced from what each one
// costs, each with its picture from scripts/shop-pictures. Items whose name
// is already in the shop are left alone (they only get their picture if
// they have none), so it's safe to run again, and an admin can change or
// hide any item afterwards. The shop lists pinned items first, then by price.
//
//   node scripts/stock-shop.mjs            (adds the items)
//   node scripts/stock-shop.mjs --dry-run  (lists them with their prices)
//   node scripts/stock-shop.mjs --pictures (also replaces every item's picture)
//   node scripts/stock-shop.mjs --copy     (also sets every item's name, description and digital flag to these)
//   node scripts/stock-shop.mjs --prices   (also sets every item's price to these)
//   node scripts/stock-shop.mjs --grants   (also sets every item's HCB grant amount to these; locks are left alone)
//   node scripts/stock-shop.mjs --only '$50 tablet stipend' (only that item; repeat it for more)
//
// Pricing. Cupid gives at most $5 of prizes for each approved hour, and an
// hour is COINS_PER_HOUR coins (10), so a coin is worth at most 50 cents:
// 2 coins for each dollar. On top of that:
//   - every item is 15% dearer, for the quality bonuses that reviewers give
//     (up to ×1.5, but most ships get little or none);
//   - a physical item adds part of its cost for tax, customs and breakage:
//     15% under $100, 10% under $200 and 5% from $200 up, so the dearest
//     things aren't padded as much; then shipping by size: $3 for a letter (stickers), $12 for a parcel, $25
//     for a big parcel.
// The result is rounded up to a multiple of 5.
//
// Hardware isn't shipped: it's a grant for that item, sent like the other
// digital prizes, and the person buys it wherever ships to them. The grant
// is the item's cost with the padding and shipping above, rounded up to $5,
// so it covers shipping and tax; its price is that grant, with the bonus
// padding. Only the sticker pack is mailed.
//
// Hardware and the money grants (options.grant) are HCB card grants: Cupid
// sends them through HCB when an admin sends the order (src/hcb.js). Each
// item's locks (which shops the card works at) are set in Admin › Shop.
// Gift cards and games are still sent by hand.
//
// The sticker pack is one item: the first one is free after your first
// approved ship, and later ones cost its price.

import { existsSync, readFileSync } from 'node:fs';
import { loadConfig } from '../src/config.js';
import { closeDb, db, openDb } from '../src/db.js';
import { initStorage } from '../src/storage.js';
import { setItemPicture } from '../src/shop.js';

const SHIPPING = { letter: 3, parcel: 12, big: 25 };
const BONUS_PADDING = 1.15;
// [under this many dollars, padding]; the last one covers everything else.
const PHYSICAL_PADDING = [[100, 0.15], [200, 0.1], [Infinity, 0.05]];

const config = loadConfig();
const coinsPerDollar = config.ysws.coinsPerHour / 5;

/** Coins for an item that costs `usd`, sent as `ship` (a SHIPPING size) or digital (no ship). */
export function price(usd, ship) {
  const padding = PHYSICAL_PADDING.find(([under]) => usd < under)[1];
  const dollars = ship ? usd * (1 + padding) + SHIPPING[ship] : usd;
  return Math.ceil((dollars * BONUS_PADDING * coinsPerDollar) / 5) * 5;
}

/** The grant, in dollars, for hardware that costs `usd` and would ship as `ship`. */
export function grant(usd, ship) {
  const padding = PHYSICAL_PADDING.find(([under]) => usd < under)[1];
  return Math.ceil((usd * (1 + padding) + SHIPPING[ship]) / 5) * 5;
}

// [name, description, cost in USD, shipping size or null for digital, options]
// The picture is scripts/shop-pictures/<the name as a slug>.webp (or .png or .jpg)
// unless options.picture names another. options.formerly is an item's old
// name: the shop's item by that name is renamed rather than added again.
const ITEMS = [
  ['Hack Club sticker pack', '', 3, 'letter', { firstFree: true, pinned: true, color: 'pink', picture: 'sticker-pack', formerly: 'Sticker pack' }],

  ['Domain name (1 year)', '$11 grant toward any domain for one year.', 11, null, { grant: true, maxPerUser: 1, color: 'blue', picture: 'domain-for-a-year', formerly: 'Domain for a year' }],
  ['$10 Steam gift card', '', 10, null, { color: 'blue', picture: 'steam', formerly: '$10 on Steam' }],
  ['$25 Steam gift card', '', 25, null, { color: 'blue', picture: 'steam', formerly: '$25 on Steam' }],
  ['$50 Steam gift card', '', 50, null, { color: 'blue', picture: 'steam', formerly: '$50 on Steam' }],
  ['Balatro', 'Poker roguelike made with LÖVE (Steam).', 15, null, { maxPerUser: 1, color: 'violet' }],
  ['PICO-8', 'Fantasy console license for making tiny games.', 15, null, { maxPerUser: 1, color: 'violet' }],
  ['Aseprite', 'Pixel art and animation tool (license).', 20, null, { maxPerUser: 1, color: 'violet' }],
  ['Celeste', 'Platformer about climbing a mountain (Steam).', 20, null, { maxPerUser: 1, color: 'violet' }],
  ['Minecraft', 'Java & Bedrock Edition for PC.', 30, null, { maxPerUser: 1, color: 'green' }],
  ['$20 game asset grant', 'For sprites, audio or fonts from itch.io or anywhere else.', 20, null, { grant: true, color: 'orange', picture: 'game-asset-grant', formerly: 'Game asset grant' }],
  ['Steam publishing grant', 'Covers the $100 Steam Direct fee.', 100, null, { grant: true, maxPerUser: 1, color: 'orange' }],
  ['$10 hardware stipend', 'For electronics: PCBs, parts, sensors, boards and tools.', 10, null, { grant: true, color: 'green', picture: 'hardware-stipend' }],
  ['$10 food grant', 'For food from restaurants, cafés or grocery stores.', 10, null, { grant: true, color: 'yellow', picture: 'food-grant' }],
  ['$100 laptop stipend', 'For a laptop of your choice, new or refurbished.', 100, null, { grant: true, color: 'blue', picture: 'laptop-stipend' }],
  ['$50 tablet stipend', 'For a tablet to draw on, take notes on or test your games.', 50, null, { grant: true, color: 'violet', picture: 'tablet-stipend' }],
  ['$40 screwdriver grant', 'For when you need a quality screwdriver', 40, null, { grant: true, color: 'orange', picture: 'screwdriver-grant' }],

  ['Raspberry Pi Pico 2', 'A small microcontroller board.', 5, 'parcel', { color: 'green' }],
  ['Raspberry Pi Zero 2 W', 'A tiny Linux computer with Wi-Fi.', 15, 'parcel', { color: 'green' }],
  ['ESP32 starter kit', 'Board with sensors, buttons, LEDs and wires.', 25, 'parcel', { color: 'green' }],
  ['Pinecil', 'Compact USB-C soldering iron.', 26, 'parcel', { color: 'yellow' }],
  // The 55 cm one (IKEA's "baby shark"), not the 100 cm one.
  ['Blåhaj', 'Smol Blåhaj to cuddle with when you’re sleepy', 13, 'parcel', { color: 'blue', picture: 'blahaj' }],
  ['Drawing tablet', 'Small pen tablet (UGEE or Huion).', 40, 'parcel', { color: 'yellow' }],
  ['Logitech G305', 'A wireless gaming mouse.', 40, 'parcel', { color: 'blue' }],
  ['Snowsky Echo Nano', 'Pocket music player for your own files.', 50, 'parcel', { color: 'blue' }],
  ['Snowsky Echo Mini', 'Music player styled like a cassette.', 60, 'parcel', { color: 'blue' }],

  ['Raspberry Pi 5 (4 GB)', 'Single-board Linux computer.', 60, 'parcel', { color: 'green', picture: 'raspberry-pi-5', formerly: 'Raspberry Pi 5' }],
  ['CMF Buds 2 Plus', 'Wireless earbuds with noise cancelling.', 60, 'parcel', { color: 'pink' }],
  ['Anbernic RG35XX', 'Retro handheld that also runs LÖVE games.', 65, 'parcel', { color: 'violet' }],
  ['Anbernic RG SP', 'Flip-open retro handheld that also runs LÖVE games.', 65, 'parcel', { color: 'violet' }],
  ['Aula F75', 'A 75% mechanical keyboard.', 70, 'parcel', { color: 'blue' }],
  ['Snowsky Echo', 'Metal cassette-style music player with two DACs.', 75, 'parcel', { color: 'blue' }],
  ['Anbernic RG DS Plus', 'Dual-screen retro handheld with a stylus.', 95, 'parcel', { color: 'violet' }],
  ['Logitech MX Master 3S', 'Ergonomic wireless mouse.', 100, 'parcel', { color: 'blue' }],
  ['8BitDo Retro Mechanical Keyboard', 'Wireless mechanical keyboard in NES colors.', 100, 'parcel', { color: 'pink' }],
  ['Sony WH-CH720N', 'Wireless headphones with noise cancelling.', 100, 'parcel', { color: 'pink' }],
  ['Akai MPK Mini', 'Compact MIDI keyboard with pads and knobs.', 110, 'parcel', { color: 'yellow' }],

  ['Flipper Zero', 'Pocket multi-tool for radio, NFC and infrared.', 199, 'parcel', { color: 'orange' }],
  ['Playdate', 'Crank handheld you can write Lua games for.', 229, 'parcel', { color: 'yellow' }],
  ['Bambu Lab A1 mini', 'A 3D printer.', 249, 'big', { color: 'green' }],
  ['Meta Quest 3S', 'Standalone VR headset (128 GB).', 350, 'parcel', { color: 'blue' }],
];

const slugOf = (name) => name.toLowerCase().replace(/[^a-z0-9]+/g, '-').replace(/^-|-$/g, '');
const pictureOf = (base) => {
  for (const ext of ['webp', 'png', 'jpg']) {
    const url = new URL(`./shop-pictures/${base}.${ext}`, import.meta.url);
    if (existsSync(url)) return url;
  }
  throw new Error(`No picture for ${base} in scripts/shop-pictures`);
};
// Everything with a shipping size but the sticker pack (a letter) is a grant.
const rows = ITEMS.map(([name, description, usd, ship, o]) => {
  const dollars = ship && ship !== 'letter' ? grant(usd, ship) : null;
  return {
    name, usd, ship, grant: dollars,
    grantCents: dollars ? dollars * 100 : o.grant ? usd * 100 : null,
    description,
    price: dollars ? Math.ceil((dollars * BONUS_PADDING * coinsPerDollar) / 5) * 5 : price(usd, ship),
    digital: !ship || Boolean(dollars), needsShip: Boolean(o.needsShip), firstFree: Boolean(o.firstFree), pinned: Boolean(o.pinned),
  maxPerUser: o.maxPerUser ?? null, color: o.color, formerly: o.formerly || null,
    picture: pictureOf(o.picture || slugOf(name)),
  };
});
// --only <name>: just those items (each name must be one of them).
const only = process.argv.flatMap((a, i) => (a === '--only' && process.argv[i + 1] ? [process.argv[i + 1]] : []));
for (const name of only) if (!rows.some((r) => r.name === name)) throw new Error(`No item called ${name} here.`);
if (only.length) rows.splice(0, rows.length, ...rows.filter((r) => only.includes(r.name)));
for (const r of rows) readFileSync(r.picture); // every picture is there before anything changes

if (process.argv.includes('--dry-run')) {
  for (const r of rows) {
    const hours = (r.price / config.ysws.coinsPerHour).toFixed(1);
    console.log(`${String(r.price).padStart(5)} coins  ${hours.padStart(5)} h  $${r.usd} ${r.grantCents ? `$${r.grantCents / 100} HCB grant` : r.ship || 'digital, by hand'}  ${r.name}`);
  }
  process.exit(0);
}

const replacePictures = process.argv.includes('--pictures');
const replaceCopy = process.argv.includes('--copy');
const replacePrices = process.argv.includes('--prices');
const replaceGrants = process.argv.includes('--grants');
await openDb(config.databaseUrl);
await initStorage(config);
let added = 0;
let pictured = 0;
let copied = 0;
let repriced = 0;
let granted = 0;
const now = Date.now();
for (const r of rows) {
  let item = await db.get('SELECT id, image_ext, image_url, description, price, digital, grant_cents FROM shop_items WHERE name = $1', r.name);
  if (!item && r.formerly && replaceCopy) {
    item = await db.get('SELECT id, image_ext, image_url, description, price, digital, grant_cents FROM shop_items WHERE name = $1', r.formerly);
    if (item) {
      await db.run('UPDATE shop_items SET name = $1, updated_at = $2 WHERE id = $3', r.name, now, item.id);
      copied++;
    }
  }
  if (item && replaceCopy && item.description !== r.description) {
    await db.run('UPDATE shop_items SET description = $1, updated_at = $2 WHERE id = $3', r.description, now, item.id);
    copied++;
  }
  if (item && replaceCopy && Boolean(item.digital) !== r.digital) {
    await db.run('UPDATE shop_items SET digital = $1, updated_at = $2 WHERE id = $3', r.digital, now, item.id);
    copied++;
  }
  if (item && replacePrices && item.price !== r.price) {
    await db.run('UPDATE shop_items SET price = $1, updated_at = $2 WHERE id = $3', r.price, now, item.id);
    repriced++;
  }
  if (item && replaceGrants && (item.grant_cents ?? null) !== r.grantCents) {
    await db.run('UPDATE shop_items SET grant_cents = $1, updated_at = $2 WHERE id = $3', r.grantCents, now, item.id);
    granted++;
  }
  if (!item) {
    item = await db.get(`INSERT INTO shop_items (name, description, price, max_per_user, color, needs_ship, digital, first_free, pinned, grant_cents, active, created_at, updated_at)
      VALUES ($1, $2, $3, $4, $5, $6, $7, $8, $9, $10, true, $11, $11) RETURNING id, image_ext, image_url`,
    r.name, r.description, r.price, r.maxPerUser, r.color, r.needsShip, r.digital, r.firstFree, r.pinned, r.grantCents, now);
    added++;
  }
  if (replacePictures || (!item.image_ext && !item.image_url)) {
    await setItemPicture(item.id, new Uint8Array(readFileSync(r.picture)), 'stock-shop');
    pictured++;
  }
}
console.log(`Added ${added} items (${rows.length - added} were already in the shop), pictures for ${pictured}, ${copied} name or description changes, ${repriced} new prices and ${granted} new grant amounts.`);
await closeDb();
