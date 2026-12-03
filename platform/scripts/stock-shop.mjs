// Stocks the shop with a starting set of items, priced from what each one
// costs. Items whose name is already in the shop are left alone, so it's
// safe to run again (and an admin can change or hide any item afterwards).
//
//   node scripts/stock-shop.mjs            (adds the items)
//   node scripts/stock-shop.mjs --dry-run  (lists them with their prices)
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
// The sticker pack is free, once, after your first approved ship.

import { loadConfig } from '../src/config.js';
import { closeDb, db, openDb } from '../src/db.js';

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
// Sort groups: 0 the free stickers, 10 digital, 20 small hardware, 30 bigger
// hardware, 40 the biggest prizes.
const ITEMS = [
  ['Sticker pack', 'A pack of Hack Club stickers. Free once a reviewer approves your first ship.', 0, 'letter', { free: true, needsShip: true, maxPerUser: 1, sort: 0, color: 'pink' }],
  ['Sticker sheet', 'Another sheet of Hack Club stickers.', 3, 'letter', { sort: 20, color: 'pink' }],

  ['Domain for a year', 'A grant for a domain name of your choice for a year, for your game’s website.', 11, null, { maxPerUser: 1, sort: 10, color: 'blue' }],
  ['$10 on Steam', 'A $10 Steam gift card.', 10, null, { sort: 10, color: 'blue' }],
  ['$25 on Steam', 'A $25 Steam gift card.', 25, null, { sort: 10, color: 'blue' }],
  ['$50 on Steam', 'A $50 Steam gift card.', 50, null, { sort: 10, color: 'blue' }],
  ['Balatro', 'The poker roguelike that was made with LÖVE, on Steam.', 15, null, { maxPerUser: 1, sort: 10, color: 'violet' }],
  ['PICO-8', 'A licence for PICO-8, the fantasy console for making tiny games.', 15, null, { maxPerUser: 1, sort: 10, color: 'violet' }],
  ['Aseprite', 'A licence for Aseprite, the pixel art and animation tool.', 20, null, { maxPerUser: 1, sort: 10, color: 'violet' }],
  ['Minecraft', 'Minecraft: Java & Bedrock Edition for PC.', 30, null, { maxPerUser: 1, sort: 10, color: 'green' }],
  ['Game asset grant', 'A $20 grant for sprites, sounds, music or fonts for your game, from itch.io or anywhere else.', 20, null, { sort: 10, color: 'orange' }],
  ['Hardware grant', 'A $50 grant for hardware of your choice.', 50, null, { sort: 10, color: 'orange' }],
  ['Steam publishing grant', 'A grant for the $100 Steam Direct fee, to put your game on Steam.', 100, null, { maxPerUser: 1, sort: 10, color: 'orange' }],

  ['Raspberry Pi Pico 2 W', 'A small microcontroller board with Wi-Fi.', 7, 'parcel', { sort: 20, color: 'green' }],
  ['Raspberry Pi Zero 2 W', 'A tiny Linux computer with Wi-Fi.', 15, 'parcel', { sort: 20, color: 'green' }],
  ['ESP32 starter kit', 'An ESP32 board with sensors, buttons, LEDs and wires.', 25, 'parcel', { sort: 20, color: 'green' }],
  ['Pinecil', 'A small, smart soldering iron that runs on USB-C.', 26, 'parcel', { sort: 20, color: 'yellow' }],
  ['Sketchbook and pens', 'A sketchbook and a set of fineliner pens, for drawing your game before you make it.', 20, 'parcel', { sort: 20, color: 'yellow' }],
  ['Drawing tablet', 'A small pen tablet (UGEE or Huion) for drawing sprites.', 40, 'parcel', { sort: 20, color: 'yellow' }],
  ['Logitech G305', 'A wireless gaming mouse.', 40, 'parcel', { sort: 20, color: 'blue' }],
  ['8BitDo controller', 'An 8BitDo SN30 Pro controller, for playing and testing games.', 45, 'parcel', { sort: 20, color: 'violet' }],

  ['Raspberry Pi 5', 'A Raspberry Pi 5 with 4 GB of memory.', 60, 'parcel', { sort: 30, color: 'green' }],
  ['CMF Buds 2 Plus', 'Wireless earbuds with noise cancelling.', 60, 'parcel', { sort: 30, color: 'pink' }],
  ['Anbernic RG35XX', 'A handheld that plays retro games, and LÖVE games too.', 65, 'parcel', { sort: 30, color: 'violet' }],
  ['Aula F75', 'A 75% mechanical keyboard.', 70, 'parcel', { sort: 30, color: 'blue' }],
  ['Logitech MX Master 3S', 'A comfortable wireless mouse.', 100, 'parcel', { sort: 30, color: 'blue' }],
  ['Sony WH-CH720N', 'Wireless headphones with noise cancelling.', 100, 'parcel', { sort: 30, color: 'pink' }],
  ['Akai MPK Mini', 'A small MIDI keyboard with pads and knobs, for making game music.', 110, 'parcel', { sort: 30, color: 'yellow' }],

  ['Flipper Zero', 'A pocket multi-tool for radio, NFC, infrared and more.', 199, 'parcel', { sort: 40, color: 'orange' }],
  ['Playdate', 'The little handheld with a crank, which you can make games for too.', 229, 'parcel', { sort: 40, color: 'yellow' }],
  ['Bambu Lab A1 mini', 'A 3D printer.', 249, 'big', { sort: 40, color: 'green' }],
  ['iPad', 'An 11-inch iPad.', 349, 'big', { sort: 40, color: 'blue' }],
  ['Framework Laptop 12', 'A Framework Laptop 12, which you can repair and upgrade yourself.', 549, 'big', { sort: 40, color: 'violet' }],
];

const rows = ITEMS.map(([name, description, usd, ship, o]) => ({
  name, description, price: o.free ? 0 : price(usd, ship), usd, ship,
  digital: !ship, needsShip: Boolean(o.needsShip), maxPerUser: o.maxPerUser ?? null, sort: o.sort, color: o.color,
}));

if (process.argv.includes('--dry-run')) {
  for (const r of rows) {
    const hours = (r.price / config.ysws.coinsPerHour).toFixed(1);
    console.log(`${String(r.price).padStart(5)} coins  ${hours.padStart(5)} h  $${r.usd} ${r.ship || 'digital'}  ${r.name}`);
  }
  process.exit(0);
}

await openDb(config.databaseUrl);
let added = 0;
const now = Date.now();
for (const r of rows) {
  if (await db.get('SELECT 1 FROM shop_items WHERE name = $1', r.name)) continue;
  await db.run(`INSERT INTO shop_items (name, description, price, max_per_user, color, sort, needs_ship, digital, active, created_at, updated_at)
    VALUES ($1, $2, $3, $4, $5, $6, $7, $8, true, $9, $9)`,
  r.name, r.description, r.price, r.maxPerUser, r.color, r.sort, r.needsShip, r.digital, now);
  added++;
}
console.log(`Added ${added} items (${rows.length - added} were already in the shop).`);
await closeDb();
