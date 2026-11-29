// Staff work from a shell: calls the site's admin API with ADMIN_TOKEN
// (from the environment or .env), on this machine or at ADMIN_URL (for
// example the site's address, or from inside its pod on Orchard). It only
// talks HTTP, so it needs no access to the database.
//
//   node scripts/admin.mjs stats                       the numbers
//   node scripts/admin.mjs role <username> <user|reviewer|admin>
//   node scripts/admin.mjs user <username>             an account, its games and ships
//   node scripts/admin.mjs users [search]
//   node scripts/admin.mjs coins <username> <delta> <reason…>
//   node scripts/admin.mjs remove-avatar <username>
//   node scripts/admin.mjs ban <username> [reason]     sign out, hide games, block sign-in
//   node scripts/admin.mjs ban-network <username> [reason]  the account and the addresses it used (30 days)
//   node scripts/admin.mjs unban <username>
//   node scripts/admin.mjs delete-user <username>      the account and all its games
//   node scripts/admin.mjs ban-ip <address> [reason]   no new accounts, publishing or reports from it (30 days)
//   node scripts/admin.mjs unban-ip <address>
//   node scripts/admin.mjs ip-bans                     address bans in force (as hashes)
//   node scripts/admin.mjs reports                     hidden and reported games and comments
//   node scripts/admin.mjs hide <game id>
//   node scripts/admin.mjs restore <game id>           make it public, close its reports
//   node scripts/admin.mjs delete <game id>
//   node scripts/admin.mjs restore-comment <comment id>  show it again, close its reports
//   node scripts/admin.mjs delete-comment <comment id>
//   node scripts/admin.mjs orders [pending|fulfilled|rejected|all]
//   node scripts/admin.mjs sync                        the YSWS database queue
//   node scripts/admin.mjs sync-retry <job id>
//   node scripts/admin.mjs log                         what staff did
//   node scripts/admin.mjs request                     the client address the server sees (checks TRUST_PROXY)

import { loadConfig } from '../src/config.js';

const config = loadConfig();
const [command, arg, ...rest] = process.argv.slice(2);
const base = process.env.ADMIN_URL || `http://127.0.0.1:${config.port}`;
const u = (name) => encodeURIComponent(name);

const COMMANDS = {
  stats: ['GET', () => '/api/admin/stats'],
  role: ['POST', (name) => `/api/admin/users/${u(name)}/role`, () => ({ role: rest[0] })],
  user: ['GET', (name) => `/api/admin/users/${u(name)}`],
  users: ['GET', (q) => `/api/admin/users?q=${u(q || '')}`, null, null, true],
  coins: ['POST', (name) => `/api/admin/users/${u(name)}/coins`, () => ({ delta: Number(rest[0]), note: rest.slice(1).join(' ') })],
  'remove-avatar': ['DELETE', (name) => `/api/admin/users/${u(name)}/avatar`],
  ban: ['POST', (name) => `/api/admin/users/${u(name)}/ban`, () => ({ reason: rest.join(' ') })],
  'ban-network': ['POST', (name) => `/api/admin/users/${u(name)}/ban`, () => ({ reason: rest.join(' '), addresses: true })],
  unban: ['POST', (name) => `/api/admin/users/${u(name)}/unban`],
  'delete-user': ['DELETE', (name) => `/api/admin/users/${u(name)}`],
  'ban-ip': ['POST', () => '/api/admin/addresses/ban', (ip) => ({ ip, reason: rest.join(' ') })],
  'unban-ip': ['POST', () => '/api/admin/addresses/unban', (ip) => ({ ip })],
  'ip-bans': ['GET', () => '/api/admin/addresses', null, null, true],
  reports: ['GET', () => '/api/admin/reports', null, null, true],
  hide: ['POST', (id) => `/api/admin/games/${id}/hide`],
  restore: ['POST', (id) => `/api/admin/games/${id}/restore`],
  delete: ['DELETE', (id) => `/api/admin/games/${id}`],
  'restore-comment': ['POST', (id) => `/api/admin/comments/${u(id)}/restore`],
  'delete-comment': ['DELETE', (id) => `/api/comments/${u(id)}`],
  orders: ['GET', (s) => `/api/admin/orders?status=${u(s || 'pending')}`, null, null, true],
  sync: ['GET', () => '/api/admin/sync', null, null, true],
  'sync-retry': ['POST', (id) => `/api/admin/sync/${id}/retry`],
  log: ['GET', () => '/api/admin/log', null, null, true],
  request: ['GET', () => '/api/admin/request', null, null, true],
};

const spec = COMMANDS[command];
if (!spec || (!spec[4] && !arg)) {
  console.error('Usage: node scripts/admin.mjs <command> [argument]\nCommands: ' + Object.keys(COMMANDS).join(', '));
  process.exit(2);
}
if (!config.adminToken) {
  console.error('Set ADMIN_TOKEN (in .env or the environment) first.');
  process.exit(2);
}

const [method, path, body] = spec;
const headers = { Authorization: `Bearer ${config.adminToken}` };
const payload = body ? JSON.stringify(body(arg)) : undefined;
if (payload) headers['Content-Type'] = 'application/json';
let res;
try {
  res = await fetch(`${base}${path(arg)}`, { method, headers, body: payload });
} catch {
  console.error(`Nothing answers at ${base}. Is the site running?`);
  process.exit(1);
}
const data = await res.json().catch(() => null);
console.log(JSON.stringify(data, null, 2));
process.exit(res.ok ? 0 : 1);
