// Files: a game's .love and thumbnail, the .love kept for each ship (so
// reviewers play exactly what was shipped) and its screenshot, devlog screenshots, shop
// pictures and avatars. Nothing is written to the server's disk.
//
// Every file has a row in `files` (its key, kind, size, type and SHA-256,
// and the game, ship, devlog, shop item or account it belongs to), whichever backend
// holds the bytes, so listing and 304s never touch them:
//   - Cloudflare R2 (src/r2.js), when R2_ACCOUNT_ID, R2_ACCESS_KEY_ID,
//     R2_SECRET_ACCESS_KEY and R2_BUCKET are set. The bucket stays private:
//     the site checks who may see a file and streams it from R2.
//   - PostgreSQL otherwise (file_blobs, BYTEA): development, tests, and a
//     first deploy until the bucket exists. scripts/move-files-to-r2.mjs
//     moves them later. Each row says where its bytes are, so files from
//     before R2 was turned on still work.
//
// Writing a file is two steps around the transaction that records its owner:
//   const f = await stage('thumbnail', gameId, bytes, 'image/png');  // R2: uploaded now
//   await db.tx(async () => { …the game's row…; await save(f); });   // the row (and, for PostgreSQL, the bytes)
//   (on failure: await discard(f))
// so no transaction waits on R2. A replaced file's row is deleted in the
// same transaction; deleting a game, ship, devlog, shop item or account
// deletes its files' rows by cascade. For R2, a trigger then queues the
// object in file_deletions, and sweep() deletes it (retrying failures).

import { createHash } from 'node:crypto';
import { HttpError } from './http.js';
import { background, db } from './db.js';
import { r2Client } from './r2.js';

// Games and ships own more than one kind of file: one of each.
const byKind = (kind) => OWNER[kind] === 'game_id' || OWNER[kind] === 'ship_id';

const OWNER = { source: 'game_id', thumbnail: 'game_id', ship: 'ship_id', shipshot: 'ship_id', devlog: 'devlog_id', shop: 'shop_item_id', avatar: 'user_id' };
// PostgreSQL files are read this much at a time when they're sent.
const CHUNK = 1024 * 1024;
const SWEEP_MS = 60_000;

let r2 = null;
let writeTo = 'db';
let sweepTimer = null;
let sweeping = null;

/** Picks the backend for new files (and logs which). Call after openDb(). */
export async function initStorage(config) {
  stopStorageWorker();
  r2 = config.r2 ? r2Client(config.r2) : null;
  writeTo = r2 ? 'r2' : 'db';
  if (r2) {
    console.log(`Files: Cloudflare R2, bucket "${config.r2.bucket}" (${new URL(config.r2.endpoint).host})`);
    try {
      await r2.checkBucket();
    } catch (e) {
      console.error(`Files: R2 isn't answering as it should (${e.message}). Check the R2_* settings; uploads will fail until it does.`);
    }
  } else {
    console.log('Files: in PostgreSQL (R2 is not set up: set R2_ACCOUNT_ID, R2_ACCESS_KEY_ID, R2_SECRET_ACCESS_KEY and R2_BUCKET to use it)');
  }
}

/** Where new files go: 'r2' or 'db'. */
export const storageBackend = () => writeTo;

const sha256Hex = (bytes) => createHash('sha256').update(bytes).digest('hex');

/** Runs an R2 call; a failure becomes a 502 people can read (and the reason goes to the log). */
async function inR2(what, fn) {
  try {
    return await fn();
  } catch (e) {
    console.error(`Files: ${what} failed: ${e.message}`);
    throw new HttpError(502, 'We couldn’t store that file just now. Please try again in a minute.', { code: 'storage' });
  }
}

function keyFor(kind, ownerId, sha, ext) {
  const h = sha.slice(0, 16);
  if (kind === 'source') return `games/${ownerId}/source-${h}.love`;
  if (kind === 'thumbnail') return `games/${ownerId}/thumbnail-${h}.png`;
  if (kind === 'ship') return `ships/${ownerId}.love`;
  if (kind === 'shipshot') return `ships/${ownerId}-screenshot.${ext}`;
  if (kind === 'devlog') return `devlogs/${ownerId}.${ext}`;
  if (kind === 'shop') return `shop/${ownerId}-${h}.${ext}`;
  if (kind === 'avatar') return `avatars/${ownerId}-${h}.png`;
  throw new Error(`storage: unknown kind ${kind}`);
}

/** A file's row: {key, kind, backend, content_type, size, sha256, …}, or null. */
export async function fileOf(kind, ownerId) {
  const kindCheck = byKind(kind) ? ' AND kind = $2' : '';
  return db.get(`SELECT * FROM files WHERE ${OWNER[kind]} = $1${kindCheck}`, ownerId, ...(kindCheck ? [kind] : []));
}

/**
 * Step one of writing a file: R2 gets the bytes now (outside any
 * transaction); for PostgreSQL they're kept for save(). ext: for devlog and
 * shop pictures.
 */
