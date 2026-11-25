// Hearts (♥): an append-only ledger. Every change to someone's hearts is a
// row (an approved ship, a bonus, an order, a refund, an admin's
// correction), and the balance is their sum. Rows are never updated or
// deleted, except with the account.

import { HttpError } from './http.js';
import { db } from './db.js';
import { lockUser } from './auth.js';

/** The user's balance. */
export async function balanceOf(userId) {
  return (await db.get('SELECT COALESCE(SUM(delta), 0) AS n FROM ledger WHERE user_id = $1', userId)).n;
}

/**
 * Adds a row: delta (a whole number, + or -), reason ('ship' | 'bonus' |
 * 'order' | 'refund' | 'adjust'), ref (what it's about: "ship:12",
 * "order:4"), note (shown to the person), actor (who did it, for staff
 * changes). Call inside db.tx() with the change it belongs to.
 */
export async function addEntry(userId, delta, reason, { ref = null, note = '', actor = null } = {}) {
  if (!Number.isInteger(delta) || delta === 0) throw new Error(`ledger: bad delta ${delta}`);
  return (await db.get(`INSERT INTO ledger (user_id, delta, reason, ref, note, actor, created_at)
                        VALUES ($1, $2, $3, $4, $5, $6, $7) RETURNING id`, userId, delta, reason, ref, String(note).slice(0, 300), actor, Date.now())).id;
}

/**
 * Takes hearts away, refusing (409) when the balance is short. Inside
 * db.tx(): it locks the person's row first, so two spends at the same moment
 * (on any pod) check the balance one after the other, and can't both pass.
 */
export async function spend(userId, amount, reason, opts) {
  if (!await lockUser(userId)) throw new HttpError(404, 'That account doesn’t exist anymore.');
  const balance = await balanceOf(userId);
  if (balance < amount) {
    throw new HttpError(409, `That costs ${amount} ♥, but you only have ${balance} ♥.`, { code: 'not-enough-hearts', balance });
  }
  return addEntry(userId, -amount, reason, opts);
}

export async function entriesOf(userId, limit = 100) {
  return (await db.all('SELECT id, delta, reason, ref, note, created_at FROM ledger WHERE user_id = $1 ORDER BY id DESC LIMIT $2', userId, limit))
    .map((r) => ({ id: r.id, delta: r.delta, reason: r.reason, ref: r.ref, note: r.note, createdAt: r.created_at }));
}
