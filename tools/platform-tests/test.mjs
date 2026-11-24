// Tests Cupid's YSWS site (platform/): pages and headers, signing in with
// Hack Club, the editor's sign-in, publishing .love games, devlogs,
// Hackatime, ships and their review, hearts, the shop, the YSWS database
// (Airtable), roles, moderation and rate limits.
//
//   node tools/platform-tests/test.mjs
//
// It starts the server on port 8788 (PLATFORM_PORT changes it) with an
// empty data folder and stand-ins for Hack Club Auth, Hackatime and
// Airtable (platform/dev/standins.mjs), and stops everything at the end.

import assert from 'node:assert/strict';
import { spawn } from 'node:child_process';
import { createHash, randomBytes } from 'node:crypto';
import { mkdtempSync, rmSync } from 'node:fs';
import { tmpdir } from 'node:os';
import { join } from 'node:path';
import { DatabaseSync } from 'node:sqlite';
import { fileURLToPath } from 'node:url';
import { fakeAirtable, fakeHackatime, fakeHackclub } from '../../platform/dev/standins.mjs';
import { coverPng, png, zip } from '../../platform/dev/fixtures.mjs';

const ROOT = fileURLToPath(new URL('../../', import.meta.url));
const PORT = Number(process.env.PLATFORM_PORT || 8788);
const BASE = `http://127.0.0.1:${PORT}`;
const EDITOR = 'http://localhost:8765';
const ADMIN = randomBytes(24).toString('base64url');
const HC = { clientId: 'cupid-test', clientSecret: randomBytes(16).toString('hex') };
const HT = { clientId: 'cupid-ht-test', clientSecret: randomBytes(16).toString('hex') };
const AT = { token: `pat${randomBytes(8).toString('hex')}`, baseId: 'appTEST123' };
const sleep = (ms) => new Promise((r) => setTimeout(r, ms));

// ---------------------------------------------------------------------------
// A tiny test runner

let passed = 0;
let failed = 0;
async function test(name, fn) {
  try {
    await fn();
    passed++;
    console.log(`  ok  ${name}`);
  } catch (e) {
    failed++;
    console.log(`  FAIL ${name}\n       ${String(e?.stack || e).split('\n').slice(0, 6).join('\n       ')}`);
  }
}
const section = (title) => console.log(`\n${title}`);

// ---------------------------------------------------------------------------
// Requests. Each comes from a made-up address unless a test picks one.

const run = Math.floor(Math.random() * 200) + 20;
let ipCounter = 0;
const freshIp = () => `10.${run}.${Math.floor(++ipCounter / 250)}.${(ipCounter % 250) + 1}`;

async function call(method, path, { body, headers = {}, ip = freshIp(), token, session, cookies = {}, site = Boolean(session) } = {}) {
  const h = { 'X-Forwarded-For': ip, ...headers };
  if (token) h.Authorization = `Bearer ${token}`;
  const jar = { ...cookies };
  if (session) jar.cupid_session = session;
  if (Object.keys(jar).length) h.Cookie = Object.entries(jar).map(([k, v]) => `${k}=${encodeURIComponent(v)}`).join('; ');
  if (site && !('Origin' in h)) h.Origin = BASE;
  if (body && !(body instanceof FormData) && typeof body !== 'string' && !(body instanceof Uint8Array)) {
    h['Content-Type'] = 'application/json';
    body = JSON.stringify(body);
  }
  const res = await fetch(`${BASE}${path}`, { method, headers: h, body, redirect: 'manual' });
  const type = res.headers.get('content-type') || '';
  const data = type.includes('json') ? await res.json() : new Uint8Array(await res.arrayBuffer());
  const set = {};
  for (const c of res.headers.getSetCookie()) {
    const [pair] = c.split(';');
    const i = pair.indexOf('=');
    set[pair.slice(0, i)] = decodeURIComponent(pair.slice(i + 1));
  }
  return { status: res.status, headers: res.headers, data, cookies: set, text: () => new TextDecoder().decode(data) };
}

// ---------------------------------------------------------------------------
// The server and the stand-ins

let server;
let dataDir;
let db;
const hc = fakeHackclub(HC);
const ht = fakeHackatime(HT);
const at = fakeAirtable(AT);

async function startServer() {
  dataDir = mkdtempSync(join(tmpdir(), 'cupid-platform-test-'));
  await hc.start();
  await ht.start();
  await at.start();
  server = spawn(process.execPath, [`${ROOT}platform/src/server.js`], {
    env: {
      PATH: process.env.PATH, ENV_FILE: join(dataDir, 'no.env'), PORT: String(PORT), HOST: '127.0.0.1', PUBLIC_URL: BASE,
      DATA_DIR: dataDir, TRUST_PROXY: '1', ADMIN_TOKEN: ADMIN, ADMIN_SLACK_IDS: 'U0BOSS',
      HACKCLUB_CLIENT_ID: HC.clientId, HACKCLUB_CLIENT_SECRET: HC.clientSecret, HACKCLUB_AUTH_URL: hc.url,
      HACKATIME_CLIENT_ID: HT.clientId, HACKATIME_CLIENT_SECRET: HT.clientSecret, HACKATIME_URL: ht.url,
      AIRTABLE_TOKEN: AT.token, AIRTABLE_BASE_ID: AT.baseId, AIRTABLE_URL: at.url, AIRTABLE_RETRY_BASE_MS: '100',
      PUBLISH_LIMIT_PER_HOUR: '6', SHIP_MIN_HOURS: '1', HEARTS_PER_HOUR: '10', MAX_BONUS_HEARTS: '50',
    },
    stdio: ['ignore', 'pipe', 'pipe'],
  });
  let output = '';
  server.stdout.on('data', (d) => { output += d; });
  server.stderr.on('data', (d) => { output += d; });
  for (let i = 0; i < 100; i++) {
    try {
      await fetch(`${BASE}/api/config`);
      db = new DatabaseSync(join(dataDir, 'cupid.db'));
      db.exec('PRAGMA busy_timeout = 5000');
      return () => output;
    } catch {
      if (server.exitCode != null) break;
      await sleep(100);
    }
  }
  throw new Error(`The server didn't start:\n${output}`);
}

function stopServer() {
  db?.close();
  server?.kill();
  for (const s of [hc, ht, at]) s.server?.close();
  if (dataDir) rmSync(dataDir, { recursive: true, force: true });
}

async function eventually(check, what, ms = 5000) {
  const until = Date.now() + ms;
  for (;;) {
    const value = await check();
    if (value) return value;
    if (Date.now() > until) throw new Error(`Timed out waiting for ${what}`);
    await sleep(50);
  }
}

// ---------------------------------------------------------------------------
// People

let counter = 0;
const uniqueName = (prefix = 'kid') => `${prefix}${run}${(++counter).toString(36)}`.slice(0, 20);