export async function stage(kind, ownerId, bytes, contentType, ext = null) {
  const sha256 = sha256Hex(bytes);
  const f = { kind, ownerId, key: keyFor(kind, ownerId, sha256, ext), backend: writeTo, contentType, size: bytes.length, sha256, bytes: null };
  if (writeTo === 'r2') {
    // An older identical upload may wait to be deleted: it mustn't take this one with it.
    await db.run('DELETE FROM file_deletions WHERE key = $1', f.key);
    await inR2(`uploading ${f.key}`, () => r2.put(f.key, bytes, contentType, sha256));
  } else {
    f.bytes = bytes;
  }
  return f;
}

/** Step one for a copy of a stored file (a ship's .love, or a cover as an old ship's screenshot): R2 copies it now, PostgreSQL in save(). */
export async function stageCopy(from, kind, ownerId, ext = null) {
  const f = {
    kind, ownerId, key: keyFor(kind, ownerId, from.sha256, ext), backend: from.backend, contentType: from.content_type,
    size: Number(from.size), sha256: from.sha256, bytes: null, copyOf: from.key,
  };
  if (from.backend === 'r2') {
    if (!r2) throw new HttpError(503, 'File storage (R2) isn’t set up on this site right now.');
    await db.run('DELETE FROM file_deletions WHERE key = $1', f.key);
    await inR2(`copying ${from.key}`, () => r2.copy(from.key, f.key));
  }
  return f;
}

/**
 * Step two: records a staged file for its owner, replacing the owner's
 * earlier file of that kind. Inside the transaction that writes the owner's
 * row (it opens one otherwise).
 */
export async function save(f) {
  return db.tx(async () => {
    const col = OWNER[f.kind];
    const kinds = byKind(f.kind);
    // The file this one replaces (R2 objects go after the commit: the trigger queues them).
    await db.run(`DELETE FROM files WHERE ${col} = $1 AND key <> $2${kinds ? ' AND kind = $3' : ''}`, f.ownerId, f.key, ...(kinds ? [f.kind] : []));
    const old = await db.get('SELECT backend FROM files WHERE key = $1 FOR UPDATE', f.key);
    if (old && old.backend !== f.backend) {
      if (old.backend === 'db') await db.run('DELETE FROM file_blobs WHERE key = $1', f.key);
      else await queueDeletion(f.key);
    }
    await db.run(`INSERT INTO files (key, kind, backend, content_type, size, sha256, ${col}, created_at)
      VALUES ($1, $2, $3, $4, $5, $6, $7, $8)
      ON CONFLICT (key) DO UPDATE SET backend = EXCLUDED.backend, content_type = EXCLUDED.content_type,
        size = EXCLUDED.size, sha256 = EXCLUDED.sha256, created_at = EXCLUDED.created_at`,
    f.key, f.kind, f.backend, f.contentType, f.size, f.sha256, f.ownerId, Date.now());
    if (f.backend !== 'db') return;
    if (f.copyOf) {
      await db.run('INSERT INTO file_blobs (key, data) SELECT $1, data FROM file_blobs WHERE key = $2 ON CONFLICT (key) DO NOTHING', f.key, f.copyOf);
      if (!await db.get('SELECT 1 FROM file_blobs WHERE key = $1', f.key)) {
        throw new HttpError(409, 'The game changed while it was being shipped. Please try again.', { code: 'changed' });
      }
    } else {
      await db.run('INSERT INTO file_blobs (key, data) VALUES ($1, $2) ON CONFLICT (key) DO NOTHING', f.key, f.bytes);
    }
  });
}

/** After a staged file couldn't be saved: its R2 object goes (unless a row uses the same key). */
export async function discard(f) {
  if (!f || f.backend !== 'r2') return;
  try {
    await queueDeletion(f.key);
    sweepSoon();
  } catch (e) {
    console.error(`Files: couldn't queue ${f.key} for deletion: ${e.message}`);
  }
}

/** Stages files, then runs fn in a transaction (where it calls save()), discarding them if anything fails. */
export async function storeWith(files, fn) {
  const staged = [];
  try {
    for (const [kind, ownerId, bytes, type, ext] of files) staged.push(await stage(kind, ownerId, bytes, type, ext));
    const out = await db.tx(() => fn(staged));
    sweepSoon();
    return out;
  } catch (e) {
    for (const f of staged) await discard(f);
    throw e;
  }
}

const queueDeletion = (key) => db.run(`INSERT INTO file_deletions (key, next_at, created_at) VALUES ($1, $2, $2)
  ON CONFLICT (key) DO UPDATE SET next_at = LEAST(file_deletions.next_at, EXCLUDED.next_at)`, key, Date.now());

// ---------------------------------------------------------------------------
// Reading

const etagOf = (row) => `"${row.sha256}"`;

