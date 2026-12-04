// Stocks the shop with a starting set of items, priced from what each one
// costs, each with its picture from scripts/shop-pictures. Items whose name
// is already in the shop are left alone (they only get their picture if
// they have none), so it's safe to run again, and an admin can change or
// hide any item afterwards. The shop lists pinned items first, then by price.
//
//   node scripts/stock-shop.mjs            (adds the items)
//   node scripts/stock-shop.mjs --dry-run  (lists them with their prices)
//   node scripts/stock-shop.mjs --pictures (also replaces every item's picture)
//
// Pricing. Cupid gives at most $5 of prizes for each approved hour, and an
// hour is COINS_PER_HOUR coins (10), so a coin is worth at most 50 cents:
// 2 coins for each dollar. On top of that:
//   - every item is 15% dearer, for the quality bonuses that reviewers give
//     (up to ×1.5, but most ships get little or none);
//   - a physical item adds 15% of its cost (tax, customs, breakage) and
//     shipping by size: $3 for a letter (stickers), $12 for a parcel, $25
//     for a big parcel.
// The result is rounded up to a multiple of 5.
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
const PHYSICAL_PADDING = 1.15;

const config = loadConfig();
const coinsPerDollar = config.ysws.coinsPerHour / 5;

/** Coins for an item that costs `usd`, sent as `ship` (a SHIPPING size) or digital (no ship). */
export function price(usd, ship) {
  const dollars = ship ? usd * PHYSICAL_PADDING + SHIPPING[ship] : usd;
  return Math.ceil((dollars * BONUS_PADDING * coinsPerDollar) / 5) * 5;
}

// [name, description, cost in USD, shipping size or null for digital, options]
// The picture is scripts/shop-pictures/<the name as a slug>.png (or .jpg)
// unless options.picture names another.
const ITEMS = [
  ['Sticker pack', 'A pack of Hack Club stickers.', 3, 'letter', { firstFree: true, pinned: true, color: 'pink' }],

  ['Domain for a year', 'A grant for a domain name of your choice for a year, for your game’s website.', 11, null, { maxPerUser: 1, color: 'blue' }],
  ['$10 on Steam', 'A $10 Steam gift card.', 10, null, { color: 'blue', picture: 'steam' }],
  ['$25 on Steam', 'A $25 Steam gift card.', 25, null, { color: 'blue', picture: 'steam' }],
  ['$50 on Steam', 'A $50 Steam gift card.', 50, null, { color: 'blue', picture: 'steam' }],
  ['Balatro', 'The poker roguelike that was made with LÖVE, on Steam.', 15, null, { maxPerUser: 1, color: 'violet' }],
  ['PICO-8', 'A licence for PICO-8, the fantasy console for making tiny games.', 15, null, { maxPerUser: 1, color: 'violet' }],
  ['Aseprite', 'A licence for Aseprite, the pixel art and animation tool.', 20, null, { maxPerUser: 1, color: 'violet' }],
  ['Minecraft', 'Minecraft: Java & Bedrock Edition for PC.', 30, null, { maxPerUser: 1, color: 'green' }],
  ['Game asset grant', 'A $20 grant for sprites, sounds, music or fonts for your game, from itch.io or anywhere else.', 20, null, { color: 'orange' }],
  ['Hardware grant', 'A $50 grant for hardware of your choice.', 50, null, { color: 'orange' }],
  ['Steam publishing grant', 'A grant for the $100 Steam Direct fee, to put your game on Steam.', 100, null, { maxPerUser: 1, color: 'orange' }],

  ['Raspberry Pi Pico 2', 'A small microcontroller board.', 5, 'parcel', { color: 'green' }],
  ['Raspberry Pi Zero 2 W', 'A tiny Linux computer with Wi-Fi.', 15, 'parcel', { color: 'green' }],
  ['ESP32 starter kit', 'An ESP32 board with sensors, buttons, LEDs and wires.', 25, 'parcel', { color: 'green' }],
  ['Pinecil', 'A small, smart soldering iron that runs on USB-C.', 26, 'parcel', { color: 'yellow' }],
  ['Sketchbook and pens', 'A sketchbook and a set of fineliner pens, for drawing your game before you make it.', 20, 'parcel', { color: 'yellow' }],
  ['Drawing tablet', 'A small pen tablet (UGEE or Huion) for drawing sprites.', 40, 'parcel', { color: 'yellow' }],
  ['Logitech G305', 'A wireless gaming mouse.', 40, 'parcel', { color: 'blue' }],
  ['8BitDo controller', 'An 8BitDo SN30 Pro controller, for playing and testing games.', 45, 'parcel', { color: 'violet' }],

  ['Raspberry Pi 5', 'A Raspberry Pi 5 with 4 GB of memory.', 60, 'parcel', { color: 'green' }],
  ['CMF Buds 2 Plus', 'Wireless earbuds with noise cancelling.', 60, 'parcel', { color: 'pink' }],
  ['Anbernic RG35XX', 'A handheld that plays retro games, and LÖVE games too.', 65, 'parcel', { color: 'violet' }],
  ['Aula F75', 'A 75% mechanical keyboard.', 70, 'parcel', { color: 'blue' }],
  ['Logitech MX Master 3S', 'A comfortable wireless mouse.', 100, 'parcel', { color: 'blue' }],
  ['Sony WH-CH720N', 'Wireless headphones with noise cancelling.', 100, 'parcel', { color: 'pink' }],
  ['Akai MPK Mini', 'A small MIDI keyboard with pads and knobs, for making game music.', 110, 'parcel', { color: 'yellow' }],

  ['Flipper Zero', 'A pocket multi-tool for radio, NFC, infrared and more.', 199, 'parcel', { color: 'orange' }],
  ['Playdate', 'The little handheld with a crank, which you can make games for too.', 229, 'parcel', { color: 'yellow' }],
  ['Bambu Lab A1 mini', 'A 3D printer.', 249, 'big', { color: 'green' }],
  ['iPad', 'An 11-inch iPad.', 349, 'big', { color: 'blue' }],
  ['Framework Laptop 12', 'A Framework Laptop 12, which you can repair and upgrade yourself.', 549, 'big', { color: 'violet' }],
];

