// Moves the files kept in PostgreSQL (file_blobs) to R2, once the bucket
// exists: for each one, it uploads the bytes, checks that R2 has them, and
// then, in one transaction, marks the row as R2's and drops the bytes from
// PostgreSQL. The site keeps serving every file meanwhile (each row says
// where its bytes are), and it's safe to run again.
//
//   node scripts/move-files-to-r2.mjs      (with DATABASE_URL and the R2_* settings, as the site has them)

import { loadConfig } from '../src/config.js';
import { closeDb, db, openDb } from '../src/db.js';
import { r2Client } from '../src/r2.js';

const config = loadConfig();
if (!config.r2) {
  console.error('Set R2_ACCOUNT_ID, R2_ACCESS_KEY_ID, R2_SECRET_ACCESS_KEY and R2_BUCKET first (deploy/env.example).');
  process.exit(2);
}
await openDb(config.databaseUrl);
const r2 = r2Client(config.r2);
await r2.checkBucket();

let moved = 0;
let bytes = 0;
let after = '';
for (;;) {
  const rows = await db.all("SELECT key, content_type, size, sha256 FROM files WHERE backend = 'db' AND key > $1 ORDER BY key LIMIT 50", after);
  if (!rows.length) break;
  for (const f of rows) {
    after = f.key;
    const blob = await db.get('SELECT data FROM file_blobs WHERE key = $1', f.key);
    if (!blob) continue; // deleted meanwhile
    await r2.put(f.key, blob.data, f.content_type, f.sha256);
    const there = await r2.head(f.key);
    if (!there || there.size !== Number(f.size)) throw new Error(`R2 doesn't have all of ${f.key} after uploading it`);
    const switched = await db.tx(async () => {
      const res = await db.run("UPDATE files SET backend = 'r2' WHERE key = $1 AND backend = 'db' AND sha256 = $2", f.key, f.sha256);
      if (res.rowCount) await db.run('DELETE FROM file_blobs WHERE key = $1', f.key);
      return res.rowCount > 0;
    });
    if (switched) {
      moved++;
      bytes += Number(f.size);
    } else {
      // The file went (or changed) while it was being copied: the site deletes the copy.
      await db.run('INSERT INTO file_deletions (key, next_at, created_at) VALUES ($1, $2, $2) ON CONFLICT (key) DO NOTHING', f.key, Date.now());
    }
  }
  console.log(`Moved ${moved} file(s) so far (${Math.round(bytes / 1024 / 1024)} MB).`);
}
const left = (await db.get("SELECT COUNT(*) AS n FROM files WHERE backend = 'db'")).n;
console.log(`Done: moved ${moved} file(s), ${Math.round(bytes / 1024 / 1024)} MB.${left ? ` ${left} are still in PostgreSQL (uploaded while this ran): run it again.` : ''}`);
await closeDb();