function notModified(request, etag) {
  const match = (request.headers.get('If-None-Match') || '').split(',').map((s) => s.trim().replace(/^W\//, ''));
  return match.includes(etag) || match.includes('*');
}

/**
 * A Response for a file (or null if there's none): its type, Content-Length
 * and ETag (the SHA-256), a 304 when the request's If-None-Match matches
 * (answered from the row, without touching the bytes), and otherwise the
 * bytes, streamed from R2 or read from PostgreSQL a slice at a time.
 * headers: Cache-Control, Content-Disposition…
 */
export async function serveFile(kind, ownerId, request, headers = {}) {
  const row = await fileOf(kind, ownerId);
  if (!row) return null;
  const etag = etagOf(row);
  const h = new Headers({ 'Content-Type': row.content_type, ...headers, ETag: etag });
  if (notModified(request, etag)) return new Response(null, { status: 304, headers: h });
  h.set('Content-Length', String(row.size));
  if (request.method === 'HEAD') return new Response(null, { headers: h });
  if (row.backend === 'r2') {
    if (!r2) throw new HttpError(503, 'File storage (R2) isn’t set up on this site right now.');
    let res;
    try {
      res = await r2.get(row.key);
    } catch (e) {
      console.error(`Files: ${e.message}`);
      throw new HttpError(502, 'We couldn’t fetch that file just now. Please try again.');
    }
    if (!res) {
      console.error(`Files: ${row.key} has a row but no object in R2.`);
      return null;
    }
    const length = res.headers.get('content-length');
    if (length) h.set('Content-Length', length);
    return new Response(res.body, { headers: h });
  }
  return new Response(blobStream(row), { headers: h });
}

/** PostgreSQL bytes, a slice at a time (the column is stored uncompressed, so a slice reads only its part). */
function blobStream(row) {
  const size = Number(row.size);
  let offset = 0;
  return new ReadableStream({
    async pull(controller) {
      try {
        // A file replaced while it's being sent stops the download, rather than mixing two versions.
        const part = await db.get(`SELECT substring(b.data FROM $2 FOR $3) AS bytes FROM file_blobs b JOIN files f ON f.key = b.key
          WHERE b.key = $1 AND f.sha256 = $4`, row.key, offset + 1, CHUNK, row.sha256);
        if (!part) throw new Error(`${row.key} changed or went while it was being sent`);
        const bytes = new Uint8Array(part.bytes);
        offset += bytes.length;
        controller.enqueue(bytes);
        if (offset >= size || !bytes.length) controller.close();
      } catch (e) {
        controller.error(e);
      }
    },
  }, { highWaterMark: 0 });
}

/** A file's bytes, all of them (the source page reads files inside a .love), or null. */
export async function readFile(kind, ownerId) {
  const row = await fileOf(kind, ownerId);
  if (!row) return null;
  if (row.backend === 'r2') {
    if (!r2) throw new HttpError(503, 'File storage (R2) isn’t set up on this site right now.');
    const res = await r2.get(row.key);
    return res ? new Uint8Array(await res.arrayBuffer()) : null;
  }
  const blob = await db.get('SELECT data FROM file_blobs WHERE key = $1', row.key);
  return blob ? new Uint8Array(blob.data) : null;
}

// ---------------------------------------------------------------------------
// Deleting R2 objects whose rows are gone (file_deletions)

/**
 * Deletes queued R2 objects, each in a short transaction that holds its
 * queue row, so an upload of the same key (stage() deletes the queue row
 * first) waits for it. A key that a row uses again is only dequeued.
 * Failures are logged and retried with backoff. Returns how many went.
 */
export async function sweep(limit = 50) {
  if (!r2) return 0;
  if (sweeping) return sweeping;
  sweeping = (async () => {
    let n = 0;
    for (let i = 0; i < limit; i++) {
      let failed = null;
      const key = await db.tx(async () => {
        const job = await db.get('SELECT key, attempts FROM file_deletions WHERE next_at <= $1 ORDER BY next_at, key LIMIT 1 FOR UPDATE SKIP LOCKED', Date.now());
        if (!job) return null;
        if (!await db.get("SELECT 1 FROM files WHERE key = $1 AND backend = 'r2'", job.key)) {
          try {
            await r2.delete(job.key);
          } catch (e) {
            failed = { job, e };
            return job.key;
          }
          n++;
        }
        await db.run('DELETE FROM file_deletions WHERE key = $1', job.key);
        return job.key;
      });
      if (!key) break;
      if (failed) {
        const attempts = failed.job.attempts + 1;
        console.error(`Files: deleting ${failed.job.key} from R2 failed (try ${attempts}): ${failed.e.message}`);
        await db.run('UPDATE file_deletions SET attempts = $2, last_error = $3, next_at = $4 WHERE key = $1',
          failed.job.key, attempts, String(failed.e.message).slice(0, 200), Date.now() + Math.min(86400_000, 30_000 * 4 ** Math.min(attempts, 6)));
      }
    }
    return n;
  })().finally(() => { sweeping = null; });
  return sweeping;
}

/** sweep() in the background, after something was deleted. */
export function sweepSoon() {
  if (r2) background(() => sweep());
}

export function startStorageWorker() {
  if (!r2 || sweepTimer) return;
  sweepTimer = setInterval(() => sweepSoon(), SWEEP_MS);
  sweepTimer.unref?.();
}

export function stopStorageWorker() {
  clearInterval(sweepTimer);
  sweepTimer = null;
}
