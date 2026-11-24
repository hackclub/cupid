// Hearts (♥): an append-only ledger. Every change to someone's hearts is a
// row (an approved ship, a bonus, an order, a refund, an admin's
// correction), and the balance is their sum. Rows are never updated or
// deleted, except with the account.

import { HttpError } from './http.js';
import { db } from './db.js';

/** The user's balance. */
export function balanceOf(userId) {
  return db.get('SELECT COALESCE(SUM(delta), 0) AS n FROM ledger WHERE user_id = ?', userId).n;
}

/**
 * Adds a row: delta (a whole number, + or -), reason ('ship' | 'bonus' |
 * 'order' | 'refund' | 'adjust'), ref (what it's about: "ship:12",
 * "order:4"), note (shown to the person), actor (who did it, for staff
 * changes). Call inside db.tx() with the change it belongs to.
 */
export function addEntry(userId, delta, reason, { ref = null, note = '', actor = null } = {}) {
  if (!Number.isInteger(delta) || delta === 0) throw new Error(`ledger: bad delta ${delta}`);
  return db.get(`INSERT INTO ledger (user_id, delta, reason, ref, note, actor, created_at)
                 VALUES (?, ?, ?, ?, ?, ?, ?) RETURNING id`, userId, delta, reason, ref, String(note).slice(0, 300), actor, Date.now()).id;
}

/** Takes hearts away, refusing (409) when the balance is short. Inside db.tx(). */
export function spend(userId, amount, reason, opts) {
  const balance = balanceOf(userId);
  if (balance < amount) {
    throw new HttpError(409, `That costs ${amount} ♥, but you only have ${balance} ♥.`, { code: 'not-enough-hearts', balance });
  }
  return addEntry(userId, -amount, reason, opts);
}

export function entriesOf(userId, limit = 100) {
  return db.all('SELECT id, delta, reason, ref, note, created_at FROM ledger WHERE user_id = ? ORDER BY id DESC LIMIT ?', userId, limit)
    .map((r) => ({ id: r.id, delta: r.delta, reason: r.reason, ref: r.ref, note: r.note, createdAt: r.created_at }));
}