/** The Hack Club dance: /auth/hackclub → the stand-in → the callback. {status, location, cookies}. */
async function hackclubCallback(who, { ip = freshIp(), session } = {}) {
  hc.next = who;
  const start = await call('GET', '/auth/hackclub?next=/games', { ip });
  assert.equal(start.status, 302);
  const auth = await fetch(start.headers.get('location'), { redirect: 'manual' });
  const back = new URL(auth.headers.get('location'));
  return call('GET', `${back.pathname}${back.search}`, { ip, cookies: start.cookies, session, site: false });
}

/** Someone new signs in with Hack Club (as `who`, a stand-in identity key) and picks a username. */
async function signUp(who = uniqueName('id'), { username = uniqueName(), overrides } = {}) {
  if (overrides) hc.people.set(who, overrides);
  const ip = freshIp();
  const cb = await hackclubCallback(who, { ip });
  assert.equal(cb.status, 302, `callback: ${cb.status}`);
  assert.match(cb.headers.get('location'), /^\/signup/);
  const r = await call('POST', '/api/auth/signup', { body: { username }, cookies: cb.cookies, site: true, ip });
  assert.equal(r.status, 201, JSON.stringify(r.data));
  return { who, username, session: r.cookies.cupid_session, user: r.data.user };
}

const b64url = (buf) => Buffer.from(buf).toString('base64url');

/** The editor's sign-in, as its account.js does it: a code from the site, swapped for a token. */
async function editorToken(session, { origin = EDITOR } = {}) {
  const verifier = b64url(randomBytes(32));
  const challenge = b64url(createHash('sha256').update(verifier).digest());
  const code = await call('POST', '/api/auth/editor/code', { body: { origin, challenge }, session });
  assert.equal(code.status, 200, JSON.stringify(code.data));
  const r = await call('POST', '/api/auth/editor/token', { body: { code: code.data.code, verifier }, headers: { Origin: origin } });
  assert.equal(r.status, 200, JSON.stringify(r.data));
  return r.data.token;
}

async function person(who, opts) {
  const p = await signUp(who, opts);
  p.token = await editorToken(p.session);
  return p;
}

/** Connects Hackatime for a person, as Hackatime user `id`. */
async function connectHackatime(p, id = `ht-${p.username}`) {
  ht.next = id;
  const ip = freshIp();
  const start = await call('GET', '/auth/hackatime?next=/account', { session: p.session, ip });
  assert.equal(start.status, 302);
  const auth = await fetch(start.headers.get('location'), { redirect: 'manual' });
  const back = new URL(auth.headers.get('location'));
  const cb = await call('GET', `${back.pathname}${back.search}`, { session: p.session, cookies: start.cookies, ip, site: false });
  assert.equal(cb.status, 302);
  assert.match(cb.headers.get('location'), /connected=hackatime/);
  p.hackatimeId = id;
  return ht.user(id);
}

// ---------------------------------------------------------------------------
// Games

const love = (extra = {}) => zip({ 'main.lua': 'function love.draw() love.graphics.print("hi", 10, 10) end\n', 'conf.lua': 'function love.conf(t) t.window.title = "T" end\n', ...extra });

function form(meta, game = love(), thumbnail = coverPng(1)) {
  const f = new FormData();
  f.append('meta', typeof meta === 'string' ? meta : JSON.stringify(meta));
  if (game) f.append('game', new Blob([game]), 'game.love');
  if (thumbnail) f.append('thumbnail', new Blob([thumbnail], { type: 'image/png' }), 'thumbnail.png');
  return f;
}

async function publish(p, meta = {}, game, thumbnail) {
  return call('POST', '/api/games', { token: p.token, body: form({ title: 'A game', description: 'Jump around.', ...meta }, game, thumbnail) });
}

// ---------------------------------------------------------------------------

async function main() {
  const output = await startServer();
  try {
    await tests();
  } finally {
    stopServer();
  }
  if (failed && process.env.SHOW_SERVER_LOG) console.log(output());
  console.log(`\n${passed} passed, ${failed} failed`);
  process.exit(failed ? 1 : 0);
}

