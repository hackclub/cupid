// Runs the site on your own computer with stand-ins for Hack Club Auth,
// Hackatime, Airtable, GitHub and HCB (dev/standins.mjs), so every part works without
// registering apps: sign in as one of five pretend people, connect a
// pretend Hackatime (projects get a few hours by themselves), ship, review,
// buy. Data goes to platform/data-dev/pg, a PGlite database (real
// PostgreSQL in WebAssembly, no install), files included; DATABASE_URL picks
// another (postgres://… for a real one, pglite:memory for a fresh start).
//
//   node dev/run.mjs            (PORT, default 8787; Nuxt's development server)
//   node dev/run.mjs --seed     also open the gallery and publish the editor's examples as games
//   node dev/run.mjs --built    the production build (npx nuxt build first)
//
// Ada (Slack U0DEVADMIN) is an admin. Never use this for a real site.

import { spawn } from 'node:child_process';
import { randomBytes } from 'node:crypto';
import { existsSync } from 'node:fs';
import { join } from 'node:path';
import { ROOT } from '../src/config.js';
import { fakeAirtable, fakeGitHub, fakeHackatime, fakeHackclub, fakeHcb } from './standins.mjs';

const port = Number(process.env.PORT || 8787);
const HC = { clientId: 'cupid-dev', clientSecret: randomBytes(12).toString('hex') };
const HT = { clientId: 'cupid-dev-hackatime', clientSecret: randomBytes(12).toString('hex') };
const AT = { token: 'pat-dev', baseId: 'appDEVBASE' };
const HCB = { clientId: 'cupid-dev-hcb', clientSecret: randomBytes(12).toString('hex') };

const hc = await fakeHackclub({ ...HC, interactive: true }).start(Number(process.env.HACKCLUB_PORT || 8781));
const ht = await fakeHackatime({ ...HT, interactive: true, autoHours: true }).start(Number(process.env.HACKATIME_PORT || 8782));
const at = await fakeAirtable(AT).start(Number(process.env.AIRTABLE_PORT || 8783));
const gh = await fakeGitHub().start(Number(process.env.GITHUB_PORT || 8784));
const hcb = fakeHcb(HCB);
await hcb.start(Number(process.env.HCB_PORT || 8785));
console.log(`Stand-ins: Hack Club Auth ${hc.url}, Hackatime ${ht.url}, Airtable ${at.url}, GitHub ${gh.url} (every repository there is public, with a README), HCB ${hcb.url} (organization "${hcb.org}", no money)`);

if (!existsSync(join(ROOT, 'player', 'player.html'))) {
  console.log('No player yet: run `sh scripts/copy-player.sh` so games can run.');
}

const env = {
  ...process.env,
  ENV_FILE: join(ROOT, 'dev', 'no.env'),
  CUPID_DEV: '1',
  CUPID_ROOT: ROOT,
  PORT: String(port),
  PUBLIC_URL: process.env.PUBLIC_URL || `http://localhost:${port}`,
  DATABASE_URL: process.env.DATABASE_URL || 'pglite:data-dev/pg',
  ADMIN_TOKEN: process.env.ADMIN_TOKEN || 'dev-admin',
  ADMIN_SLACK_IDS: 'U0DEVADMIN',
  HACKCLUB_CLIENT_ID: HC.clientId,
  HACKCLUB_CLIENT_SECRET: HC.clientSecret,
  HACKCLUB_AUTH_URL: hc.url,
  HACKATIME_CLIENT_ID: HT.clientId,
  HACKATIME_CLIENT_SECRET: HT.clientSecret,
  HACKATIME_URL: ht.url,
  AIRTABLE_TOKEN: AT.token,
  AIRTABLE_BASE_ID: AT.baseId,
  AIRTABLE_URL: at.url,
  AIRTABLE_RETRY_BASE_MS: '2000',
  GITHUB_API_URL: gh.url,
  GITHUB_OAUTH_URL: gh.url,
  GITHUB_CLIENT_ID: 'cupid-dev-github',
  GITHUB_CLIENT_SECRET: randomBytes(12).toString('hex'),
  HCB_CLIENT_ID: HCB.clientId,
  HCB_CLIENT_SECRET: HCB.clientSecret,
  HCB_ORG: hcb.org,
  HCB_URL: hcb.url,
};
// Nuxt's development server: the pages, with the site's own server code in
// it (server/). --built runs the production build instead (npx nuxt build
// first), as the site runs on Orchard.
const server = process.argv.includes('--built')
  ? spawn(process.execPath, [join(ROOT, '.output', 'server', 'index.mjs')], { cwd: ROOT, env, stdio: 'inherit' })
  : spawn(process.execPath, [join(ROOT, 'node_modules', 'nuxt', 'bin', 'nuxt.mjs'), 'dev', '--port', String(port), '--no-fork'], { cwd: ROOT, env, stdio: 'inherit' });

if (process.argv.includes('--seed')) {
  // Nuxt answers before the site's server code is ready: wait for the API.
  for (let i = 0; i < 600; i++) {
    try {
      if ((await fetch(`http://127.0.0.1:${port}/api/config`)).ok) break;
    } catch { /* not listening yet */ }
    await new Promise((r) => setTimeout(r, 100));
  }
  // Open the gallery, as an admin would on a real site, so the examples show.
  const opened = await fetch(`http://127.0.0.1:${port}/api/admin/gallery`, {
    method: 'POST', headers: { Authorization: `Bearer ${env.ADMIN_TOKEN}`, 'Content-Type': 'application/json' }, body: JSON.stringify({ open: true }),
  }).catch(() => null);
  if (!opened?.ok) console.log("Couldn't open the gallery. Sign in as Ada and open it on /admin.");
  const seed = spawn(process.execPath, [join(ROOT, 'scripts', 'seed.mjs'), `http://localhost:${port}`], { stdio: 'inherit', env: { ...process.env, ADMIN_TOKEN: env.ADMIN_TOKEN } });
  seed.on('exit', (code) => console.log(code ? 'Seeding failed.' : `Seeded. Open http://localhost:${port}`));
}

const stop = () => {
  server.kill();
  for (const s of [hc, ht, at, gh]) s.server.close();
  process.exit(0);
};
process.on('SIGINT', stop);
process.on('SIGTERM', stop);
server.on('exit', (code) => {
  for (const s of [hc, ht, at, gh]) s.server.close();
  process.exit(code ?? 0);
});
