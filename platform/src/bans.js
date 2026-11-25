// Address bans. Accounts stay open to everyone; when someone keeps coming
// back with new accounts, a moderator can block their network (by the salted
// hash of its address) from making accounts, publishing and reporting.
// Playing stays open. A ban lasts 30 days unless told otherwise, since a
// school or a phone network shares an address with many people.

import { HttpError } from './http.js';
import { db } from './db.js';
import { ipHash } from './auth.js';

const DAY = 24 * 60 * 60 * 1000;
export const DEFAULT_BAN_DAYS = 30;

async function activeBan(hash) {
  return db.get('SELECT reason, expires_at FROM address_bans WHERE ip_hash = $1 AND (expires_at IS NULL OR expires_at > $2)', hash, Date.now());
}

/** Refuses the request if this address is banned. what: "make accounts", "publish" … */
export async function checkAddress(ctx, what) {
  const ban = await activeBan(ipHash(ctx));
  if (!ban) return;
  const until = ban.expires_at ? ` until ${new Date(ban.expires_at).toISOString().slice(0, 10)}` : '';
  throw new HttpError(403, `A moderator has blocked this network, so you can’t ${what} from it${until}. You can still play games.`, { code: 'address-banned' });
}

/** Remembers that an account was used from this address (for banning it later). */
export async function noteAddress(ctx, userId) {
  const now = Date.now();
  await db.run(`INSERT INTO user_addresses (user_id, ip_hash, last_seen) VALUES ($1, $2, $3)
                ON CONFLICT (user_id, ip_hash) DO UPDATE SET last_seen = EXCLUDED.last_seen`, userId, ipHash(ctx), now);
  if (Math.random() < 0.05) await db.run('DELETE FROM user_addresses WHERE last_seen < $1', now - 30 * DAY);
}

/** The address hashes an account was used from lately. */
export async function addressesOf(userId) {
  return (await db.all('SELECT ip_hash FROM user_addresses WHERE user_id = $1 AND last_seen > $2 ORDER BY last_seen DESC', userId, Date.now() - 30 * DAY))
    .map((r) => r.ip_hash);
}

/** Bans address hashes for days (0: until lifted). Returns how many. */
export async function banAddresses(hashes, reason = '', days = DEFAULT_BAN_DAYS) {
  const now = Date.now();
  const expires = days > 0 ? now + days * DAY : null;
  await db.tx(async () => {
    for (const hash of hashes) {
      await db.run(`INSERT INTO address_bans (ip_hash, reason, created_at, expires_at) VALUES ($1, $2, $3, $4)
                    ON CONFLICT (ip_hash) DO UPDATE SET reason = EXCLUDED.reason, created_at = EXCLUDED.created_at, expires_at = EXCLUDED.expires_at`,
      hash, reason, now, expires);
    }
  });
  return hashes.length;
}

export async function unbanAddresses(hashes) {
  if (!hashes.length) return 0;
  return (await db.run('DELETE FROM address_bans WHERE ip_hash = ANY($1::text[])', hashes)).rowCount;
}

export async function listAddressBans() {
  await db.run('DELETE FROM address_bans WHERE expires_at IS NOT NULL AND expires_at <= $1', Date.now());
  return db.all('SELECT ip_hash AS hash, reason, created_at AS "createdAt", expires_at AS "expiresAt" FROM address_bans ORDER BY created_at DESC');
}