const slugOf = (name) => name.toLowerCase().replace(/[^a-z0-9]+/g, '-').replace(/^-|-$/g, '');
const pictureOf = (base) => {
  for (const ext of ['png', 'jpg']) {
    const url = new URL(`./shop-pictures/${base}.${ext}`, import.meta.url);
    if (existsSync(url)) return url;
  }
  throw new Error(`No picture for ${base} in scripts/shop-pictures`);
};
const rows = ITEMS.map(([name, description, usd, ship, o]) => ({
  name, description, price: price(usd, ship), usd, ship,
  digital: !ship, needsShip: Boolean(o.needsShip), firstFree: Boolean(o.firstFree), pinned: Boolean(o.pinned),
  maxPerUser: o.maxPerUser ?? null, color: o.color,
  picture: pictureOf(o.picture || slugOf(name)),
}));
for (const r of rows) readFileSync(r.picture); // every picture is there before anything changes

if (process.argv.includes('--dry-run')) {
  for (const r of rows) {
    const hours = (r.price / config.ysws.coinsPerHour).toFixed(1);
    console.log(`${String(r.price).padStart(5)} coins  ${hours.padStart(5)} h  $${r.usd} ${r.ship || 'digital'}  ${r.name}`);
  }
  process.exit(0);
}

const replacePictures = process.argv.includes('--pictures');
await openDb(config.databaseUrl);
await initStorage(config);
let added = 0;
let pictured = 0;
const now = Date.now();
for (const r of rows) {
  let item = await db.get('SELECT id, image_ext, image_url FROM shop_items WHERE name = $1', r.name);
  if (!item) {
    item = await db.get(`INSERT INTO shop_items (name, description, price, max_per_user, color, needs_ship, digital, first_free, pinned, active, created_at, updated_at)
      VALUES ($1, $2, $3, $4, $5, $6, $7, $8, $9, true, $10, $10) RETURNING id, image_ext, image_url`,
    r.name, r.description, r.price, r.maxPerUser, r.color, r.needsShip, r.digital, r.firstFree, r.pinned, now);
    added++;
  }
  if (replacePictures || (!item.image_ext && !item.image_url)) {
    await setItemPicture(item.id, new Uint8Array(readFileSync(r.picture)), 'stock-shop');
    pictured++;
  }
}
console.log(`Added ${added} items (${rows.length - added} were already in the shop), and pictures for ${pictured}.`);
await closeDb();
