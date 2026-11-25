// PostgreSQL: the connection, migrations, transactions, ids, tokens,
// hashing and rate limits.
//
// DATABASE_URL picks the driver:
//   postgres://user:password@host:5432/database   the `pg` package (a pool), in production
//   pglite:./data-dev/pg  or  pglite:memory       PGlite, real Postgres in WebAssembly,
//                                                 for development and tests (one process)
//
// Everything goes through `db`:
//   await db.get(sql, ...params)    the first row, or null
//   await db.all(sql, ...params)    the rows
//   await db.run(sql, ...params)    {rowCount, rows}
//   await db.tx(async (t) => …)     BEGIN … COMMIT (ROLLBACK when it throws)
// Parameters are $1, $2, …. Inside db.tx(), db.get/all/run (and t.get/all/run)
// use the transaction's connection, so helpers called from inside a
// transaction (ledger.js, log.js, storage.js) take part in it; a db.tx()
// inside another joins it. BIGINT and NUMERIC come back as numbers
// (timestamps are milliseconds), BOOLEAN as booleans and BYTEA as bytes.

import { AsyncLocalStorage } from 'node:async_hooks';
import { createHash, createHmac, randomBytes, timingSafeEqual } from 'node:crypto';
import { mkdirSync, readdirSync, readFileSync } from 'node:fs';
import { join, resolve } from 'node:path';
import { ROOT } from './config.js';
import { HttpError } from './http.js';

/** The open database (see above), or null before openDb(). */
export let db = null;

const INT8 = 20;
const NUMERIC = 1700;
const toNumber = (v) => (v === null ? null : Number(v));
// Keeps the two pods of a rolling deploy from migrating at once.
const MIGRATION_LOCK = 0x43757069; // "Cupi"

export const isPglite = (url) => !url || String(url).startsWith('pglite:');

/** Where the data is, for logs (never the password). */
export function describeDatabase(url) {
  if (isPglite(url)) {
    const where = pgliteDir(url);
    return where ? `PGlite in ${where}` : 'PGlite in memory';
  }
  try {
    const u = new URL(url);
    return `PostgreSQL at ${u.hostname}${u.port ? `:${u.port}` : ''}${u.pathname}`;
  } catch {
    return 'PostgreSQL';
  }
}

function pgliteDir(url) {
  const where = String(url || '').replace(/^pglite:(\/\/)?/, '');
  return !where || where === 'memory' ? null : resolve(ROOT, where);
}

/** Opens DATABASE_URL (closing any database opened before), and brings the schema up to date. */
export async function openDb(url) {
  if (db) await closeDb();
  const driver = isPglite(url) ? await pgliteDriver(url) : await pgDriver(url);
  try {
    await migrate(driver);
  } catch (e) {
    await driver.close().catch(() => {});
    throw e;
  }
  db = makeDb(driver, describeDatabase(url));
  return db;
}

export async function closeDb() {
  const open = db;
  db = null;
  if (open) await open.close();
}

// ---------------------------------------------------------------------------
// Drivers: query(sql, params) → {rows, rowCount}, script(sql) for many
// statements, transaction(body) where body gets {query, script} on one
// connection, close().

async function pgliteDriver(url) {
  const { PGlite } = await import('@electric-sql/pglite');
  const dataDir = pgliteDir(url);
  if (dataDir) mkdirSync(dataDir, { recursive: true });
  const pg = new PGlite({ ...(dataDir ? { dataDir } : {}), parsers: { [INT8]: toNumber, [NUMERIC]: toNumber } });
  await pg.waitReady;
  const result = (r) => ({ rows: r.rows, rowCount: r.affectedRows ?? 0 });
  return {
    query: async (sql, params) => result(await pg.query(sql, params)),
    script: (sql) => pg.exec(sql),
    // PGlite has one connection: a transaction holds it, and other queries wait.
    transaction: (body) => pg.transaction((tx) => body({
      query: async (sql, params) => result(await tx.query(sql, params)),
      script: (sql) => tx.exec(sql),
    })),
    close: () => pg.close(),
  };
}

/**
 * The pg pool's options for a postgres:// URL. TLS follows sslmode (or
 * PGSSLMODE) as libpq does, except that pg can't try TLS and fall back:
 * disable, allow and prefer connect without TLS; require uses TLS without
 * checking the certificate (with sslrootcert, it checks the CA); verify-ca
 * checks the CA; verify-full checks the CA and the host name.
 */