async function tests() {
  section('Pages and headers');
  await test('the landing page, gallery and others are pages with the header and footer', async () => {
    for (const path of ['/', '/games', '/devlogs', '/shop', '/account', '/review', '/admin', '/play/0000000000', '/u/nobody']) {
      const r = await call('GET', path);
      assert.equal(r.status, 200, path);
      const html = r.text();
      assert.match(html, /class="topbar"/, path);
      assert.match(html, /class="footer"/, path);
      assert.match(html, /<link rel="stylesheet" href="\/tokens.css">/, path);
      assert.match(r.headers.get('content-security-policy'), /script-src 'self'/);
      assert.equal(r.headers.get('x-frame-options'), 'DENY');
      assert.equal(r.headers.get('cross-origin-opener-policy'), 'same-origin');
    }
  });
  await test('sign-in pages keep their opener (no COOP) and send no referrer', async () => {
    for (const path of ['/signin', '/signup', '/editor-auth', '/hackatime-connected']) {
      const r = await call('GET', path);
      assert.equal(r.status, 200, path);
      assert.equal(r.headers.get('cross-origin-opener-policy'), null, path);
      assert.equal(r.headers.get('referrer-policy'), 'no-referrer', path);
    }
  });
  await test('pages only at their own paths: .html, partials and unknown paths are 404s', async () => {
    for (const path of ['/games.html', '/play.html', '/partials/header.html', '/nope']) assert.equal((await call('GET', path)).status, 404, path);
  });
  await test('the editor URL is written into pages', async () => {
    const r = await call('GET', '/');
    assert.match(r.text(), /<meta name="cupid-editor-url" content="http:\/\/localhost:8765\/">/);
  });
  await test('/api/config says what is on and the YSWS rules', async () => {
    const r = await call('GET', '/api/config');
    assert.equal(r.status, 200);
    assert.equal(r.data.accounts.hackclub, true);
    assert.equal(r.data.accounts.hackatime, true);
    assert.equal(r.data.airtable, true);
    assert.equal(r.data.ysws.heartsPerHour, 10);
    assert.equal(r.data.ysws.shipMinHours, 1);
    assert.ok(r.data.editorOrigins.includes('http://localhost:8765'));
    assert.ok(r.data.editorOrigins.includes('http://127.0.0.1:8765'));
  });
  await test('the player only runs games from this site', async () => {
    assert.equal((await call('GET', '/player/player.html?game=https://evil.example/x.love')).status, 400);
    assert.equal((await call('GET', '/player/player.html?game=/api/games/0000000000/../../x.love')).status, 400);
  });

  section('Signing in with Hack Club');
  let ada;
  await test('/auth/hackclub sends people to Hack Club with state, PKCE and the scopes', async () => {
    const r = await call('GET', '/auth/hackclub?next=/shop');
    assert.equal(r.status, 302);
    const u = new URL(r.headers.get('location'));
    assert.equal(u.origin, hc.url);
    assert.equal(u.pathname, '/oauth/authorize');
    assert.equal(u.searchParams.get('client_id'), HC.clientId);
    assert.equal(u.searchParams.get('code_challenge_method'), 'S256');
    assert.ok(u.searchParams.get('state'));
    assert.match(u.searchParams.get('scope'), /verification_status/);
    assert.match(u.searchParams.get('scope'), /address/);
    assert.ok(r.cookies.cupid_hackclub_flow);
  });
  await test('someone new picks a username; their account knows their verification', async () => {
    ada = await signUp('ada-t', { overrides: { slack_id: 'U0ADA' } });
    assert.equal(ada.user.username, ada.username);
    assert.equal(ada.user.verified, true);
    assert.equal(ada.user.verification, 'verified');
    assert.equal(ada.user.yswsEligible, true);
    assert.equal(ada.user.role, 'user');
    assert.equal(ada.user.hearts, 0);
    const me = await call('GET', '/api/account', { session: ada.session });
    assert.equal(me.data.user.username, ada.username);
    assert.equal(me.data.eligible, true);
  });
  await test('no real names, emails or addresses are kept on the account', async () => {
    const row = db.prepare('SELECT * FROM users WHERE username = ?').get(ada.username);
    const all = JSON.stringify(row);
    assert.ok(!all.includes('Lovelace') && !all.includes('example.test') && !all.includes('Falls Road'), all);
    assert.match(row.hackclub_token, /^v1\./);
  });
  await test('usernames are checked: rules, reserved names, taken ones', async () => {
    const cb = await hackclubCallback('nameless');
    for (const [username, status] of [['A', 422], ['admin', 422], ['has space', 422], [ada.username, 409]]) {
      const r = await call('POST', '/api/auth/signup', { body: { username }, cookies: cb.cookies, site: true });
      assert.equal(r.status, status, `${username}: ${JSON.stringify(r.data)}`);
    }
  });
  await test('signing up needs a Hack Club sign-in first', async () => {
    const r = await call('POST', '/api/auth/signup', { body: { username: uniqueName() }, site: true });
    assert.equal(r.status, 400);
    assert.equal(r.data.code, 'expired');
  });
  await test('signing in again goes straight in, back to next', async () => {
    const cb = await hackclubCallback('ada-t');
    assert.equal(cb.status, 302);
    assert.equal(cb.headers.get('location'), '/games');
    assert.ok(cb.cookies.cupid_session);
  });
  await test('a sign-in whose state does not match is refused', async () => {
    const start = await call('GET', '/auth/hackclub');
    const r = await call('GET', '/auth/hackclub/callback?code=x&state=wrong', { cookies: start.cookies });
    assert.equal(r.status, 302);
    assert.match(r.headers.get('location'), /^\/signin\?error=/);
  });
  await test('ADMIN_SLACK_IDS become admins when they sign in', async () => {
    const boss = await signUp('boss', { overrides: { slack_id: 'U0BOSS' } });
    assert.equal(boss.user.role, 'admin');
  });
  await test('changes that use the cookie must come from the site (CSRF)', async () => {
    const r = await call('PATCH', '/api/account', { body: { displayName: 'Nope' }, session: ada.session, headers: { Origin: 'https://evil.example' } });
    assert.equal(r.status, 403);
    const ok = await call('PATCH', '/api/account', { body: { displayName: 'Ada L' }, session: ada.session });
    assert.equal(ok.status, 200);
    assert.equal(ok.data.user.displayName, 'Ada L');
  });
  await test('verification is asked again when the access token expired (refresh token)', async () => {
    hc.people.set('ada-t', { slack_id: 'U0ADA', verification_status: 'verified', ysws_eligible: true });
    hc.expireAll();
    const r = await call('POST', '/api/account/hackclub/refresh', { session: ada.session });
    assert.equal(r.status, 200, JSON.stringify(r.data));
    assert.equal(r.data.user.verification, 'verified');
  });

  section("The editor's sign-in");
  await test('a code for an editor origin, swapped with the verifier for a token', async () => {
    ada.token = await editorToken(ada.session);
    const me = await call('GET', '/api/account', { token: ada.token, headers: { Origin: EDITOR } });
    assert.equal(me.data.user.username, ada.username);
    assert.equal(me.data.via, 'editor');
    assert.equal(me.headers.get('access-control-allow-origin'), EDITOR);
  });
  await test('codes: only for EDITOR_ORIGINS, only with the verifier, from that origin, once', async () => {
    const verifier = b64url(randomBytes(32));
    const challenge = b64url(createHash('sha256').update(verifier).digest());
    assert.equal((await call('POST', '/api/auth/editor/code', { body: { origin: 'https://evil.example', challenge }, session: ada.session })).status, 422);
    const code = (await call('POST', '/api/auth/editor/code', { body: { origin: EDITOR, challenge }, session: ada.session })).data.code;
    assert.equal((await call('POST', '/api/auth/editor/token', { body: { code, verifier: 'wrong' }, headers: { Origin: EDITOR } })).status, 400);
    const code2 = (await call('POST', '/api/auth/editor/code', { body: { origin: EDITOR, challenge }, session: ada.session })).data.code;
    assert.equal((await call('POST', '/api/auth/editor/token', { body: { code: code2, verifier }, headers: { Origin: 'http://localhost:9999' } })).status, 400);
    const code3 = (await call('POST', '/api/auth/editor/code', { body: { origin: EDITOR, challenge }, session: ada.session })).data.code;
    assert.equal((await call('POST', '/api/auth/editor/token', { body: { code: code3, verifier }, headers: { Origin: EDITOR } })).status, 200);
    assert.equal((await call('POST', '/api/auth/editor/token', { body: { code: code3, verifier }, headers: { Origin: EDITOR } })).status, 400);
  });
  await test("an editor token can't change the account, ship or spend", async () => {
    assert.equal((await call('PATCH', '/api/account', { body: { displayName: 'x' }, token: ada.token })).status, 403);
    assert.equal((await call('POST', '/api/shop/items/1/order', { token: ada.token })).status, 403);
  });
  await test('/api/account/ysws gives the editor hearts, verification and ships', async () => {
    const r = await call('GET', '/api/account/ysws', { token: ada.token });
    assert.equal(r.status, 200);
    assert.equal(r.data.hearts, 0);
    assert.equal(r.data.verification, 'verified');
    assert.deepEqual(r.data.ships, []);
    assert.equal(r.data.minHours, 1);
    assert.equal(r.data.heartsPerHour, 10);
  });
  await test('CORS: preflight for editors only, never for staff endpoints', async () => {
    const ok = await call('OPTIONS', '/api/games', { headers: { Origin: EDITOR, 'Access-Control-Request-Method': 'POST' } });
    assert.equal(ok.status, 204);
    assert.equal(ok.headers.get('access-control-allow-origin'), EDITOR);
    assert.equal((await call('OPTIONS', '/api/games', { headers: { Origin: 'https://evil.example' } })).status, 403);
    assert.equal((await call('OPTIONS', '/api/admin/stats', { headers: { Origin: EDITOR } })).status, 403);
    assert.equal((await call('OPTIONS', '/api/review/queue', { headers: { Origin: EDITOR } })).status, 403);
  });
  await test('a signed-out editor token is a 401 with signed-out', async () => {
    const t = await editorToken(ada.session);
    assert.equal((await call('DELETE', '/api/auth/editor/token', { token: t })).status, 200);
    const r = await call('GET', '/api/account', { token: t });
    assert.equal(r.status, 401);
    assert.equal(r.data.code, 'signed-out');
  });

  section('Publishing .love games');
  let game;
  // Bad uploads count towards the hourly limit, so they come from someone else.
  const tester = await person('tester-t');
  await test('a .love without main.lua at its top is refused, with a reason', async () => {
    let r = await publish(tester, {}, zip({ 'conf.lua': 'x' }));
    assert.equal(r.status, 422);
    assert.match(r.data.error, /main\.lua/);
    r = await publish(tester, {}, zip({ 'mygame/main.lua': 'x' }));
    assert.equal(r.status, 422);
    assert.match(r.data.error, /inside the folder "mygame"/);
  });
  await test('not a zip, encrypted, unsafe paths and a bad thumbnail are refused', async () => {
    assert.equal((await publish(tester, {}, new TextEncoder().encode('not a zip at all, sorry'))).status, 422);
    assert.equal((await publish(tester, {}, zip({ 'main.lua': 'x' }, { flags: 1 }))).status, 422);
    assert.equal((await publish(tester, {}, zip({ 'main.lua': 'x', '../evil.lua': 'x' }))).status, 422);
    const other = await person('tester2-t');
    assert.equal((await publish(other, {}, love(), new TextEncoder().encode('not a png'))).status, 422);
    assert.equal((await call('POST', '/api/games', { body: form({ title: '' }), token: other.token })).status, 422);
  });
  await test('publishing needs an account', async () => {
    const r = await call('POST', '/api/games', { body: form({ title: 'x' }) });
    assert.equal(r.status, 401);
  });
  await test('a game is published from the editor, with its Hackatime project', async () => {
    const r = await publish(ada, { title: 'Jumpy', description: 'Jump over things.', hackatimeProject: 'jumpy' });
    assert.equal(r.status, 201, JSON.stringify(r.data));
    game = r.data.game;
    assert.match(game.id, /^[0-9a-hjkmnp-tv-z]{10}$/);
    assert.equal(game.owner.username, ada.username);
    assert.equal(game.version, 1);
    assert.match(game.gameUrl, /\/api\/games\/.+\/jumpy\.love$/);
    const g = await call('GET', `/api/games/${game.id}`, { session: ada.session });
    assert.deepEqual(g.data.game.hackatimeProjects, ['jumpy']);
    assert.equal(g.data.game.yours, true);
  });
  await test('the .love and thumbnail download; the .love has CORS for the sandboxed player', async () => {
    const f = await call('GET', `/api/games/${game.id}/jumpy.love`);
    assert.equal(f.status, 200);
    assert.equal(f.headers.get('access-control-allow-origin'), '*');
    assert.equal(f.data[0], 0x50);
    assert.equal((await call('GET', `/api/games/${game.id}/thumbnail.png`)).status, 200);
  });
  await test('an update bumps the version and keeps the thumbnail; others can’t update', async () => {
    const r = await call('PUT', `/api/games/${game.id}`, { token: ada.token, body: form({ title: 'Jumpy', description: 'Jump over more things.', hackatimeProject: 'jumpy' }, love(), null) });
    assert.equal(r.status, 200, JSON.stringify(r.data));
    assert.equal(r.data.game.version, 2);
    assert.ok(r.data.game.thumbnail);
    const bea = await person('bea-t');
    const nope = await call('PUT', `/api/games/${game.id}`, { token: bea.token, body: form({ title: 'Mine now' }) });
    assert.equal(nope.status, 403);
  });
  await test('settings: linking projects and a repository; a project counts for one game only', async () => {
    let r = await call('PATCH', `/api/games/${game.id}`, { session: ada.session, body: { hackatimeProjects: ['jumpy', 'jumpy-desktop'], githubUrl: 'https://github.com/ada/jumpy' } });
    assert.equal(r.status, 200, JSON.stringify(r.data));
    assert.deepEqual(r.data.game.hackatimeProjects, ['jumpy', 'jumpy-desktop']);
    assert.equal(r.data.game.githubUrl, 'https://github.com/ada/jumpy');
    const other = await publish(ada, { title: 'Other' });
    r = await call('PATCH', `/api/games/${other.data.id}`, { session: ada.session, body: { hackatimeProjects: ['jumpy'] } });
    assert.equal(r.status, 409);
    assert.equal((await call('PATCH', `/api/games/${game.id}`, { session: ada.session, body: { githubUrl: 'http://insecure.example' } })).status, 422);
    assert.equal((await call('DELETE', `/api/games/${other.data.id}`, { token: ada.token })).status, 200);
  });
  await test('the gallery lists, searches and filters by person; profiles count games', async () => {
    let r = await call('GET', '/api/games');
    assert.ok(r.data.games.some((g) => g.id === game.id));
    r = await call('GET', '/api/games?q=jumpy');
    assert.equal(r.data.games[0].id, game.id);
    r = await call('GET', `/api/games?user=${ada.username}`);
    assert.ok(r.data.games.every((g) => g.owner.username === ada.username));
    r = await call('GET', `/api/users/${ada.username}`);
    assert.equal(r.status, 200);
    assert.equal(r.data.user.games, 1);
    assert.equal((await call('GET', '/api/users/nobody-here')).status, 404);
  });
  await test('plays count once per person per day', async () => {
    const ip = freshIp();
    const a = await call('POST', `/api/games/${game.id}/play`, { ip });
    const b = await call('POST', `/api/games/${game.id}/play`, { ip });
    assert.equal(a.data.counted, true);
    assert.equal(b.data.counted, false);
  });
  await test('the public source lists files and shows text', async () => {
    const r = await call('GET', `/api/games/${game.id}/source`);
    assert.equal(r.status, 200);
    assert.equal(r.data.files[0].path, 'main.lua');
    assert.equal(r.data.files[0].text, true);
    const f = await call('GET', `/api/games/${game.id}/source/file?path=main.lua`);
    assert.match(f.text(), /love\.draw/);
    assert.equal((await call('GET', `/api/games/${game.id}/source/file?path=nope.lua`)).status, 404);
    assert.equal((await call('GET', `/play/${game.id}/source`)).status, 200);
  });

  section('Devlogs');
  let devlog;
  await test('the owner posts devlogs, with or without a screenshot', async () => {
    let r = await call('POST', `/api/games/${game.id}/devlogs`, { session: ada.session, body: { body: 'Added double jump!' } });
    assert.equal(r.status, 201, JSON.stringify(r.data));
    const f = new FormData();
    f.append('body', 'New level art.');
    f.append('image', new Blob([png(4, 4)], { type: 'image/png' }), 'shot.png');
    r = await call('POST', `/api/games/${game.id}/devlogs`, { session: ada.session, body: f });
    assert.equal(r.status, 201, JSON.stringify(r.data));
    devlog = r.data.devlog;
    assert.match(devlog.image, /\/api\/devlogs\/\d+\/image\.png$/);
    assert.equal((await call('GET', new URL(devlog.image).pathname)).status, 200);
  });
  await test('devlogs are checked: text needed, images only, owners only', async () => {
    assert.equal((await call('POST', `/api/games/${game.id}/devlogs`, { session: ada.session, body: { body: '   ' } })).status, 422);
    const f = new FormData();
    f.append('body', 'x');
    f.append('image', new Blob([new TextEncoder().encode('<svg></svg>')]), 'x.svg');
    assert.equal((await call('POST', `/api/games/${game.id}/devlogs`, { session: ada.session, body: f })).status, 422);
    const bea = await person('bea2-t');
    assert.equal((await call('POST', `/api/games/${game.id}/devlogs`, { token: bea.token, body: { body: 'hi' } })).status, 403);
    assert.equal((await call('DELETE', `/api/devlogs/${devlog.id}`, { token: bea.token })).status, 403);
  });
  await test("devlogs show on the game, newest first, and in everyone's feed", async () => {
    const r = await call('GET', `/api/games/${game.id}/devlogs`);
    assert.equal(r.data.devlogs.length, 2);
    assert.equal(r.data.devlogs[0].body, 'New level art.');
    const feed = await call('GET', '/api/devlogs');
    assert.ok(feed.data.devlogs.some((d) => d.id === devlog.id && d.game.title === 'Jumpy'));
  });

  section('Hackatime');
  await test('connecting Hackatime keeps the id and an encrypted token', async () => {
    const u = await connectHackatime(ada);
    u.projects.jumpy = 3 * 3600;
    u.projects['jumpy-desktop'] = 1800;
    const row = db.prepare('SELECT hackatime_id, hackatime_token FROM users WHERE username = ?').get(ada.username);
    assert.equal(row.hackatime_id, ada.hackatimeId);
    assert.match(row.hackatime_token, /^v1\./);
  });
  await test('the editor gets the API key; the account lists projects', async () => {
    const k = await call('GET', '/api/account/hackatime-key', { token: ada.token });
    assert.equal(k.status, 200);
    assert.equal(k.data.key, ht.user(ada.hackatimeId).apiKey);
    const p = await call('GET', '/api/account/hackatime-projects', { token: ada.token });
    assert.equal(p.status, 200);
    assert.ok(p.data.projects.some((x) => x.name === 'jumpy' && x.game?.id === game.id));
    assert.equal(ht.lastProjectsQuery.include_archived, 'true');
  });

  section('Ships');
  let ship;
  await test("can't ship without enough new hours", async () => {
    ht.user(ada.hackatimeId).projects.jumpy = 0;
    ht.user(ada.hackatimeId).projects['jumpy-desktop'] = 1200;
    const r = await call('POST', `/api/games/${game.id}/ships`, { session: ada.session, body: {} });
    assert.equal(r.status, 409);
    assert.equal(r.data.code, 'not-enough-hours');
  });
  await test("can't ship from the editor, or someone else's game", async () => {
    assert.equal((await call('POST', `/api/games/${game.id}/ships`, { token: ada.token, body: {} })).status, 403);
    const bea = await signUp('bea3-t');
    assert.equal((await call('POST', `/api/games/${game.id}/ships`, { session: bea.session, body: {} })).status, 403);
  });
  await test('ships the game with the hours since the last approved ship', async () => {
    ht.user(ada.hackatimeId).projects.jumpy = 3 * 3600;
    const r = await call('POST', `/api/games/${game.id}/ships`, { session: ada.session, body: { note: 'Try the second level.', survey: { heard: 'A friend', improve: 'More examples' } } });
    assert.equal(r.status, 201, JSON.stringify(r.data));
    ship = r.data.ship;
    assert.equal(ship.status, 'pending');
    assert.equal(ship.hours, 3.3);
    assert.equal(ship.gameVersion, 2);
    const f = await call('GET', new URL(ship.fileUrl).pathname);
    assert.equal(f.status, 200);
    assert.equal(f.headers.get('access-control-allow-origin'), '*');
  });
  await test('one ship waits at a time', async () => {
    const r = await call('POST', `/api/games/${game.id}/ships`, { session: ada.session, body: {} });
    assert.equal(r.status, 409);
    assert.equal(r.data.code, 'pending');
  });
  await test('not verified, or not eligible: no ship', async () => {
    for (const [who, over, verification] of [['dee-t', { verification_status: 'pending' }, 'pending'], ['eli-t', { ysws_eligible: false }, 'ineligible']]) {
      const p = await person(who, { overrides: over });
      await connectHackatime(p);
      const g = await publish(p, { title: 'Mine', hackatimeProject: `${who}-p` });
      ht.user(p.hackatimeId).projects[`${who}-p`] = 5 * 3600;
      const r = await call('POST', `/api/games/${g.data.id}/ships`, { session: p.session, body: {} });
      assert.equal(r.status, 403, JSON.stringify(r.data));
      assert.equal(r.data.code, 'not-eligible');
      assert.equal(r.data.verification, verification);
    }
  });
  await test('without Hackatime, or a thumbnail: no ship', async () => {
    const p = await person('cal-t');
    const g = await publish(p, { title: 'No time' });
    let r = await call('POST', `/api/games/${g.data.id}/ships`, { session: p.session, body: {} });
    assert.equal(r.status, 409);
    assert.equal(r.data.code, 'not-connected');
    const g2 = await publish(p, { title: 'No picture' }, love(), null);
    r = await call('POST', `/api/games/${g2.data.id}/ships`, { session: p.session, body: {} });
    assert.equal(r.data.code, 'no-thumbnail');
  });

  section('Review');
  let rev;
  let rev2;
  let admin;
  await test('reviewing is for reviewers', async () => {
    assert.equal((await call('GET', '/api/review/queue', { session: ada.session })).status, 403);
    assert.equal((await call('GET', '/api/review/queue')).status, 401);
  });
  await test('admins make reviewers (on the site, or with the admin token)', async () => {
    admin = await signUp('boss2', { overrides: { slack_id: 'U0BOSS' } });
    rev = await signUp('rev-t');
    rev2 = await signUp('rev2-t');
    let r = await call('POST', `/api/admin/users/${rev.username}/role`, { session: admin.session, body: { role: 'reviewer' } });
    assert.equal(r.status, 200);
    r = await call('POST', `/api/admin/users/${rev2.username}/role`, { token: ADMIN, body: { role: 'reviewer' } });
    assert.equal(r.status, 200);
    assert.equal((await call('POST', `/api/admin/users/${ada.username}/role`, { session: rev.session, body: { role: 'admin' } })).status, 403);
  });
  await test('the queue has the ship, oldest first', async () => {
    const r = await call('GET', '/api/review/queue', { session: rev.session });
    assert.equal(r.status, 200);
    assert.ok(r.data.waiting.some((s) => s.id === ship.id));
    assert.equal(r.data.airtable, true);
  });
  await test("the reviewer's view has hours per project, devlogs and the maker", async () => {
    const r = await call('GET', `/api/review/ships/${ship.id}`, { session: rev.session });
    assert.equal(r.status, 200, JSON.stringify(r.data));
    assert.deepEqual(r.data.ship.breakdown, { jumpy: 3, 'jumpy-desktop': 0.3 });
    assert.equal(r.data.devlogs.length, 2);
    assert.equal(r.data.owner.username, ada.username);
    assert.equal(r.data.owner.verification, 'verified');
    assert.equal(r.data.owner.hackatimeTrust, 'blue');
    assert.equal(r.data.ship.note, 'Try the second level.');
  });
  await test('a claim stops another reviewer from deciding it', async () => {
    assert.equal((await call('POST', `/api/review/ships/${ship.id}/claim`, { session: rev.session })).status, 200);
    assert.equal((await call('POST', `/api/review/ships/${ship.id}/claim`, { session: rev2.session })).status, 409);
    const r = await call('POST', `/api/review/ships/${ship.id}/approve`, { session: rev2.session, body: {} });
    assert.equal(r.status, 409);
    assert.equal(r.data.code, 'claimed');
  });
  await test('changed hours need a justification; bonus within bounds', async () => {
    let r = await call('POST', `/api/review/ships/${ship.id}/approve`, { session: rev.session, body: { hours: 2 } });
    assert.equal(r.status, 422);
    assert.equal(r.data.field, 'justification');
    r = await call('POST', `/api/review/ships/${ship.id}/approve`, { session: rev.session, body: { bonus: 500 } });
    assert.equal(r.status, 422);
    assert.equal(r.data.field, 'bonus');
  });
  await test('approving credits hearts: hours × rate, plus the bonus', async () => {
    const r = await call('POST', `/api/review/ships/${ship.id}/approve`, { session: rev.session, body: { hours: 3, justification: 'Not counting the desktop project.', bonus: 5, feedback: 'Fun!' } });
    assert.equal(r.status, 200, JSON.stringify(r.data));
    assert.equal(r.data.hearts, 35);
    const l = await call('GET', '/api/account/ledger', { session: ada.session });
    assert.equal(l.data.hearts, 35);
    assert.deepEqual(l.data.entries.map((e) => [e.reason, e.delta]).sort(), [['bonus', 5], ['ship', 30]]);
    const me = await call('GET', '/api/account', { token: ada.token });
    assert.equal(me.data.user.hearts, 35);
    assert.equal((await call('POST', `/api/review/ships/${ship.id}/approve`, { session: rev.session, body: {} })).status, 409);
  });
  await test('the game shows its approved hours, publicly', async () => {
    const r = await call('GET', `/api/games/${game.id}`);
    assert.equal(r.data.game.approvedHours, 3);
    const s = await call('GET', `/api/games/${game.id}/ships`);
    assert.equal(s.data.ships.length, 1);
    assert.equal(s.data.ships[0].approvedHours, 3);
    assert.equal(s.data.ships[0].feedback, undefined);
  });
  await test('the YSWS record: all the template fields, from Hack Club, live', async () => {
    const rec = await eventually(() => [...at.records.values()][0], 'the Airtable record');
    const f = rec.fields;
    assert.equal(rec.table, 'YSWS Project Submission');
    assert.equal(f['Code URL'], 'https://github.com/ada/jumpy');
    assert.equal(f['GitHub Username'], 'ada');
    assert.equal(f['Playable URL'], `${BASE}/play/${game.id}`);
    assert.equal(f['First Name'], 'ada-t');
    assert.equal(f['Last Name'], 'Tester');
    assert.equal(f.Email, 'ada-t@example.test');
    assert.equal(f['Address (Line 1)'], '15 Falls Road');
    assert.equal(f['Address (Line 2)'], 'Unit 2');
    assert.equal(f.City, 'Shelburne');
    assert.equal(f['State / Province'], 'VT');
    assert.equal(f['ZIP / Postal Code'], '05482');
    assert.equal(f.Country, 'US');
    assert.equal(f.Birthday, '2009-04-12');
    assert.equal(f['Optional - Override Hours Spent'], 3);
    assert.match(f['Optional - Override Hours Spent Justification'], /3 hours approved on .* UTC by /);
    assert.match(f['Optional - Override Hours Spent Justification'], /Not counting the desktop project/);
    assert.match(f.Description, /^Jumpy\n\nJump over more things\./);
    assert.equal(f['How did you hear about this?'], 'A friend');
    assert.equal(f['How can we improve?'], 'More examples');
    assert.equal(f.Screenshot[0].url, `${BASE}/api/games/${game.id}/thumbnail.png?v=2`);
    const g = db.prepare('SELECT airtable_record_id FROM games WHERE id = ?').get(game.id);
    assert.match(g.airtable_record_id, /^rec/);
  });
  await test('a reviewer can’t review their own ship', async () => {
    const own = await person('rev3-t');
    await call('POST', `/api/admin/users/${own.username}/role`, { token: ADMIN, body: { role: 'reviewer' } });
    await connectHackatime(own);
    const g = await publish(own, { title: 'Reviewer game', hackatimeProject: 'revgame' });
    ht.user(own.hackatimeId).projects.revgame = 2 * 3600;
    const s = await call('POST', `/api/games/${g.data.id}/ships`, { session: own.session, body: {} });
    assert.equal(s.status, 201, JSON.stringify(s.data));
    const r = await call('POST', `/api/review/ships/${s.data.ship.id}/approve`, { session: own.session, body: {} });
    assert.equal(r.status, 403);
    assert.equal(r.data.code, 'own-ship');
  });
  await test('shipping again counts only time since the last approved ship', async () => {
    let r = await call('POST', `/api/games/${game.id}/ships`, { session: ada.session, body: {} });
    assert.equal(r.status, 409);
    assert.equal(r.data.code, 'not-enough-hours');
    ht.user(ada.hackatimeId).projects.jumpy += 2 * 3600;
    r = await call('POST', `/api/games/${game.id}/ships`, { session: ada.session, body: {} });
    assert.equal(r.status, 201, JSON.stringify(r.data));
    assert.equal(r.data.ship.hours, 2);
    ship = r.data.ship;
  });
  await test('rejecting needs feedback; the owner can ship again after', async () => {
    let r = await call('POST', `/api/review/ships/${ship.id}/reject`, { session: rev2.session, body: { feedback: '' } });
    assert.equal(r.status, 422);
    r = await call('POST', `/api/review/ships/${ship.id}/reject`, { session: rev2.session, body: { feedback: 'The game crashes on level 2.' } });
    assert.equal(r.status, 200);
    const mine = await call('GET', `/api/games/${game.id}/ships`, { session: ada.session });
    assert.equal(mine.data.ships[0].feedback, 'The game crashes on level 2.');
    r = await call('POST', `/api/games/${game.id}/ships`, { session: ada.session, body: {} });
    assert.equal(r.status, 201);
    ship = r.data.ship;
  });
  await test('a second approval updates the same record: total hours, two entries', async () => {
    at.failNext = 1;
    const r = await call('POST', `/api/review/ships/${ship.id}/approve`, { session: rev2.session, body: { feedback: 'Fixed, nice.' } });
    assert.equal(r.status, 200, JSON.stringify(r.data));
    const rec = await eventually(() => {
      const x = [...at.records.values()][0];
      return x.fields['Optional - Override Hours Spent'] === 5 ? x : null;
    }, 'the record to update', 8000);
    assert.equal(at.records.size, 1);
    assert.match(rec.fields['Optional - Override Hours Spent Justification'], /^5h total tracked via Hackatime\. 2 updates submitted\.\n---\n2 new hours approved/);
    const patch = at.requests.filter((q) => q.method === 'PATCH').at(-1);
    assert.deepEqual(Object.keys(patch.body.fields).sort(), ['Optional - Override Hours Spent', 'Optional - Override Hours Spent Justification']);
    const sync = await call('GET', '/api/admin/sync', { token: ADMIN });
    assert.ok(sync.data.jobs.every((j) => j.status === 'done'), JSON.stringify(sync.data.jobs));
    assert.ok(sync.data.jobs.some((j) => j.attempts === 2));
  });

  section('Hearts and the shop');
  let item;
  let limited;
  await test('only admins make items', async () => {
    assert.equal((await call('POST', '/api/admin/shop/items', { session: ada.session, body: { name: 'x', price: 1 } })).status, 403);
    let r = await call('POST', '/api/admin/shop/items', { session: admin.session, body: { name: 'Sticker pack', description: 'Ten stickers.', price: 20, stock: 1, color: 'yellow' } });
    assert.equal(r.status, 201, JSON.stringify(r.data));
    item = r.data.item;
    r = await call('POST', '/api/admin/shop/items', { token: ADMIN, body: { name: 'Pin', price: 5, maxPerUser: 1 } });
    limited = r.data.item;
    assert.equal((await call('POST', '/api/admin/shop/items', { token: ADMIN, body: { name: 'Free', price: 0 } })).status, 422);
    const pic = await call('PUT', `/api/admin/shop/items/${item.id}/image`, { token: ADMIN, body: png(3, 3), headers: { 'Content-Type': 'image/png' } });
    assert.equal(pic.status, 200, JSON.stringify(pic.data));
    assert.equal((await call('GET', new URL(pic.data.item.image).pathname)).status, 200);
  });
  await test('the shop lists items, and your hearts', async () => {
    const r = await call('GET', '/api/shop', { session: ada.session });
    assert.equal(r.data.items.length, 2);
    assert.equal(r.data.me.hearts, 55);
    assert.equal(r.data.me.eligible, true);
  });
  await test('ordering takes hearts and stock, and seals the address on the order', async () => {
    const r = await call('POST', `/api/shop/items/${item.id}/order`, { session: ada.session });
    assert.equal(r.status, 201, JSON.stringify(r.data));
    assert.equal(r.data.hearts, 35);
    const row = db.prepare('SELECT address FROM orders WHERE id = ?').get(r.data.order.id);
    assert.match(row.address, /^v1\./);
    assert.ok(!row.address.includes('Falls'));
    assert.equal(db.prepare('SELECT stock FROM shop_items WHERE id = ?').get(item.id).stock, 0);
  });
  await test('sold out, the per-person limit, and not enough hearts', async () => {
    let r = await call('POST', `/api/shop/items/${item.id}/order`, { session: ada.session });
    assert.equal(r.data.code, 'sold-out');
    assert.equal((await call('POST', `/api/shop/items/${limited.id}/order`, { session: ada.session })).status, 201);
    r = await call('POST', `/api/shop/items/${limited.id}/order`, { session: ada.session });
    assert.equal(r.data.code, 'limit');
    const poor = await signUp('poor-t');
    r = await call('POST', `/api/shop/items/${limited.id}/order`, { session: poor.session });
    assert.equal(r.status, 409);
    assert.equal(r.data.code, 'not-enough-hearts');
  });
  await test('not eligible, or no address on Hack Club: no order', async () => {
    const p = await signUp('noaddr-t', { overrides: { addresses: [] } });
    await call('POST', `/api/admin/users/${p.username}/hearts`, { token: ADMIN, body: { delta: 100, note: 'Testing' } });
    let r = await call('POST', `/api/shop/items/${limited.id}/order`, { session: p.session });
    assert.equal(r.status, 409);
    assert.equal(r.data.code, 'no-address');
    const q = await signUp('inel-t', { overrides: { verification_status: 'pending' } });
    await call('POST', `/api/admin/users/${q.username}/hearts`, { token: ADMIN, body: { delta: 100, note: 'Testing' } });
    r = await call('POST', `/api/shop/items/${limited.id}/order`, { session: q.session });
    assert.equal(r.status, 403);
    assert.equal(r.data.code, 'not-eligible');
  });
  await test('admins see the address; rejecting refunds and restocks; fulfilling clears the address', async () => {
    const list = await call('GET', '/api/admin/orders?status=pending', { session: admin.session });
    assert.equal(list.status, 200);
    const [first, second] = list.data.orders;
    const o = await call('GET', `/api/admin/orders/${first.id}`, { session: admin.session });
    assert.equal(o.data.order.address.line1, '15 Falls Road');
    assert.equal(o.data.order.address.name, 'ada-t Tester');
    assert.equal((await call('POST', `/api/admin/orders/${first.id}/reject`, { session: admin.session, body: {} })).status, 422);
    let r = await call('POST', `/api/admin/orders/${first.id}/reject`, { session: admin.session, body: { note: 'Out of stickers, sorry!' } });
    assert.equal(r.status, 200);
    assert.equal((await call('GET', '/api/account/ledger', { session: ada.session })).data.hearts, 50);
    assert.equal(db.prepare('SELECT stock FROM shop_items WHERE id = ?').get(item.id).stock, 1);
    r = await call('POST', `/api/admin/orders/${second.id}/fulfil`, { session: admin.session, body: { note: 'Tracking 1Z999' } });
    assert.equal(r.status, 200);
    assert.equal(db.prepare('SELECT address FROM orders WHERE id = ?').get(second.id).address, null);
    const mine = await call('GET', '/api/account/orders', { session: ada.session });
    assert.deepEqual(mine.data.orders.map((x) => x.status).sort(), ['fulfilled', 'rejected']);
    assert.equal((await call('POST', `/api/admin/orders/${second.id}/fulfil`, { session: admin.session, body: {} })).status, 409);
  });
  await test('a correction shows in the ledger with its reason; a short balance stays honest', async () => {
    const r = await call('POST', `/api/admin/users/${ada.username}/hearts`, { session: admin.session, body: { delta: -10, note: 'Double-counted ship' } });
    assert.equal(r.data.hearts, 40);
    assert.equal((await call('POST', `/api/admin/users/${ada.username}/hearts`, { session: admin.session, body: { delta: 5 } })).status, 422);
    const l = await call('GET', '/api/account/ledger', { session: ada.session });
    assert.equal(l.data.entries[0].note, 'Double-counted ship');
  });

  section('Moderation and admin');
  await test('three reporters hide a game; admins restore it', async () => {
    const p = await person('rep-t');
    const g = await publish(p, { title: 'Reported' });
    for (let i = 0; i < 3; i++) {
      const r = await call('POST', `/api/games/${g.data.id}/report`, { body: { reason: 'scam', note: `#${i}` } });
      assert.equal(r.status, 200);
    }
    assert.equal((await call('GET', `/api/games/${g.data.id}`)).status, 404);
    assert.equal((await call('GET', `/api/games/${g.data.id}`, { session: p.session })).status, 200);
    const reports = await call('GET', '/api/admin/reports', { session: admin.session });
    assert.ok(reports.data.games.some((x) => x.id === g.data.id && x.openReports === 3));
    assert.equal((await call('POST', `/api/admin/games/${g.data.id}/restore`, { session: admin.session })).status, 200);
    assert.equal((await call('GET', `/api/games/${g.data.id}`)).status, 200);
    assert.equal((await call('POST', `/api/games/${g.data.id}/report`, { body: { reason: 'nope' } })).status, 422);
  });
  await test('banning signs out, hides games, rejects waiting ships, blocks sign-in; unbanning undoes it', async () => {
    const p = await person('ban-t');
    await connectHackatime(p);
    const g = await publish(p, { title: 'Banned game', hackatimeProject: 'bannedp' });
    ht.user(p.hackatimeId).projects.bannedp = 4 * 3600;
    const s = await call('POST', `/api/games/${g.data.id}/ships`, { session: p.session, body: {} });
    assert.equal(s.status, 201);
    const r = await call('POST', `/api/admin/users/${p.username}/ban`, { session: admin.session, body: { reason: 'spam' } });
    assert.equal(r.status, 200);
    assert.equal((await call('GET', '/api/account', { session: p.session })).data.user, null);
    assert.equal((await call('GET', `/api/games/${g.data.id}`)).status, 404);
    assert.equal(db.prepare('SELECT status FROM ships WHERE id = ?').get(s.data.ship.id).status, 'rejected');
    const cb = await hackclubCallback('ban-t');
    assert.match(cb.headers.get('location'), /^\/signin\?error=/);
    assert.equal((await call('POST', `/api/admin/users/${p.username}/unban`, { token: ADMIN })).status, 200);
    assert.equal((await call('GET', `/api/games/${g.data.id}`)).status, 200);
  });
  await test('admins can’t demote or ban themselves', async () => {
    assert.equal((await call('POST', `/api/admin/users/${admin.username}/role`, { session: admin.session, body: { role: 'user' } })).status, 409);
    assert.equal((await call('POST', `/api/admin/users/${admin.username}/ban`, { session: admin.session, body: {} })).status, 409);
  });
  await test('stats, search and the log', async () => {
    const s = await call('GET', '/api/admin/stats', { session: admin.session });
    assert.equal(s.status, 200);
    assert.ok(s.data.shipsApproved >= 2);
    assert.equal(s.data.hoursApproved, 5);
    const u = await call('GET', `/api/admin/users?q=${ada.username}`, { session: admin.session });
    assert.equal(u.data.users[0].username, ada.username);
    const log = await call('GET', '/api/admin/log', { token: ADMIN });
    const actions = new Set(log.data.log.map((x) => x.action));
    for (const a of ['approve', 'reject', 'role', 'ban', 'unban', 'shop-create', 'order-fulfil', 'order-reject', 'view-address', 'hearts']) assert.ok(actions.has(a), a);
    assert.equal((await call('GET', '/api/admin/stats', { session: rev.session })).status, 403);
    assert.equal((await call('GET', '/api/admin/stats', { token: 'wrong' })).status, 401);
  });

  section('Accounts');
  await test('sessions are listed and can be signed out', async () => {
    const r = await call('GET', '/api/account/sessions', { session: ada.session });
    assert.ok(r.data.sessions.some((s) => s.current));
    assert.ok(r.data.sessions.some((s) => s.kind === 'editor'));
    const editor = r.data.sessions.find((s) => s.kind === 'editor');
    assert.equal((await call('DELETE', `/api/account/sessions/${editor.id}`, { session: ada.session })).status, 200);
  });
  await test('games with approved ships stay; deleting an account needs the username', async () => {
    const t = await editorToken(ada.session);
    assert.equal((await call('DELETE', `/api/games/${game.id}`, { token: t })).status, 409);
    const p = await signUp('gone-t');
    assert.equal((await call('DELETE', '/api/account', { session: p.session, body: { confirm: 'wrong' } })).status, 422);
    assert.equal((await call('DELETE', '/api/account', { session: p.session, body: { confirm: p.username } })).status, 200);
    assert.equal((await call('GET', `/api/users/${p.username}`)).status, 404);
  });

  section('Rate limits');
  await test('publishing is limited per account and hour', async () => {
    const p = await person('busy-t');
    const statuses = [];
    for (let i = 0; i < 7; i++) statuses.push((await publish(p, { title: `G${i}` })).status);
    assert.deepEqual(statuses, [201, 201, 201, 201, 201, 201, 429]);
  });
  await test('signing up is limited per address', async () => {
    const ip = freshIp();
    const statuses = [];
    for (let i = 0; i < 6; i++) {
      const cb = await hackclubCallback(`many-${i}-t`, { ip });
      statuses.push((await call('POST', '/api/auth/signup', { body: { username: uniqueName('m') }, cookies: cb.cookies, site: true, ip })).status);
    }
    assert.deepEqual(statuses, [201, 201, 201, 201, 201, 429]);
  });
}

main().catch((e) => {
  console.error(e);
  stopServer();
  process.exit(1);
});
