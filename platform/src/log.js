// What staff did (admin_log): approvals, rejections, bans, roles, orders,
// shop changes, hidden games. Never personal data: names of things and
// short reasons only.

import { db } from './db.js';

export async function logAction(actor, action, target, detail = '') {
  await db.run('INSERT INTO admin_log (at, actor, action, target, detail) VALUES ($1, $2, $3, $4, $5)',
    Date.now(), String(actor || '').slice(0, 60), action, target, String(detail).slice(0, 500));
}
