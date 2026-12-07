// Fills a local site (dev/run.mjs) with games: the editor's examples
// (web/examples/*), published by an account called "examples", with covers.
// It signs in through the Hack Club stand-in, so it only works with
// dev/run.mjs, never against a real Hack Club. It only talks HTTP to the
// site, which keeps the games in its database (or R2).
//
//   node scripts/seed.mjs http://localhost:8787

import { readFileSync, readdirSync, statSync } from 'node:fs';
import { join, relative } from 'node:path';
import { createHash, randomBytes } from 'node:crypto';
import { ROOT } from '../src/config.js';
import { coverPng, zip } from '../dev/fixtures.mjs';

const base = (process.argv[2] || 'http://localhost:8787').replace(/\/+$/, '');
const examples = join(ROOT, '..', 'web', 'examples');

const jar = new Map();
function cookies(res) {
  for (const c of res.headers.getSetCookie()) {
    const [pair] = c.split(';');
    const i = pair.indexOf('=');
    jar.set(pair.slice(0, i), pair.slice(i + 1));
  }
}
const cookieHeader = () => [...jar].map(([k, v]) => `${k}=${v}`).join('; ');

async function go(url) {
  const res = await fetch(url, { redirect: 'manual', headers: url.startsWith(base) ? { Cookie: cookieHeader() } : {} });
  if (url.startsWith(base)) cookies(res);
  return res;
}

async function signIn(who) {
  let res = await go(`${base}/auth/hackclub?next=/`);
  const authorize = new URL(res.headers.get('location'));
  if (!authorize.searchParams.has('client_id')) throw new Error('Hack Club sign-in is off on that site.');
  authorize.searchParams.set('who', who);
  res = await go(authorize.href);
  const callback = res.headers.get('location');
  if (!callback?.startsWith(base)) throw new Error("That site's Hack Club isn't the dev stand-in (dev/run.mjs): seeding only works there.");
  res = await go(callback);
  if ((res.headers.get('location') || '').startsWith('/signup')) {
    const r = await fetch(`${base}/api/auth/signup`, {
      method: 'POST', headers: { 'Content-Type': 'application/json', Origin: base, Cookie: cookieHeader() },
      body: JSON.stringify({ username: who, displayName: 'Cupid examples' }),
    });
    cookies(r);
    if (!r.ok) throw new Error(`Signing up failed: ${(await r.json()).error}`);
  }
}

async function editorToken() {
  const { editorOrigins } = await (await fetch(`${base}/api/config`)).json();
  const origin = editorOrigins[0];
  const verifier = randomBytes(32).toString('base64url');
  const challenge = createHash('sha256').update(verifier).digest('base64url');
  const code = await fetch(`${base}/api/auth/editor/code`, {
    method: 'POST', headers: { 'Content-Type': 'application/json', Origin: base, Cookie: cookieHeader() }, body: JSON.stringify({ origin, challenge }),
  }).then((r) => r.json());
  const t = await fetch(`${base}/api/auth/editor/token`, {
    method: 'POST', headers: { 'Content-Type': 'application/json', Origin: origin }, body: JSON.stringify({ code: code.code, verifier }),
  }).then((r) => r.json());
  if (!t.token) throw new Error(`No editor token: ${JSON.stringify(t)}`);
  return t.token;
}

function filesOf(dir) {
  const out = {};
  const walk = (d) => {
    for (const name of readdirSync(d)) {
      const p = join(d, name);
      if (statSync(p).isDirectory()) walk(p);
      else out[relative(dir, p).split('\\').join('/')] = new Uint8Array(readFileSync(p));
    }
  };
  walk(dir);
  // The editor adds its helper library to every game that doesn't have one
  // (app/editor/cupid-lib.js); do the same, so the examples run here too.
  if (!out['cupid.lua'] && !out['cupid/init.lua']) out['cupid.lua'] = new Uint8Array(readFileSync(join(ROOT, 'app', 'editor', 'lua', 'cupid.lua')));
  return out;
}

async function connectGithub(who) {
  let res = await go(`${base}/auth/github?next=/account`);
  if (res.status !== 302) return;
  const authorize = new URL(res.headers.get('location'));
  authorize.searchParams.set('who', who);
  res = await go(authorize.href);
  const callback = res.headers.get('location');
  if (callback?.startsWith(base)) await go(callback);
}

await signIn('examples');
await connectGithub('examples');
const token = await editorToken();
const index = JSON.parse(readFileSync(join(examples, 'index.json'), 'utf8'));
const mine = await fetch(`${base}/api/account/games`, { headers: { Authorization: `Bearer ${token}` } }).then((r) => r.json());
const have = new Set((mine.games || []).map((g) => g.title));
let n = 0;
for (const [i, ex] of index.entries()) {
  if (have.has(ex.name)) continue;
  const dir = join(examples, ex.id);
  const form = new FormData();
  form.append('meta', JSON.stringify({ title: ex.name, description: `${ex.description}\n\nOne of the examples that come with the Cupid editor. Remix it to make it yours.`, hackatimeProject: `example-${ex.id}`, engineVersion: '12.0', devlog: 'The example as it comes with the editor.' }));
  form.append('game', new Blob([zip(filesOf(dir))]), `${ex.id}.love`);
  form.append('thumbnail', new Blob([coverPng(i)], { type: 'image/png' }), 'thumbnail.png');
  form.append('devlogImage', new Blob([coverPng(i)], { type: 'image/png' }), 'devlog.png');
  const r = await fetch(`${base}/api/games`, { method: 'POST', headers: { Authorization: `Bearer ${token}` }, body: form });
  const data = await r.json();
  if (!r.ok) throw new Error(`Publishing ${ex.name} failed: ${data.error}`);
  console.log(`Published ${ex.name}: ${base}/play/${data.id}`);
  n++;
}
// Games are unlisted until they're shipped; list the examples, as an admin
// would, so the gallery has something in it (dev/run.mjs passes ADMIN_TOKEN).
if (process.env.ADMIN_TOKEN) {
  const all = await fetch(`${base}/api/account/games`, { headers: { Authorization: `Bearer ${token}` } }).then((r) => r.json());
  for (const g of all.games || []) {
    await fetch(`${base}/api/admin/games/${g.id}/listed`, {
      method: 'POST', headers: { Authorization: `Bearer ${process.env.ADMIN_TOKEN}`, 'Content-Type': 'application/json' }, body: JSON.stringify({ listed: true }),
    });
  }
}
console.log(n ? `Seeded ${n} game(s).` : 'Nothing to seed: the examples are already there.');