export function pgOptions(url, env = process.env) {
  const u = new URL(url);
  const p = u.searchParams;
  const legacy = p.get('ssl');
  let mode = (p.get('sslmode') || env.PGSSLMODE || (/^(1|true)$/i.test(legacy || '') ? 'require' : 'disable')).toLowerCase();
  const file = (name) => (p.get(name) ? readFileSync(p.get(name), 'utf8') : undefined);
  const ca = file('sslrootcert');
  const cert = file('sslcert');
  const key = file('sslkey');
  for (const name of ['ssl', 'sslmode', 'sslrootcert', 'sslcert', 'sslkey', 'uselibpqcompat']) p.delete(name);
  if (mode === 'require' && ca) mode = 'verify-ca';
  let ssl = false;
  if (mode === 'require') ssl = { rejectUnauthorized: false };
  else if (mode === 'verify-ca') ssl = { rejectUnauthorized: true, ca, checkServerIdentity: () => undefined };
  else if (mode === 'verify-full') ssl = { rejectUnauthorized: true, ca };
  else if (!['disable', 'allow', 'prefer'].includes(mode)) throw new Error(`DATABASE_URL: unknown sslmode "${mode}"`);
  if (ssl && cert) Object.assign(ssl, { cert, key });
  return { connectionString: u.toString(), ssl };
}

async function pgDriver(url) {
  const { default: pg } = await import('pg');
  const { connectionString, ssl } = pgOptions(url);
  const parse = { getTypeParser: (oid, format) => (format !== 'binary' && (oid === INT8 || oid === NUMERIC) ? toNumber : pg.types.getTypeParser(oid, format)) };
  const pool = new pg.Pool({
    connectionString,
    ssl,
    types: parse,
    max: Math.max(1, Number.parseInt(process.env.DATABASE_POOL_SIZE, 10) || 10),
    connectionTimeoutMillis: 10_000,
    idleTimeoutMillis: 30_000,
    application_name: 'cupid',
    // A transaction is never left open: nothing waits on the network inside one.
    idle_in_transaction_session_timeout: 60_000,
  });
  pool.on('error', (e) => console.error('Database: an idle connection failed:', e.message));
  // pg sends Uint8Array as a string: give it a Buffer.
  const prepare = (params) => params.map((v) => (v instanceof Uint8Array && !Buffer.isBuffer(v) ? Buffer.from(v.buffer, v.byteOffset, v.byteLength) : v));
  const result = (r) => ({ rows: r.rows, rowCount: r.rowCount ?? 0 });
  // Fails now, with a clear message, rather than on the first request.
  const client = await pool.connect().catch(async (e) => {
    await pool.end().catch(() => {});
    throw new Error(`can't connect to ${describeDatabase(url)}: ${e.message}`);
  });
  client.release();
  return {
    query: async (sql, params) => result(await pool.query(sql, prepare(params))),
    script: (sql) => pool.query(sql),
    async transaction(body) {
      const conn = await pool.connect();
      let broken;
      try {
        await conn.query('BEGIN');
        const out = await body({
          query: async (sql, params) => result(await conn.query(sql, prepare(params))),
          script: (sql) => conn.query(sql),
        });
        await conn.query('COMMIT');
        return out;
      } catch (e) {
        await conn.query('ROLLBACK').catch((err) => { broken = err; });
        throw e;
      } finally {
        conn.release(broken);
      }
    },
    close: () => pool.end(),
  };
}

// ---------------------------------------------------------------------------
// db.get/all/run/tx on top of a driver

const transactions = new AsyncLocalStorage();

function makeDb(driver, label) {
  const current = () => {
    const t = transactions.getStore();
    return t && !t.done ? t : null;
  };
  const exec = (sql, params) => {
    const values = params.map((v) => (v === undefined ? null : v));
    const t = current();
    return t ? t.query(sql, values) : driver.query(sql, values);
  };
  const api = {
    label,
    get: async (sql, ...params) => (await exec(sql, params)).rows[0] ?? null,
    all: async (sql, ...params) => (await exec(sql, params)).rows,
    run: async (sql, ...params) => exec(sql, params),
    async tx(fn) {
      const open = current();
      if (open) return fn(api);
      return driver.transaction(async (conn) => {
        const t = { query: conn.query, done: false };
        try {
          return await transactions.run(t, () => fn(api));
        } finally {
          t.done = true;
        }
      });
    },
    /** Whether this code runs inside db.tx(). */
    inTransaction: () => Boolean(current()),
    close: () => driver.close(),
  };
  return api;
}

/**
 * Runs fn outside any transaction it was started from: for work that goes
 * on in the background (it would otherwise use, or outlive, the
 * transaction's connection).
 */
export function background(fn) {
  transactions.exit(() => {
    Promise.resolve().then(fn).catch((e) => console.error(e?.stack || e));
  });
}

/** A unique-constraint error (optionally of that constraint or index). */
export const isUniqueViolation = (e, name) => e?.code === '23505' && (!name || e.constraint === name);

/** The next id of a table's identity column, before inserting the row (to name its files). */
export async function nextId(table) {
  return (await db.get(`SELECT nextval(pg_get_serial_sequence($1, 'id')) AS id`, table)).id;
}

// migrations/NNNN_name.sql, applied in order, once each, in one
// transaction. The table migrations keeps the name of each one applied, so
// a file that lands after one with a higher number (two branches merged in
// either order) still runs. An advisory lock makes a second pod that starts
// at the same time wait, and then find nothing left to do.
async function migrate(driver) {
  const dir = join(ROOT, 'migrations');
  const files = readdirSync(dir).filter((f) => /^\d{4}_.*\.sql$/.test(f)).sort();
  await driver.transaction(async (t) => {
    await t.query('SELECT pg_advisory_xact_lock($1)', [MIGRATION_LOCK]);
    await t.script('CREATE TABLE IF NOT EXISTS migrations (name TEXT PRIMARY KEY, applied_at BIGINT NOT NULL)');
    const applied = new Set((await t.query('SELECT name FROM migrations', [])).rows.map((r) => r.name));
    for (const file of files) {
      if (applied.has(file)) continue;
      try {
        await t.script(readFileSync(join(dir, file), 'utf8'));
      } catch (e) {
        throw new Error(`Migration ${file} failed: ${e.message}`);
      }
      await t.query('INSERT INTO migrations (name, applied_at) VALUES ($1, $2)', [file, Date.now()]);
    }
  });
}

/**
 * SECRET: from the environment (required in production, server.js checks),
 * or else made once and kept in the settings table, so tokens sealed in
 * development still open after a restart.
 */
export async function ensureSecret(config) {
  if (config.secret) return config.secret;
  await db.run(`INSERT INTO settings (name, value, updated_at) VALUES ('secret', $1, $2) ON CONFLICT (name) DO NOTHING`,
    randomBytes(32).toString('base64url'), Date.now());
  config.secret = (await db.get("SELECT value FROM settings WHERE name = 'secret'")).value;
  return config.secret;
}

// ---------------------------------------------------------------------------
// Hashing and random values

export const sha256 = (text) => createHash('sha256').update(String(text)).digest('hex');
export const hmac = (secret, text) => createHmac('sha256', secret).update(String(text)).digest('hex');

/** Constant-time comparison of two strings. */
export function safeEqual(a, b) {
  const x = createHash('sha256').update(String(a)).digest();
  const y = createHash('sha256').update(String(b)).digest();
  return timingSafeEqual(x, y);
}

// Ids: lower-case Crockford base32 (no i, l, o, u). Game ids are 10
// characters, about 50 bits: short enough for links, hard to guess.
// Devlogs, ships, shop items and orders are plain numbers.
const ALPHABET = '0123456789abcdefghjkmnpqrstvwxyz';
export const ID_PATTERN = '[0-9a-hjkmnp-tv-z]{10}';

export function randomCode(length) {
  return [...randomBytes(length)].map((b) => ALPHABET[b & 31]).join('');
}

export const newId = () => randomCode(10);

/** A secret token: 32 random bytes, base64url. Only its SHA-256 is stored. */
export const newToken = () => randomBytes(32).toString('base64url');

// ---------------------------------------------------------------------------
// Rate limits: a counter per key and fixed window (an hour by default),
// counted with one upsert, so requests at the same moment (on any pod) each
// get their own number. A burst can reach twice the limit across a window
// boundary, which is fine for this purpose.

function windowOf(windowMs) {
  const now = Date.now();
  return { now, start: now - (now % windowMs) };
}

function tooMany(what, retryAfter) {
  const minutes = Math.max(1, Math.round(retryAfter / 60));
  return new HttpError(429, `You've ${what} a lot in the last hour. Please try again in ${minutes} minute${minutes === 1 ? '' : 's'}.`, { retryAfter });
}

/** Counts one more for key, and throws a 429 once the count passes limit. */
export async function rateLimit(key, limit, what, windowMs = 3600_000) {
  if (!(limit > 0)) return;
  const { now, start } = windowOf(windowMs);
  const row = await db.get(
    `INSERT INTO rate_limits (key, window_start, count) VALUES ($1, $2, 1)
     ON CONFLICT (key, window_start) DO UPDATE SET count = rate_limits.count + 1
     RETURNING count`, key, start);
  if (Math.random() < 0.02) await db.run('DELETE FROM rate_limits WHERE window_start < $1', start - windowMs);
  if (row.count > limit) throw tooMany(what, Math.ceil((start + windowMs - now) / 1000));
}

/** Throws a 429 if key has already reached limit, without counting. */
export async function checkLimit(key, limit, what, windowMs = 3600_000) {
  if (!(limit > 0)) return;
  const { now, start } = windowOf(windowMs);
  const row = await db.get('SELECT count FROM rate_limits WHERE key = $1 AND window_start = $2', key, start);
  if (row && row.count >= limit) throw tooMany(what, Math.ceil((start + windowMs - now) / 1000));
}

/** Counts one more for key without checking (e.g. a failed sign-in). */
export async function countHit(key, windowMs = 3600_000) {
  const { start } = windowOf(windowMs);
  await db.run(`INSERT INTO rate_limits (key, window_start, count) VALUES ($1, $2, 1)
                ON CONFLICT (key, window_start) DO UPDATE SET count = rate_limits.count + 1`, key, start);
}
