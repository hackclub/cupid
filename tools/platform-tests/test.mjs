// Tests Cupid's YSWS site (platform/): pages and headers, signing in with
// Hack Club, the editor's sign-in, publishing .love games, devlogs,
// Hackatime, ships and their review, coins, the shop, the YSWS database
// (Airtable), roles, moderation, rate limits, likes, comments, avatars, the
// gallery's opening, the migrations, requests that race each other, and
// files in both stores (PostgreSQL, and R2 through a stand-in).
//
//   node tools/platform-tests/test.mjs      (after npm install in platform/)
//
// The site runs in this process on port 8788 (PLATFORM_PORT changes it),
// on a fresh in-memory PGlite database for each part, so the checks can
// read the database too. TEST_DATABASE_URL=postgres://… runs it on real
// PostgreSQL instead (each part gets a new database there, dropped at the
// end). Hack Club Auth, Hackatime and Airtable are stand-ins
// (platform/dev/standins.mjs); R2 is ./r2-standin.mjs. SHOW_SERVER_LOG=1
// prints what the site logged when a check fails.

import assert from 'node:assert/strict';
import { createHash, randomBytes } from 'node:crypto';
import { mkdirSync, mkdtempSync, readdirSync, readFileSync, writeFileSync } from 'node:fs';
import { tmpdir } from 'node:os';
import { join as joinPath } from 'node:path';
import { createRequire } from 'node:module';
import { fileURLToPath, pathToFileURL } from 'node:url';
import { fakeAirtable, fakeGitHub, fakeHackatime, fakeHackclub, fakeHcb, fakeNda, fakeSlack } from '../../platform/dev/standins.mjs';
import { coverPng, crc32, png, zip } from '../../platform/dev/fixtures.mjs';
import { loadConfig } from '../../platform/src/config.js';
import { handleWeb, openSite } from '../../platform/src/server.js';
import { db } from '../../platform/src/db.js';
import { signRequest, EMPTY_SHA256 } from '../../platform/src/r2.js';
import { justificationFor, startSyncWorker, stopSyncWorker, syncDue } from '../../platform/src/airtable.js';
import { hackatimeName } from '../../platform/src/hackatime.js';
import { backfillShipScreenshots, suggestedHours } from '../../platform/src/ships.js';
import { airtableString, canonicalUrl, urlClause } from '../../platform/src/duplicates.js';
import { UNIFIED_YSWS_BASE } from '../../platform/src/config.js';
import { purgeHeartbeats, sendOnce } from '../../platform/src/heartbeats.js';
import { runSlackOnce, startSlackWorker, stopSlackWorker } from '../../platform/src/slack.js';
import { runGithubOnce } from '../../platform/src/githubrepos.js';
import { fakeR2 } from './r2-standin.mjs';

const ROOT = fileURLToPath(new URL('../../', import.meta.url));
const PORT = Number(process.env.PLATFORM_PORT || 8788);
const BASE = `http://127.0.0.1:${PORT}`;
const EDITOR = 'http://localhost:8765';
const ADMIN = randomBytes(24).toString('base64url');
const HC = { clientId: 'cupid-test', clientSecret: randomBytes(16).toString('hex') };
const HT = { clientId: 'cupid-ht-test', clientSecret: randomBytes(16).toString('hex') };
const AT = { token: `pat${randomBytes(8).toString('hex')}`, baseId: 'appTEST123' };
const R2 = { accountId: 'testaccount', accessKeyId: `AK${randomBytes(8).toString('hex')}`, secretAccessKey: randomBytes(24).toString('base64url'), bucket: 'cupid-test' };
const sleep = (ms) => new Promise((r) => setTimeout(r, ms));
const sha256 = (bytes) => createHash('sha256').update(bytes).digest('hex');

// What the site logs goes here (it runs in this process); the checks print with say().
const serverLog = [];
let partTwoLog = 0;
const say = (line = '') => process.stdout.write(`${line}\n`);
for (const k of ['log', 'info', 'warn', 'error']) console[k] = (...args) => serverLog.push(args.map((a) => (a instanceof Error ? a.stack : String(a))).join(' '));

// ---------------------------------------------------------------------------
// A tiny test runner

let passed = 0;
let failed = 0;
async function test(name, fn) {
  try {
    await fn();
    passed++;
    say(`  ok  ${name}`);
  } catch (e) {
    failed++;
    say(`  FAIL ${name}\n       ${String(e?.stack || e).split('\n').slice(0, 6).join('\n       ')}`);
  }
}
const section = (title) => say(`\n${title}`);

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
  // A ship goes up as a form with its screenshot (src/ships.js): tests give
  // just the JSON, and the screenshot is added (shipScreenshot: null for none).
  if (method === 'POST' && /\/ships$/.test(path) && body && !(body instanceof FormData) && typeof body === 'object') {
    const { shipScreenshot = coverPng(3), ...data } = body;
    body = new FormData();
    body.append('data', JSON.stringify(data));
    if (shipScreenshot) body.append('screenshot', new Blob([shipScreenshot], { type: 'image/png' }), 'screenshot.png');
  }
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
// The site and the stand-ins

let site = null;
let siteConfig = null;
// The gallery's state on the newest site, before startSite opened it.
let newSiteGallery = null;
let dropDatabase = async () => {};
const hc = fakeHackclub(HC);
const ht = fakeHackatime(HT);
const at = fakeAirtable(AT);
/** A ship's record in the Airtable stand-in (its id is kept on the ship's queue job), or null. */
const recordOfShip = async (shipId) => {
  const q = await db.get('SELECT record_id FROM sync_queue WHERE ship_id = $1', shipId);
  return q?.record_id ? at.records.get(q.record_id) ?? null : null;
};
// The unified YSWS database, which the site only reads (duplicates).
const UN = { token: `pat${randomBytes(8).toString('hex')}`, baseId: UNIFIED_YSWS_BASE, table: 'tblzWWGUYHVH7Zyqf' };
const un = fakeAirtable({ ...UN, fields: new Set(['YSWS–Name', 'Code URL', 'Playable URL', 'Approved At', 'Email']) });
const r2 = fakeR2(R2);
const gh = fakeGitHub();
const sl = fakeSlack({ token: 'xoxb-test' });
const nda = fakeNda();
const HCB = { clientId: 'cupid-hcb-test', clientSecret: randomBytes(16).toString('hex'), org: 'cupid-test' };
const hcbFake = fakeHcb(HCB);

/** Cupid's Slack bot, against the stand-in (the tests before this made the messages). */
async function githubTests() {
  section('GitHub repositories');
  const p = await person(undefined, { github: false });
  const pushed = (name, check) => eventually(async () => {
    await runGithubOnce(siteConfig);
    const files = gh.files(name);
    return files && check(files) ? files : null;
  }, `a push to ${name}`);

  await test('publishing requires GitHub to be connected first', async () => {
    const blocked = await publish(p, { title: 'Blocked' });
    assert.equal(blocked.status, 409, JSON.stringify(blocked.data));
    assert.equal(blocked.data.code, 'github-not-connected');
  });

  await test('connecting GitHub asks for public_repo and keeps the account', async () => {
    const ip = freshIp();
    const start = await call('GET', '/auth/github?next=/account', { session: p.session, ip });
    assert.equal(start.status, 302);
    const to = new URL(start.headers.get('location'));
    assert.equal(to.searchParams.get('scope'), 'public_repo');
    assert.equal(to.searchParams.get('redirect_uri'), `${BASE}/auth/github/callback`);
    const bad = await call('GET', `/auth/github/callback?code=good-code&state=wrong`, { session: p.session, cookies: start.cookies, ip, site: false });
    assert.match(bad.headers.get('location'), /error=/);
    const cb = await call('GET', `/auth/github/callback?code=good-code&state=${to.searchParams.get('state')}`, { session: p.session, cookies: start.cookies, ip, site: false });
    assert.equal(cb.status, 302);
    assert.match(cb.headers.get('location'), /connected=github/);
    assert.equal((await call('GET', '/api/account', { session: p.session })).data.user.github, 'ada-gh');
  });

  let game;
  await test('a published game gets its own repository, with a README and its files', async () => {
    const png = Buffer.from([0x89, 0x50, 0x4e, 0x47, 0, 1, 2, 3, 250, 251]);
    const r = await publish(p, { title: 'Star Hopper' }, love({ 'sprites/hero.png': png }));
    assert.equal(r.status, 201, JSON.stringify(r.data));
    game = r.data.id;
    const files = await pushed('cupid-star-hopper', (f) => f['main.lua']);
    assert.deepEqual(Object.keys(files).sort(), ['README.md', 'conf.lua', 'main.lua', 'sprites/hero.png']);
    assert.match(files['README.md'], /# Star Hopper/);
    assert.match(files['README.md'], new RegExp(`${BASE}/play/${game}`));
    assert.equal(files['sprites/hero.png'], png.toString('latin1'));
    const g = (await call('GET', `/api/games/${game}`)).data.game;
    // The README has the game's description, and its cover links to its page.
    assert.match(files['README.md'], /\n\nJump around\.\n\n/);
    assert.match(files['README.md'], new RegExp(`\\[!\\[Star Hopper\\]\\(${BASE}/api/games/${game}/thumbnail\\.png\\?v=[0-9a-f]{12}\\)\\]\\(${BASE}/play/${game}\\)`));
    assert.equal(g.githubUrl, 'https://github.com/ada-gh/cupid-star-hopper');
    const mine = (await call('GET', '/api/account/games', { session: p.session })).data.games.find((x) => x.id === game);
    assert.deepEqual(mine.repo, { url: 'https://github.com/ada-gh/cupid-star-hopper', upToDate: true, error: null });
  });

  await test('each publish is a commit with only the changed files uploaded; removed files go; no change, no commit', async () => {
    const repo = [...gh.git.values()].find((x) => x.full.endsWith('/cupid-star-hopper'));
    const uploads = repo.uploads;
    const png = Buffer.from([0x89, 0x50, 0x4e, 0x47, 0, 1, 2, 3, 250, 251]);
    const game2 = zip({ 'main.lua': 'print("v2")\n', 'sprites/hero.png': png });
    let r = await call('PUT', `/api/games/${game}`, { token: p.token, body: form({ title: 'Star Hopper', description: 'Jump around.' }, game2, null) });
    assert.equal(r.status, 200, JSON.stringify(r.data));
    const files = await pushed('cupid-star-hopper', (f) => f['main.lua'] === 'print("v2")\n');
    assert.ok(!('conf.lua' in files));
    assert.equal(repo.uploads, uploads, 'the unchanged picture was uploaded again');
    assert.equal(repo.commits.length, 2);
    assert.match(repo.commits[1].message, /^Version 2 from Cupid$/);
    r = await call('PUT', `/api/games/${game}`, { token: p.token, body: form({ title: 'Star Hopper', description: 'Jump around.' }, game2, null) });
    assert.equal(r.status, 200);
    await eventually(async () => { await runGithubOnce(siteConfig); return (await db.get('SELECT github_pushed_version FROM games WHERE id = $1', game)).github_pushed_version === 3; }, 'version 3');
    assert.equal(repo.commits.length, 2);
  });

  await test('a taken name gets a suffix; GitHub errors are kept and tried again', async () => {
    gh.failNext = 500;
    const r = await publish(p, { title: 'Star Hopper' });
    assert.equal(r.status, 201);
    await eventually(async () => { await runGithubOnce(siteConfig); return (await db.get('SELECT github_error FROM games WHERE id = $1', r.data.id)).github_error; }, 'an error');
    const mine = (await call('GET', '/api/account/games', { session: p.session })).data.games.find((x) => x.id === r.data.id);
    assert.equal(mine.repo.error, 'Server Error');
    assert.equal((await call('POST', `/api/games/${r.data.id}/github`, { session: p.session })).status, 200);
    const name = `cupid-star-hopper-${r.data.id.slice(0, 6).toLowerCase()}`;
    await pushed(name, (f) => f['main.lua']);
  });

  await test('disconnecting revokes the token and keeps the repositories', async () => {
    gh.revoked.length = 0;
    const r = await call('DELETE', '/api/account/github', { session: p.session });
    assert.equal(r.status, 200);
    assert.deepEqual(gh.revoked, [gh.token]);
    assert.equal((await call('GET', '/api/account', { session: p.session })).data.user.github, null);
    assert.ok(gh.files('cupid-star-hopper'));
  });
}

async function slackTests() {
  section('Slack');
  await test('the bot welcomes people into the channel, tells reviewers and admins, and DMs decisions', async () => {
    // The background worker pauses for these tests: while it runs, runSlackOnce does nothing.
    stopSlackWorker();
    await eventually(async () => {
      await runSlackOnce(siteConfig);
      return (await db.get("SELECT COUNT(*)::int AS n FROM slack_queue WHERE status = 'waiting' AND next_at <= $1", Date.now())).n === 0;
    }, 'the Slack queue to empty');
    const calls = sl.calls;
    const posts = (channel) => calls.filter((c) => c.method === 'chat.postMessage' && c.channel === channel).map((c) => c.text);
    assert.ok(calls.some((c) => c.method === 'conversations.invite' && c.channel === 'C0CUPID01' && c.users === 'U0ADA'), 'no invite');
    assert.ok(posts('U0ADA').some((t) => t.includes('Cupid’s bot') && t.includes('<#C0CUPID01>') && t.includes(`${BASE}/editor/`)), 'no welcome');
    assert.ok(posts('C0REVIEW1').some((t) => t.includes('waiting for review') && t.includes(`${BASE}/review`)), 'no post for reviewers');
    assert.ok(posts('C0ADMIN01').some((t) => t.startsWith('New order:')), 'no post for admins');
    const dms = calls.filter((c) => c.method === 'chat.postMessage' && c.channel.startsWith('U')).map((c) => c.text);
    assert.ok(dms.some((t) => /^A reviewer approved “.+”! You got \d+ coins\./.test(t)), 'no DM for an approved ship');
    assert.ok(dms.some((t) => t.includes('couldn’t be sent')), 'no DM for a rejected order');
    assert.ok(calls.every((c) => c.method !== 'chat.postMessage' || c.unfurl_links === false));
    assert.equal((await db.get("SELECT COUNT(*)::int AS n FROM slack_queue WHERE status <> 'done'")).n, 0);
  });
  await test('Slack being busy or down waits and tries again; other errors are final', async () => {
    const queue = async (text) => (await db.get(`INSERT INTO slack_queue (method, body, next_at, created_at, updated_at) VALUES ('chat.postMessage', $1, $2, $2, $2) RETURNING id`,
      JSON.stringify({ channel: 'C0CUPID01', text }), Date.now())).id;
    let id = await queue('Busy');
    sl.failNext = 429;
    await runSlackOnce(siteConfig);
    let row = await db.get('SELECT * FROM slack_queue WHERE id = $1', id);
    assert.equal(row.status, 'waiting');
    assert.equal(row.last_error, 'ratelimited');
    assert.ok(row.next_at > Date.now());
    await db.run('UPDATE slack_queue SET next_at = 0 WHERE id = $1', id);
    await runSlackOnce(siteConfig);
    assert.equal((await db.get('SELECT status FROM slack_queue WHERE id = $1', id)).status, 'done');
    id = await queue('Nowhere');
    sl.failNext = 'channel_not_found';
    await runSlackOnce(siteConfig);
    row = await db.get('SELECT * FROM slack_queue WHERE id = $1', id);
    assert.equal(row.status, 'failed');
    assert.equal(row.last_error, 'channel_not_found');
    startSlackWorker(siteConfig);
  });
  await test('names and feedback are escaped for Slack', async () => {
    const { esc, quote } = await import('../../platform/src/slack.js');
    assert.equal(esc('<@U123> & <!channel>'), '&lt;@U123&gt; &amp; &lt;!channel&gt;');
    assert.equal(quote('one\ntwo'), '> one\n> two');
  });
}

/** A new, empty database: PGlite in memory, or a new database on TEST_DATABASE_URL's server. */
async function freshDatabase() {
  const url = process.env.TEST_DATABASE_URL;
  if (!url) return { url: 'pglite:memory', drop: async () => {} };
  const { default: pg } = await import(createRequire(`${ROOT}platform/package.json`).resolve('pg'));
  const name = `cupid_test_${randomBytes(6).toString('hex')}`;
  const admin = async (sql) => {
    const c = new pg.Client({ connectionString: url });
    await c.connect();
    try {
      await c.query(sql);
    } finally {
      await c.end();
    }
  };
  await admin(`CREATE DATABASE ${name}`);
  const u = new URL(url);
  u.pathname = `/${name}`;
  return { url: u.toString(), drop: () => admin(`DROP DATABASE IF EXISTS ${name} WITH (FORCE)`) };
}

/** Starts the site on a fresh database; extra: more settings (R2's). */
async function startSite(extra = {}) {
  const database = await freshDatabase();
  dropDatabase = database.drop;
  siteConfig = loadConfig({
    PORT: String(PORT), HOST: '127.0.0.1', PUBLIC_URL: BASE, DATABASE_URL: database.url,
    TRUST_PROXY: '1', ADMIN_TOKEN: ADMIN, ADMIN_SLACK_IDS: 'U0BOSS',
    HACKCLUB_CLIENT_ID: HC.clientId, HACKCLUB_CLIENT_SECRET: HC.clientSecret, HACKCLUB_AUTH_URL: hc.url,
    HACKATIME_CLIENT_ID: HT.clientId, HACKATIME_CLIENT_SECRET: HT.clientSecret, HACKATIME_URL: ht.url,
    HACKATIME_SEND: 'off',
    AIRTABLE_TOKEN: AT.token, AIRTABLE_BASE_ID: AT.baseId, AIRTABLE_URL: at.url, AIRTABLE_RETRY_BASE_MS: '100',
    AIRTABLE_UNIFIED_TOKEN: UN.token, AIRTABLE_UNIFIED_URL: un.url,
    GITHUB_API_URL: gh.url, GITHUB_CLIENT_ID: 'gh-client', GITHUB_CLIENT_SECRET: 'gh-secret', GITHUB_OAUTH_URL: gh.url,
    HCB_CLIENT_ID: HCB.clientId, HCB_CLIENT_SECRET: HCB.clientSecret, HCB_ORG: HCB.org, HCB_URL: hcbFake.url,
    SLACK_BOT_TOKEN: 'xoxb-test', SLACK_API_URL: sl.url, SLACK_SPACING_MS: '0', NDA_API_BASE: nda.url,
    SLACK_CHANNEL: 'C0CUPID01', SLACK_REVIEW_CHANNEL: 'https://hackclub.slack.com/archives/C0REVIEW1', SLACK_ADMIN_CHANNEL: 'C0ADMIN01',
    PUBLISH_LIMIT_PER_HOUR: '6', SHIP_MIN_HOURS: '1', COINS_PER_HOUR: '10', MAX_MULTIPLIER: '1.5',
    ...extra,
  });
  site = await openSite(siteConfig);
  await new Promise((resolve, reject) => {
    site.server.once('error', reject);
    site.server.listen(PORT, '127.0.0.1', resolve);
  });
  // A new site's gallery is closed ('The gallery' checks that). The other
  // checks need it open, so it's opened here, as an admin would.
  newSiteGallery = (await call('GET', '/api/config')).data.gallery;
  const opened = await call('POST', '/api/admin/gallery', { token: ADMIN, body: { open: true } });
  assert.equal(opened.status, 200, JSON.stringify(opened.data));
}

async function stopSite() {
  const s = site;
  site = null;
  if (s) await s.close();
  await dropDatabase().catch((e) => say(`(couldn't drop the test database: ${e.message})`));
  dropDatabase = async () => {};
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

async function person(who, opts = {}) {
  const p = await signUp(who, opts);
  p.token = await editorToken(p.session);
  if (opts.github !== false) await connectGithub(p);
  return p;
}

/** Connects GitHub for a person, as GitHub user `login`. */
async function connectGithub(p, login = p.username) {
  const ip = freshIp();
  const start = await call('GET', '/auth/github?next=/account', { session: p.session, ip });
  assert.equal(start.status, 302);
  const authUrl = new URL(start.headers.get('location'));
  authUrl.searchParams.set('who', login);
  const auth = await fetch(authUrl, { redirect: 'manual' });
  const back = new URL(auth.headers.get('location'));
  const cb = await call('GET', `${back.pathname}${back.search}`, { session: p.session, cookies: start.cookies, ip, site: false });
  assert.equal(cb.status, 302);
  assert.match(cb.headers.get('location'), /connected=github/);
  p.githubLogin = login;
  return login;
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

// Every upload is a devlog too: meta.devlog (a default unless given; null for
// none) and its screenshot (shot; null for none).
function form(meta, game = love(), thumbnail = coverPng(1), shot = coverPng(2)) {
  const f = new FormData();
  const m = typeof meta === 'string' ? meta : JSON.stringify(meta.devlog === null ? meta : { devlog: 'Worked on the game.', ...meta });
  f.append('meta', m);
  if (game) f.append('game', new Blob([game]), 'game.love');
  if (thumbnail) f.append('thumbnail', new Blob([thumbnail], { type: 'image/png' }), 'thumbnail.png');
  if (shot) f.append('devlogImage', new Blob([shot], { type: 'image/png' }), 'devlog.png');
  return f;
}

async function publish(p, meta = {}, game, thumbnail) {
  return call('POST', '/api/games', { token: p.token, body: form({ title: 'A game', description: 'Jump around.', ...meta }, game, thumbnail) });
}

// What a reviewer writes about a game for the YSWS record (required to approve).
const FEATURES = 'Save files, a level editor and gamepad support.';
// The reviewer's justification notes, as Ari asks for them: an approval needs 100 characters.
const AUDIT = 'Played it through twice, read every devlog and the commits: the levels, the editor and the saves fit the hours.';

/**
 * A reviewer's decision waits for an admin (src/reviews.js): the admin
 * sends it out (approve or reject, with the body as they leave it) and
 * grades the review.
 */
async function sendOut(shipId, action, body = {}, grade = 'accepted', who = { token: ADMIN }) {
  const r = await call('POST', `/api/review/ships/${shipId}/${action}`, { ...who, body: { ...body, check: { grade } } });
  assert.equal(r.status, 200, JSON.stringify(r.data));
  return r;
}

/** A devlog on a game from the site's endpoint (uploads post their own). */
async function postLog(p, gameId, body = 'More work on it.') {
  const d = new FormData();
  d.append('body', body);
  d.append('image', new Blob([coverPng(3)], { type: 'image/png' }), 'shot.png');
  return call('POST', `/api/games/${gameId}/devlogs`, { token: p.token, body: d });
}

/** Lists a game as an admin would (shipping lists it by itself). */
const listGame = (id) => call('POST', `/api/admin/games/${id}/listed`, { token: ADMIN, body: { listed: true } });

/** Sets a synced GitHub repository URL on a game in the DB (for ship/review tests). */
async function giveRepo(p, gameId, url = `https://github.com/${p.username}/game-${gameId}`) {
  await db.run('UPDATE games SET github_url = $1, github_pushed_version = version WHERE id = $2', url, gameId);
  return url;
}

// ---------------------------------------------------------------------------
// HCB card grants (src/hcb.js, src/shop.js)

/** Connects HCB as admin p, through the stand-in. */
async function connectHcb(p) {
  const ip = freshIp();
  const start = await call('GET', '/auth/hcb?next=%2Fadmin%23shop', { session: p.session, ip });
  assert.equal(start.status, 302, start.text());
  const auth = await fetch(start.headers.get('location'), { redirect: 'manual' });
  const back = new URL(auth.headers.get('location'));
  const cb = await call('GET', `${back.pathname}${back.search}`, { session: p.session, cookies: start.cookies, ip, site: false });
  assert.equal(cb.status, 302);
  return cb.headers.get('location');
}

async function referralTests() {
  section('Referral links');

  /** Signs someone up, carrying the referral cookie (if any) the way a browser would. */
  async function signUpWith(ref) {
    const who = uniqueName('ref');
    const ip = freshIp();
    const cb = await hackclubCallback(who, { ip });
    const cookies = { ...cb.cookies, ...(ref ? { cupid_ref: ref } : {}) };
    const r = await call('POST', '/api/auth/signup', { body: { username: uniqueName() }, cookies, site: true, ip });
    assert.equal(r.status, 201, JSON.stringify(r.data));
    const row = await db.get('SELECT id, signup_ref FROM users WHERE username = $1', r.data.user.username);
    return { ...row, cookies: r.cookies };
  }
  const visit = (code, ip = freshIp()) => call('POST', '/api/ref', { body: { code }, site: true, ip });
  const stats = async (q = '') => {
    const r = await call('GET', `/api/admin/analytics/referrals${q}`, { token: ADMIN });
    assert.equal(r.status, 200, JSON.stringify(r.data));
    return r.data;
  };

  await test('the links people already used are there from the start', async () => {
    const codes = (await stats()).links.map((l) => l.code);
    assert.ok(codes.includes('ysws-announcements') && codes.includes('programs-page'), codes.join());
  });

  await test('only admins make links, with a clean code that is not taken', async () => {
    const someone = await signUp(uniqueName('ref-no'));
    assert.equal((await call('POST', '/api/admin/referral-links', { session: someone.session, body: { code: 'nope', label: 'x' } })).status, 403);
    for (const code of ['', 'Has Spaces', '-dash-first', 'x'.repeat(49), 'émoji']) {
      const r = await call('POST', '/api/admin/referral-links', { token: ADMIN, body: { code, label: 'Somewhere' } });
      assert.equal(r.status, 422, code);
      assert.equal(r.data.field, 'code');
    }
    assert.equal((await call('POST', '/api/admin/referral-links', { token: ADMIN, body: { code: 'newsletter', label: '' } })).data.field, 'label');
    const made = await call('POST', '/api/admin/referral-links', { token: ADMIN, body: { code: 'NewsLetter', label: 'The  newsletter' } });
    assert.equal(made.status, 201, JSON.stringify(made.data));
    assert.equal(made.data.link.code, 'newsletter');
    assert.equal(made.data.link.label, 'The newsletter');
    assert.match(made.data.link.url, /\/\?ref=newsletter$/);
    assert.equal((await call('POST', '/api/admin/referral-links', { token: ADMIN, body: { code: 'newsletter', label: 'Again' } })).status, 409);
  });

  await test('opening a link counts a visit once a day per person, and keeps the code', async () => {
    const ip = freshIp();
    const r = await visit('newsletter', ip);
    assert.equal(r.status, 200, JSON.stringify(r.data));
    assert.equal(r.data.counted, true);
    assert.equal(r.cookies.cupid_ref, 'newsletter');
    assert.equal((await visit('newsletter', ip)).status, 200);
    await visit('newsletter');
    const row = (await stats()).links.find((l) => l.code === 'newsletter');
    assert.equal(row.visits, 2);
    assert.equal(row.visitors, 2);
  });

  await test('a code that isn’t a link counts nothing', async () => {
    for (const code of ['made-up', '../etc', 42, null]) {
      const r = await visit(code);
      assert.equal(r.status, 200);
      assert.equal(r.data.counted, false);
      assert.equal(r.cookies.cupid_ref, undefined);
    }
    assert.equal((await db.get("SELECT COUNT(*)::int AS n FROM referral_visits WHERE code = 'made-up'")).n, 0);
  });

  await test('a new account keeps the link it came with, and forgets the cookie', async () => {
    const a = await signUpWith('newsletter');
    assert.equal(a.signup_ref, 'newsletter');
    assert.equal(a.cookies.cupid_ref, '');
    assert.equal((await signUpWith('made-up')).signup_ref, null);
    assert.equal((await signUpWith(null)).signup_ref, null);
    const d = await stats();
    const row = d.links.find((l) => l.code === 'newsletter');
    assert.equal(row.signups, 1);
    assert.equal(row.allTime.signups, 1);
    assert.ok(d.noLink.signups >= 2);
    assert.equal(d.totals.linkSignups, d.links.reduce((n, l) => n + l.signups, 0));
  });

  await test('accounts from before links are split by the estimate, shown apart', async () => {
    const was = (await db.get("SELECT value FROM settings WHERE name = 'referrals_since'")).value;
    try {
      await db.run("UPDATE settings SET value = $1 WHERE name = 'referrals_since'", String(Date.now() + 60_000));
      const before = (await db.get("SELECT COUNT(*)::int AS n FROM users WHERE status = 'active' AND signup_ref IS NULL")).n;
      const d = await stats();
      assert.equal(d.before.allTime.signups, before);
      assert.equal(d.noLink.allTime.signups, 0);
      const est = Object.fromEntries(d.before.estimate.map((e) => [e.code ?? 'none', e]));
      assert.equal(est['ysws-announcements'].share, 0.8);
      assert.equal(est['ysws-announcements'].signups, Math.round(before * 0.8));
      assert.equal(est['programs-page'].signups, Math.round(before * 0.1));
      assert.equal(est.none.signups, Math.round(before * 0.1));
      assert.equal(d.links.find((l) => l.code === 'newsletter').allTime.signups, 1, 'a known link stays counted');
    } finally {
      await db.run("UPDATE settings SET value = $1 WHERE name = 'referrals_since'", was);
    }
  });

  await test('only a link nobody used, and the estimate doesn’t use, can be removed', async () => {
    assert.equal((await call('DELETE', '/api/admin/referral-links/newsletter', { token: ADMIN })).status, 409);
    assert.equal((await call('DELETE', '/api/admin/referral-links/programs-page', { token: ADMIN })).status, 409, 'the estimate uses it');
    assert.equal((await stats()).links[0].code, 'ysws-announcements');
    await call('POST', '/api/admin/referral-links', { token: ADMIN, body: { code: 'typo-link', label: 'Oops' } });
    assert.equal((await call('DELETE', '/api/admin/referral-links/typo-link', { token: ADMIN })).status, 200);
    assert.equal((await call('DELETE', '/api/admin/referral-links/typo-link', { token: ADMIN })).status, 404);
  });
}

async function hcbTests() {
  section('Grants through HCB');
  const boss = await person(uniqueName('hcb-adm'), { github: false });
  assert.equal((await call('POST', `/api/admin/users/${boss.username}/role`, { token: ADMIN, body: { role: 'admin' } })).status, 200);
  const item = async (body = {}) => {
    const r = await call('POST', '/api/admin/shop/items', { token: ADMIN, body: { name: uniqueName('Hardware grant'), price: 5, grant: '10', ...body } });
    assert.equal(r.status, 201, JSON.stringify(r.data));
    return r.data.item;
  };
  const buyer = async (coins = 100) => {
    const p = await signUp(uniqueName('hcb'));
    p.id = (await db.get('SELECT id FROM users WHERE username = $1', p.username)).id;
    await call('POST', `/api/admin/users/${p.username}/coins`, { token: ADMIN, body: { delta: coins, note: 'Testing' } });
    return p;
  };
  const order = async (p, it) => {
    const r = await call('POST', `/api/shop/items/${it.id}/order`, { session: p.session });
    assert.equal(r.status, 201, JSON.stringify(r.data));
    return r.data.order;
  };
  const send = (o, note = '') => call('POST', `/api/admin/orders/${o.id}/fulfil`, { session: boss.session, body: { note } });
  const statusOf = async (o) => db.get('SELECT status, grant_state, card_grant_id FROM orders WHERE id = $1', o.id);

  await test('an item can be a grant, with locks; bad amounts are refused', async () => {
    let r = await call('POST', '/api/admin/shop/items', { token: ADMIN, body: { name: 'Bad grant', price: 5, grant: '-3' } });
    assert.equal(r.status, 422);
    assert.equal(r.data.field, 'grant');
    const it = await item({ grant: '12.50', hcbMerchantLock: ' 123, 456 ', hcbCategoryLock: 'electronics_stores', hcbOneTimeUse: true });
    assert.equal(it.grantCents, 1250);
    const shop = await call('GET', '/api/admin/shop', { token: ADMIN });
    const mine = shop.data.items.find((x) => x.id === it.id);
    assert.equal(mine.hcbMerchantLock, '123, 456');
    assert.equal(mine.hcbOneTimeUse, true);
    assert.equal(shop.data.hcb.on, true);
    // People don't see the locks.
    const pub = (await call('GET', '/api/shop')).data.items.find((x) => x.id === it.id);
    assert.equal(pub.hcbMerchantLock, undefined);
  });

  await test('merchant locks can hold a long list of shops, up to 4000 characters', async () => {
    const ids = Array.from({ length: 200 }, (_, i) => String(100000000000000 + i)).join(',');
    const it = await item({ grant: '10', hcbMerchantLock: ids });
    assert.equal((await db.get('SELECT hcb_merchant_lock FROM shop_items WHERE id = $1', it.id)).hcb_merchant_lock, ids);
    const r = await call('POST', '/api/admin/shop/items', { token: ADMIN, body: { name: 'Too many shops', price: 5, grant: '10', hcbMerchantLock: 'x'.repeat(4001) } });
    assert.equal(r.status, 422);
    assert.equal(r.data.field, 'hcbMerchantLock');
  });

  await test('grant orders wait until an admin connects HCB, and stay out of the CSV for Theseus', async () => {
    const it = await item({ sku: 'CUPID-GRANT-CSV' });
    const p = await buyer();
    const o = await order(p, it);
    assert.equal(o.grantCents, 1000);
    const r = await send(o);
    assert.equal(r.status, 409);
    assert.equal(r.data.code, 'hcb-off');
    assert.equal((await statusOf(o)).status, 'pending');
    const csv = await call('GET', '/api/admin/orders.csv', { token: ADMIN });
    assert.ok(!csv.text().includes('CUPID-GRANT-CSV'));
    const view = await call('GET', `/api/admin/orders/${o.id}`, { token: ADMIN });
    assert.equal(view.data.order.grant.hcb.connected, false);
    assert.equal(view.data.order.grant.cents, 1000);
  });

  await test('only a signed-in admin connects HCB, with an account that manages the organization', async () => {
    const someone = await signUp(uniqueName('hcb-no'));
    assert.equal((await call('GET', '/auth/hcb', { session: someone.session })).status, 403);
    hcbFake.org = 'someone-else';
    assert.match(await connectHcb(boss), /error=/);
    hcbFake.org = HCB.org;
    assert.match(await connectHcb(boss), /^\/admin\?connected=hcb#shop$/);
    const s = (await call('GET', '/api/admin/hcb', { token: ADMIN })).data.hcb;
    assert.equal(s.connected, true);
    assert.equal(s.connectedBy, boss.username);
    const row = await db.get('SELECT access_token, refresh_token FROM hcb_connection');
    assert.ok(!String(row.access_token).startsWith('hcb_access_'), 'the token is sealed');
  });

  await test('sending a grant order makes a card grant on HCB, with the item’s locks, and tells them', async () => {
    const it = await item({ grant: '25', hcbMerchantLock: '111,222', hcbKeywordLock: 'adafruit', hcbOneTimeUse: true });
    const p = await buyer();
    const o = await order(p, it);
    const before = hcbFake.grants.size;
    const r = await send(o, 'Have fun');
    assert.equal(r.status, 200, JSON.stringify(r.data));
    assert.equal(r.data.order.status, 'fulfilled');
    assert.equal(r.data.grant.cents, 2500);
    assert.equal(r.data.grant.toppedUp, false);
    assert.equal(hcbFake.grants.size, before + 1);
    const g = hcbFake.grants.get(r.data.grant.hcbId);
    assert.equal(g.amount_cents, 2500);
    assert.equal(g.merchant_lock, '111,222');
    assert.equal(g.keyword_lock, 'adafruit');
    assert.equal(g.category_lock, undefined);
    assert.equal(g.one_time_use, true);
    assert.equal(g.purpose, it.name.slice(0, 30));
    assert.match(g.email, /@/);
    const n = (await call('GET', '/api/account/notifications', { session: p.session })).data.notifications[0];
    assert.equal(n.type, 'order-sent');
    assert.equal(n.grant, true);
    const dm = await db.get("SELECT count(*)::int AS n FROM slack_queue WHERE body LIKE '%grant was sent!%'");
    assert.ok(dm.n >= 1, 'no DM about the grant');
    assert.equal((await send(o)).status, 409);
  });

  await test('each order is its own payment; later orders of an item top up its card, other items get their own', async () => {
    const it = await item({ grant: '10' });
    const other = await item({ grant: '10' });
    const p = await buyer();
    const a = await order(p, it);
    const b = await order(p, it);
    const c = await order(p, other);
    const view = await call('GET', `/api/admin/orders/${b.id}`, { token: ADMIN });
    assert.equal(view.data.order.grant.cents, 1000);
    const notes = (await call('GET', '/api/account/notifications', { session: p.session })).data.notifications.length;
    let r = await send(a);
    assert.equal(r.status, 200, JSON.stringify(r.data));
    assert.equal(r.data.grant.cents, 1000);
    assert.equal(r.data.grant.toppedUp, false);
    const id = r.data.grant.hcbId;
    assert.equal(hcbFake.grants.get(id).amount_cents, 1000);
    assert.equal((await statusOf(b)).status, 'pending', 'the other order waits for its own send');
    r = await send(b);
    assert.equal(r.status, 200, JSON.stringify(r.data));
    assert.equal(r.data.grant.toppedUp, true);
    assert.equal(r.data.grant.hcbId, id);
    assert.equal(hcbFake.grants.get(id).amount_cents, 2000);
    assert.equal(hcbFake.calls.filter((x) => x.path === `card_grants/${id}/topup`).length, 1);
    const after = (await call('GET', '/api/account/notifications', { session: p.session })).data.notifications;
    assert.equal(after.length, notes + 2, 'a notification for each order');
    // Another item gets its own card.
    r = await send(c);
    assert.equal(r.status, 200, JSON.stringify(r.data));
    assert.notEqual(r.data.grant.hcbId, id);
    assert.equal(r.data.grant.toppedUp, false);
    // Once they (or HCB) close a card, the next order makes a new one.
    hcbFake.grants.get(id).status = 'canceled';
    r = await send(await order(p, it));
    assert.equal(r.status, 200, JSON.stringify(r.data));
    assert.notEqual(r.data.grant.hcbId, id);
    assert.equal(r.data.grant.toppedUp, false);
    const cards = await db.all('SELECT closed FROM card_grants WHERE user_id = $1 AND item_id = $2', p.id, it.id);
    assert.deepEqual(cards.map((x) => x.closed).sort(), [false, true]);
  });

  await test('an item can ask HCB to check each purchase first, with instructions', async () => {
    const it = await item({ grant: '100', hcbPreauth: true, hcbPreauthInstructions: 'A laptop for yourself, new or refurbished.', hcbOneTimeUse: true });
    assert.equal(it.hcbPreauth, true);
    const p = await buyer(300);
    const o = await order(p, it);
    assert.equal((await call('GET', `/api/admin/orders/${o.id}`, { token: ADMIN })).data.order.grant.preauth, true);
    const r = await send(o);
    assert.equal(r.status, 200, JSON.stringify(r.data));
    const g = hcbFake.grants.get(r.data.grant.hcbId);
    assert.equal(g.pre_authorization_required, true);
    assert.equal(g.instructions, 'A laptop for yourself, new or refurbished.');
    assert.equal(g.one_time_use, true);
    // New instructions reach the open card; a plain grant item sends none.
    await call('PATCH', `/api/admin/shop/items/${it.id}`, { token: ADMIN, body: { hcbPreauthInstructions: 'A laptop, and only a laptop.' } });
    await eventually(() => g.instructions === 'A laptop, and only a laptop.', 'the instructions reached HCB');
    const plain = await send(await order(p, await item()));
    assert.equal(hcbFake.grants.get(plain.data.grant.hcbId).pre_authorization_required, undefined);
  });

  await test('when HCB refuses, nothing is sent and the order waits again', async () => {
    const p = await buyer();
    const o = await order(p, await item());
    hcbFake.failNext = 'refuse';
    const r = await send(o);
    assert.equal(r.status, 502);
    assert.equal(r.data.code, 'hcb-refused');
    assert.match(r.data.error, /Insufficient balance/);
    assert.deepEqual(await statusOf(o), { status: 'pending', grant_state: null, card_grant_id: null });
    assert.equal(await db.get('SELECT count(*)::int AS n FROM card_grants WHERE user_id = $1', p.id).then((x) => x.n), 0);
    assert.equal((await send(o)).status, 200, 'it can be sent again');
  });

  await test('when HCB never answers, the order waits for an admin to check, and no second grant is made', async () => {
    const it = await item();
    const p = await buyer();
    const o = await order(p, it);
    hcbFake.failNext = 'lost';
    let r = await send(o);
    assert.equal(r.status, 502);
    assert.equal(r.data.code, 'grant-unknown');
    assert.equal((await statusOf(o)).grant_state, 'unknown');
    const made = [...hcbFake.grants.values()].at(-1);
    // Sending or rejecting it again is refused, and so is a new order's grant.
    assert.equal((await send(o)).data.code, 'grant-unknown');
    assert.equal((await call('POST', `/api/admin/orders/${o.id}/reject`, { token: ADMIN, body: { note: 'x' } })).status, 409);
    const o2 = await order(p, it);
    r = await send(o2);
    assert.equal(r.status, 409);
    assert.equal(r.data.code, 'grant-unknown');
    assert.equal((await statusOf(o2)).grant_state, null);
    // An admin finds it on HCB: it went.
    r = await call('POST', `/api/admin/orders/${o.id}/grant`, { session: boss.session, body: { went: true, hcbId: made.id } });
    assert.equal(r.status, 200, JSON.stringify(r.data));
    assert.equal(r.data.order.status, 'fulfilled');
    const card = await db.get('SELECT * FROM card_grants WHERE user_id = $1 AND item_id = $2', p.id, it.id);
    assert.equal(card.hcb_id, made.id);
    assert.equal(card.closed, false);
    // So the next one tops it up.
    r = await send(o2);
    assert.equal(r.status, 200, JSON.stringify(r.data));
    assert.equal(r.data.grant.toppedUp, true);
    assert.equal(hcbFake.grants.get(made.id).amount_cents, 2000);
  });

  await test('after no answer, an admin can say it didn’t go, and it can be sent again', async () => {
    const it = await item();
    const p = await buyer();
    const o = await order(p, it);
    hcbFake.failNext = 'drop';
    assert.equal((await send(o)).data.code, 'grant-unknown');
    assert.equal((await call('POST', `/api/admin/orders/${o.id}/grant`, { session: (await signUp(uniqueName('hcb-no2'))).session, body: { went: false } })).status, 403);
    let r = await call('POST', `/api/admin/orders/${o.id}/grant`, { session: boss.session, body: { went: false } });
    assert.equal(r.status, 200, JSON.stringify(r.data));
    assert.deepEqual(await statusOf(o), { status: 'pending', grant_state: null, card_grant_id: null });
    assert.equal(await db.get('SELECT count(*)::int AS n FROM card_grants WHERE user_id = $1', p.id).then((x) => x.n), 0);
    r = await send(o);
    assert.equal(r.status, 200, JSON.stringify(r.data));
    assert.equal((await call('POST', `/api/admin/orders/${o.id}/grant`, { session: boss.session, body: { went: true } })).status, 409);
  });

  await test('rejecting a grant order refunds it without touching HCB', async () => {
    const p = await buyer(5);
    const o = await order(p, await item());
    const calls = hcbFake.calls.length;
    const r = await call('POST', `/api/admin/orders/${o.id}/reject`, { session: boss.session, body: { note: 'Out of budget' } });
    assert.equal(r.status, 200, JSON.stringify(r.data));
    assert.equal(hcbFake.calls.length, calls);
    assert.equal((await call('GET', '/api/account/ledger', { session: p.session })).data.coins, 5);
  });

  await test('an expired HCB token is refreshed, once', async () => {
    const p = await buyer();
    const o = await order(p, await item());
    hcbFake.expireTokens();
    const before = hcbFake.refreshes;
    const r = await send(o);
    assert.equal(r.status, 200, JSON.stringify(r.data));
    assert.equal(hcbFake.refreshes, before + 1);
  });

  await test('changing an item’s locks changes its open card grants', async () => {
    const it = await item({ hcbMerchantLock: '1' });
    const p = await buyer();
    const r = await send(await order(p, it));
    const id = r.data.grant.hcbId;
    const u = await call('PATCH', `/api/admin/shop/items/${it.id}`, { token: ADMIN, body: { hcbMerchantLock: '1, 2', hcbOneTimeUse: true } });
    assert.equal(u.status, 200, JSON.stringify(u.data));
    await eventually(() => hcbFake.grants.get(id).merchant_lock === '1,2' && hcbFake.grants.get(id).one_time_use === true, 'the locks reached HCB');
  });

  await test('admins can disconnect HCB, and grant orders wait again', async () => {
    assert.equal((await call('DELETE', '/api/admin/hcb', { session: boss.session })).status, 200);
    assert.equal((await call('GET', '/api/admin/hcb', { token: ADMIN })).data.hcb.connected, false);
    const p = await buyer();
    const o = await order(p, await item());
    assert.equal((await send(o)).data.code, 'hcb-off');
    const log = (await call('GET', '/api/admin/log', { token: ADMIN })).data.log.map((x) => x.action);
    for (const a of ['hcb-connect', 'hcb-disconnect', 'grant-unknown', 'grant-not-sent']) assert.ok(log.includes(a), a);
  });
}

// ---------------------------------------------------------------------------

async function main() {
  await hc.start();
  await ht.start();
  await at.start();
  await un.start();
  await r2.start();
  await gh.start();
  await sl.start();
  await nda.start();
  await hcbFake.start();
  try {
    say(`Part 1: files in PostgreSQL (${process.env.TEST_DATABASE_URL ? 'PostgreSQL at TEST_DATABASE_URL' : 'PGlite'})`);
    await startSite();
    await tests();
    await raceTests();
    await ruleTests();
    await holdTests();
    await analyticsTests();
    await socialTests();
    await slackTests();
    await githubTests();
    await loopsTests();
    await notificationTests();
    await finalRejectTests();
    await hcbTests();
    await referralTests();
    await migrationTests();
    await fileChecks('PostgreSQL');
    await stopSite();

    say('\nPart 2: files in R2 (the stand-in), on a new database');
    partTwoLog = serverLog.length;
    await startSite({
      R2_ACCOUNT_ID: R2.accountId, R2_ACCESS_KEY_ID: R2.accessKeyId, R2_SECRET_ACCESS_KEY: R2.secretAccessKey, R2_BUCKET: R2.bucket, R2_ENDPOINT: r2.url,
    });
    await r2Checks();
    await fileChecks('R2');
  } finally {
    await stopSite().catch(() => {});
    for (const s of [hc, ht, at, un, r2, gh, sl, nda, hcbFake]) s.server?.close();
  }
  if (failed && process.env.SHOW_SERVER_LOG) say(serverLog.join('\n'));
  say(`\n${passed} passed, ${failed} failed`);
  process.exit(failed ? 1 : 0);
}

async function tests() {
  section('Pages and headers');
  await test("pages are Nuxt's (pages.mjs checks them): on its own, the site's server answers only the rest", async () => {
    for (const path of ['/', '/games', '/play/0000000000', '/signin', '/games.html']) assert.equal((await call('GET', path)).status, 404, path);
    assert.equal((await call('GET', '/api/config')).status, 200);
  });
  await test('the editor knows the current cupid.lua as a version it shipped (cupid-lib.js)', async () => {
    const { SHIPPED_HASHES } = await import('../../platform/app/editor/cupid-lib.js');
    const text = readFileSync(new URL('../../platform/app/editor/lua/cupid.lua', import.meta.url), 'utf8').replace(/\r/g, '');
    const hash = createHash('sha256').update(text).digest('hex');
    assert.ok(SHIPPED_HASHES.has(hash), `Add '${hash}' to SHIPPED_HASHES in platform/app/editor/cupid-lib.js`);
  });
  await test('/api/config says what is on and the YSWS rules', async () => {
    const r = await call('GET', '/api/config');
    assert.equal(r.status, 200);
    assert.equal(r.data.accounts.hackclub, true);
    assert.equal(r.data.accounts.hackatime, true);
    assert.equal(r.data.airtable, true);
    assert.equal(r.data.ysws.coinsPerHour, 10);
    assert.equal(r.data.ysws.shipMinHours, 1);
    assert.ok(r.data.editorOrigins.includes('http://localhost:8765'));
    assert.ok(r.data.editorOrigins.includes('http://127.0.0.1:8765'));
    assert.ok(r.data.editorOrigins.includes(BASE), 'the editor at /editor/');
  });
  await test('the player page keeps to its sandbox, with or without a frame around it', async () => {
    const dir = mkdtempSync(joinPath(tmpdir(), 'cupid-player-'));
    writeFileSync(joinPath(dir, 'player.html'), '<!doctype html><title>Player</title>');
    const sandboxOf = async (env, host) => {
      const config = loadConfig({ PUBLIC_URL: 'https://cupid.example', PLAYER_DIR: dir, ...env });
      const res = await handleWeb(config, new Request('https://cupid.example/player/player.html'), { peer: '127.0.0.1', host });
      assert.equal(res.status, 200);
      return res.headers.get('content-security-policy').split('; ').find((d) => d.startsWith('sandbox'));
    };
    const alone = 'sandbox allow-scripts allow-pointer-lock allow-downloads';
    assert.equal(await sandboxOf({}, 'cupid.example'), alone);
    const own = { PLAYER_URL: 'https://play.cupid.example' };
    assert.equal(await sandboxOf(own, 'cupid.example'), alone);
    assert.equal(await sandboxOf(own, 'play.cupid.example'), `${alone} allow-same-origin`);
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
    assert.equal(ada.user.coins, 0);
    const me = await call('GET', '/api/account', { session: ada.session });
    assert.equal(me.data.user.username, ada.username);
    assert.equal(me.data.eligible, true);
  });
  await test('no real names, emails or addresses are kept on the account', async () => {
    const row = await db.get('SELECT * FROM users WHERE username = $1', ada.username);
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
  await test('?next= never leads to another site, in any of the sign-in flows', async () => {
    const { safeNext } = await import('../../platform/src/hackclub.js');
    for (const next of ['https://evil.example', '//evil.example', '/\\evil.example', '/..//evil.example', '/.//evil.example', '/a/..//evil.example', '/%2e%2e//evil.example', '/..\\/evil.example', 'javascript:alert(1)']) {
      assert.equal(safeNext(next, '/account'), '/account', next);
      for (const flow of ['github', 'hackatime']) {
        const start = await call('GET', `/auth/${flow}?next=${encodeURIComponent(next)}`, { session: ada.session });
        const r = await call('GET', `/auth/${flow}/callback?error=access_denied`, { session: ada.session, cookies: start.cookies, site: false });
        assert.match(r.headers.get('location'), /^\/account\?error=/, `${flow} ${next}`);
      }
    }
    for (const next of ['/', '/account', '/play/abc?x=1#comments', '/auth/github?next=%2Faccount', '/admin#shop']) assert.equal(safeNext(next, '/no'), next);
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
  await test('/api/account/ysws gives the editor coins, verification and ships', async () => {
    const r = await call('GET', '/api/account/ysws', { token: ada.token });
    assert.equal(r.status, 200);
    assert.equal(r.data.coins, 0);
    assert.equal(r.data.verification, 'verified');
    assert.deepEqual(r.data.ships, []);
    assert.equal(r.data.minHours, 1);
    assert.equal(r.data.coinsPerHour, 10);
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
    await connectGithub(ada);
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
  await test('the owner changes the cover without publishing; its URL changes, the version doesn’t', async () => {
    const cam = await person('cam-c');
    const made = await publish(cam, { title: 'Covers', hackatimeProject: 'covers' });
    assert.equal(made.status, 201, JSON.stringify(made.data));
    const game = made.data.game;
    const before = (await call('GET', `/api/games/${game.id}`)).data.game;
    const shot = coverPng(5);
    const r = await call('PUT', `/api/games/${game.id}/thumbnail`, { token: cam.token, body: shot, headers: { 'Content-Type': 'image/png' } });
    assert.equal(r.status, 200, JSON.stringify(r.data));
    assert.equal(r.data.game.version, before.version);
    assert.notEqual(r.data.game.thumbnail, before.thumbnail);
    assert.deepEqual([...(await call('GET', `/api/games/${game.id}/thumbnail.png`)).data], [...shot]);
    const bea = await person('bea-c');
    assert.equal((await call('PUT', `/api/games/${game.id}/thumbnail`, { token: bea.token, body: coverPng(6), headers: { 'Content-Type': 'image/png' } })).status, 403);
    assert.equal((await call('PUT', `/api/games/${game.id}/thumbnail`, { token: cam.token, body: new TextEncoder().encode('not a png'), headers: { 'Content-Type': 'image/png' } })).status, 422);
    // Publishing a new cover goes back to the version in its URL.
    const u = await call('PUT', `/api/games/${game.id}`, { token: cam.token, body: form({ title: 'Covers', description: 'Jump around.', hackatimeProject: 'covers' }) });
    assert.equal(u.status, 200, JSON.stringify(u.data));
    assert.match(u.data.game.thumbnail, new RegExp(`v=${u.data.game.version}$`));
  });
  await test('settings: title and description only; Hackatime projects and GitHub repos are managed automatically', async () => {
    let r = await call('PATCH', `/api/games/${game.id}`, { session: ada.session, body: { githubUrl: 'https://github.com/ada/jumpy' } });
    assert.equal(r.status, 422);
    r = await call('PATCH', `/api/games/${game.id}`, { session: ada.session, body: { hackatimeProjects: ['jumpy', 'jumpy-desktop'] } });
    assert.equal(r.status, 422);
    assert.equal((await call('GET', '/api/account/hackatime-projects', { token: ada.token })).status, 404);
    assert.equal((await call('PATCH', `/api/games/${game.id}`, { session: ada.session, body: { title: '   ' } })).status, 422);
    const { title: origTitle, description: origDescription } = (await call('GET', `/api/games/${game.id}`, { session: ada.session })).data.game;
    r = await call('PATCH', `/api/games/${game.id}`, { session: ada.session, body: { title: 'Jumpy Deluxe', description: 'Now with jumps.' } });
    assert.equal(r.status, 200, JSON.stringify(r.data));
    assert.deepEqual(r.data.game.hackatimeProjects, ['jumpy']);
    assert.equal(r.data.game.title, 'Jumpy Deluxe');
    assert.equal(r.data.game.description, 'Now with jumps.');
    await call('PATCH', `/api/games/${game.id}`, { session: ada.session, body: { title: origTitle, description: origDescription } });
    await giveRepo(ada, game.id, 'https://github.com/ada/jumpy');
    // Games linked to a second project before linking was removed keep it; the hours tests below use one.
    await db.run('UPDATE games SET hackatime_projects = $1 WHERE id = $2', JSON.stringify(['jumpy', 'jumpy-desktop']), game.id);
  });
  await test('every upload is a devlog: its text and a screenshot are required', async () => {
    let r = await call('POST', '/api/games', { token: ada.token, body: form({ title: 'No log', devlog: null }) });
    assert.equal(r.status, 422);
    assert.equal(r.data.field, 'devlog');
    r = await call('POST', '/api/games', { token: ada.token, body: form({ title: 'No shot' }, love(), coverPng(1), null) });
    assert.equal(r.status, 422);
    assert.equal(r.data.field, 'devlogImage');
    r = await call('PUT', `/api/games/${game.id}`, { token: ada.token, body: form({ title: 'Jumpy', devlog: null }) });
    assert.equal(r.status, 422);
  });
  await test('long runs of spaces, commas or dots are cleaned quickly, and the same as short ones', async () => {
    const { cleanDescription, cleanText } = await import('../../platform/src/validate.js');
    const spaces = ' '.repeat(1024 * 1024);
    const quick = (what, fn) => {
      const t = performance.now();
      try { fn(); } catch (e) { assert.equal(e.status, 422, String(e?.stack || e)); }
      assert.ok(performance.now() - t < 1000, `${what} took ${Math.round(performance.now() - t)} ms`);
    };
    quick('a description', () => cleanDescription(`a${spaces}b`));
    quick('a devlog', () => cleanText('devlog', `a${spaces}b`, 2000));
    quick('a project name', () => hackatimeName(`a${spaces}b`));
    assert.equal(cleanDescription('a \u00a0 \n  b \n \n\n\nc'), 'a\n  b\n\nc');
    assert.equal(hackatimeName(' a , b,c ,, d '), 'a b c  d');
    const big = await call('POST', '/api/games', { token: ada.token, body: form({ title: 'Big', description: `a${spaces}b` }) });
    assert.equal(big.status, 413);
    // File names inside a game, which the public source page lists.
    const dots = `${'.'.repeat(60000)}/x`;
    const r = await publish(await person(), { title: 'Dots' }, love({ [dots]: 'x', [`${dots}2`]: 'x', 'v1.0/LICENSE': 'x', 'a.bin': 'x', 'dir/end.': 'x' }));
    assert.equal(r.status, 201, JSON.stringify(r.data));
    const t = performance.now();
    const { files } = (await call('GET', `/api/games/${r.data.id}/source`)).data;
    assert.ok(performance.now() - t < 1000, `the source took ${Math.round(performance.now() - t)} ms`);
    const shown = Object.fromEntries(files.map((f) => [f.path, f.text]));
    assert.deepEqual([shown[dots], shown['v1.0/LICENSE'], shown['a.bin'], shown['dir/end.'], shown['main.lua']], [true, true, false, true, true]);
  });
  await test('a game is unlisted until it ships: on its own page only', async () => {
    assert.equal((await call('GET', `/api/games/${game.id}`)).data.game.listed, false);
    assert.equal((await call('GET', `/api/games/${game.id}`)).status, 200);
    assert.ok(!(await call('GET', '/api/games')).data.games.some((g) => g.id === game.id));
    assert.ok(!(await call('GET', `/api/games?user=${ada.username}`)).data.games.some((g) => g.id === game.id));
    assert.equal((await call('GET', `/api/users/${ada.username}`)).data.user.games, 0);
    // Only admins list games by hand (shipping lists them: see the ship tests).
    assert.equal((await call('POST', `/api/admin/games/${game.id}/listed`, { session: ada.session, body: { listed: true } })).status, 403);
    assert.equal((await call('POST', `/api/admin/games/${game.id}/listed`, { token: ADMIN, body: { listed: true } })).data.listed, true);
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
  });

  section('Devlogs');
  let devlog;
  await test('the owner posts devlogs with a screenshot', async () => {
    const f1 = new FormData();
    f1.append('body', 'Added double jump!');
    f1.append('image', new Blob([png(4, 4)], { type: 'image/png' }), 'jump.png');
    let r = await call('POST', `/api/games/${game.id}/devlogs`, { session: ada.session, body: f1 });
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
  await test('devlogs are checked: text and screenshot needed, images only, owners only', async () => {
    assert.equal((await call('POST', `/api/games/${game.id}/devlogs`, { session: ada.session, body: { body: '   ' } })).status, 422);
    const noImgJson = await call('POST', `/api/games/${game.id}/devlogs`, { session: ada.session, body: { body: 'No image here.' } });
    assert.equal(noImgJson.status, 422);
    assert.equal(noImgJson.data.field, 'image');
    const noImgForm = new FormData();
    noImgForm.append('body', 'Still no image.');
    const noImgFormRes = await call('POST', `/api/games/${game.id}/devlogs`, { session: ada.session, body: noImgForm });
    assert.equal(noImgFormRes.status, 422);
    assert.equal(noImgFormRes.data.field, 'image');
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
    // Each upload of the game posted one too.
    assert.deepEqual(r.data.devlogs.slice(0, 2).map((d) => d.body), ['New level art.', 'Added double jump!']);
    assert.ok(r.data.devlogs.slice(2).every((d) => d.body === 'Worked on the game.'));
    const feed = await call('GET', '/api/devlogs');
    assert.ok(feed.data.devlogs.some((d) => d.id === devlog.id && d.game.title === 'Jumpy'));
  });

  section('Hackatime');
  await test('connecting Hackatime keeps the id and an encrypted token', async () => {
    const u = await connectHackatime(ada);
    u.projects.jumpy = 3 * 3600;
    u.projects['jumpy-desktop'] = 1800;
    const row = await db.get('SELECT hackatime_id, hackatime_token FROM users WHERE username = $1', ada.username);
    assert.equal(row.hackatime_id, ada.hackatimeId);
    assert.match(row.hackatime_token, /^v1\./);
  });
  await test('the editor never gets the API key', async () => {
    assert.equal((await call('GET', '/api/account/hackatime-key', { token: ada.token })).status, 404);
  });

  section('Coding time (kept by the site, then sent to Hackatime)');
  const guest = b64url(randomBytes(32));
  const guestHash = (token) => createHash('sha256').update(`guest|${token}`).digest('hex');
  const beat = (entity = 'main.lua', extra = {}) => ({ project: 'jumpy', entity, category: 'coding', language: 'Lua', ...extra });
  const heartbeatsOf = (username) => db.all('SELECT h.* FROM heartbeats h JOIN users u ON u.id = h.user_id WHERE u.username = $1 ORDER BY h.at, h.id', username);
  const age = (username, ms = 600_000) => db.run('UPDATE heartbeats SET at = at - $1 WHERE user_id = (SELECT id FROM users WHERE username = $2)', ms, username);
  await test("a guest's heartbeats are kept with the site's time, and repeats are ignored", async () => {
    const before = Date.now();
    const r = await call('POST', '/api/heartbeats', { body: { guest, heartbeat: { ...beat(), time: 1 } } });
    assert.equal(r.status, 200, JSON.stringify(r.data));
    assert.equal(r.data.stored, true);
    assert.equal(r.data.status.signedIn, false);
    assert.equal(r.data.status.hackatime, null);
    assert.equal((await call('POST', '/api/heartbeats', { body: { guest, heartbeat: beat() } })).data.stored, false);
    // A save is kept (somewhere other than the edit just before it: see the write twins below).
    assert.equal((await call('POST', '/api/heartbeats', { body: { guest, heartbeat: beat('main.lua', { isWrite: true, lineno: 2, cursorpos: 1 }) } })).data.stored, true);
    const rows = await db.all('SELECT * FROM heartbeats WHERE guest_id = $1 ORDER BY id', guestHash(guest));
    assert.equal(rows.length, 2);
    assert.ok(rows[0].at >= before && rows[0].at <= Date.now(), "stamped with the site's clock, not the time sent");
    assert.equal(rows[0].user_id, null);
    assert.equal(rows[1].is_write, true);
  });
  await test('heartbeats need a guest token or an account, and must say what they are', async () => {
    assert.equal((await call('POST', '/api/heartbeats', { body: { heartbeat: beat() } })).status, 400);
    assert.equal((await call('POST', '/api/heartbeats', { body: { guest: 'short', heartbeat: beat() } })).status, 400);
    assert.equal((await call('POST', '/api/heartbeats', { body: { guest, heartbeat: beat('a.lua', { category: 'gaming' }) } })).status, 400);
    assert.equal((await call('POST', '/api/heartbeats', { body: { guest, heartbeat: beat('coin.png', { category: 'designing' }) } })).status, 400, 'only coding time');
    assert.equal((await call('POST', '/api/heartbeats', { body: { guest, heartbeat: { entity: 'a.lua' } } })).status, 400);
    assert.equal((await call('POST', '/api/heartbeats', { body: { guest, heartbeat: beat('x'.repeat(301)) } })).status, 400);
  });
  await test("today's time adds the gaps between heartbeats, at most 2 minutes each", async () => {
    const g = b64url(randomBytes(32));
    const now = Date.now();
    for (const ago of [700_000, 640_000, 40_000]) {
      await db.run("INSERT INTO heartbeats (guest_id, at, project, entity, category) VALUES ($1, $2, 'p', 'f', 'coding')", guestHash(g), now - ago);
    }
    const r = await call('POST', '/api/heartbeats/status', { body: { guest: g, since: now - 3600_000 } });
    assert.equal(r.status, 200);
    assert.equal(r.data.seconds, 60 + 120);
    assert.equal(r.data.waiting, 3);
    const later = await call('POST', '/api/heartbeats/status', { body: { guest: g, since: now - 100_000 } });
    assert.equal(later.data.seconds, 0);
  });
  await test("signing in moves the guest's heartbeats to the account", async () => {
    const cy = await person('cy-heart');
    assert.equal((await call('POST', '/api/heartbeats/claim', { body: { guest } })).status, 401);
    const r = await call('POST', '/api/heartbeats/claim', { token: cy.token, body: { guest } });
    assert.equal(r.status, 200, JSON.stringify(r.data));
    assert.equal(r.data.moved, 2);
    assert.equal((await heartbeatsOf(cy.username)).length, 2);
    // A heartbeat sent signed in with a guest token moves that guest's too.
    const g = b64url(randomBytes(32));
    await call('POST', '/api/heartbeats', { body: { guest: g, heartbeat: beat('level.lua') } });
    const both = await call('POST', '/api/heartbeats', { token: cy.token, body: { guest: g, heartbeat: beat('menu.lua') } });
    assert.equal(both.data.status.signedIn, true);
    assert.equal(both.data.status.hackatime, 'not-connected');
    assert.deepEqual((await heartbeatsOf(cy.username)).map((h) => h.entity).sort(), ['level.lua', 'main.lua', 'main.lua', 'menu.lua']);
    assert.equal((await db.get('SELECT COUNT(*)::int AS n FROM heartbeats WHERE guest_id = $1', guestHash(g))).n, 0);
  });
  let dee;
  let deeHackatime;
  await test('the sender holds heartbeats until Hackatime is connected, then sends them with the key', async () => {
    dee = await person('dee-heart');
    const g = b64url(randomBytes(32));
    await call('POST', '/api/heartbeats', { body: { guest: g, heartbeat: beat('main.lua') } });
    await call('POST', '/api/heartbeats', { body: { guest: g, heartbeat: beat('player.lua', { lineno: 3, cursorpos: 7, lines: 40 }) } });
    await call('POST', '/api/heartbeats/claim', { token: dee.token, body: { guest: g } });
    await age(dee.username);
    await sendOnce(siteConfig);
    assert.ok((await heartbeatsOf(dee.username)).every((h) => h.sent_at === null), 'not connected yet: they wait');
    deeHackatime = await connectHackatime(dee);
    await sendOnce(siteConfig);
    const rows = await heartbeatsOf(dee.username);
    assert.ok(rows.every((h) => h.sent_at > 0));
    assert.equal(deeHackatime.heartbeats.length, 2);
    const sent = deeHackatime.heartbeats.find((h) => h.entity === 'player.lua');
    assert.equal(sent.project, 'jumpy');
    assert.equal(sent.category, 'coding');
    assert.equal(sent.lineno, 3);
    assert.equal(sent.lines, 40);
    assert.equal(sent.time, rows.find((h) => h.entity === 'player.lua').at / 1000);
    assert.match(sent.user_agent, /cupid-wakatime\//);
    assert.match(sent.userAgent, /cupid-wakatime\//);
    assert.equal(sent.machine, undefined);
    await sendOnce(siteConfig);
    assert.equal(deeHackatime.heartbeats.length, 2, 'sent once');
  });
  await test('a project name with a comma is kept and sent without it (Hackatime splits its project filter on commas)', async () => {
    assert.equal(hackatimeName('  Hello, World '), 'Hello World');
    assert.equal(hackatimeName(' , '), null);
    const g = b64url(randomBytes(32));
    const r = await call('POST', '/api/heartbeats', { body: { guest: g, heartbeat: beat('main.lua', { project: 'Hello, World' }) } });
    assert.equal(r.status, 200, JSON.stringify(r.data));
    assert.equal((await db.get('SELECT project FROM heartbeats WHERE guest_id = $1', guestHash(g))).project, 'Hello World');
    const p = await call('POST', '/api/heartbeats/projects', { body: { guest: g, projects: ['Hello, World', 'Other'] } });
    assert.deepEqual(Object.keys(p.data.projects).sort(), ['Hello, World', 'Other'], 'answered by the names asked');
  });
  await test('an edit and a save at the same spot within 6 seconds keep only the first (Telescreen’s “write twins”)', async () => {
    const g = b64url(randomBytes(32));
    const at = { lineno: 4, cursorpos: 9, lines: 20 };
    assert.equal((await call('POST', '/api/heartbeats', { body: { guest: g, heartbeat: beat('twin.lua', at) } })).data.stored, true);
    assert.equal((await call('POST', '/api/heartbeats', { body: { guest: g, heartbeat: beat('twin.lua', { ...at, isWrite: true }) } })).data.stored, false);
    assert.equal((await call('POST', '/api/heartbeats', { body: { guest: g, heartbeat: beat('twin.lua', { ...at, cursorpos: 10, isWrite: true }) } })).data.stored, true, 'a save somewhere else is kept');
  });
  await test('heartbeats wait 2 minutes before they go', async () => {
    await call('POST', '/api/heartbeats', { token: dee.token, body: { heartbeat: beat('fresh.lua') } });
    await sendOnce(siteConfig);
    assert.ok(!deeHackatime.heartbeats.some((h) => h.entity === 'fresh.lua'));
    await age(dee.username);
    await sendOnce(siteConfig);
    assert.ok(deeHackatime.heartbeats.some((h) => h.entity === 'fresh.lua'));
  });
  await test('a heartbeat Hackatime refuses is refused for good; the rest go', async () => {
    await call('POST', '/api/heartbeats', { token: dee.token, body: { heartbeat: beat('refuse-me.lua') } });
    await call('POST', '/api/heartbeats', { token: dee.token, body: { heartbeat: beat('fine.lua') } });
    await age(dee.username);
    const requests = ht.bulkRequests;
    await sendOnce(siteConfig);
    const rows = await heartbeatsOf(dee.username);
    assert.equal(rows.find((h) => h.entity === 'refuse-me.lua').refused, true);
    assert.ok(rows.find((h) => h.entity === 'fine.lua').sent_at > 0);
    await sendOnce(siteConfig);
    assert.equal(ht.bulkRequests, requests + 1, 'nothing left to send');
  });
  await test('when Hackatime is busy, the sender tries again later', async () => {
    await call('POST', '/api/heartbeats', { token: dee.token, body: { heartbeat: beat('busy.lua') } });
    await age(dee.username);
    ht.bulkStatus = 503;
    try {
      await sendOnce(siteConfig);
    } finally {
      ht.bulkStatus = null;
    }
    const row = await db.get('SELECT hackatime_send_after, hackatime_send_failures FROM users WHERE username = $1', dee.username);
    assert.equal(row.hackatime_send_failures, 1);
    assert.ok(row.hackatime_send_after > Date.now());
    await sendOnce(siteConfig);
    assert.ok(!deeHackatime.heartbeats.some((h) => h.entity === 'busy.lua'), 'waits until the retry time');
    await db.run('UPDATE users SET hackatime_send_after = 0 WHERE username = $1', dee.username);
    await sendOnce(siteConfig);
    assert.ok(deeHackatime.heartbeats.some((h) => h.entity === 'busy.lua'));
    assert.equal((await db.get('SELECT hackatime_send_failures AS n FROM users WHERE username = $1', dee.username)).n, 0);
  });
  await test('when Hackatime refuses the key, sending stops until Hackatime is connected again', async () => {
    await call('POST', '/api/heartbeats', { token: dee.token, body: { heartbeat: beat('stopped.lua') } });
    await age(dee.username);
    ht.bulkStatus = 401;
    try {
      await sendOnce(siteConfig);
    } finally {
      ht.bulkStatus = null;
    }
    const s = await call('POST', '/api/heartbeats/status', { token: dee.token, body: {} });
    assert.equal(s.data.hackatime, 'stopped');
    assert.equal(s.data.waiting, 1);
    await sendOnce(siteConfig);
    assert.ok(!deeHackatime.heartbeats.some((h) => h.entity === 'stopped.lua'));
    await connectHackatime(dee);
    await sendOnce(siteConfig);
    assert.ok(deeHackatime.heartbeats.some((h) => h.entity === 'stopped.lua'));
  });
  await test('past 40 heartbeats in 10 minutes, the rest are kept but never sent', async () => {
    const now = Date.now();
    const id = (await db.get('SELECT id FROM users WHERE username = $1', dee.username)).id;
    for (let i = 0; i < 40; i++) {
      await db.run("INSERT INTO heartbeats (user_id, at, project, entity, category, sent_at) VALUES ($1, $2, 'jumpy', $3, 'coding', $2)", id, now - i * 1000, `f${i}.lua`);
    }
    const r = await call('POST', '/api/heartbeats', { token: dee.token, body: { heartbeat: beat('burst.lua') } });
    assert.equal(r.data.stored, true);
    assert.equal((await db.get("SELECT flag FROM heartbeats WHERE user_id = $1 AND entity = 'burst.lua'", id)).flag, 'burst');
  });
  await test('project totals combine kept heartbeats and Hackatime stats for unpublished projects', async () => {
    const now = Date.now();
    const g = b64url(randomBytes(32));
    for (const ago of [300_000, 240_000, 180_000]) {
      await db.run("INSERT INTO heartbeats (guest_id, at, project, entity, category) VALUES ($1, $2, 'Draft One', 'main.lua', 'coding')", guestHash(g), now - ago);
    }
    const guestRes = await call('POST', '/api/heartbeats/projects', { body: { guest: g, projects: ['Draft One', 'Empty'] } });
    assert.equal(guestRes.status, 200, JSON.stringify(guestRes.data));
    assert.deepEqual(guestRes.data.projects, { 'Draft One': 120, Empty: 0 });

    const id = (await db.get('SELECT id FROM users WHERE username = $1', dee.username)).id;
    ht.user(dee.hackatimeId).projects['Draft Two'] = 3000;
    // 120s already sent (counted in Hackatime's 3000s) + 60s waiting = 3060s.
    await db.run("INSERT INTO heartbeats (user_id, at, project, entity, category, sent_at) VALUES ($1, $2, 'Draft Two', 'main.lua', 'coding', $2)", id, now - 240_000);
    await db.run("INSERT INTO heartbeats (user_id, at, project, entity, category, sent_at) VALUES ($1, $2, 'Draft Two', 'main.lua', 'coding', $2)", id, now - 120_000);
    await db.run("INSERT INTO heartbeats (user_id, at, project, entity, category) VALUES ($1, $2, 'Draft Two', 'main.lua', 'coding')", id, now - 60_000);
    const userRes = await call('POST', '/api/heartbeats/projects', { token: dee.token, body: { guest: g, projects: ['Draft One', 'Draft Two', 'Empty'] } });
    assert.equal(userRes.status, 200, JSON.stringify(userRes.data));
    assert.deepEqual(userRes.data.projects, { 'Draft One': 120, 'Draft Two': 3060, Empty: 0 });
    assert.equal((await call('POST', '/api/heartbeats/projects', { token: dee.token, body: { projects: 'bad' } })).status, 400);
  });
  await test('DAU counts active users with at least 15 minutes logged, surviving heartbeat purges', async () => {
    const before = (await call('GET', '/api/admin/stats', { token: ADMIN })).data.dau;
    assert.equal(before.minMinutes, 15);
    assert.equal(before.days.length, 14);
    const todayStart = Date.parse(`${before.days[0].day}T00:00:00Z`);
    const baseAt = todayStart + 60_000;

    // 14 minutes (8 heartbeats 2 min apart = 840s) does not reach the 15-minute DAU threshold.
    const shortUser = await person('dau-short');
    const gShort = b64url(randomBytes(32));
    for (let i = 0; i < 8; i++) {
      await db.run("INSERT INTO heartbeats (guest_id, at, project, entity, category) VALUES ($1, $2, 'p', 'main.lua', 'coding')", guestHash(gShort), baseAt + i * 120_000);
    }
    await call('POST', '/api/heartbeats/claim', { token: shortUser.token, body: { guest: gShort } });
    let stats = (await call('GET', '/api/admin/stats', { token: ADMIN })).data.dau;
    assert.equal(stats.today, before.today, '14 minutes should not count toward DAU');

    // One more 2-minute gap via a live heartbeat crosses 15 minutes (960s) and counts.
    await call('POST', '/api/heartbeats', { token: shortUser.token, body: { heartbeat: beat('more.lua') } });
    stats = (await call('GET', '/api/admin/stats', { token: ADMIN })).data.dau;
    assert.equal(stats.today, before.today + 1, '15+ minutes counts toward DAU');

    // A second user with 16 minutes on yesterday's UTC day still counts after sent heartbeats are purged.
    const yestUser = await person('dau-yest');
    const gYest = b64url(randomBytes(32));
    const yestStart = todayStart - 86400_000 + 60_000;
    for (let i = 0; i < 9; i++) {
      await db.run("INSERT INTO heartbeats (guest_id, at, project, entity, category, sent_at) VALUES ($1, $2, 'p', 'main.lua', 'coding', $2)", guestHash(gYest), yestStart + i * 120_000);
    }
    await call('POST', '/api/heartbeats/claim', { token: yestUser.token, body: { guest: gYest } });
    await purgeHeartbeats(Date.now() + 10 * 86400_000);
    stats = (await call('GET', '/api/admin/stats', { token: ADMIN })).data.dau;
    assert.equal(stats.yesterday, before.yesterday + 1, 'yesterday DAU persists after heartbeat purge');
    assert.equal(stats.days[1].users, before.yesterday + 1);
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
  await test('a ship needs a screenshot: a picture, sent as a form', async () => {
    ht.user(ada.hackatimeId).projects.jumpy = 3 * 3600;
    let r = await call('POST', `/api/games/${game.id}/ships`, { session: ada.session, body: { shipScreenshot: null } });
    assert.equal(r.status, 422);
    assert.equal(r.data.field, 'screenshot');
    r = await call('POST', `/api/games/${game.id}/ships`, { session: ada.session, body: JSON.stringify({}), headers: { 'Content-Type': 'application/json' } });
    assert.equal(r.status, 422);
    r = await call('POST', `/api/games/${game.id}/ships`, { session: ada.session, body: { shipScreenshot: new TextEncoder().encode('not a picture at all') } });
    assert.equal(r.status, 422);
    assert.equal(r.data.field, 'screenshot');
    assert.ok(!(await db.get("SELECT 1 FROM ships WHERE game_id = $1", game.id)));
  });
  await test('ships the game with the hours since the last approved ship, and lists it', async () => {
    ht.user(ada.hackatimeId).projects.jumpy = 3 * 3600;
    await call('POST', `/api/admin/games/${game.id}/listed`, { token: ADMIN, body: { listed: false } });
    const r = await call('POST', `/api/games/${game.id}/ships`, { session: ada.session, body: { note: 'Try the second level.', survey: { heard: 'A friend', improve: 'More examples' } } });
    assert.equal(r.status, 201, JSON.stringify(r.data));
    ship = r.data.ship;
    assert.equal(ship.status, 'pending');
    assert.equal(ship.hours, 3.3);
    assert.equal(ship.gameVersion, 2);
    assert.equal((await call('GET', `/api/games/${game.id}`)).data.game.listed, true);
    const f = await call('GET', new URL(ship.fileUrl).pathname);
    assert.equal(f.status, 200);
    assert.equal(f.headers.get('access-control-allow-origin'), '*');
  });
  await test('one ship waits at a time', async () => {
    const r = await call('POST', `/api/games/${game.id}/ships`, { session: ada.session, body: {} });
    assert.equal(r.status, 409);
    assert.equal(r.data.code, 'pending');
  });
  await test('its maker can withdraw a ship nobody has reviewed yet, and ship again', async () => {
    const url = (id) => `/api/games/${game.id}/ships/${id}`;
    const other = await signUp('bea-withdraw');
    assert.equal((await call('DELETE', url(ship.id), { session: other.session })).status, 403);
    assert.equal((await call('DELETE', url(ship.id), { token: ada.token })).status, 403, 'not from the editor');
    await db.run('UPDATE ships SET claimed_by = $1, claimed_until = $2 WHERE id = $3', (await db.get('SELECT id FROM users WHERE username = $1', other.username)).id, Date.now() + 60_000, ship.id);
    let r = await call('DELETE', url(ship.id), { session: ada.session });
    assert.equal(r.status, 409);
    assert.equal(r.data.code, 'claimed');
    await db.run("UPDATE ships SET claimed_by = NULL, claimed_until = NULL, hold = 'admin' WHERE id = $1", ship.id);
    r = await call('DELETE', url(ship.id), { session: ada.session });
    assert.equal(r.data.code, 'held');
    await db.run('UPDATE ships SET hold = NULL WHERE id = $1', ship.id);
    r = await call('DELETE', url(ship.id), { session: ada.session });
    assert.equal(r.status, 200, JSON.stringify(r.data));
    assert.ok(!(await db.get('SELECT 1 FROM ships WHERE id = $1', ship.id)));
    assert.ok(!(await db.get('SELECT 1 FROM files WHERE ship_id = $1', ship.id)), 'its copy of the game goes too');
    assert.equal((await call('GET', `/api/games/${game.id}`)).data.game.listed, false, 'never shipped, so unlisted again');
    assert.equal((await call('DELETE', url(ship.id), { session: ada.session })).status, 404);
    r = await call('POST', `/api/games/${game.id}/ships`, { session: ada.session, body: { note: 'Try the second level.', survey: { heard: 'A friend', improve: 'More examples' } } });
    assert.equal(r.status, 201, JSON.stringify(r.data));
    ship = r.data.ship;
    assert.equal(ship.hours, 3.3, 'the same hours');
    // This ship counted against the hourly limit; the tests after need the room.
    await db.run("UPDATE rate_limits SET count = count - 1 WHERE key = $1", `ship:u:${(await db.get('SELECT id FROM users WHERE username = $1', ada.username)).id}`);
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
  await test('without a full address on Hack Club Auth: no ship (the YSWS database needs one)', async () => {
    const partial = { id: 'addr!part', line_1: '1 Main St', city: 'Lahore', country: 'PK', primary: true };
    for (const [who, addresses] of [['noaddr-ship', []], ['partaddr-ship', [partial]]]) {
      const p = await person(who, { overrides: { addresses } });
      await connectHackatime(p);
      const g = await publish(p, { title: 'Mine', hackatimeProject: `${who}-p` });
      ht.user(p.hackatimeId).projects[`${who}-p`] = 5 * 3600;
      const r = await call('POST', `/api/games/${g.data.id}/ships`, { session: p.session, body: {} });
      assert.equal(r.status, 409, JSON.stringify(r.data));
      assert.equal(r.data.code, 'no-address');
      assert.match(r.data.error, /auth\.hackclub\.com\/addresses/);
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
  await test('reviewing needs a signed Hack Club NDA; admins don’t', async () => {
    const unsigned = await signUp('rev-nda-t', { overrides: { slack_id: 'U0NONDA' } });
    nda.unsigned.add('U0NONDA');
    await call('POST', `/api/admin/users/${unsigned.username}/role`, { token: ADMIN, body: { role: 'reviewer' } });
    const r = await call('GET', '/api/review/queue', { session: unsigned.session });
    assert.equal(r.status, 403);
    assert.equal(r.data.code, 'nda');
    // Admins aren't looked up; the other reviewers here have signed (the stand-in's default).
    const asked = nda.asked.length;
    assert.equal((await call('GET', '/api/review/queue', { session: admin.session })).status, 200);
    assert.equal(nda.asked.length, asked, 'an admin was looked up');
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
    assert.ok(r.data.devlogs.some((d) => d.body === 'Added double jump!'));
    assert.equal(r.data.owner.username, ada.username);
    assert.equal(r.data.owner.verification, 'verified');
    assert.equal(r.data.owner.hackatimeTrust, 'blue');
    assert.equal(r.data.ship.note, 'Try the second level.');
  });
  await test('each reviewer keeps their own feedback presets', async () => {
    const presets = async (who) => (await call('GET', `/api/review/ships/${ship.id}`, who)).data.presets;
    assert.deepEqual(await presets({ session: rev.session }), []);
    let r = await call('PUT', '/api/review/presets', { session: rev.session, body: { presets: [{ label: 'Crash', body: 'It crashes on start.\r\n' }, { body: 'Nice art!' }] } });
    assert.equal(r.status, 200, JSON.stringify(r.data));
    const saved = [{ label: 'Crash', body: 'It crashes on start.' }, { label: '', body: 'Nice art!' }];
    assert.deepEqual(await presets({ session: rev.session }), saved);
    assert.deepEqual(await presets({ session: rev2.session }), []);
    // A preset needs its text; saving again replaces the list.
    r = await call('PUT', '/api/review/presets', { session: rev.session, body: { presets: [{ label: 'Empty', body: ' ' }] } });
    assert.equal(r.status, 422);
    assert.equal(r.data.field, 'preset-0-body');
    assert.deepEqual(await presets({ session: rev.session }), saved);
    assert.equal((await call('PUT', '/api/review/presets', { session: rev.session, body: { presets: [] } })).status, 200);
    assert.deepEqual(await presets({ session: rev.session }), []);
    assert.equal((await call('PUT', '/api/review/presets', { session: ada.session, body: { presets: [] } })).status, 403);
  });
  await test('admins get the maker’s projects in Telescreen, and other reviewers don’t', async () => {
    const telescreen = async (who) => (await call('GET', `/api/review/ships/${ship.id}`, who)).data.telescreenUrl;
    // The stand-in's Hackatime IDs aren't numeric, like real ones are: no link.
    assert.equal(await telescreen({ token: ADMIN }), null);
    await db.run('UPDATE ships SET hackatime_user = $1 WHERE id = $2', '12345', ship.id);
    try {
      assert.equal(await telescreen({ token: ADMIN }), 'https://telescreen.hackclub.com/workbench/hackatime/overview?u=12345&p=jumpy,jumpy-desktop');
      assert.equal(await telescreen({ session: rev.session }), null);
    } finally {
      await db.run('UPDATE ships SET hackatime_user = $1 WHERE id = $2', ada.hackatimeId, ship.id);
    }
  });
  await test('a claim stops another reviewer from deciding it', async () => {
    assert.equal((await call('POST', `/api/review/ships/${ship.id}/claim`, { session: rev.session })).status, 200);
    assert.equal((await call('POST', `/api/review/ships/${ship.id}/claim`, { session: rev2.session })).status, 409);
    const r = await call('POST', `/api/review/ships/${ship.id}/approve`, { session: rev2.session, body: {} });
    assert.equal(r.status, 409);
    assert.equal(r.data.code, 'claimed');
  });
  await test('a reviewer can take a ship that another has open', async () => {
    assert.equal((await call('POST', `/api/review/ships/${ship.id}/claim`, { session: rev2.session, body: { take: true } })).status, 200);
    let r = await call('GET', `/api/review/ships/${ship.id}`, { session: rev2.session });
    assert.equal(r.data.claim.byYou, true);
    // The first reviewer's page can't renew its claim, or decide the ship.
    r = await call('POST', `/api/review/ships/${ship.id}/claim`, { session: rev.session });
    assert.equal(r.status, 409);
    assert.equal(r.data.code, 'claimed');
    // And takes it back, for the tests below.
    assert.equal((await call('POST', `/api/review/ships/${ship.id}/claim`, { session: rev.session, body: { take: true } })).status, 200);
    assert.equal((await call('GET', `/api/review/ships/${ship.id}`, { session: rev.session })).data.claim.byYou, true);
  });
  await test('changed hours need a justification; the multiplier stays within bounds', async () => {
    let r = await call('POST', `/api/review/ships/${ship.id}/approve`, { session: rev.session, body: { hours: 2 } });
    assert.equal(r.status, 422);
    assert.equal(r.data.field, 'justification');
    for (const multiplier of [2, 0.5, 1.25]) {
      r = await call('POST', `/api/review/ships/${ship.id}/approve`, { session: rev.session, body: { multiplier } });
      assert.equal(r.status, 422, String(multiplier));
      assert.equal(r.data.field, 'multiplier');
    }
  });
  const approval = { hours: 3, justification: 'Not counting the desktop project.', multiplier: 1.2, feedback: 'Fun!', features: FEATURES, auditNote: AUDIT };
  await test('a reviewer’s approval waits for an admin, and leaves the queue', async () => {
    let r = await call('POST', `/api/review/ships/${ship.id}/approve`, { session: rev.session, body: approval });
    assert.equal(r.status, 200, JSON.stringify(r.data));
    assert.equal(r.data.ship.status, 'pending');
    assert.equal(r.data.review.decision, 'approved');
    assert.equal((await call('GET', '/api/account/ledger', { session: ada.session })).data.coins, 0);
    assert.equal((await call('GET', `/api/games/${game.id}`)).data.game.approvedHours, 0);
    // Nobody else reviews it, and the reviewer can't decide it twice.
    assert.ok(!(await call('GET', '/api/review/queue', { session: rev2.session })).data.waiting.some((s) => s.id === ship.id));
    r = await call('POST', `/api/review/ships/${ship.id}/claim`, { session: rev2.session });
    assert.equal(r.status, 409);
    assert.equal(r.data.code, 'checking');
    assert.equal((await call('POST', `/api/review/ships/${ship.id}/approve`, { session: rev.session, body: approval })).data.code, 'checking');
    // Admins see it first, with the review to check; the maker sees nothing new.
    const q = (await call('GET', '/api/review/queue', { session: admin.session })).data;
    assert.equal(q.waiting[0].id, ship.id);
    assert.equal(q.waiting[0].review.decision, 'approved');
    assert.equal(q.counts.checking, 1);
    const v = (await call('GET', `/api/review/ships/${ship.id}`, { session: admin.session })).data;
    assert.equal(v.review.draft.hours, 3);
    assert.equal(v.review.draft.feedback, 'Fun!');
    assert.equal((await call('GET', `/api/review/ships/${ship.id}`, { session: rev2.session })).data.review.draft, undefined);
    const home = (await call('GET', '/api/review/home', { session: rev.session })).data;
    assert.equal(home.stats.waiting, 1);
    assert.equal(home.reviews[0].status, 'pending');
  });
  await test('sending it out needs a grade, and only an admin puts it back in the queue', async () => {
    let r = await call('POST', `/api/review/ships/${ship.id}/approve`, { session: admin.session, body: approval });
    assert.equal(r.status, 422);
    assert.equal(r.data.field, 'grade');
    r = await call('POST', `/api/review/ships/${ship.id}/approve`, { session: admin.session, body: { ...approval, check: { grade: 'declined' } } });
    assert.equal(r.status, 422);
    assert.equal(r.data.field, 'checkFeedback');
    assert.equal((await call('POST', `/api/review/ships/${ship.id}/return`, { session: rev2.session, body: { feedback: 'No.' } })).status, 403);
  });
  await test('approving credits coins: hours × rate, and the quality bonus multiplies them', async () => {
    // The admin polishes the feedback, sends it out and grades the review.
    const r = await call('POST', `/api/review/ships/${ship.id}/approve`, { session: admin.session, body: { ...approval, feedback: 'Fun! The second level is great.', check: { grade: 'high-quality', feedback: 'Clear notes.', note: 'Only for admins.' } } });
    assert.equal(r.status, 200, JSON.stringify(r.data));
    assert.equal(r.data.coins, 36);
    // The ship keeps the reviewer's name, not the admin's.
    assert.equal(r.data.ship.reviewer, (await db.get('SELECT COALESCE(display_name, username) AS n FROM users WHERE id = (SELECT id FROM users WHERE username = $1)', rev.username)).n);
    const l = await call('GET', '/api/account/ledger', { session: ada.session });
    assert.equal(l.data.coins, 36);
    assert.deepEqual(l.data.entries.map((e) => [e.reason, e.delta]).sort(), [['bonus', 6], ['ship', 30]]);
    const me = await call('GET', '/api/account', { token: ada.token });
    assert.equal(me.data.user.coins, 36);
    assert.equal((await call('POST', `/api/review/ships/${ship.id}/approve`, { session: rev.session, body: {} })).status, 409);
  });
  await test('the reviewer gets paid for the review, and sees its grade and feedback', async () => {
    // 3.3 h of new time isn't over 5 h: a coin, and one for high quality.
    const l = (await call('GET', '/api/account/ledger', { session: rev.session })).data;
    assert.equal(l.coins, 2);
    assert.deepEqual(l.entries.map((e) => [e.reason, e.delta]), [['review', 2]]);
    const home = (await call('GET', '/api/review/home', { session: rev.session })).data;
    assert.deepEqual([home.stats.total, home.stats.accepted, home.stats.highQuality, home.stats.waiting, home.stats.coins], [1, 1, 1, 0, 2]);
    const mine = home.reviews[0];
    assert.equal(mine.status, 'accepted');
    assert.equal(mine.highQuality, true);
    assert.equal(mine.feedback, 'Clear notes.');
    assert.equal(mine.yours.feedback, 'Fun!');
    assert.equal(mine.sent.feedback, 'Fun! The second level is great.');
    assert.equal(mine.note, undefined);
    assert.ok(!JSON.stringify(home).includes('Only for admins.'));
    assert.equal(home.toCheck, undefined);
    const adminHome = (await call('GET', '/api/review/home', { session: admin.session })).data;
    assert.equal(adminHome.reviewers.find((x) => x.username === rev.username).coins, 2);
    assert.equal(adminHome.toCheck.length, 0);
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
    // The separate Justification fields, as Ari sends them; the override stays empty, so Airtable's formula joins them.
    assert.equal(f['Optional - Override Hours Spent Justification'], undefined);
    const [y, mo, d] = new Date().toISOString().slice(0, 10).split('-').map(Number);
    assert.match(f['Justification - Hackatime Project Name(s) + Date Range(s)'], new RegExp(`^jumpy \\d+/\\d+/\\d{4}-${mo}/${d}/${y}, jumpy-desktop \\d+/\\d+/\\d{4}-${mo}/${d}/${y}$`));
    assert.equal(f['Justification - Submitter Hackatime ID'], String(ada.hackatimeId));
    assert.equal(f['Justification - Specific Technical Features'], FEATURES);
    assert.equal(f['Justification - Deflation Justification'], 'Deflated from 3.3 hours to 3 hours. Not counting the desktop project.');
    assert.match(f['Justification - Additional Justification'], /^3 hours approved on .* UTC by .*\. Hackatime tracked 3\.3 hours of new time for this ship\.\n\nJustification notes: Played it through twice/);
    assert.equal(f['Justification - Lapse Links, comma-separated'], undefined);
    assert.match(f.Description, /^Jumpy\n\nJump over more things\./);
    assert.equal(f['How did you hear about this?'], 'A friend');
    assert.equal(f['How can we improve?'], 'More examples');
    // The ship's own screenshot, not the cover.
    assert.equal(f.Screenshot[0].url, `${BASE}/api/games/${game.id}/ships/${ship.id}/screenshot.png`);
    assert.deepEqual([...(await call('GET', `/api/games/${game.id}/ships/${ship.id}/screenshot.png`)).data], [...coverPng(3)]);
    const q = await db.get('SELECT record_id FROM sync_queue WHERE ship_id = $1', ship.id);
    assert.match(q.record_id, /^rec/);
  });
  await test('a ship from before screenshots gets the cover as its screenshot, which stays when the cover changes', async () => {
    const s = await db.get('SELECT * FROM ships WHERE id = $1', ship.id);
    await db.run("DELETE FROM files WHERE ship_id = $1 AND kind = 'shipshot'", s.id);
    await db.run('UPDATE ships SET screenshot_ext = NULL WHERE id = $1', s.id);
    const cover = (await call('GET', `/api/games/${game.id}/thumbnail.png`)).data;
    assert.ok(await backfillShipScreenshots() >= 1);
    assert.equal(await backfillShipScreenshots(), 0);
    const url = `/api/games/${game.id}/ships/${s.id}/screenshot.png`;
    assert.deepEqual([...(await call('GET', url)).data], [...cover]);
    const r = await call('PUT', `/api/games/${game.id}/thumbnail`, { token: ada.token, body: coverPng(7), headers: { 'Content-Type': 'image/png' } });
    assert.equal(r.status, 200, JSON.stringify(r.data));
    assert.deepEqual([...(await call('GET', url)).data], [...cover]);
  });
  await test('a reviewer can’t review their own ship', async () => {
    const own = await person('rev3-t');
    await call('POST', `/api/admin/users/${own.username}/role`, { token: ADMIN, body: { role: 'reviewer' } });
    await connectHackatime(own);
    const g = await publish(own, { title: 'Reviewer game', hackatimeProject: 'revgame' });
    await giveRepo(own, g.data.id);
    ht.user(own.hackatimeId).projects.revgame = 2 * 3600;
    const s = await call('POST', `/api/games/${g.data.id}/ships`, { session: own.session, body: {} });
    assert.equal(s.status, 201, JSON.stringify(s.data));
    const r = await call('POST', `/api/review/ships/${s.data.ship.id}/approve`, { session: own.session, body: {} });
    assert.equal(r.status, 403);
    assert.equal(r.data.code, 'own-ship');
  });
  await test('shipping again needs a devlog, and counts only time since the last approved ship', async () => {
    let r = await call('POST', `/api/games/${game.id}/ships`, { session: ada.session, body: {} });
    assert.equal(r.status, 409);
    assert.equal(r.data.code, 'no-devlog');
    assert.equal((await call('GET', `/api/games/${game.id}`, { session: ada.session })).data.game.devlogSinceShip, false);
    const d = new FormData();
    d.append('body', 'Fixed the second level.');
    d.append('image', new Blob([png(4, 4)], { type: 'image/png' }), 'fix.png');
    assert.equal((await call('POST', `/api/games/${game.id}/devlogs`, { session: ada.session, body: d })).status, 201);
    assert.equal((await call('GET', `/api/games/${game.id}`, { session: ada.session })).data.game.devlogSinceShip, true);
    r = await call('POST', `/api/games/${game.id}/ships`, { session: ada.session, body: {} });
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
    assert.equal(r.status, 422);
    assert.equal(r.data.field, 'auditNote');
    const rejection = { feedback: 'The game crashes on level 2.', auditNote: 'Crashed twice on level 2.' };
    r = await call('POST', `/api/review/ships/${ship.id}/reject`, { session: rev2.session, body: rejection });
    assert.equal(r.status, 200);
    assert.equal(r.data.ship.status, 'pending');
    assert.equal((await call('GET', `/api/games/${game.id}/ships`, { session: ada.session })).data.ships[0].status, 'pending');
    r = await sendOut(ship.id, 'reject', rejection);
    assert.equal(r.data.ship.auditNote, 'Crashed twice on level 2.');
    assert.equal(r.data.ship.reviewer, (await db.get('SELECT COALESCE(display_name, username) AS n FROM users WHERE id = (SELECT id FROM users WHERE username = $1)', rev2.username)).n);
    assert.equal(r.data.ship.final, false);
    const mine = await call('GET', `/api/games/${game.id}/ships`, { session: ada.session });
    assert.equal(mine.data.ships[0].feedback, 'The game crashes on level 2.');
    // The notes are internal: the maker never sees them.
    assert.equal(mine.data.ships[0].auditNote, undefined);
    assert.ok(!JSON.stringify(mine.data).includes('Crashed twice'));
    r = await call('POST', `/api/games/${game.id}/ships`, { session: ada.session, body: {} });
    assert.equal(r.status, 201);
    ship = r.data.ship;
  });
  await test('a second approval makes a second record: only the new hours, and what it updates', async () => {
    at.failNext = 1;
    const body = { feedback: 'Fixed, nice.', features: FEATURES, auditNote: AUDIT };
    assert.equal((await call('POST', `/api/review/ships/${ship.id}/approve`, { session: rev2.session, body })).status, 200);
    await sendOut(ship.id, 'approve', body);
    const rec = await eventually(() => recordOfShip(ship.id), 'the second record', 8000);
    assert.equal(at.records.size, 2);
    const f = rec.fields;
    // A whole record, as the first ship's, with only this ship's hours.
    assert.equal(f['Code URL'], 'https://github.com/ada/jumpy');
    assert.equal(f['First Name'], 'ada-t');
    assert.equal(f['Optional - Override Hours Spent'], 2);
    assert.equal(f['Optional - Override Hours Spent Justification'], undefined);
    assert.equal(f['Justification - Specific Technical Features'], FEATURES);
    assert.equal(f['Justification - Deflation Justification'], undefined);
    // tty's update statement, and the duplicate justification, which Unified's automation asks for.
    assert.match(f['Justification - Additional Justification'], /^This is an update to a project previously submitted to the same program\. It was previously approved for 3 hours\. The submitter has since: .* Approving 2 hours for the update only, tracked after the previous approval\.\n\n2 hours approved on .* UTC by /);
    assert.match(f['Optional - Override Duplicate Justification'], /^This updates an earlier Cupid ship of this game \(\d+\/\d+\/\d{4}, 3 hours\)\. This record claims only the 2 hours since then, \d+\/\d+\/\d{4}-\d+\/\d+\/\d{4}\.$/);
    // The first record is as it was.
    const first = [...at.records.values()].find((x) => x !== rec);
    assert.equal(first.fields['Optional - Override Hours Spent'], 3);
    assert.equal(first.fields['Optional - Override Duplicate Justification'], undefined);
    const sync = await call('GET', '/api/admin/sync', { token: ADMIN });
    assert.ok(sync.data.jobs.every((j) => j.status === 'done'), JSON.stringify(sync.data.jobs));
    assert.ok(sync.data.jobs.some((j) => j.attempts === 2));
  });
  await test('sending a record again updates it, and clears what no longer applies', async () => {
    const job = (await call('GET', '/api/admin/sync', { token: ADMIN })).data.jobs.find((j) => j.shipId === ship.id);
    const id = job.recordId;
    at.records.get(id).fields['Optional - Override Hours Spent Justification'] = 'Old text';
    at.records.get(id).fields['Justification - Deflation Justification'] = 'Old deflation';
    const r = await call('POST', `/api/admin/sync/${job.id}/retry`, { token: ADMIN });
    assert.equal(r.status, 200, JSON.stringify(r.data));
    assert.equal(r.data.recordId, id);
    assert.equal(at.records.size, 2);
    const patch = at.requests.filter((q) => q.method === 'PATCH' && q.table === 'YSWS Project Submission').at(-1);
    assert.equal(patch.id, id);
    assert.equal(patch.body.fields['Optional - Override Hours Spent Justification'], null);
    const f = at.records.get(id).fields;
    assert.equal(f['Optional - Override Hours Spent'], 2);
    assert.equal('Optional - Override Hours Spent Justification' in f, false);
    assert.equal('Justification - Deflation Justification' in f, false);
    assert.match(f['Optional - Override Duplicate Justification'], /^This updates an earlier Cupid ship/);
  });

  section('Coins and the shop');
  let item;
  let limited;
  await test('only admins make items', async () => {
    assert.equal((await call('POST', '/api/admin/shop/items', { session: ada.session, body: { name: 'x', price: 1 } })).status, 403);
    let r = await call('POST', '/api/admin/shop/items', { session: admin.session, body: { name: 'Sticker pack', description: 'Ten stickers.', price: 20, stock: 1, color: 'yellow' } });
    assert.equal(r.status, 201, JSON.stringify(r.data));
    item = r.data.item;
    r = await call('POST', '/api/admin/shop/items', { token: ADMIN, body: { name: 'Pin', price: 5, maxPerUser: 1 } });
    limited = r.data.item;
    assert.equal((await call('POST', '/api/admin/shop/items', { token: ADMIN, body: { name: 'Less than free', price: -1 } })).status, 422);
    const pic = await call('PUT', `/api/admin/shop/items/${item.id}/image`, { token: ADMIN, body: png(3, 3), headers: { 'Content-Type': 'image/png' } });
    assert.equal(pic.status, 200, JSON.stringify(pic.data));
    assert.equal((await call('GET', new URL(pic.data.item.image).pathname)).status, 200);
  });
  await test('the shop lists items, and your coins', async () => {
    const r = await call('GET', '/api/shop', { session: ada.session });
    assert.equal(r.data.items.length, 2);
    assert.equal(r.data.me.coins, 56);
    assert.equal(r.data.me.eligible, true);
  });
  await test('ordering takes coins and stock, and seals the address on the order', async () => {
    const r = await call('POST', `/api/shop/items/${item.id}/order`, { session: ada.session });
    assert.equal(r.status, 201, JSON.stringify(r.data));
    assert.equal(r.data.coins, 36);
    const row = await db.get('SELECT address FROM orders WHERE id = $1', r.data.order.id);
    assert.match(row.address, /^v1\./);
    assert.ok(!row.address.includes('Falls'));
    assert.equal((await db.get('SELECT stock FROM shop_items WHERE id = $1', item.id)).stock, 0);
  });
  await test('sold out, the per-person limit, and not enough coins', async () => {
    let r = await call('POST', `/api/shop/items/${item.id}/order`, { session: ada.session });
    assert.equal(r.data.code, 'sold-out');
    assert.equal((await call('POST', `/api/shop/items/${limited.id}/order`, { session: ada.session })).status, 201);
    r = await call('POST', `/api/shop/items/${limited.id}/order`, { session: ada.session });
    assert.equal(r.data.code, 'limit');
    const poor = await signUp('poor-t');
    r = await call('POST', `/api/shop/items/${limited.id}/order`, { session: poor.session });
    assert.equal(r.status, 409);
    assert.equal(r.data.code, 'not-enough-coins');
  });
  await test('not eligible, or no address on Hack Club: no order', async () => {
    const p = await signUp('noaddr-t', { overrides: { addresses: [] } });
    await call('POST', `/api/admin/users/${p.username}/coins`, { token: ADMIN, body: { delta: 100, note: 'Testing' } });
    let r = await call('POST', `/api/shop/items/${limited.id}/order`, { session: p.session });
    assert.equal(r.status, 409);
    assert.equal(r.data.code, 'no-address');
    const q = await signUp('inel-t', { overrides: { verification_status: 'pending' } });
    await call('POST', `/api/admin/users/${q.username}/coins`, { token: ADMIN, body: { delta: 100, note: 'Testing' } });
    r = await call('POST', `/api/shop/items/${limited.id}/order`, { session: q.session });
    assert.equal(r.status, 403);
    assert.equal(r.data.code, 'not-eligible');
  });
  await test('a free item that needs an approved ship, and a digital item that needs no address', async () => {
    const free = (await call('POST', '/api/admin/shop/items', { token: ADMIN, body: { name: 'Sticker pack', price: 0, needsShip: true, maxPerUser: 1 } })).data.item;
    const card = (await call('POST', '/api/admin/shop/items', { token: ADMIN, body: { name: 'Gift card', price: 10, digital: true } })).data.item;
    assert.equal(free.needsShip, true);
    assert.equal(card.digital, true);
    // No approved ship yet: no stickers.
    const p = await signUp('noship-t', { overrides: { addresses: [] } });
    assert.equal((await call('GET', '/api/shop', { session: p.session })).data.me.shipped, false);
    let r = await call('POST', `/api/shop/items/${free.id}/order`, { session: p.session });
    assert.equal(r.data.code, 'needs-ship');
    // A digital item without an address on Hack Club: fine, with just the name and email sealed.
    await call('POST', `/api/admin/users/${p.username}/coins`, { token: ADMIN, body: { delta: 10, note: 'Testing' } });
    r = await call('POST', `/api/shop/items/${card.id}/order`, { session: p.session });
    assert.equal(r.status, 201, JSON.stringify(r.data));
    assert.equal(r.data.coins, 0);
    const digitalOrder = r.data.order;
    // Ada has an approved ship: the stickers are free, once.
    assert.equal((await call('GET', '/api/shop', { session: ada.session })).data.me.shipped, true);
    const before = (await call('GET', '/api/account/ledger', { session: ada.session })).data.coins;
    r = await call('POST', `/api/shop/items/${free.id}/order`, { session: ada.session });
    assert.equal(r.status, 201, JSON.stringify(r.data));
    assert.equal(r.data.coins, before);
    assert.equal((await call('POST', `/api/shop/items/${free.id}/order`, { session: ada.session })).data.code, 'limit');
    // Rejecting a free order refunds nothing and doesn't fail; the digital one refunds its coins.
    assert.equal((await call('POST', `/api/admin/orders/${r.data.order.id}/reject`, { token: ADMIN, body: { note: 'Testing' } })).status, 200);
    assert.equal((await call('POST', `/api/admin/orders/${digitalOrder.id}/reject`, { token: ADMIN, body: { note: 'Testing' } })).status, 200);
    assert.equal((await call('GET', '/api/account/ledger', { session: p.session })).data.coins, 10);
    // An item whose first one is free after a ship: full price before shipping,
    // free once for Ada, then its price again.
    const pack = (await call('POST', '/api/admin/shop/items', { token: ADMIN, body: { name: 'More stickers', price: 5, firstFree: true } })).data.item;
    assert.equal(pack.firstFree, true);
    assert.deepEqual((await call('GET', '/api/shop', { session: p.session })).data.me.free, []);
    // Without an approved ship, the first one can't be had at all, not even for coins.
    await call('POST', `/api/admin/users/${p.username}/coins`, { token: ADMIN, body: { delta: 5, note: 'Testing' } });
    assert.equal((await call('POST', `/api/shop/items/${pack.id}/order`, { session: p.session })).data.code, 'needs-ship');
    await call('POST', `/api/admin/users/${p.username}/coins`, { token: ADMIN, body: { delta: -5, note: 'Testing' } });
    assert.deepEqual((await call('GET', '/api/shop', { session: ada.session })).data.me.free, [pack.id]);
    const coins = (await call('GET', '/api/account/ledger', { session: ada.session })).data.coins;
    const one = await call('POST', `/api/shop/items/${pack.id}/order`, { session: ada.session });
    assert.equal(one.data.order.price, 0);
    assert.equal(one.data.coins, coins);
    assert.deepEqual((await call('GET', '/api/shop', { session: ada.session })).data.me.free, []);
    const two = await call('POST', `/api/shop/items/${pack.id}/order`, { session: ada.session });
    assert.equal(two.data.order.price, 5);
    assert.equal(two.data.coins, coins - 5);
    for (const o of [one, two]) await call('POST', `/api/admin/orders/${o.data.order.id}/reject`, { token: ADMIN, body: { note: 'Testing' } });
    assert.equal((await call('GET', '/api/account/ledger', { session: ada.session })).data.coins, coins);
    await call('PATCH', `/api/admin/shop/items/${pack.id}`, { token: ADMIN, body: { active: false } });
    // People pin the items they want; signed out, they can't.
    assert.equal((await call('PUT', `/api/shop/items/${card.id}/pin`)).status, 401);
    assert.equal((await call('PUT', `/api/shop/items/${card.id}/pin`, { session: p.session })).data.pinned, true);
    assert.equal((await call('PUT', `/api/shop/items/${card.id}/pin`, { session: p.session })).status, 200);
    assert.deepEqual((await call('GET', '/api/shop', { session: p.session })).data.me.pins, [card.id]);
    assert.equal((await call('DELETE', `/api/shop/items/${card.id}/pin`, { session: p.session })).data.pinned, false);
    assert.deepEqual((await call('GET', '/api/shop', { session: p.session })).data.me.pins, []);
    // Pinned items first, then the rest by price.
    assert.equal((await call('PATCH', `/api/admin/shop/items/${card.id}`, { token: ADMIN, body: { pinned: true } })).data.item.pinned, true);
    const listed = (await call('GET', '/api/shop')).data.items;
    assert.equal(listed[0].name, 'Gift card');
    const rest = listed.slice(1).map((x) => x.price);
    assert.deepEqual(rest, [...rest].sort((a, b) => a - b));
    for (const it of [free, card]) await call('PATCH', `/api/admin/shop/items/${it.id}`, { token: ADMIN, body: { active: false } });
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
    assert.equal((await call('GET', '/api/account/ledger', { session: ada.session })).data.coins, 51);
    assert.equal((await db.get('SELECT stock FROM shop_items WHERE id = $1', item.id)).stock, 1);
    r = await call('POST', `/api/admin/orders/${second.id}/fulfil`, { session: admin.session, body: { note: 'Tracking 1Z999' } });
    assert.equal(r.status, 200);
    assert.equal((await db.get('SELECT address FROM orders WHERE id = $1', second.id)).address, null);
    const mine = await call('GET', '/api/account/orders', { session: ada.session });
    // (The others are the free items from the test before.)
    assert.deepEqual(mine.data.orders.map((x) => x.status).sort(), ['fulfilled', 'rejected', 'rejected', 'rejected', 'rejected']);
    assert.equal((await call('POST', `/api/admin/orders/${second.id}/fulfil`, { session: admin.session, body: {} })).status, 409);
  });
  await test('a correction shows in the ledger with its reason; a short balance stays honest', async () => {
    const r = await call('POST', `/api/admin/users/${ada.username}/coins`, { session: admin.session, body: { delta: -10, note: 'Double-counted ship' } });
    assert.equal(r.data.coins, 41);
    assert.equal((await call('POST', `/api/admin/users/${ada.username}/coins`, { session: admin.session, body: { delta: 5 } })).status, 422);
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
    await giveRepo(p, g.data.id);
    ht.user(p.hackatimeId).projects.bannedp = 4 * 3600;
    const s = await call('POST', `/api/games/${g.data.id}/ships`, { session: p.session, body: {} });
    assert.equal(s.status, 201);
    const r = await call('POST', `/api/admin/users/${p.username}/ban`, { session: admin.session, body: { reason: 'spam' } });
    assert.equal(r.status, 200);
    assert.equal((await call('GET', '/api/account', { session: p.session })).data.user, null);
    assert.equal((await call('GET', `/api/games/${g.data.id}`)).status, 404);
    assert.equal((await db.get('SELECT status FROM ships WHERE id = $1', s.data.ship.id)).status, 'rejected');
    const cb = await hackclubCallback('ban-t');
    assert.match(cb.headers.get('location'), /^\/signin\?error=/);
    assert.equal((await call('POST', `/api/admin/users/${p.username}/unban`, { token: ADMIN })).status, 200);
    assert.equal((await call('GET', `/api/games/${g.data.id}`)).status, 200);
  });
  await test('admins can’t demote or ban themselves', async () => {
    assert.equal((await call('POST', `/api/admin/users/${admin.username}/role`, { session: admin.session, body: { role: 'user' } })).status, 409);
    assert.equal((await call('POST', `/api/admin/users/${admin.username}/ban`, { session: admin.session, body: {} })).status, 409);
  });
  await test('only admins see an email, live from Hack Club; it’s logged and never kept', async () => {
    const p = await signUp('mail-t');
    const url = `/api/admin/users/${p.username}/email`;
    for (const who of [{}, { session: p.session }, { session: rev.session }]) {
      const r = await call('GET', url, who);
      assert.ok([401, 403].includes(r.status), String(r.status));
      assert.ok(!JSON.stringify(r.data).includes('@example.test'));
    }
    let r = await call('GET', url, { session: admin.session });
    assert.equal(r.status, 200, JSON.stringify(r.data));
    assert.deepEqual(r.data, { username: p.username, email: 'mail-t@example.test' });
    assert.match(r.headers.get('cache-control'), /no-store/);
    const log = await db.get("SELECT * FROM admin_log WHERE action = 'view-email' ORDER BY id DESC LIMIT 1");
    assert.equal(log.target, `user:${p.username}`);
    const row = await db.get('SELECT * FROM users WHERE username = $1', p.username);
    assert.ok(!JSON.stringify([log, row]).includes('@example.test'), 'kept nowhere');
    // Not in the people list, their profile or the page for one account either.
    for (const path of [`/api/admin/users?q=${p.username}`, `/api/admin/users/${p.username}`, `/api/users/${p.username}`]) {
      assert.ok(!JSON.stringify((await call('GET', path, { session: admin.session })).data).includes('@example.test'), path);
    }
    assert.equal((await call('GET', '/api/admin/users/nobody-here/email', { session: admin.session })).status, 404);
    // Their Hack Club sign-in ran out: the admin reads what to do about it.
    await db.run('UPDATE users SET hackclub_token = NULL WHERE username = $1', p.username);
    r = await call('GET', url, { session: admin.session });
    assert.equal(r.status, 409);
    assert.equal(r.data.code, 'hackclub-reconnect');
    assert.match(r.data.error, new RegExp(`once @${p.username} signs in to Cupid again`));
    assert.equal((await db.get("SELECT COUNT(*)::int AS n FROM admin_log WHERE action = 'view-email' AND target = $1", `user:${p.username}`)).n, 1);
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
    for (const a of ['approve', 'reject', 'role', 'ban', 'unban', 'shop-create', 'order-fulfil', 'order-reject', 'view-address', 'coins']) assert.ok(actions.has(a), a);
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

// ---------------------------------------------------------------------------
// Requests that race each other. On PGlite (one connection) transactions
// run one at a time, so these check that each decision is made inside one
// (and not on a value read before it); on PostgreSQL (TEST_DATABASE_URL)
// they also exercise the row locks.

const statuses = (rs) => rs.map((r) => r.status).sort((a, b) => a - b);

async function raceTests() {
  section('Requests at the same moment');
  await test('two orders that together cost more than the coins: only one goes through', async () => {
    const p = await signUp();
    await call('POST', `/api/admin/users/${p.username}/coins`, { token: ADMIN, body: { delta: 30, note: 'Race' } });
    const items = [];
    for (const name of ['Race A', 'Race B']) items.push((await call('POST', '/api/admin/shop/items', { token: ADMIN, body: { name, price: 20 } })).data.item);
    const rs = await Promise.all(items.map((it) => call('POST', `/api/shop/items/${it.id}/order`, { session: p.session })));
    assert.deepEqual(statuses(rs), [201, 409], JSON.stringify(rs.map((r) => r.data)));
    assert.equal(rs.find((r) => r.status === 409).data.code, 'not-enough-coins');
    assert.equal((await call('GET', '/api/account/ledger', { session: p.session })).data.coins, 10);
    assert.equal((await db.get('SELECT COUNT(*) AS n FROM orders o JOIN users u ON u.id = o.user_id WHERE u.username = $1', p.username)).n, 1);
  });
  await test('two people ordering the last one at once: one gets it, and stock stays at 0', async () => {
    const people = [await signUp(), await signUp()];
    for (const x of people) await call('POST', `/api/admin/users/${x.username}/coins`, { token: ADMIN, body: { delta: 50, note: 'Race' } });
    const it = (await call('POST', '/api/admin/shop/items', { token: ADMIN, body: { name: 'The last one', price: 5, stock: 1 } })).data.item;
    const rs = await Promise.all(people.map((x) => call('POST', `/api/shop/items/${it.id}/order`, { session: x.session })));
    assert.deepEqual(statuses(rs), [201, 409], JSON.stringify(rs.map((r) => r.data)));
    assert.equal(rs.find((r) => r.status === 409).data.code, 'sold-out');
    assert.equal((await db.get('SELECT stock FROM shop_items WHERE id = $1', it.id)).stock, 0);
    const loser = people[rs.findIndex((r) => r.status === 409)];
    assert.equal((await call('GET', '/api/account/ledger', { session: loser.session })).data.coins, 50);
  });
  await test('the limit per person holds for two orders at once', async () => {
    const p = await signUp();
    await call('POST', `/api/admin/users/${p.username}/coins`, { token: ADMIN, body: { delta: 50, note: 'Race' } });
    const it = (await call('POST', '/api/admin/shop/items', { token: ADMIN, body: { name: 'One each', price: 5, maxPerUser: 1 } })).data.item;
    const rs = await Promise.all([1, 2].map(() => call('POST', `/api/shop/items/${it.id}/order`, { session: p.session })));
    assert.deepEqual(statuses(rs), [201, 409], JSON.stringify(rs.map((r) => r.data)));
    assert.equal(rs.find((r) => r.status === 409).data.code, 'limit');
    assert.equal((await call('GET', '/api/account/ledger', { session: p.session })).data.coins, 45);
  });

  let racer;
  let raceShip;
  await test('two ships of one game at once: one waits for review, the other is refused', async () => {
    racer = await person(uniqueName('racer'));
    await connectHackatime(racer);
    const project = `race-${racer.username}`;
    const g = await publish(racer, { title: 'Race game', hackatimeProject: project });
    assert.equal(g.status, 201, JSON.stringify(g.data));
    await giveRepo(racer, g.data.id);
    ht.user(racer.hackatimeId).projects[project] = 3 * 3600;
    const rs = await Promise.all([1, 2].map(() => call('POST', `/api/games/${g.data.id}/ships`, { session: racer.session, body: {} })));
    assert.deepEqual(statuses(rs), [201, 409], JSON.stringify(rs.map((r) => r.data)));
    assert.equal(rs.find((r) => r.status === 409).data.code, 'pending');
    raceShip = rs.find((r) => r.status === 201).data.ship;
    assert.equal((await db.get("SELECT COUNT(*) AS n FROM ships WHERE game_id = $1 AND status = 'pending'", g.data.id)).n, 1);
    assert.equal((await db.get("SELECT COUNT(*) AS n FROM files WHERE kind = 'ship' AND ship_id IN (SELECT id FROM ships WHERE game_id = $1)", g.data.id)).n, 1);
  });

  const reviewers = [];
  await test('two reviewers claiming one ship at once: one holds it, the other can’t decide it', async () => {
    for (let i = 0; i < 2; i++) {
      const r = await signUp();
      assert.equal((await call('POST', `/api/admin/users/${r.username}/role`, { token: ADMIN, body: { role: 'reviewer' } })).status, 200);
      reviewers.push(r);
    }
    const rs = await Promise.all(reviewers.map((r) => call('POST', `/api/review/ships/${raceShip.id}/claim`, { session: r.session })));
    assert.deepEqual(statuses(rs), [200, 409], JSON.stringify(rs.map((r) => r.data)));
    const holder = reviewers[rs.findIndex((r) => r.status === 200)];
    const other = reviewers.find((r) => r !== holder);
    const r = await call('POST', `/api/review/ships/${raceShip.id}/approve`, { session: other.session, body: { features: FEATURES, auditNote: AUDIT } });
    assert.equal(r.data.code, 'claimed');
    assert.equal((await call('POST', `/api/review/ships/${raceShip.id}/release`, { session: holder.session })).status, 200);
  });
  await test('two reviewers approving one ship at once: approved once, coins and the YSWS job once', async () => {
    const body = { features: FEATURES, auditNote: AUDIT };
    const rs = await Promise.all(reviewers.map((r) => call('POST', `/api/review/ships/${raceShip.id}/approve`, { session: r.session, body })));
    assert.deepEqual(statuses(rs), [200, 409], JSON.stringify(rs.map((r) => r.data)));
    assert.equal(rs.find((r) => r.status === 409).data.code, 'checking');
    assert.equal((await db.get("SELECT COUNT(*) AS n FROM reviews WHERE ship_id = $1 AND status = 'pending'", raceShip.id)).n, 1);
    const both = await Promise.all([0, 1].map(() => call('POST', `/api/review/ships/${raceShip.id}/approve`, { token: ADMIN, body: { ...body, check: { grade: 'accepted' } } })));
    assert.deepEqual(statuses(both), [200, 409], JSON.stringify(both.map((r) => r.data)));
    assert.equal((await db.get("SELECT COUNT(*) AS n FROM ledger WHERE ref = $1 AND reason = 'ship'", `ship:${raceShip.id}`)).n, 1);
    assert.equal((await db.get('SELECT COUNT(*) AS n FROM sync_queue WHERE ship_id = $1', raceShip.id)).n, 1);
    assert.equal((await call('GET', '/api/account/ledger', { session: racer.session })).data.coins, 30);
  });
  await test('eight publishes at once against a limit of six: six go through', async () => {
    const p = await person(uniqueName('burst'));
    const rs = await Promise.all(Array.from({ length: 8 }, (_, i) => publish(p, { title: `Burst ${i}` })));
    assert.deepEqual(statuses(rs), [201, 201, 201, 201, 201, 201, 429, 429]);
  });
  await test('two sync workers at once (two pods) send each approved ship once', async () => {
    await eventually(async () => !(await db.get("SELECT 1 FROM sync_queue WHERE status = 'waiting'")), 'the queue to empty');
    stopSyncWorker();
    try {
      await sleep(200);
      const games = [];
      for (let i = 0; i < 3; i++) {
        const project = `sync-${racer.username}-${i}`;
        const g = await publish(racer, { title: `Sync race ${i}`, hackatimeProject: project });
        await giveRepo(racer, g.data.id);
        ht.user(racer.hackatimeId).projects[project] = 2 * 3600;
        const s = await call('POST', `/api/games/${g.data.id}/ships`, { session: racer.session, body: {} });
        assert.equal(s.status, 201, JSON.stringify(s.data));
        assert.equal((await call('POST', `/api/review/ships/${s.data.ship.id}/approve`, { token: ADMIN, body: { features: FEATURES, auditNote: AUDIT } })).status, 200);
        games.push(g.data.id);
      }
      const posts = () => at.requests.filter((q) => q.method === 'POST').length;
      const before = posts();
      const done = await Promise.all([syncDue(siteConfig), syncDue(siteConfig)]);
      assert.equal(done[0] + done[1], 3);
      assert.equal(posts() - before, 3);
      for (const id of games) assert.match((await db.get('SELECT q.record_id FROM sync_queue q JOIN ships s ON s.id = q.ship_id WHERE s.game_id = $1', id)).record_id, /^rec/);
      assert.equal((await db.get("SELECT COUNT(*) AS n FROM sync_queue WHERE status <> 'done'")).n, 0);
    } finally {
      startSyncWorker(siteConfig);
    }
  });
}

// ---------------------------------------------------------------------------
// Files, in whichever store the site uses (run once for each)

async function fileChecks(label) {
  const inR2 = label === 'R2';
  section(`Files in ${label}`);
  const refusedBefore = r2.refused.length;
  const objects = (prefix) => [...r2.objects.keys()].filter((k) => k.startsWith(prefix));
  const count = async (sql, ...p) => (await db.get(sql, ...p)).n;
  await test(`the site says at start that files go to ${label}`, async () => {
    assert.ok(serverLog.some((l) => l.startsWith(inR2 ? 'Files: Cloudflare R2' : 'Files: in PostgreSQL')), serverLog.filter((l) => l.startsWith('Files')).join('\n'));
  });
  const maker = await person(uniqueName(inR2 ? 'filesr' : 'filesd'));
  await connectHackatime(maker);
  const project = `files-${maker.username}`;
  // Bigger than the 1 MiB slices PostgreSQL files are sent in.
  const first = love({ 'big.bin': new Uint8Array(randomBytes(1536 * 1024 + 77)) });
  const cover = coverPng(3);
  let g;
  await test('a published .love downloads byte-identical, with its type, length and ETag (and HEAD)', async () => {
    const r = await publish(maker, { title: `Files in ${label}`, hackatimeProject: project }, first, cover);
    assert.equal(r.status, 201, JSON.stringify(r.data));
    g = r.data.game;
    const path = new URL(g.gameUrl).pathname;
    const f = await call('GET', path);
    assert.equal(f.status, 200);
    assert.equal(f.headers.get('content-type'), 'application/octet-stream');
    assert.equal(f.headers.get('content-length'), String(first.length));
    assert.equal(f.headers.get('etag'), `"${sha256(first)}"`);
    assert.ok(Buffer.from(f.data).equals(Buffer.from(first)), 'the bytes differ');
    const head = await call('HEAD', path);
    assert.equal(head.status, 200);
    assert.equal(head.headers.get('content-length'), String(first.length));
    assert.equal(head.data.length, 0);
    assert.equal(await count('SELECT COUNT(*) AS n FROM files WHERE game_id = $1 AND backend = $2', g.id, inR2 ? 'r2' : 'db'), 2);
    if (inR2) assert.equal(objects(`games/${g.id}/`).length, 2);
    else assert.equal(await count('SELECT COUNT(*) AS n FROM files f JOIN file_blobs b ON b.key = f.key WHERE f.game_id = $1', g.id), 2);
  });
  await test('a thumbnail has an ETag and answers 304 when it hasn’t changed', async () => {
    const path = `/api/games/${g.id}/thumbnail.png`;
    const t = await call('GET', path);
    assert.equal(t.status, 200);
    assert.equal(t.headers.get('content-type'), 'image/png');
    assert.ok(Buffer.from(t.data).equals(Buffer.from(cover)));
    const etag = t.headers.get('etag');
    assert.equal(etag, `"${sha256(cover)}"`);
    const gets = r2.requests.filter((q) => q.method === 'GET').length;
    const again = await call('GET', path, { headers: { 'If-None-Match': etag } });
    assert.equal(again.status, 304);
    assert.equal(again.data.length, 0);
    assert.equal(again.headers.get('etag'), etag);
    assert.equal(r2.requests.filter((q) => q.method === 'GET').length, gets, 'a 304 went to R2');
    assert.equal((await call('GET', path, { headers: { 'If-None-Match': '"something-else"' } })).status, 200);
  });
  let shipped;
  await test('a ship keeps the .love as it was shipped, after the game is updated', async () => {
    await giveRepo(maker, g.id);
    ht.user(maker.hackatimeId).projects[project] = 2 * 3600;
    const s = await call('POST', `/api/games/${g.id}/ships`, { session: maker.session, body: {} });
    assert.equal(s.status, 201, JSON.stringify(s.data));
    shipped = s.data.ship;
    const second = love({ 'main.lua': 'function love.draw() end -- the second version\n' });
    const u = await call('PUT', `/api/games/${g.id}`, { token: maker.token, body: form({ title: `Files in ${label}`, description: 'Smaller now.' }, second, null) });
    assert.equal(u.status, 200, JSON.stringify(u.data));
    const now = await call('GET', new URL(g.gameUrl).pathname);
    assert.ok(Buffer.from(now.data).equals(Buffer.from(second)));
    assert.equal(now.headers.get('etag'), `"${sha256(second)}"`);
    const old = await call('GET', new URL(shipped.fileUrl).pathname);
    assert.equal(old.status, 200);
    assert.ok(Buffer.from(old.data).equals(Buffer.from(first)), 'the ship’s .love changed');
    assert.equal(old.headers.get('etag'), `"${sha256(first)}"`);
    // The replaced .love is gone; the thumbnail stayed.
    assert.equal(await count('SELECT COUNT(*) AS n FROM files WHERE game_id = $1', g.id), 2);
    if (inR2) await eventually(() => objects(`games/${g.id}/`).length === 2, 'the replaced .love to leave R2');
    else assert.equal(await count('SELECT COUNT(*) AS n FROM file_blobs WHERE key LIKE $1', `games/${g.id}/%`), 2);
  });
  let devlogId;
  await test('devlog screenshots and shop pictures round-trip; a new picture replaces the old', async () => {
    const shot = png(5, 4);
    const f = new FormData();
    f.append('body', 'A screenshot.');
    f.append('image', new Blob([shot], { type: 'image/png' }), 'shot.png');
    const d = await call('POST', `/api/games/${g.id}/devlogs`, { session: maker.session, body: f });
    assert.equal(d.status, 201, JSON.stringify(d.data));
    devlogId = d.data.devlog.id;
    const img = await call('GET', new URL(d.data.devlog.image).pathname);
    assert.equal(img.status, 200);
    assert.equal(img.headers.get('content-type'), 'image/png');
    assert.ok(Buffer.from(img.data).equals(Buffer.from(shot)));
    const item = (await call('POST', '/api/admin/shop/items', { token: ADMIN, body: { name: `Picture in ${label}`, price: 3 } })).data.item;
    for (const pic of [png(6, 6, () => [200, 10, 10]), png(7, 7, () => [10, 200, 10])]) {
      const up = await call('PUT', `/api/admin/shop/items/${item.id}/image`, { token: ADMIN, body: pic, headers: { 'Content-Type': 'image/png' } });
      assert.equal(up.status, 200, JSON.stringify(up.data));
      const back = await call('GET', new URL(up.data.item.image).pathname);
      assert.ok(Buffer.from(back.data).equals(Buffer.from(pic)));
    }
    assert.equal(await count('SELECT COUNT(*) AS n FROM files WHERE shop_item_id = $1', item.id), 1);
    if (inR2) await eventually(() => objects(`shop/${item.id}-`).length === 1, 'the old picture to leave R2');
    const del = await call('DELETE', `/api/admin/shop/items/${item.id}`, { token: ADMIN });
    assert.equal(del.data.deleted, true);
    assert.equal(await count('SELECT COUNT(*) AS n FROM files WHERE key LIKE $1', `shop/${item.id}-%`), 0);
    if (inR2) await eventually(() => objects(`shop/${item.id}-`).length === 0, 'the picture to leave R2');
  });
  await test('an avatar round-trips; a new one replaces the old; removing it, or the account, deletes its file', async () => {
    const p = await person(uniqueName(inR2 ? 'avatarr' : 'avatard'));
    const id = (await db.get('SELECT id FROM users WHERE username = $1', p.username)).id;
    const a = png(64, 64, () => [1, 2, 3]);
    const b = png(64, 64, () => [4, 5, 6]);
    let r = await putAvatar(p, a);
    assert.equal(r.status, 200, JSON.stringify(r.data));
    let img = await call('GET', new URL(r.data.avatar).pathname);
    assert.equal(img.headers.get('etag'), `"${sha256(a)}"`);
    assert.ok(Buffer.from(img.data).equals(Buffer.from(a)));
    assert.equal(await count('SELECT COUNT(*) AS n FROM files WHERE user_id = $1 AND backend = $2', id, inR2 ? 'r2' : 'db'), 1);
    if (inR2) assert.equal(objects(`avatars/${id}-`).length, 1);
    r = await putAvatar(p, b);
    img = await call('GET', new URL(r.data.avatar).pathname);
    assert.ok(Buffer.from(img.data).equals(Buffer.from(b)));
    assert.equal(await count('SELECT COUNT(*) AS n FROM files WHERE user_id = $1', id), 1);
    if (inR2) await eventually(() => objects(`avatars/${id}-`).length === 1, 'the old avatar to leave R2');
    else assert.equal(await count('SELECT COUNT(*) AS n FROM file_blobs WHERE key LIKE $1', `avatars/${id}-%`), 1);
    assert.equal((await call('DELETE', '/api/account/avatar', { session: p.session })).status, 200);
    assert.equal(await count('SELECT COUNT(*) AS n FROM files WHERE user_id = $1', id), 0);
    if (inR2) await eventually(() => objects(`avatars/${id}-`).length === 0, 'the avatar to leave R2');
    assert.equal((await putAvatar(p, a)).status, 200);
    assert.equal((await call('DELETE', '/api/account', { session: p.session, body: { confirm: p.username } })).status, 200);
    assert.equal(await count('SELECT COUNT(*) AS n FROM files WHERE key LIKE $1', `avatars/${id}-%`), 0);
    if (inR2) await eventually(() => objects(`avatars/${id}-`).length === 0, 'the avatar to leave R2 with the account');
  });
  await test('deleting a game deletes its files, its ship’s and its devlogs’', async () => {
    const r = await call('DELETE', `/api/games/${g.id}`, { token: maker.token });
    assert.equal(r.status, 200, JSON.stringify(r.data));
    const keys = [`games/${g.id}/%`, `ships/${shipped.id}.%`, `devlogs/${devlogId}.%`];
    for (const k of keys) {
      assert.equal(await count('SELECT COUNT(*) AS n FROM files WHERE key LIKE $1', k), 0, k);
      assert.equal(await count('SELECT COUNT(*) AS n FROM file_blobs WHERE key LIKE $1', k), 0, k);
    }
    assert.equal((await call('GET', new URL(g.gameUrl).pathname)).status, 404);
    if (inR2) {
      await eventually(() => !objects(`games/${g.id}/`).length && !r2.objects.has(`ships/${shipped.id}.love`) && !objects(`devlogs/${devlogId}.`).length, 'the objects to leave R2');
      assert.equal(await count('SELECT COUNT(*) AS n FROM file_deletions'), 0);
    }
  });
  await test('deleting an account deletes its games’ files', async () => {
    const p = await person(uniqueName('leaver'));
    const r = await publish(p, { title: 'Soon gone' });
    assert.equal(r.status, 201);
    assert.equal(await count('SELECT COUNT(*) AS n FROM files WHERE game_id = $1', r.data.id), 2);
    assert.equal((await call('DELETE', '/api/account', { session: p.session, body: { confirm: p.username } })).status, 200);
    assert.equal(await count('SELECT COUNT(*) AS n FROM files WHERE key LIKE $1', `games/${r.data.id}/%`), 0);
    if (inR2) await eventually(() => !objects(`games/${r.data.id}/`).length, 'the objects to leave R2');
  });
  if (inR2) {
    await test('every request the site sent R2 passed the stand-in’s signature check', async () => {
      assert.ok(r2.requests.length > 10);
      assert.equal(r2.refused.length, refusedBefore, JSON.stringify(r2.refused));
    });
  }
}

/** R2 itself: the signer, the stand-in's checks, and an upload that fails halfway. */
async function r2Checks() {
  section('R2 (signatures)');
  await test('the site’s SigV4 signer gives the signatures AWS publishes for its examples', async () => {
    const s3 = signRequest({
      method: 'GET', url: 'https://examplebucket.s3.amazonaws.com/test.txt', headers: { range: 'bytes=0-9' }, payloadHash: EMPTY_SHA256,
      accessKeyId: 'AKIAIOSFODNN7EXAMPLE', secretAccessKey: 'wJalrXUtnFEMI/K7MDENG/bPxRfiCYEXAMPLEKEY', region: 'us-east-1', date: new Date('2013-05-24T00:00:00Z'),
    });
    assert.match(s3.authorization, /SignedHeaders=host;range;x-amz-content-sha256;x-amz-date, Signature=f0e8bdb87c964420e857bd35b5d6ed310bd44f0170aba48dd91039c6036bdb41$/);
    const vanilla = signRequest({
      method: 'GET', url: 'https://example.amazonaws.com/', service: 'service',
      accessKeyId: 'AKIDEXAMPLE', secretAccessKey: 'wJalrXUtnFEMI/K7MDENG+bPxRfiCYEXAMPLEKEY', region: 'us-east-1', date: new Date('2015-08-30T12:36:00Z'),
    });
    assert.match(vanilla.authorization, /Signature=5fa00fa31553b73ebf1942676e86291e8372ff2a2260956d9b8aae1d763fbf31$/);
  });
  await test('the R2 stand-in refuses a wrong key or a body that wasn’t signed, and takes a right one', async () => {
    const send = async (method, url, secretAccessKey, { body, payloadHash } = {}) => {
      const h = signRequest({ method, url, payloadHash, accessKeyId: R2.accessKeyId, secretAccessKey, region: 'auto' });
      delete h.host;
      return (await fetch(url, { method, headers: h, body })).status;
    };
    const bucket = `${r2.url}/${R2.bucket}`;
    assert.equal(await send('HEAD', bucket, 'not-the-secret'), 403);
    assert.equal(await send('HEAD', bucket, R2.secretAccessKey), 200);
    assert.equal(await send('PUT', `${bucket}/probe.txt`, R2.secretAccessKey, { body: 'two', payloadHash: sha256('one') }), 400);
    assert.equal(r2.refused.length, 2);
    r2.refused.length = 0;
  });
  await test('an upload that fails halfway leaves no game, row or object behind', async () => {
    const p = await person(uniqueName('halfway'));
    const objectsBefore = r2.objects.size;
    const gamesBefore = (await db.get('SELECT COUNT(*) AS n FROM games')).n;
    r2.failWhen = (method, key) => method === 'PUT' && key.includes('/thumbnail-');
    const r = await publish(p, { title: 'Half there' });
    assert.equal(r.status, 502, JSON.stringify(r.data));
    assert.equal((await db.get('SELECT COUNT(*) AS n FROM games')).n, gamesBefore);
    await eventually(() => r2.objects.size === objectsBefore, 'the uploaded .love to be deleted');
    assert.equal(r2.refused.length, 0);
  });
}

// ---------------------------------------------------------------------------
// Hack Club's YSWS rules: the website, Hackatime's stats and trust levels,
// only coding time counting (and AI time a third), the record's evidence, code repositories,
// the shop's SKUs and CSV export, and the NPS question.

const HOUR = 3600;

/** Someone verified, with Hackatime connected and a game with a repository; time is added with ht.user(...).add(). */
async function maker(prefix, { repo = true } = {}) {
  const p = await person(uniqueName(prefix));
  await connectHackatime(p);
  const project = `${prefix}-${p.username}`;
  const g = await publish(p, { title: `${prefix} game`, hackatimeProject: project });
  assert.equal(g.status, 201, JSON.stringify(g.data));
  if (repo) await giveRepo(p, g.data.id);
  return { p, game: g.data.game, id: g.data.id, project, ht: ht.user(p.hackatimeId) };
}

const ship = (m, body = {}) => call('POST', `/api/games/${m.id}/ships`, { session: m.p.session, body });

async function holdTests() {
  section('Duplicates and holds');
  const reviewer = await person(uniqueName('rev-hold'));
  assert.equal((await call('POST', `/api/admin/users/${reviewer.username}/role`, { token: ADMIN, body: { role: 'reviewer' } })).status, 200);
  const asReviewer = { session: reviewer.session };
  const queue = async (who) => (await call('GET', '/api/review/queue', who)).data;
  const act = (who, id, action, body = {}) => call('POST', `/api/review/ships/${id}/${action}`, { ...who, body });
  const repoOf = async (m) => (await db.get('SELECT github_url FROM games WHERE id = $1', m.id)).github_url;
  // A ship whose duplicate check (run in the background when it's shipped) is done.
  const shipped = async (m) => {
    m.ht.add(m.project, 2 * HOUR);
    const r = await ship(m);
    assert.equal(r.status, 201, JSON.stringify(r.data));
    await eventually(async () => (await db.get('SELECT dup_checked_at FROM ships WHERE id = $1', r.data.ship.id)).dup_checked_at, 'the duplicate check');
    return r.data.ship;
  };
  const ok = { feedback: 'Nice game.', features: FEATURES, auditNote: AUDIT };

  await test('one repository, however it’s spelled, is one project; formulas take no quotes', () => {
    assert.equal(canonicalUrl('https://www.GitHub.com/Ada/Game.git/'), 'github.com/ada/game');
    assert.equal(canonicalUrl('github.com/ada/game/tree/main/src?x=1#top'), 'github.com/ada/game');
    assert.equal(canonicalUrl('http://gitlab.com/Group/Sub/Repo/-/blob/main/x.lua'), 'gitlab.com/group/sub/repo');
    assert.equal(canonicalUrl('https://ada.github.io/ProjA/'), 'ada.github.io/ProjA');
    assert.equal(canonicalUrl('javascript:alert(1)'), null);
    assert.equal(canonicalUrl(''), null);
    for (const bad of ['a"b', 'a\\b', 'a\nb']) assert.equal(airtableString(bad), null, bad);
    // The URL parser escapes a quote in the path, so it can't end the formula's string.
    assert.ok(!urlClause('Code URL', 'https://example.com/a"),TRUE()&("').includes('"),TRUE()'));
    assert.match(urlClause('Code URL', 'https://GitHub.com/Ada/Game'), /FIND\("\/github\.com\/ada\/game",/);
  });

  let held;
  await test('code that another program has in the unified database holds the ship for the admins', async () => {
    const m = await maker('dupe');
    const repo = await repoOf(m);
    un.records.set('recUNIFIED000001', { table: UN.table, fields: {
      'YSWS–Name': ['Boba Drops'], 'Code URL': `${repo.replace('https://github.com', 'http://www.GitHub.com')}.git`, 'Approved At': '2025-03-01T12:00:00.000Z',
    } });
    // Rows filed under Cupid alone are Cupid's own: its own Airtable covers those.
    un.records.set('recUNIFIED000002', { table: UN.table, fields: { 'YSWS–Name': ['Cupid'], 'Code URL': repo } });
    held = await shipped(m);
    const row = await db.get('SELECT * FROM ships WHERE id = $1', held.id);
    assert.equal(row.hold, 'duplicate');
    assert.equal(row.hold_note, `Its code (${repo}) is already in Boba Drops in the unified YSWS database (approved 2025-03-01).`);
    assert.deepEqual(JSON.parse(row.dup_matches).map((x) => x.id), ['recUNIFIED000001']);
    // Reviewers don't see it and can't touch it; admins see it first.
    assert.ok(!(await queue(asReviewer)).waiting.some((x) => x.id === held.id));
    const q = await queue({ token: ADMIN });
    assert.equal(q.waiting[0].id, held.id);
    assert.equal(q.waiting[0].hold.kind, 'duplicate');
    assert.equal(q.counts.held, 1);
    for (const action of ['claim', 'approve', 'reject', 'hold']) {
      const r = await act(asReviewer, held.id, action, { ...ok, kind: 'admin', reason: 'Twenty characters or more.' });
      assert.equal(r.status, 403, action);
      assert.equal(r.data.code, 'held', action);
    }
    // The maker still sees "in review", and nothing of the hold.
    const mine = (await call('GET', `/api/games/${m.id}/ships`, { session: m.p.session })).data.ships[0];
    assert.equal(mine.status, 'pending');
    assert.equal(mine.hold, undefined);
    assert.equal(mine.duplicates, undefined);
    const posted = await db.all("SELECT body FROM slack_queue WHERE body LIKE '%waits for an admin%'");
    assert.ok(posted.some((p) => JSON.parse(p.body).channel === 'C0ADMIN01' && JSON.parse(p.body).text.includes('Boba Drops')), JSON.stringify(posted));
  });

  await test('an admin sends it back with why it isn’t a duplicate; a reviewer approves; the reason goes to Airtable', async () => {
    const why = 'It’s a new game on the same engine: new levels, art and a boss.';
    assert.equal((await act(asReviewer, held.id, 'unhold', { note: why })).status, 403);
    let r = await act({ token: ADMIN }, held.id, 'unhold', { note: 'Fine.' });
    assert.equal(r.status, 422);
    assert.equal(r.data.field, 'note');
    r = await act({ token: ADMIN }, held.id, 'unhold', { note: why });
    assert.equal(r.status, 200, JSON.stringify(r.data));
    assert.equal(r.data.ship.hold, null);
    assert.ok((await queue(asReviewer)).waiting.some((x) => x.id === held.id));
    const v = (await call('GET', `/api/review/ships/${held.id}`, asReviewer)).data;
    assert.equal(v.ship.release.note, why);
    assert.match(v.ship.release.heldFor, /Boba Drops/);
    assert.deepEqual(v.ship.duplicates.cleared, ['unified:recUNIFIED000001']);
    assert.equal(v.admin, false);
    assert.deepEqual(v.duplicateSources, { unified: true, cupid: true });
    // Looking again finds the same row, which no longer holds it.
    await db.run('UPDATE ships SET dup_checked_at = 0 WHERE id = $1', held.id);
    assert.equal((await call('GET', `/api/review/ships/${held.id}`, asReviewer)).data.ship.hold, null);
    r = await act(asReviewer, held.id, 'approve', ok);
    assert.equal(r.status, 200, JSON.stringify(r.data));
    await sendOut(held.id, 'approve', ok);
    const rec = await eventually(() => recordOfShip(held.id), 'the record');
    assert.equal(rec.fields['Optional - Override Duplicate Justification'], why);
  });

  await test('code that another Cupid game has in Cupid’s Airtable: only an admin approves, with a reason', async () => {
    const m = await maker('twin');
    const repo = await repoOf(m);
    at.records.set('recCUPIDOTHER0001', { table: 'YSWS Project Submission', fields: { 'Code URL': repo, 'Playable URL': `${BASE}/play/another` } });
    // Its own record (a re-ship) isn't a duplicate.
    at.records.set('recCUPIDOWN00001', { table: 'YSWS Project Submission', fields: { 'Code URL': repo, 'Playable URL': `${BASE}/play/${m.id}` } });
    const s = await shipped(m);
    const row = await db.get('SELECT hold, hold_note, dup_matches FROM ships WHERE id = $1', s.id);
    assert.equal(row.hold, 'duplicate');
    assert.match(row.hold_note, /another Cupid game in Cupid’s Airtable \(http:\/\/127\.0\.0\.1:\d+\/play\/another\)/);
    assert.deepEqual(JSON.parse(row.dup_matches).map((x) => x.id), ['recCUPIDOTHER0001']);
    let r = await act({ token: ADMIN }, s.id, 'approve', ok);
    assert.equal(r.status, 422);
    assert.equal(r.data.field, 'duplicateJustification');
    r = await act({ token: ADMIN }, s.id, 'approve', { ...ok, duplicateJustification: 'The other game is the same maker’s old prototype; this one is new.' });
    assert.equal(r.status, 200, JSON.stringify(r.data));
    const after = await db.get('SELECT hold, dup_justification FROM ships WHERE id = $1', s.id);
    assert.equal(after.hold, null);
    assert.match(after.dup_justification, /old prototype/);
    at.records.delete('recCUPIDOTHER0001');
    at.records.delete('recCUPIDOWN00001');
  });

  await test('the overview counts the maker’s other approved YSWS projects, in every program, by their email', async () => {
    const m = await maker('past');
    const repo = await repoOf(m);
    const email = `${m.p.who}@example.test`;
    const rows = {
      recPAST00000001: { 'YSWS–Name': ['Boba Drops'], Email: ` ${email.toUpperCase()} `, 'Code URL': 'https://github.com/someone/site', 'Approved At': '2024-11-02T00:00:00.000Z' },
      recPAST00000002: { 'YSWS–Name': ['Cupid'], Email: email, 'Code URL': 'https://github.com/someone/game', 'Approved At': '2025-05-01T00:00:00.000Z' },
      // An approved update of that game: the same project.
      recPAST00000003: { 'YSWS–Name': ['Cupid'], Email: email, 'Code URL': 'https://www.github.com/Someone/game.git', 'Approved At': '2025-06-01T00:00:00.000Z' },
      recPAST00000004: { 'YSWS–Name': ['Hackpad'], Email: email, 'Approved At': '2025-01-01T00:00:00.000Z' },
      // This game itself, from an earlier ship: left out.
      recPAST00000005: { 'YSWS–Name': ['Cupid'], Email: email, 'Code URL': repo, 'Approved At': '2025-07-01T00:00:00.000Z' },
      recPAST00000006: { 'YSWS–Name': ['Boba Drops'], Email: 'someone-else@example.test', 'Code URL': 'https://github.com/else/site' },
    };
    for (const [id, fields] of Object.entries(rows)) un.records.set(id, { table: UN.table, fields });
    try {
      const s = await shipped(m);
      const v = (await call('GET', `/api/review/ships/${s.id}`, asReviewer)).data;
      assert.deepEqual(v.pastProjects, {
        status: 'ok', count: 3, since: '2024-11-02T00:00:00.000Z', truncated: false,
        programs: [{ name: 'Boba Drops', count: 1 }, { name: 'Cupid', count: 1 }, { name: 'Hackpad', count: 1 }],
      });
      // Nothing about the maker's email reaches the reviewer.
      assert.ok(!JSON.stringify(v).includes(email));
    } finally {
      for (const id of Object.keys(rows)) un.records.delete(id);
    }
  });

  await test('when a database doesn’t answer, nobody approves until it does', async () => {
    const m = await maker('outage');
    const s = await shipped(m);
    un.failReads = 1;
    let r = await act(asReviewer, s.id, 'approve', ok);
    assert.equal(r.status, 503, JSON.stringify(r.data));
    assert.equal(r.data.code, 'duplicate-check');
    assert.match(r.data.error, /Unified YSWS: Airtable returned error 503/);
    assert.equal((await db.get('SELECT status FROM ships WHERE id = $1', s.id)).status, 'pending');
    r = await act(asReviewer, s.id, 'approve', ok);
    assert.equal(r.status, 200, JSON.stringify(r.data));
  });

  await test('reviewer pay: a coin, one more for a ship over 5 hours, none when the review isn’t accepted', async () => {
    const coins = async () => (await call('GET', '/api/account/ledger', asReviewer)).data.coins;
    const before = await coins();
    const m = await maker('long');
    m.ht.add(m.project, 6 * HOUR);
    let r = await ship(m);
    assert.equal(r.status, 201, JSON.stringify(r.data));
    const long = r.data.ship.id;
    assert.equal((await act(asReviewer, long, 'approve', ok)).status, 200);
    await sendOut(long, 'approve', ok);
    assert.equal(await coins(), before + 2);
    const s = await shipped(await maker('meh'));
    assert.equal((await act(asReviewer, s.id, 'reject', { feedback: 'Too short.', auditNote: 'Ends after one room.' })).status, 200);
    r = await act({ token: ADMIN }, s.id, 'approve', { ...ok, check: { grade: 'declined', feedback: 'It has three rooms; play it to the end.', note: 'Talk to them.' } });
    assert.equal(r.status, 200, JSON.stringify(r.data));
    assert.equal(r.data.ship.status, 'approved');
    assert.equal(await coins(), before + 2);
    const home = (await call('GET', '/api/review/home', asReviewer)).data;
    const declined = home.reviews.find((x) => x.shipId === s.id);
    assert.deepEqual([declined.status, declined.decision, declined.sent.decision, declined.coins], ['declined', 'rejected', 'approved', 0]);
    assert.equal(declined.feedback, 'It has three rooms; play it to the end.');
    assert.ok(!JSON.stringify(home).includes('Talk to them.'));
  });

  await test('an admin puts a reviewed ship back in the queue, for someone else', async () => {
    const s = await shipped(await maker('again'));
    assert.equal((await act(asReviewer, s.id, 'approve', ok)).status, 200);
    assert.ok(!(await queue(asReviewer)).waiting.some((x) => x.id === s.id));
    let r = await act({ token: ADMIN }, s.id, 'return', {});
    assert.equal(r.status, 422);
    r = await act({ token: ADMIN }, s.id, 'return', { feedback: 'You didn’t play it.' });
    assert.equal(r.status, 200, JSON.stringify(r.data));
    assert.ok((await queue(asReviewer)).waiting.some((x) => x.id === s.id));
    assert.equal((await act({ token: ADMIN }, s.id, 'return', { feedback: 'Again.' })).status, 409);
    const mine = (await call('GET', '/api/review/home', asReviewer)).data.reviews.find((x) => x.shipId === s.id);
    assert.deepEqual([mine.status, mine.coins, mine.feedback], ['returned', 0, 'You didn’t play it.']);
    // An admin's own decision needs no grade, and pays nothing.
    r = await act({ token: ADMIN }, s.id, 'approve', ok);
    assert.equal(r.status, 200, JSON.stringify(r.data));
    assert.equal((await db.get("SELECT status FROM reviews WHERE ship_id = $1 ORDER BY id DESC LIMIT 1", s.id)).status, 'direct');
  });

  await test('a reviewer sends a ship to the admins, or reports fraud, with a reason; an admin sends it back', async () => {
    const m = await maker('sus');
    const s = await shipped(m);
    assert.equal((await act(asReviewer, s.id, 'claim')).status, 200);
    let r = await act(asReviewer, s.id, 'hold', { kind: 'fraud', reason: 'Odd.' });
    assert.equal(r.status, 422);
    assert.equal(r.data.field, 'reason');
    r = await act(asReviewer, s.id, 'hold', { kind: 'telescreen', reason: 'Twenty characters or more here.' });
    assert.equal(r.data.field, 'kind');
    const reason = 'The commits are all from one afternoon, but it claims 2 hours.';
    // What they'd do: a choice, with that decision's fields; fraud isn't approved.
    r = await act(asReviewer, s.id, 'hold', { kind: 'fraud', reason });
    assert.deepEqual([r.status, r.data.field], [422, 'suggest']);
    r = await act(asReviewer, s.id, 'hold', { kind: 'fraud', reason, suggest: 'approved', ...ok });
    assert.deepEqual([r.status, r.data.field], [422, 'suggest']);
    r = await act(asReviewer, s.id, 'hold', { kind: 'fraud', reason, suggest: 'final', auditNote: 'The hours don’t match the commits.' });
    assert.deepEqual([r.status, r.data.field], [422, 'feedback']);
    r = await act(asReviewer, s.id, 'hold', { kind: 'fraud', reason, suggest: 'final', feedback: 'The hours don’t match the work.' });
    assert.deepEqual([r.status, r.data.field], [422, 'auditNote']);
    r = await act(asReviewer, s.id, 'hold', { kind: 'fraud', reason, suggest: 'final', feedback: 'The hours don’t match the work.', auditNote: 'The commits are from one afternoon.' });
    assert.equal(r.status, 200, JSON.stringify(r.data));
    const row = await db.get('SELECT hold, hold_note, claimed_by FROM ships WHERE id = $1', s.id);
    assert.deepEqual([row.hold, row.hold_note, row.claimed_by], ['fraud', reason, null]);
    assert.ok(!(await queue(asReviewer)).waiting.some((x) => x.id === s.id));
    assert.equal((await queue({ token: ADMIN })).waiting.find((x) => x.id === s.id).hold.kind, 'fraud');
    const log = await db.get('SELECT actor, action FROM admin_log WHERE target = $1 ORDER BY id DESC LIMIT 1', `ship:${s.id}`);
    assert.deepEqual([log.actor, log.action], [`@${reviewer.username}`, 'send-fraud']);
    // The hold waits as the reviewer's review, which the admin grades.
    let mine = (await call('GET', '/api/review/home', asReviewer)).data.reviews.find((x) => x.shipId === s.id);
    assert.deepEqual([mine.decision, mine.status, mine.yours.kind, mine.yours.reason, mine.yours.suggest], ['held', 'pending', 'fraud', reason, 'final']);
    // The admin starts from it.
    const draft = (await call('GET', `/api/review/ships/${s.id}`, { token: ADMIN })).data.review.draft;
    assert.deepEqual([draft.suggest, draft.feedback, draft.auditNote], ['final', 'The hours don’t match the work.', 'The commits are from one afternoon.']);
    const coins = async () => (await call('GET', '/api/account/ledger', asReviewer)).data.coins;
    const before = await coins();
    r = await act({ token: ADMIN }, s.id, 'unhold', { note: 'Checked the heartbeats: they’re fine.' });
    assert.equal(r.status, 422);
    assert.equal(r.data.field, 'grade');
    r = await act({ token: ADMIN }, s.id, 'unhold', { note: 'Checked the heartbeats: they’re fine.', check: { grade: 'accepted' } });
    assert.equal(r.status, 200, JSON.stringify(r.data));
    assert.equal(await coins(), before + 1);
    mine = (await call('GET', '/api/review/home', asReviewer)).data.reviews.find((x) => x.shipId === s.id);
    assert.deepEqual([mine.status, mine.coins, mine.sent.decision], ['accepted', 1, 'released']);
    const v = (await call('GET', `/api/review/ships/${s.id}`, asReviewer)).data;
    assert.equal(v.ship.release.heldFor, reason);
    assert.equal(v.ship.release.note, 'Checked the heartbeats: they’re fine.');
    r = await act(asReviewer, s.id, 'reject', { feedback: 'Please add more to it.', auditNote: 'Admin checked it; it is small.' });
    assert.equal(r.status, 200, JSON.stringify(r.data));
  });

  await test('a reviewer who sends a ship to an admin and would approve it fills in the approval, checked as one', async () => {
    const s = await shipped(await maker('would'));
    const reason = 'The game looks fine, but the art might not be theirs.';
    let r = await act(asReviewer, s.id, 'hold', { kind: 'admin', reason, suggest: 'approved', auditNote: AUDIT });
    assert.deepEqual([r.status, r.data.field], [422, 'features']);
    r = await act(asReviewer, s.id, 'hold', { kind: 'admin', reason, suggest: 'approved', ...ok, auditNote: 'Too short.' });
    assert.deepEqual([r.status, r.data.field], [422, 'auditNote']);
    r = await act(asReviewer, s.id, 'hold', { kind: 'admin', reason, suggest: 'approved', ...ok, hours: 1 });
    assert.equal(r.status, 422);
    assert.equal(r.data.field, 'justification');
    r = await act(asReviewer, s.id, 'hold', { kind: 'admin', reason, suggest: 'approved', ...ok, hours: 1, justification: 'Some of it was a tutorial.' });
    assert.equal(r.status, 200, JSON.stringify(r.data));
    const draft = (await call('GET', `/api/review/ships/${s.id}`, { token: ADMIN })).data.review.draft;
    assert.deepEqual([draft.kind, draft.suggest, draft.hours, draft.features, draft.auditNote, draft.feedback], ['admin', 'approved', 1, FEATURES, AUDIT, 'Nice game.']);
    // The admin approves from it, and grades the hold.
    r = await act({ token: ADMIN }, s.id, 'approve', { hours: draft.hours, justification: draft.justification, features: draft.features, auditNote: draft.auditNote, check: { grade: 'accepted' } });
    assert.equal(r.status, 200, JSON.stringify(r.data));
  });

  await test('an admin who decides a held ship grades the hold; a hold that wasn’t needed pays nothing', async () => {
    const coins = async () => (await call('GET', '/api/account/ledger', asReviewer)).data.coins;
    const s = await shipped(await maker('unsure'));
    let r = await act(asReviewer, s.id, 'hold', { kind: 'admin', reason: 'I can’t tell if the art is theirs.', suggest: 'unsure' });
    assert.equal(r.status, 200, JSON.stringify(r.data));
    // Admins see the hold and who sent it; it's not a decision to put back in the queue.
    const view = (await call('GET', `/api/review/ships/${s.id}`, { token: ADMIN })).data;
    assert.deepEqual([view.review.decision, view.review.draft.kind], ['held', 'admin']);
    assert.equal((await act({ token: ADMIN }, s.id, 'return', { feedback: 'No.' })).status, 409);
    const before = await coins();
    const body = { feedback: 'Please credit the art you used.', auditNote: 'The sprites are from a paid pack.' };
    r = await act({ token: ADMIN }, s.id, 'reject', body);
    assert.equal(r.status, 422);
    assert.equal(r.data.field, 'grade');
    r = await act({ token: ADMIN }, s.id, 'reject', { ...body, check: { grade: 'declined', feedback: 'The pack’s credits were in the devlog.' } });
    assert.equal(r.status, 200, JSON.stringify(r.data));
    assert.equal(await coins(), before);
    // The ship was decided by the admin, not the reviewer who held it.
    const row = await db.get('SELECT reviewer_name FROM ships WHERE id = $1', s.id);
    assert.equal(row.reviewer_name, 'admin token');
    const reviews = await db.all('SELECT decision, status, coins FROM reviews WHERE ship_id = $1 ORDER BY id', s.id);
    assert.deepEqual(reviews.map((x) => [x.decision, x.status, x.coins]), [['held', 'declined', 0], ['rejected', 'direct', 0]]);
  });

  await test('an admin merges one game shipped as two: code, projects, devlogs, the graded review and the hours go to the first', async () => {
    const coins = async () => (await call('GET', '/api/account/ledger', asReviewer)).data.coins;
    const m = await maker('twice');
    const first = await shipped(m);
    // The same maker's copy of it, made after losing the editor's project, with its own Hackatime project.
    const g = await publish(m.p, { title: 'twice game (recovered)', hackatimeProject: `${m.project}-b`, devlog: 'Got the code back from GitHub.' }, love({ 'level.lua': 'return 2\n' }));
    assert.equal(g.status, 201, JSON.stringify(g.data));
    await giveRepo(m.p, g.data.id);
    await db.run('UPDATE games SET remix_of = $1 WHERE id = $2', m.id, g.data.id);
    const copy = { ...m, id: g.data.id, project: `${m.project}-b` };
    const second = await shipped(copy);
    assert.equal((await act(asReviewer, second.id, 'hold', { kind: 'admin', reason: 'This looks like the same game as their other ship.', suggest: 'unsure' })).status, 200);
    const code = (await db.get("SELECT sha256 FROM files WHERE game_id = $1 AND kind = 'source'", copy.id)).sha256;

    assert.equal((await act(asReviewer, second.id, 'merge', { into: m.id })).status, 403);
    // A newer game of theirs that has nothing to do with it.
    assert.equal((await publish(m.p, { title: 'Something else' })).status, 201);
    const view = (await call('GET', `/api/review/ships/${second.id}`, { token: ADMIN })).data;
    assert.equal(view.mergeInto[0].id, m.id, 'the game it was copied from comes first');
    assert.deepEqual((await call('GET', `/api/review/ships/${second.id}`, asReviewer)).data.mergeInto, []);
    let r = await act({ token: ADMIN }, second.id, 'merge', { into: m.id });
    assert.equal(r.data.field, 'grade');
    const stranger = await maker('notmine');
    r = await act({ token: ADMIN }, second.id, 'merge', { into: stranger.id, check: { grade: 'accepted' } });
    assert.equal(r.data.field, 'into');
    const before = await coins();
    r = await act({ token: ADMIN }, second.id, 'merge', { into: m.id, check: { grade: 'accepted' } });
    assert.equal(r.status, 200, JSON.stringify(r.data));
    assert.deepEqual([r.data.ship, r.data.hours], [first.id, 4]);

    assert.ok(!(await db.get('SELECT 1 FROM games WHERE id = $1', copy.id)), 'the copy is gone');
    assert.ok(!(await db.get('SELECT 1 FROM ships WHERE id = $1', second.id)), 'with its ship');
    const game = await db.get('SELECT version, hackatime_projects FROM games WHERE id = $1', m.id);
    assert.deepEqual(JSON.parse(game.hackatime_projects), [m.project, copy.project]);
    assert.equal((await db.get("SELECT sha256 FROM files WHERE game_id = $1 AND kind = 'source'", m.id)).sha256, code, 'the copy’s code');
    const s = await db.get('SELECT new_seconds, game_version, hold FROM ships WHERE id = $1', first.id);
    assert.deepEqual([Number(s.new_seconds), s.game_version, s.hold], [4 * HOUR, game.version, null]);
    assert.equal((await db.get("SELECT sha256 FROM files WHERE ship_id = $1 AND kind = 'ship'", first.id)).sha256, code, 'the waiting ship plays the merged code');
    const devlogs = await db.all('SELECT body FROM devlogs WHERE game_id = $1', m.id);
    assert.ok(devlogs.some((d) => d.body === 'Got the code back from GitHub.'), 'the copy’s devlogs');
    // The reviewer's hold is graded, paid, and kept on the ship that stays.
    const review = await db.get('SELECT ship_id, status, sent_decision FROM reviews WHERE reviewer_id = (SELECT id FROM users WHERE username = $1) ORDER BY id DESC LIMIT 1', reviewer.username);
    assert.deepEqual([Number(review.ship_id), review.status, review.sent_decision], [first.id, 'accepted', 'merged']);
    assert.equal(await coins(), before + 1);
    const log = await db.get("SELECT target FROM admin_log WHERE action = 'merge-game' ORDER BY id DESC LIMIT 1");
    assert.equal(log.target, `game:${copy.id}`);

    // A game with an approved ship is in the YSWS database: it stays.
    assert.equal((await act({ token: ADMIN }, first.id, 'approve', ok)).status, 200);
    const third = await publish(m.p, { title: 'twice game, again' });
    r = await act({ token: ADMIN }, first.id, 'merge', { into: third.data.id });
    assert.equal(r.data.code, 'approved');
    assert.deepEqual((await call('GET', `/api/review/ships/${first.id}`, { token: ADMIN })).data.mergeInto, []);
  });
}

async function ruleTests() {
  section('Hackatime: hours and trust');
  let caps;
  await test('a ship’s hours are Hackatime’s total for the game’s projects, never their sum', async () => {
    const m = await maker('overlap');
    const desktop = `${m.project}-desktop`;
    // A second project, as a game linked before linking was removed can have.
    await db.run('UPDATE games SET hackatime_projects = $1 WHERE id = $2', JSON.stringify([m.project, desktop]), m.id);
    // An hour tracked in both projects at the same moment counts once in the total.
    m.ht.add(m.project, HOUR, { shared: 'both' });
    m.ht.add(desktop, HOUR, { shared: 'both' });
    m.ht.add(m.project, HOUR);
    m.ht.add(desktop, HOUR);
    const r = await ship(m);
    assert.equal(r.status, 201, JSON.stringify(r.data));
    assert.equal(r.data.ship.hours, 3);
    const q = ht.statsQueries.filter((x) => x.features === 'projects').at(-1);
    assert.equal(q.filter_by_project, `${m.project},${desktop}`);
    assert.ok(q.end_date && !q.start_date, JSON.stringify(q));
    const row = await db.get('SELECT breakdown FROM ships WHERE id = $1', r.data.ship.id);
    assert.deepEqual(JSON.parse(row.breakdown), { [m.project]: 2 * HOUR, [desktop]: 2 * HOUR });
  });
  await test('the reviewer starts from all the time Hackatime tracked: the editor only sends coding time', async () => {
    caps = await maker('caps');
    caps.ht.add(caps.project, 13 * HOUR);
    const queries = ht.statsQueries.length;
    const r = await ship(caps, { nps: 10 });
    assert.equal(r.status, 201, JSON.stringify(r.data));
    caps.ship = r.data.ship;
    assert.equal(caps.ship.hours, 13);
    assert.ok(!ht.statsQueries.slice(queries).some((x) => x.filter_by_category), 'no questions by category');
    const v = await call('GET', `/api/review/ships/${caps.ship.id}`, { token: ADMIN });
    assert.equal(v.status, 200, JSON.stringify(v.data));
    assert.equal(v.data.ship.categories, undefined);
    assert.equal(v.data.ship.suggestedHours, 13);
    assert.equal(v.data.hours.suggested, 13);
    assert.equal(v.data.owner.hackatimeId, caps.p.hackatimeId);
    assert.ok(v.data.ship.ranges[caps.project].to);
  });
  await test('a devlog has the hours up to when it was posted, not the devlog before’s', async () => {
    const m = await maker('loghours');
    const secondsOf = async (body) => (await db.get('SELECT hackatime_seconds FROM devlogs WHERE game_id = $1 AND body = $2', m.id, body)).hackatime_seconds;
    const counted = (body) => eventually(async () => (await secondsOf(body)) !== null, `the hours of “${body}”`);
    const upload = async (devlog) => {
      const r = await call('PUT', `/api/games/${m.id}`, { token: m.p.token, body: form({ title: 'loghours game', description: 'Jump around.', hackatimeProject: m.project, devlog }) });
      assert.equal(r.status, 200, JSON.stringify(r.data));
    };
    m.ht.add(m.project, HOUR);
    await upload('Made a level.');
    await counted('Made a level.');
    assert.equal(await secondsOf('Made a level.'), HOUR);
    m.ht.add(m.project, HOUR / 2);
    await upload('Made a boss.');
    await counted('Made a boss.');
    assert.equal(await secondsOf('Made a boss.'), 1.5 * HOUR);
    // The last few minutes are still on their way to Hackatime: they count too.
    const owner = (await db.get('SELECT id FROM users WHERE username = $1', m.p.username)).id;
    const now = Date.now();
    for (const [ago, sent] of [[300_000, now], [240_000, null], [180_000, null]]) {
      await db.run("INSERT INTO heartbeats (user_id, at, project, entity, category, sent_at) VALUES ($1, $2, $3, 'main.lua', 'coding', $4)", owner, now - ago, m.project, sent);
    }
    assert.equal((await postLog(m.p, m.id, 'Fixed the boss.')).status, 201);
    await counted('Fixed the boss.');
    assert.equal(await secondsOf('Fixed the boss.'), 1.5 * HOUR + 120);
    // Hackatime is down: no hours, rather than old ones.
    ht.failing = true;
    try {
      const failures = () => serverLog.filter((l) => l.startsWith('Hackatime: ')).length;
      const before = failures();
      assert.equal((await postLog(m.p, m.id, 'Hackatime is down.')).status, 201);
      await eventually(() => failures() > before, 'Hackatime to fail');
    } finally {
      ht.failing = false;
    }
    assert.equal(await secondsOf('Hackatime is down.'), null);
    // The ship has the time that Hackatime tracked, whatever the devlogs say.
    const r = await ship(m);
    assert.equal(r.status, 201, JSON.stringify(r.data));
    assert.equal(r.data.ship.hours, 1.5);
    // For the reviewer, Hackatime is asked again: its total up to the devlog, without the time after it.
    const at = Number((await db.get("SELECT created_at FROM devlogs WHERE game_id = $1 AND body = 'Hackatime is down.'", m.id)).created_at);
    const devlogs = async () => (await call('GET', `/api/review/ships/${r.data.ship.id}`, { token: ADMIN })).data.devlogs.map((d) => d.hours).slice(0, 4);
    ht.failing = true;
    try {
      assert.deepEqual(await devlogs(), [null, 1.5, 1.5, 1]);
    } finally {
      ht.failing = false;
    }
    const asked = ht.statsQueries.length;
    assert.deepEqual(await devlogs(), [1.5, 1.5, 1.5, 1]);
    assert.ok(ht.statsQueries.slice(asked).some((x) => x.end_date === new Date(at).toISOString() && !x.start_date), 'the total up to the devlog');
    // Once it's known, it isn't asked for again.
    const then = ht.statsQueries.length;
    await devlogs();
    assert.ok(!ht.statsQueries.slice(then).some((x) => x.end_date === new Date(at).toISOString()));
  });
  const CAPS_NOTES = 'Played all five levels and read every devlog. The commits match them, but half of the levels are the tutorial’s.';
  await test('approving more than Hackatime tracked takes a reason; less takes one too; the features and 100 characters of notes are required', async () => {
    let r = await call('POST', `/api/review/ships/${caps.ship.id}/approve`, { token: ADMIN, body: { hours: 14, features: FEATURES, auditNote: AUDIT } });
    assert.equal(r.status, 422);
    assert.equal(r.data.field, 'justification');
    assert.match(r.data.error, /more than the 13 h that Hackatime tracked/);
    r = await call('POST', `/api/review/ships/${caps.ship.id}/approve`, { token: ADMIN, body: { hours: 7, features: FEATURES, auditNote: AUDIT } });
    assert.equal(r.data.field, 'justification');
    r = await call('POST', `/api/review/ships/${caps.ship.id}/approve`, { token: ADMIN, body: {} });
    assert.equal(r.data.field, 'features');
    r = await call('POST', `/api/review/ships/${caps.ship.id}/approve`, { token: ADMIN, body: { features: 'fun game' } });
    assert.equal(r.data.field, 'features');
    const deflated = { hours: 7, justification: 'Half of the levels are the tutorial’s.', features: 'Procedurally generated levels and save files.' };
    r = await call('POST', `/api/review/ships/${caps.ship.id}/approve`, { token: ADMIN, body: deflated });
    assert.equal(r.data.field, 'auditNote');
    r = await call('POST', `/api/review/ships/${caps.ship.id}/approve`, { token: ADMIN, body: { ...deflated, auditNote: 'Played all five levels.' } });
    assert.equal(r.status, 422);
    assert.equal(r.data.field, 'auditNote');
    assert.match(r.data.error, /100 characters or more of justification notes/);
    r = await call('POST', `/api/review/ships/${caps.ship.id}/approve`, { token: ADMIN, body: { ...deflated, auditNote: CAPS_NOTES } });
    assert.equal(r.status, 200, JSON.stringify(r.data));
    assert.equal(r.data.ship.approvedHours, 7);
    assert.equal(r.data.coins, 70);
  });
  await test('a reviewer sees the technical features of the game’s earlier ships, and the maker never does', async () => {
    const reviewer = await signUp(uniqueName('rev-past'));
    assert.equal((await call('POST', `/api/admin/users/${reviewer.username}/role`, { token: ADMIN, body: { role: 'reviewer' } })).status, 200);
    const asReviewer = { session: reviewer.session };
    const m = await maker('past');
    const shipAgain = async (n) => {
      m.ht.add(m.project, HOUR);
      assert.equal((await postLog(m.p, m.id, `Fixed bug ${n}.`)).status, 201);
      const r = await ship(m);
      assert.equal(r.status, 201, JSON.stringify(r.data));
      return r.data.ship;
    };
    const past = async (s, who = asReviewer) => (await call('GET', `/api/review/ships/${s.id}`, who)).data.history.map((h) => [h.id, h.features]);
    const review = async (s, features) => {
      const body = { features, auditNote: AUDIT };
      const r = await call('POST', `/api/review/ships/${s.id}/approve`, { ...asReviewer, body });
      assert.equal(r.status, 200, JSON.stringify(r.data));
      return body;
    };
    const first = await shipAgain(1);
    assert.deepEqual(await past(first), []);
    // The admin changes the features: the ship's are the ones that count.
    const body = await review(first, 'Save files and gamepads.');
    await sendOut(first.id, 'approve', { ...body, features: 'Save files, and rumble on gamepads.' });
    const second = await shipAgain(2);
    assert.deepEqual(await past(second), [[first.id, 'Save files, and rumble on gamepads.']]);
    // Its reviewer approves it, but the admin sends it back: what the reviewer wrote isn't lost.
    await review(second, 'Save files, gamepads and a boss with three phases.');
    await sendOut(second.id, 'reject', { feedback: 'It crashes on level 2.', auditNote: AUDIT });
    const third = await shipAgain(3);
    const both = [[second.id, 'Save files, gamepads and a boss with three phases.'], [first.id, 'Save files, and rumble on gamepads.']];
    assert.deepEqual(await past(third), both);
    assert.deepEqual(await past(third, { token: ADMIN }), both);
    const mine = JSON.stringify([(await call('GET', `/api/games/${m.id}/ships`, { session: m.p.session })).data, (await call('GET', `/api/games/${m.id}/ships`)).data]);
    assert.ok(!mine.includes('Save files'), mine);
  });
  await test('a reviewer sees the justification notes of the game’s earlier ships, and the maker never does', async () => {
    const [reviewer, other] = [await signUp(uniqueName('rev-notes')), await signUp(uniqueName('rev-notes'))];
    for (const u of [reviewer, other]) {
      assert.equal((await call('POST', `/api/admin/users/${u.username}/role`, { token: ADMIN, body: { role: 'reviewer' } })).status, 200);
    }
    const asReviewer = { session: reviewer.session };
    const m = await maker('notes');
    const shipAgain = async (n) => {
      m.ht.add(m.project, HOUR);
      assert.equal((await postLog(m.p, m.id, `Fixed bug ${n}.`)).status, 201);
      const r = await ship(m);
      assert.equal(r.status, 201, JSON.stringify(r.data));
      return r.data.ship;
    };
    const past = async (s, who = asReviewer) => (await call('GET', `/api/review/ships/${s.id}`, who)).data.history.map((h) => [h.id, h.auditNote]);
    const decide = async (s, action, body) => {
      const r = await call('POST', `/api/review/ships/${s.id}/${action}`, { ...asReviewer, body });
      assert.equal(r.status, 200, JSON.stringify(r.data));
      return body;
    };
    const first = await shipAgain(1);
    assert.deepEqual(await past(first), []);
    // The admin changes the notes: the ones the decision went out with count.
    const approval = await decide(first, 'approve', { features: FEATURES, auditNote: AUDIT });
    const sent = `Notebook: ${AUDIT}`;
    await sendOut(first.id, 'approve', { ...approval, auditNote: sent });
    const second = await shipAgain(2);
    assert.deepEqual(await past(second), [[first.id, sent]]);
    // A review that waits for an admin isn't for other reviewers yet, from the earlier ship's page either.
    const crash = { feedback: 'It crashes on level 2.', auditNote: 'Notebook: crashed twice on level 2.' };
    await decide(second, 'reject', crash);
    assert.deepEqual(await past(first, { session: other.session }), [[second.id, null]]);
    await sendOut(second.id, 'reject', crash);
    const third = await shipAgain(3);
    const both = [[second.id, crash.auditNote], [first.id, sent]];
    assert.deepEqual(await past(third), both);
    assert.deepEqual(await past(third, { session: other.session }), both);
    assert.deepEqual(await past(third, { token: ADMIN }), both);
    // The maker gets them nowhere: not with the game's ships or the game, nor as a reviewer from this ship's history.
    const asMaker = { session: m.p.session };
    const mine = JSON.stringify([
      (await call('GET', `/api/games/${m.id}/ships`, asMaker)).data, (await call('GET', `/api/games/${m.id}/ships`)).data, (await call('GET', `/api/games/${m.id}`, asMaker)).data,
    ]);
    assert.ok(!mine.includes('Notebook'), mine);
    assert.equal((await call('GET', `/api/review/ships/${third.id}`, asMaker)).status, 403);
    assert.equal((await call('POST', `/api/admin/users/${m.p.username}/role`, { token: ADMIN, body: { role: 'reviewer' } })).status, 200);
    assert.deepEqual(await past(third, asMaker), [[second.id, null], [first.id, null]]);
  });
  await test('the YSWS record carries the evidence: projects and dates, Hackatime ID, features, deflation, the rest', async () => {
    const rec = await eventually(() => recordOfShip(caps.ship.id), 'the record');
    const f = rec.fields;
    const [y, mo, d] = new Date().toISOString().slice(0, 10).split('-').map(Number);
    assert.equal(f['Code URL'], `https://github.com/${caps.p.username}/game-${caps.id}`);
    assert.equal(f['Optional - Override Hours Spent'], 7);
    assert.equal(f['Optional - Override Hours Spent Justification'], undefined);
    assert.equal(f['Justification - Hackatime Project Name(s) + Date Range(s)'], `${caps.project} ${mo}/${d}/${y}-${mo}/${d}/${y}`);
    assert.equal(f['Justification - Submitter Hackatime ID'], String(caps.p.hackatimeId));
    assert.equal(f['Justification - Specific Technical Features'], 'Procedurally generated levels and save files.');
    assert.equal(f['Justification - Deflation Justification'], 'Deflated from 13 hours to 7 hours. Half of the levels are the tutorial’s.');
    const extra = f['Justification - Additional Justification'];
    assert.match(extra, /Hackatime tracked 13 hours of new time for this ship\./);
    assert.ok(extra.endsWith(`Justification notes: ${CAPS_NOTES}\n\nGame page: ${BASE}/play/${caps.id}. Devlogs: 1.`), extra);
    assert.ok(!extra.includes('This updates a project'));
    assert.doesNotMatch(Object.values(f).join('\n'), /designing|AI coding|the caps/);
  });
  await test('a re-ship counts only the time since the last approved ship, and its record says what it updates', async () => {
    caps.ht.add(caps.project, 2 * HOUR);
    assert.equal((await postLog(caps.p, caps.id, 'Added a boss fight.')).status, 201);
    const r = await ship(caps, { note: 'Added a boss fight.' });
    assert.equal(r.status, 201, JSON.stringify(r.data));
    assert.equal(r.data.ship.hours, 2);
    const q = ht.statsQueries.filter((x) => x.features === 'projects').at(-1);
    assert.ok(q.start_date, 'no start date for a re-ship');
    const a = await call('POST', `/api/review/ships/${r.data.ship.id}/approve`, { token: ADMIN, body: { features: 'A boss fight with three phases.', auditNote: AUDIT } });
    assert.equal(a.status, 200, JSON.stringify(a.data));
    const rec = await eventually(() => recordOfShip(r.data.ship.id), 'the update’s record');
    const f = rec.fields;
    const [y, mo, d] = new Date().toISOString().slice(0, 10).split('-').map(Number);
    assert.equal(f['Optional - Override Hours Spent'], 2);
    assert.match(f['Justification - Additional Justification'], /^This is an update to a project previously submitted to the same program\. It was previously approved for 7 hours\. The submitter has since: Added a boss fight\. Approving 2 hours for the update only, tracked after the previous approval\./);
    assert.equal(f['Justification - Specific Technical Features'], 'A boss fight with three phases.');
    // Only the first ship was deflated.
    assert.equal(f['Justification - Deflation Justification'], undefined);
    assert.equal(f['Justification - Hackatime Project Name(s) + Date Range(s)'].split(', ').length, 1);
    assert.ok(f['Optional - Override Duplicate Justification'].startsWith(`This updates an earlier Cupid ship of this game (${mo}/${d}/${y}, 7 hours). This record claims only the 2 hours since then, `), f['Optional - Override Duplicate Justification']);
    assert.equal((await recordOfShip(caps.ship.id)).fields['Optional - Override Hours Spent'], 7);
  });

  let banned;
  await test('red: a ban that Hackatime reports takes the waiting ship out of the queue, with a note and a flag', async () => {
    banned = await maker('banned');
    banned.ht.add(banned.project, 2 * HOUR);
    const r = await ship(banned);
    assert.equal(r.status, 201, JSON.stringify(r.data));
    banned.ht.trust = 'red';
    const v = await call('GET', `/api/review/ships/${r.data.ship.id}`, { token: ADMIN });
    assert.equal(v.data.owner.hackatimeTrust, 'red');
    const row = await db.get('SELECT status, flag, feedback FROM ships WHERE id = $1', r.data.ship.id);
    assert.equal(row.status, 'rejected');
    assert.equal(row.flag, 'hackatime-banned');
    assert.match(row.feedback, /Hackatime has banned this account/);
    const q = await call('GET', '/api/review/queue', { token: ADMIN });
    assert.ok(!q.data.waiting.some((s) => s.id === r.data.ship.id));
    assert.ok(q.data.decided.some((s) => s.id === r.data.ship.id && s.flag === 'hackatime-banned'));
    const me = await call('GET', '/api/account', { session: banned.p.session });
    assert.equal(me.data.user.hackatimeBanned, true);
    assert.equal(me.data.user.hackatime, true, 'a ban must not look like a disconnected Hackatime');
    const log = await call('GET', '/api/admin/log', { token: ADMIN });
    assert.ok(log.data.log.some((x) => x.action === 'hackatime-ban' && x.target === `ship:${r.data.ship.id}`));
    assert.ok((await call('GET', '/api/admin/stats', { token: ADMIN })).data.shipsFlagged >= 1);
  });
  await test('red: no shipping and no ordering, with a plain message', async () => {
    banned.ht.add(banned.project, 2 * HOUR);
    const r = await ship(banned);
    assert.equal(r.status, 403);
    assert.equal(r.data.code, 'hackatime-banned');
    assert.match(r.data.error, /Hackatime has banned this account/);
    await call('POST', `/api/admin/users/${banned.p.username}/coins`, { token: ADMIN, body: { delta: 50, note: 'Testing' } });
    const it = (await call('POST', '/api/admin/shop/items', { token: ADMIN, body: { name: 'Banned test item', price: 5 } })).data.item;
    const o = await call('POST', `/api/shop/items/${it.id}/order`, { session: banned.p.session });
    assert.equal(o.status, 403);
    assert.equal(o.data.code, 'hackatime-banned');
    assert.equal((await call('GET', '/api/shop', { session: banned.p.session })).data.me.hackatimeBanned, true);
  });
  await test('red at ship time: the stats say so, and the ship is refused', async () => {
    const m = await maker('redship');
    m.ht.add(m.project, 2 * HOUR);
    m.ht.trust = 'red';
    const r = await ship(m);
    assert.equal(r.status, 403);
    assert.equal(r.data.code, 'hackatime-banned');
    assert.equal((await db.get('SELECT hackatime_trust FROM users WHERE username = $1', m.p.username)).hackatime_trust, 'red');
  });
  await test('yellow: reviewers see it, and the ship goes ahead', async () => {
    const m = await maker('yellow');
    m.ht.add(m.project, 2 * HOUR);
    m.ht.trust = 'yellow';
    const r = await ship(m, { nps: 3 });
    assert.equal(r.status, 201, JSON.stringify(r.data));
    const v = await call('GET', `/api/review/ships/${r.data.ship.id}`, { token: ADMIN });
    assert.equal(v.data.owner.hackatimeTrust, 'yellow');
    assert.equal(v.data.ship.status, 'pending');
  });
  await test('a token that Hackatime no longer takes (not a ban) still disconnects Hackatime', async () => {
    const m = await maker('revoked');
    m.ht.add(m.project, 2 * HOUR);
    for (const [token, id] of ht.tokens) if (id === m.p.hackatimeId) ht.tokens.delete(token);
    const r = await ship(m);
    assert.equal(r.data.code, 'not-connected', JSON.stringify(r.data));
    const me = await call('GET', '/api/account', { session: m.p.session });
    assert.equal(me.data.user.hackatime, false);
    assert.equal(me.data.user.hackatimeBanned, false);
  });

  section('Code repositories');
  await test('manual repository links are rejected; publishing, updating, and shipping require GitHub', async () => {
    const p = await person(uniqueName('nogh'), { github: false });
    const blocked = await publish(p, { title: 'Needs GH' });
    assert.equal(blocked.status, 409, JSON.stringify(blocked.data));
    assert.equal(blocked.data.code, 'github-not-connected');
    await connectGithub(p);
    const g = await publish(p, { title: 'Repo rules' });
    assert.equal(g.status, 201, JSON.stringify(g.data));
    const patch = (githubUrl) => call('PATCH', `/api/games/${g.data.id}`, { session: p.session, body: { githubUrl } });
    assert.equal((await patch('https://github.com/me/game')).status, 422);
    assert.equal((await patch('https://gitlab.com/group/sub/game')).status, 422);
    // Disconnecting GitHub blocks updating and shipping too.
    assert.equal((await call('DELETE', '/api/account/github', { session: p.session })).status, 200);
    const blockedUpd = await call('PUT', `/api/games/${g.data.id}`, { token: p.token, body: form({ title: 'Repo rules', description: 'v2' }) });
    assert.equal(blockedUpd.status, 409);
    assert.equal(blockedUpd.data.code, 'github-not-connected');
  });
  await test('shipping auto-pushes an unpushed game to GitHub, and blocks if GitHub is disconnected or the repo is private/missing README', async () => {
    const m = await maker('autopush', { repo: false });
    m.ht.add(m.project, 2 * HOUR);
    // Even without running the worker first, shipping syncs the repository automatically.
    let r = await ship(m);
    assert.equal(r.status, 201, JSON.stringify(r.data));
    const gAfter = (await call('GET', `/api/games/${m.id}`)).data.game;
    assert.match(gAfter.githubUrl, new RegExp(`^https://github\\.com/${m.p.username}/cupid-autopush-game`));

    // Disconnected GitHub blocks shipping.
    const m2 = await maker('norepo', { repo: false });
    m2.ht.add(m2.project, 2 * HOUR);
    assert.equal((await call('DELETE', '/api/account/github', { session: m2.p.session })).status, 200);
    r = await ship(m2);
    assert.equal(r.data.code, 'github-not-connected', JSON.stringify(r.data));
    await connectGithub(m2.p);

    const url = await giveRepo(m2.p, m2.id);
    const key = url.replace('https://github.com/', '').toLowerCase();
    gh.repos.set(key, { private: true, readme: true, commits: 9 });
    r = await ship(m2);
    assert.equal(r.data.code, 'repo-missing');
    assert.match(r.data.error, /public/);
    // A new link (results are kept for a while).
    const url2 = await giveRepo(m2.p, m2.id, `https://github.com/${m2.p.username}/no-readme`);
    gh.repos.set(url2.replace('https://github.com/', '').toLowerCase(), { private: false, readme: false, commits: 9 });
    r = await ship(m2);
    assert.equal(r.data.code, 'no-readme');
    assert.ok(gh.requests.length && gh.requests.every((q) => q.agent), 'GitHub needs a User-Agent');
  });
  await test('the reviewer sees the Code URL with its commits, flagged when they are few for the hours', async () => {
    const m = await maker('commits', { repo: false });
    const url = await giveRepo(m.p, m.id, `https://github.com/${m.p.username}/two-commits`);
    gh.repos.set(url.replace('https://github.com/', '').toLowerCase(), { private: false, readme: true, commits: 2 });
    m.ht.add(m.project, 3 * HOUR);
    const r = await ship(m);
    assert.equal(r.status, 201, JSON.stringify(r.data));
    const v = await call('GET', `/api/review/ships/${r.data.ship.id}`, { token: ADMIN });
    assert.equal(v.data.code.url, url);
    assert.equal(v.data.code.commits, 2);
    assert.equal(v.data.code.fewCommits, true);
    assert.equal(v.data.code.readme, true);
  });
  await test('when GitHub doesn’t answer, the ship goes ahead and the reviewer sees that it wasn’t checked', async () => {
    const m = await maker('ghdown', { repo: false });
    await giveRepo(m.p, m.id, `https://github.com/${m.p.username}/while-down`);
    m.ht.add(m.project, 2 * HOUR);
    gh.down = true;
    try {
      const r = await ship(m, { nps: 9 });
      assert.equal(r.status, 201, JSON.stringify(r.data));
      const v = await call('GET', `/api/review/ships/${r.data.ship.id}`, { token: ADMIN });
      assert.equal(v.data.code.checked, false);
      assert.equal(v.data.code.commits, null);
    } finally {
      gh.down = false;
    }
  });
  await test('another host is taken as it is, for the reviewer to open', async () => {
    const m = await maker('codeberg', { repo: false });
    await giveRepo(m.p, m.id, `https://codeberg.org/${m.p.username}/game`);
    m.ht.add(m.project, 2 * HOUR);
    const r = await ship(m);
    assert.equal(r.status, 201, JSON.stringify(r.data));
    const v = await call('GET', `/api/review/ships/${r.data.ship.id}`, { token: ADMIN });
    assert.equal(v.data.code.host, 'codeberg.org');
    assert.equal(v.data.code.checked, false);
  });

  section('The shop: SKUs, the CSV for Theseus, pricing');
  await test('items have a SKU, and orders keep it', async () => {
    const it = (await call('POST', '/api/admin/shop/items', { token: ADMIN, body: { name: 'Sticker sheet', price: 4, sku: 'CUPID-STK-01' } })).data.item;
    assert.equal(it.sku, 'CUPID-STK-01');
    const p = await signUp(uniqueName('csv'), { overrides: { addresses: [{ first_name: 'Csv', last_name: 'Tester', line_1: '=HYPERLINK("x")', line_2: 'Flat "B", 2nd floor', city: 'Shelburne', state: 'VT', postal_code: '05482', country: 'US', primary: true }] } });
    await call('POST', `/api/admin/users/${p.username}/coins`, { token: ADMIN, body: { delta: 10, note: 'Testing' } });
    const o = await call('POST', `/api/shop/items/${it.id}/order`, { session: p.session });
    assert.equal(o.status, 201, JSON.stringify(o.data));
    assert.equal(o.data.order.sku, 'CUPID-STK-01');
    assert.equal(o.data.order.quantity, 1);
  });
  await test('admins download the pending orders as CSV, with addresses, and the export goes in the log', async () => {
    const r = await call('GET', '/api/admin/orders.csv', { token: ADMIN });
    assert.equal(r.status, 200);
    assert.match(r.headers.get('content-type'), /^text\/csv/);
    assert.match(r.headers.get('content-disposition'), /attachment; filename="cupid-orders-\d{4}-\d{2}-\d{2}\.csv"/);
    const lines = r.text().trim().split('\r\n');
    assert.equal(lines[0], 'Order ID,First Name,Last Name,Email,Address Line 1,Address Line 2,City,State/Province,Postal Code,Country,Item,SKU,Quantity');
    const row = lines.find((l) => l.includes('CUPID-STK-01'));
    assert.ok(row, r.text());
    assert.ok(row.includes(`"'=HYPERLINK(""x"")"`), row);
    assert.ok(row.includes('"Flat ""B"", 2nd floor",Shelburne,VT,05482,US,Sticker sheet,CUPID-STK-01,1'), row);
    assert.match(row, /^\d+,Csv,Tester,/);
    const log = await call('GET', '/api/admin/log', { token: ADMIN });
    assert.ok(log.data.log.some((x) => x.action === 'export-orders'));
    const rev = await signUp(uniqueName('csvrev'));
    await call('POST', `/api/admin/users/${rev.username}/role`, { token: ADMIN, body: { role: 'reviewer' } });
    assert.equal((await call('GET', '/api/admin/orders.csv', { session: rev.session })).status, 403);
    assert.equal((await call('GET', '/api/admin/orders.csv')).status, 401);
  });
  await test('the admin shop gives pricing guidance from COINS_PER_HOUR', async () => {
    const r = await call('GET', '/api/admin/shop', { token: ADMIN });
    assert.deepEqual(r.data.pricing, { dollarsPerHour: 5, coinsPerHour: 10, coinsPerDollar: 2 });
  });

  section('NPS');
  await test('the ship form’s 0 to 10 question is checked, kept, and summed up for admins', async () => {
    const m = await maker('nps');
    m.ht.add(m.project, 2 * HOUR);
    assert.equal((await ship(m, { nps: 11 })).data.field, 'nps');
    assert.equal((await ship(m, { nps: 'lots' })).data.field, 'nps');
    const r = await ship(m, { nps: 6 });
    assert.equal(r.status, 201, JSON.stringify(r.data));
    assert.equal((await db.get('SELECT nps FROM ships WHERE id = $1', r.data.ship.id)).nps, 6);
    const n = await db.get('SELECT COUNT(*) AS a, COUNT(*) FILTER (WHERE nps >= 9) AS p, COUNT(*) FILTER (WHERE nps <= 6) AS d FROM ships WHERE nps IS NOT NULL');
    assert.equal(n.a, 4); // 10, 3 and 9 above, and this 6
    const s = (await call('GET', '/api/admin/stats', { token: ADMIN })).data;
    assert.deepEqual(s.nps, { score: 0, answers: 4, promoters: 2, detractors: 2 });
  });
}

// ---------------------------------------------------------------------------
// Coins, coding time, likes, comments, avatars and the gallery's opening.

/** A PNG with an extra chunk before IEND (a damaged one when crc is given). */
function withChunk(bytes, type, data, crc = null) {
  const b = Buffer.from(bytes);
  const iend = b.length - 12;
  const len = Buffer.alloc(4);
  len.writeUInt32BE(data.length);
  const td = Buffer.concat([Buffer.from(type, 'ascii'), Buffer.from(data)]);
  const sum = Buffer.alloc(4);
  sum.writeUInt32BE(crc ?? crc32(td));
  return new Uint8Array(Buffer.concat([b.subarray(0, iend), len, td, sum, b.subarray(iend)]));
}

const putAvatar = (p, bytes, opts = {}) => call('PUT', '/api/account/avatar', { session: p.session, body: bytes, headers: { 'Content-Type': 'image/png' }, ...opts });

async function analyticsTests() {
  section('Analytics');
  const get = (view, query = '') => call('GET', `/api/admin/analytics/${view}${query}`, { token: ADMIN });
  await test('the four views answer admins only, for the last 30 days unless asked', async () => {
    const plain = await person(uniqueName('an-u'));
    await db.run("UPDATE users SET role = 'reviewer' WHERE username = $1", plain.username);
    for (const view of ['activity', 'growth', 'review', 'economy']) {
      const r = await get(view);
      assert.equal(r.status, 200, `${view}: ${JSON.stringify(r.data)}`);
      assert.equal(r.data.range.days, 30, view);
      assert.equal(r.data.range.to, new Date().toISOString().slice(0, 10));
      assert.equal((await call('GET', `/api/admin/analytics/${view}`, { session: plain.session })).status, 403);
      assert.equal((await call('GET', `/api/admin/analytics/${view}`, { token: 'wrong' })).status, 401);
    }
    assert.equal((await get('activity', '?from=2026-13-01')).status, 422);
    assert.equal((await get('activity', '?from=yesterday')).data.field, 'from');
    assert.equal((await get('activity', '?from=2026-03-10&to=2026-03-01')).status, 422);
    const r = await get('growth', '?from=2026-03-01&to=2099-01-01');
    assert.equal(r.data.range.to, new Date().toISOString().slice(0, 10), 'never past today');
    const w = await get('activity', '?from=2026-03-01&to=2026-03-07');
    assert.equal(w.data.range.days, 7);
    assert.deepEqual(w.data.range.prev, { from: '2026-02-22', to: '2026-02-28' });
    assert.equal(w.data.days.length, 7);
  });
  await test('activity counts DAU at 15 minutes, everyone who coded, the hours and user states', async () => {
    const today = new Date().toISOString().slice(0, 10);
    const day = (n) => new Date(Date.parse(`${today}T00:00:00Z`) - n * 86400_000).toISOString().slice(0, 10);
    const before = (await get('activity', `?from=${day(9)}&to=${today}`)).data;
    const a = await person(uniqueName('an-a'));
    const b = await person(uniqueName('an-b'));
    const ids = await db.all('SELECT id FROM users WHERE username = ANY($1) ORDER BY username = $2 DESC', [a.username, b.username], a.username);
    const [ida, idb] = ids.map((x) => x.id);
    // a: 20 minutes 9 days ago and 2 days ago (reactivated), 16 minutes yesterday (current).
    for (const [d, ms] of [[day(9), 20 * 60_000], [day(2), 20 * 60_000], [day(1), 16 * 60_000]]) {
      await db.run('INSERT INTO daily_activity (day, user_id, ms, last_at) VALUES ($1, $2, $3, 0)', d, ida, ms);
    }
    // b: 14 minutes yesterday: coded, but not a DAU day.
    await db.run('INSERT INTO daily_activity (day, user_id, ms, last_at) VALUES ($1, $2, $3, 0)', day(1), idb, 14 * 60_000);
    const after = (await get('activity', `?from=${day(9)}&to=${today}`)).data;
    assert.equal(after.minMinutes, 15);
    const on = (data, d) => data.days.find((x) => x.day === d);
    assert.equal(on(after, day(1)).active, on(before, day(1)).active + 1);
    assert.equal(on(after, day(1)).coded, on(before, day(1)).coded + 2);
    assert.equal(Math.round((on(after, day(1)).hours - on(before, day(1)).hours) * 60), 30);
    assert.equal(on(after, day(9)).states.new, on(before, day(9)).states.new + 1);
    assert.equal(on(after, day(2)).states.reactivated, on(before, day(2)).states.reactivated + 1);
    assert.equal(on(after, day(1)).states.current, on(before, day(1)).states.current + 1);
    assert.equal(on(after, day(5)).states.atRiskWau, on(before, day(5)).states.atRiskWau + 1);
    assert.equal(on(after, today).states.atRiskWau, on(before, today).states.atRiskWau + 1);
    assert.equal(after.kpis.lastDay.active, before.kpis.lastDay.active + 1);
    assert.equal(after.kpis.wau, before.kpis.wau + 1);
    assert.equal(after.kpis.mau, before.kpis.mau + 1);
    const week = after.weeks.find((x) => x.start <= day(1) && day(1) <= x.end);
    assert.equal(week.stages[0].name, 'Coded 15+ min');
    assert.ok(week.engaged >= week.stages[0].count);
  });
  await test('growth: a strict funnel for signups in the range, retention, cohorts and where people heard', async () => {
    const g = (await get('growth')).data;
    const stages = g.funnel.stages;
    assert.equal(stages[0].name, 'Signed up');
    assert.equal(stages[0].count, g.funnel.total);
    assert.equal(g.funnel.total, g.totals.signupsInRange);
    for (let i = 1; i < stages.length; i++) {
      assert.ok(stages[i].count <= stages[i - 1].count, stages[i].name);
      assert.ok(stages[i].reachedAnyOrder >= stages[i].count, stages[i].name);
    }
    const shippers = (await db.get(`SELECT COUNT(DISTINCT s.user_id)::int AS n FROM ships s JOIN users u ON u.id = s.user_id WHERE u.status = 'active'`)).n;
    assert.equal(stages.find((x) => x.key === 'shipped_at').reachedAnyOrder, shippers);
    assert.equal(g.days.at(-1).users, g.totals.users);
    assert.equal(g.retention.reduce((s, c) => s + c.size, 0), g.totals.users);
    assert.equal(g.cohorts.reduce((s, c) => s + c.signups, 0), g.totals.users);
    assert.ok(g.heard.answers >= 0);
  });
  await test('review: the queue now, outcomes, hours by stage and each reviewer', async () => {
    const r = (await get('review')).data;
    const pending = (await db.get(`SELECT COUNT(*) FILTER (WHERE hold IS NULL)::int AS w, COUNT(*) FILTER (WHERE hold IS NOT NULL)::int AS h
      FROM ships s JOIN users u ON u.id = s.user_id WHERE u.status = 'active' AND s.status = 'pending'`));
    assert.equal(r.now.waiting, pending.w);
    assert.equal(r.now.held.duplicate + r.now.held.fraud + r.now.held.admin, pending.h);
    const decided = (await db.get(`SELECT COUNT(*) FILTER (WHERE s.status = 'approved')::int AS a, COUNT(*) FILTER (WHERE s.status = 'rejected')::int AS r
      FROM ships s JOIN users u ON u.id = s.user_id WHERE u.status = 'active' AND s.reviewed_at >= $1`, Date.parse(`${r.range.from}T00:00:00Z`)));
    assert.equal(r.outcomes.approved, decided.a);
    assert.equal(r.outcomes.rejected, decided.r);
    assert.equal(r.reviewers.reduce((s, x) => s + x.decided, 0), decided.a + decided.r);
    assert.equal(r.stages.find((x) => x.key === 'approved').ships, (await db.get(`SELECT COUNT(*)::int AS n FROM ships s JOIN users u ON u.id = s.user_id WHERE u.status = 'active' AND s.status = 'approved'`)).n);
    assert.equal(r.days.length, 30);
    assert.equal(r.nps.ratings.length, 11);
    assert.equal(r.nps.ratings.reduce((s, n) => s + n, 0), r.nps.answers);
  });
  await test('economy: coins earned and spent, per approved hour, and the shop', async () => {
    const e = (await get('economy')).data;
    const l = await db.get(`SELECT COALESCE(SUM(delta) FILTER (WHERE reason IN ('ship', 'bonus') OR (reason = 'adjust' AND delta > 0)), 0) AS earned,
      COALESCE(-SUM(delta) FILTER (WHERE reason IN ('order', 'refund')), 0) AS spent FROM ledger`);
    assert.equal(e.totals.earned, l.earned);
    assert.equal(e.totals.spent, l.spent);
    assert.equal(e.pricing.dollarsPerHour, 5);
    assert.equal(e.weeks.reduce((s, w) => s + w.earned, 0), e.totals.earned);
    assert.equal(e.days.length, 30);
    const kept = (await db.get("SELECT COUNT(*)::int AS n FROM orders WHERE status <> 'rejected' AND created_at >= $1", Date.parse(`${e.range.from}T00:00:00Z`))).n;
    assert.equal(e.shop.orders, kept);
  });
}

async function socialTests() {
  section('Coins (they were hearts)');
  await test('/api/config, the account and the editor say coins, and nothing says hearts', async () => {
    const c = await call('GET', '/api/config');
    assert.equal(c.data.ysws.coinsPerHour, 10);
    assert.equal(c.data.ysws.maxMultiplier, 1.5);
    assert.ok(!JSON.stringify(c.data).toLowerCase().includes('heart'));
    const p = await person(uniqueName('coin'));
    for (const path of ['/api/account', '/api/account/ysws', '/api/account/ledger']) {
      const r = await call('GET', path, { token: p.token });
      assert.equal(r.status, 200, path);
      assert.ok(!JSON.stringify(r.data).toLowerCase().includes('heart'), `${path}: ${JSON.stringify(r.data)}`);
    }
    assert.equal((await call('GET', '/api/account/ysws', { token: p.token })).data.coins, 0);
    assert.equal((await call('POST', `/api/admin/users/${p.username}/hearts`, { token: ADMIN, body: { delta: 5, note: 'Old route' } })).status, 404);
  });
  await test('COINS_PER_HOUR (or the old HEARTS_PER_HOUR) and MAX_MULTIPLIER', async () => {
    const base = { DATABASE_URL: 'pglite:memory' };
    assert.equal(loadConfig({ ...base }).ysws.coinsPerHour, 10);
    assert.equal(loadConfig({ ...base }).ysws.maxMultiplier, 1.5);
    assert.equal(loadConfig({ ...base, HEARTS_PER_HOUR: '7' }).ysws.coinsPerHour, 7);
    assert.equal(loadConfig({ ...base, COINS_PER_HOUR: '12', HEARTS_PER_HOUR: '7' }).ysws.coinsPerHour, 12);
    assert.equal(loadConfig({ ...base, MAX_MULTIPLIER: '0.5' }).ysws.maxMultiplier, 1);
    assert.equal(loadConfig({ ...base, MAX_MULTIPLIER: '9' }).ysws.maxMultiplier, 3);
  });
  await test('"coins" is a reserved username', async () => {
    const cb = await hackclubCallback(uniqueName('id'));
    const r = await call('POST', '/api/auth/signup', { body: { username: 'coins' }, cookies: cb.cookies, site: true });
    assert.equal(r.status, 422);
    assert.equal(r.data.field, 'username');
  });

  section('The smallest ship');
  await test('a ship needs at least the smallest ship’s hours of new coding time', async () => {
    const m = await maker('short');
    m.ht.add(m.project, 0.5 * HOUR);
    const r = await ship(m);
    assert.equal(r.status, 409, JSON.stringify(r.data));
    assert.equal(r.data.code, 'not-enough-hours');
    assert.equal(r.data.newHours, 0.5);
    assert.match(r.data.error, /0\.5 h of new coding time/);
    m.ht.add(m.project, HOUR);
    const ok = await ship(m);
    assert.equal(ok.status, 201, JSON.stringify(ok.data));
    const v = await call('GET', `/api/review/ships/${ok.data.ship.id}`, { token: ADMIN });
    assert.equal(v.data.ship.suggestedHours, 1.5);
    // The allowed hours round like the tracked hours: 6.68 h is 6.7 both times.
    assert.equal(suggestedHours({ new_seconds: 24038 }), 6.7);
  });
  section('Likes');
  const owner = await person(uniqueName('liked'));
  const liked = (await publish(owner, { title: 'Likeable' })).data.game;
  await listGame(liked.id);
  const fan = await person(uniqueName('fan'));
  const fan2 = await signUp();
  await test('one like per person: liking, liking again, and taking it back', async () => {
    let r = await call('POST', `/api/games/${liked.id}/like`, { session: fan.session, body: { liked: true } });
    assert.equal(r.status, 200, JSON.stringify(r.data));
    assert.deepEqual(r.data, { id: liked.id, liked: true, likes: 1 });
    r = await call('POST', `/api/games/${liked.id}/like`, { session: fan.session, body: { liked: true } });
    assert.equal(r.data.likes, 1);
    r = await call('POST', `/api/games/${liked.id}/like`, { session: fan2.session, body: { liked: true } });
    assert.equal(r.data.likes, 2);
    r = await call('POST', `/api/games/${liked.id}/like`, { session: fan2.session, body: { liked: false } });
    assert.deepEqual(r.data, { id: liked.id, liked: false, likes: 1 });
    // No body flips it.
    r = await call('POST', `/api/games/${liked.id}/like`, { session: fan2.session });
    assert.equal(r.data.liked, true);
    r = await call('POST', `/api/games/${liked.id}/like`, { session: fan2.session });
    assert.equal(r.data.liked, false);
    assert.equal((await db.get('SELECT COUNT(*) AS n FROM likes WHERE game_id = $1', liked.id)).n, 1);
    assert.equal((await call('POST', `/api/games/${liked.id}/like`, { session: fan.session, body: { liked: 'yes' } })).status, 422);
  });
  await test('the game, the gallery and the profile show the count; `liked` is for whoever asks', async () => {
    let r = await call('GET', `/api/games/${liked.id}`, { session: fan.session });
    assert.equal(r.data.game.likes, 1);
    assert.equal(r.data.game.liked, true);
    r = await call('GET', `/api/games/${liked.id}`, { session: fan2.session });
    assert.equal(r.data.game.liked, false);
    r = await call('GET', `/api/games/${liked.id}`);
    assert.equal(r.data.game.likes, 1);
    assert.equal('liked' in r.data.game, false);
    r = await call('GET', `/api/games?user=${owner.username}`, { session: fan.session });
    assert.equal(r.data.games[0].likes, 1);
    assert.equal(r.data.games[0].liked, true);
    r = await call('GET', `/api/users/${owner.username}`);
    assert.equal(r.data.user.likes, 1);
  });
  await test('"Most liked" sorts by likes', async () => {
    const other = (await publish(owner, { title: 'More liked' })).data.game;
    await listGame(other.id);
    for (const p of [fan, fan2]) await call('POST', `/api/games/${other.id}/like`, { session: p.session, body: { liked: true } });
    const r = await call('GET', '/api/games?sort=liked&limit=48');
    assert.equal(r.data.sort, 'liked');
    const ids = r.data.games.map((g) => g.id);
    assert.ok(ids.indexOf(other.id) < ids.indexOf(liked.id), ids.join(','));
    for (let i = 1; i < r.data.games.length; i++) assert.ok(r.data.games[i - 1].likes >= r.data.games[i].likes);
  });
  await test('nobody likes their own game; liking needs a session on the site, and a public game', async () => {
    let r = await call('POST', `/api/games/${liked.id}/like`, { session: owner.session, body: { liked: true } });
    assert.equal(r.status, 403);
    assert.equal(r.data.code, 'own-game');
    assert.equal((await call('POST', `/api/games/${liked.id}/like`, { body: { liked: true } })).status, 401);
    assert.equal((await call('POST', `/api/games/${liked.id}/like`, { token: fan.token, body: { liked: true } })).status, 403);
    r = await call('POST', `/api/games/${liked.id}/like`, { session: fan.session, body: { liked: true }, headers: { Origin: 'https://evil.example' } });
    assert.equal(r.status, 403);
    assert.equal((await call('POST', '/api/games/0000000000/like', { session: fan.session, body: { liked: true } })).status, 404);
  });
  await test('likes are limited per hour, and never earn coins', async () => {
    const was = siteConfig.likeLimit;
    siteConfig.likeLimit = 3;
    try {
      const p = await signUp();
      const statuses = [];
      for (let i = 0; i < 4; i++) statuses.push((await call('POST', `/api/games/${liked.id}/like`, { session: p.session })).status);
      assert.deepEqual(statuses, [200, 200, 200, 429]);
    } finally {
      siteConfig.likeLimit = was;
    }
    assert.equal((await db.get('SELECT COUNT(*) AS n FROM ledger WHERE user_id = (SELECT id FROM users WHERE username = $1)', owner.username)).n, 0);
  });
  await test('an account that goes takes its likes with it', async () => {
    const p = await signUp();
    await call('POST', `/api/games/${liked.id}/like`, { session: p.session, body: { liked: true } });
    const before = (await call('GET', `/api/games/${liked.id}`)).data.game.likes;
    assert.equal((await call('DELETE', '/api/account', { session: p.session, body: { confirm: p.username } })).status, 200);
    assert.equal((await call('GET', `/api/games/${liked.id}`)).data.game.likes, before - 1);
  });

  section('Comments');
  const author = await person(uniqueName('says'));
  const stranger = await person(uniqueName('other'));
  let first;
  await test('signed-in people comment; the newest come first, a page at a time, with the author', async () => {
    let r = await call('POST', `/api/games/${liked.id}/comments`, { session: author.session, body: { body: '  Nice jump!  ' } });
    assert.equal(r.status, 201, JSON.stringify(r.data));
    first = r.data.comment;
    assert.equal(first.body, 'Nice jump!');
    assert.deepEqual(first.author, { username: author.username, displayName: author.user.displayName, avatar: null });
    assert.equal(first.yours, true);
    assert.equal(first.canDelete, true);
    for (const text of ['<script>alert(1)</script>', 'Third', 'Fourth']) {
      r = await call('POST', `/api/games/${liked.id}/comments`, { session: stranger.session, body: { body: text } });
      assert.equal(r.status, 201, JSON.stringify(r.data));
    }
    r = await call('GET', `/api/games/${liked.id}/comments?limit=2`);
    assert.deepEqual(r.data.comments.map((c) => c.body), ['Fourth', 'Third']);
    assert.ok(r.data.next);
    assert.equal(r.data.comments[0].canDelete, false);
    r = await call('GET', `/api/games/${liked.id}/comments?limit=2&cursor=${r.data.next}`);
    // Stored as it was typed; pages put it in as text.
    assert.deepEqual(r.data.comments.map((c) => c.body), ['<script>alert(1)</script>', 'Nice jump!']);
    assert.equal(r.data.next, null);
    assert.equal((await call('GET', `/api/games/${liked.id}/comments?limit=1000`)).data.comments.length, 4);
    assert.equal((await call('GET', `/api/games/${liked.id}`)).data.game.comments, 4);
  });
  await test('a comment is 1 to 1000 characters of text, without blocked words', async () => {
    const post = (body) => call('POST', `/api/games/${liked.id}/comments`, { session: author.session, body: { body } });
    let r = await post('   ');
    assert.equal(r.status, 422);
    assert.equal(r.data.field, 'body');
    assert.equal((await post('x'.repeat(1001))).status, 422);
    assert.equal((await post(42)).status, 422);
    assert.equal((await post('x'.repeat(1000))).status, 201);
    assert.equal((await post('ok')).status, 201);
  });
  await test('commenting needs a session on the site; not from the editor, another site, or a Hackatime ban', async () => {
    const body = { body: 'Hello' };
    assert.equal((await call('POST', `/api/games/${liked.id}/comments`, { body })).status, 401);
    assert.equal((await call('POST', `/api/games/${liked.id}/comments`, { token: author.token, body })).status, 403);
    assert.equal((await call('POST', `/api/games/${liked.id}/comments`, { session: author.session, body, headers: { Origin: 'https://evil.example' } })).status, 403);
    const red = await signUp();
    await db.run("UPDATE users SET hackatime_trust = 'red' WHERE username = $1", red.username);
    const r = await call('POST', `/api/games/${liked.id}/comments`, { session: red.session, body });
    assert.equal(r.status, 403);
    assert.equal(r.data.code, 'hackatime-banned');
    assert.equal((await call('POST', '/api/games/0000000000/comments', { session: author.session, body })).status, 404);
  });
  await test('comments are limited per hour', async () => {
    const was = siteConfig.commentLimit;
    siteConfig.commentLimit = 2;
    try {
      const p = await signUp();
      const statuses = [];
      for (let i = 0; i < 3; i++) statuses.push((await call('POST', `/api/games/${liked.id}/comments`, { session: p.session, body: { body: `#${i}` } })).status);
      assert.deepEqual(statuses, [201, 201, 429]);
    } finally {
      siteConfig.commentLimit = was;
    }
  });
  await test('people like comments: one like each, never their own, and the count follows', async () => {
    const path = `/api/comments/${first.id}/like`;
    let r = await call('POST', path, { session: stranger.session, body: { liked: true } });
    assert.equal(r.status, 200, JSON.stringify(r.data));
    assert.deepEqual(r.data, { id: first.id, liked: true, likes: 1 });
    // Twice is still one like.
    assert.equal((await call('POST', path, { session: stranger.session, body: { liked: true } })).data.likes, 1);
    let seen = (await call('GET', `/api/games/${liked.id}/comments?limit=1000`, { session: stranger.session })).data.comments.find((c) => c.id === first.id);
    assert.equal(seen.likes, 1);
    assert.equal(seen.liked, true);
    seen = (await call('GET', `/api/games/${liked.id}/comments?limit=1000`)).data.comments.find((c) => c.id === first.id);
    assert.equal(seen.likes, 1);
    assert.equal(seen.liked, false);
    r = await call('POST', path, { session: author.session, body: { liked: true } });
    assert.equal(r.status, 403);
    assert.equal(r.data.code, 'own-comment');
    assert.equal((await call('POST', path, { body: { liked: true } })).status, 401);
    assert.equal((await call('POST', path, { session: stranger.session, body: { liked: 'yes' } })).status, 422);
    assert.equal((await call('POST', '/api/comments/999999999/like', { session: stranger.session, body: { liked: true } })).status, 404);
    // With no body, it flips.
    r = await call('POST', path, { session: stranger.session });
    assert.deepEqual(r.data, { id: first.id, liked: false, likes: 0 });
  });
  await test('the author, the game’s owner and admins delete comments; nobody else', async () => {
    const mine = (await call('POST', `/api/games/${liked.id}/comments`, { session: stranger.session, body: { body: 'Delete me' } })).data.comment;
    assert.equal((await call('DELETE', `/api/comments/${mine.id}`, { session: author.session })).status, 403);
    assert.equal((await call('DELETE', `/api/comments/${mine.id}`)).status, 401);
    assert.equal((await call('DELETE', `/api/comments/${mine.id}`, { token: stranger.token })).status, 403);
    assert.equal((await call('DELETE', `/api/comments/${mine.id}`, { session: stranger.session, headers: { Origin: 'https://evil.example' } })).status, 403);
    assert.equal((await call('DELETE', `/api/comments/${mine.id}`, { session: stranger.session })).status, 200);
    assert.equal((await call('DELETE', `/api/comments/${mine.id}`, { session: stranger.session })).status, 404);
    // The owner sees a delete button on everyone's comments, and can use it.
    const theirs = (await call('POST', `/api/games/${liked.id}/comments`, { session: stranger.session, body: { body: 'Owner deletes this' } })).data.comment;
    const seen = await call('GET', `/api/games/${liked.id}/comments`, { session: owner.session });
    assert.equal(seen.data.comments.find((c) => c.id === theirs.id).canDelete, true);
    assert.equal((await call('DELETE', `/api/comments/${theirs.id}`, { session: owner.session })).status, 200);
    const boss = await signUp(uniqueName('id'), { overrides: { slack_id: 'U0BOSS' } });
    const third = (await call('POST', `/api/games/${liked.id}/comments`, { session: stranger.session, body: { body: 'An admin deletes this' } })).data.comment;
    assert.equal((await call('DELETE', `/api/comments/${third.id}`, { session: boss.session })).status, 200);
    const fourth = (await call('POST', `/api/games/${liked.id}/comments`, { session: stranger.session, body: { body: 'The admin token deletes this' } })).data.comment;
    assert.equal((await call('DELETE', `/api/comments/${fourth.id}`, { token: ADMIN })).status, 200);
    const log = (await call('GET', '/api/admin/log', { token: ADMIN })).data.log.filter((x) => x.action === 'delete-comment');
    assert.deepEqual(log.map((x) => x.target).sort(), [`comment:${fourth.id}`, `comment:${third.id}`].sort());
  });
  await test('reports reach admins; enough of them hide the comment until an admin restores it', async () => {
    const target = (await call('POST', `/api/games/${liked.id}/comments`, { session: stranger.session, body: { body: 'Rude words here' } })).data.comment;
    let r = await call('POST', `/api/comments/${target.id}/report`, { session: stranger.session, body: { reason: 'hate' } });
    assert.equal(r.status, 409);
    assert.equal(r.data.code, 'own-comment');
    assert.equal((await call('POST', `/api/comments/${target.id}/report`, { body: { reason: 'hate' } })).status, 401);
    assert.equal((await call('POST', `/api/comments/${target.id}/report`, { session: author.session, body: { reason: 'nope' } })).status, 422);
    r = await call('POST', `/api/comments/${target.id}/report`, { session: author.session, body: { reason: 'hate', note: 'Mean' } });
    assert.deepEqual(r.data, { ok: true, hidden: false });
    r = await call('POST', `/api/comments/${target.id}/report`, { session: author.session, body: { reason: 'hate' } });
    assert.equal(r.data.alreadyReported, true);
    const admin = await signUp(uniqueName('id'), { overrides: { slack_id: 'U0BOSS' } });
    let reports = await call('GET', '/api/admin/reports', { session: admin.session });
    let row = reports.data.comments.find((c) => c.id === target.id);
    assert.equal(row.openReports, 1);
    assert.equal(row.body, 'Rude words here');
    assert.equal(row.author.username, stranger.username);
    assert.deepEqual(row.reports.map((x) => [x.reason, x.note, x.reporter]), [['hate', 'Mean', 'account']]);
    assert.ok((await call('GET', '/api/admin/stats', { token: ADMIN })).data.commentsReported >= 1);
    for (const p of [fan, fan2]) r = await call('POST', `/api/comments/${target.id}/report`, { session: p.session, body: { reason: 'hate' } });
    assert.equal(r.data.hidden, true);
    const list = await call('GET', `/api/games/${liked.id}/comments?limit=50`);
    assert.ok(!list.data.comments.some((c) => c.id === target.id));
    reports = await call('GET', '/api/admin/reports', { token: ADMIN });
    row = reports.data.comments.find((c) => c.id === target.id);
    assert.equal(row.status, 'hidden');
    assert.equal(row.openReports, 3);
    assert.equal((await call('POST', `/api/admin/comments/${target.id}/restore`, { session: stranger.session })).status, 403);
    assert.equal((await call('POST', `/api/admin/comments/${target.id}/restore`, { session: admin.session })).status, 200);
    assert.ok((await call('GET', `/api/games/${liked.id}/comments?limit=50`)).data.comments.some((c) => c.id === target.id));
    assert.ok(!(await call('GET', '/api/admin/reports', { token: ADMIN })).data.comments.some((c) => c.id === target.id));
    assert.equal((await call('POST', '/api/admin/comments/999999/restore', { token: ADMIN })).status, 404);
  });
  await test('comments by a banned account don’t show; a hidden game takes no comments', async () => {
    const loud = await signUp();
    const c = (await call('POST', `/api/games/${liked.id}/comments`, { session: loud.session, body: { body: 'Spam spam' } })).data.comment;
    assert.equal((await call('POST', `/api/admin/users/${loud.username}/ban`, { token: ADMIN, body: { reason: 'spam' } })).status, 200);
    assert.ok(!(await call('GET', `/api/games/${liked.id}/comments?limit=50`)).data.comments.some((x) => x.id === c.id));
    assert.equal((await call('POST', `/api/admin/games/${liked.id}/hide`, { token: ADMIN })).status, 200);
    assert.equal((await call('POST', `/api/games/${liked.id}/comments`, { session: author.session, body: { body: 'Hi' } })).status, 404);
    const r = await call('POST', `/api/games/${liked.id}/comments`, { session: owner.session, body: { body: 'Hi' } });
    assert.equal(r.status, 409);
    assert.equal(r.data.code, 'hidden');
    assert.equal((await call('GET', `/api/games/${liked.id}/comments`)).status, 404);
    assert.equal((await call('POST', `/api/admin/games/${liked.id}/restore`, { token: ADMIN })).status, 200);
  });

  section('Avatars');
  const face = png(128, 128, (x, y) => [x * 2, y * 2, 120]);
  await test('an avatar is a real square PNG of at most 256×256 and 100 KB', async () => {
    const p = await person(uniqueName('face'));
    const refuse = async (bytes, status = 422, what = '') => {
      const r = await putAvatar(p, bytes);
      assert.equal(r.status, status, `${what}: ${JSON.stringify(r.data)}`);
      if (status === 422) assert.equal(r.data.field, 'avatar', what);
    };
    await refuse(new Uint8Array([0xff, 0xd8, 0xff, 0xe0, ...randomBytes(200)]), 422, 'a JPEG');
    await refuse(new TextEncoder().encode('<svg xmlns="http://www.w3.org/2000/svg"/>'), 422, 'an SVG');
    await refuse(png(300, 300), 422, 'too wide');
    await refuse(png(100, 120), 422, 'not square');
    await refuse(new Uint8Array([...face, 0x3c, 0x68, 0x74, 0x6d, 0x6c, 0x3e]), 422, 'something after IEND');
    await refuse(withChunk(face, 'tEXt', Buffer.from('Comment\0hi'), 12345), 422, 'a bad checksum');
    await refuse(face.subarray(0, face.length - 20), 422, 'cut short');
    await refuse(withChunk(face, 'tEXt', Buffer.alloc(110 * 1024, 65)), 413, 'too big');
    assert.equal((await db.get('SELECT avatar FROM users WHERE username = $1', p.username)).avatar, null);
    // A PNG with an ancillary chunk is fine.
    assert.equal((await putAvatar(p, withChunk(face, 'tEXt', Buffer.from('Comment\0hi')))).status, 200);
  });
  await test('uploading one needs a session on the site, from the site', async () => {
    const p = await person(uniqueName('face'));
    assert.equal((await call('PUT', '/api/account/avatar', { body: face, headers: { 'Content-Type': 'image/png' } })).status, 401);
    assert.equal((await call('PUT', '/api/account/avatar', { token: p.token, body: face, headers: { 'Content-Type': 'image/png' } })).status, 403);
    assert.equal((await putAvatar(p, face, { headers: { 'Content-Type': 'image/png', Origin: 'https://evil.example' } })).status, 403);
    assert.equal((await call('DELETE', '/api/account/avatar', { session: p.session, headers: { Origin: 'https://evil.example' } })).status, 403);
    const was = siteConfig.avatarLimit;
    siteConfig.avatarLimit = 2;
    try {
      const statuses = [];
      for (let i = 0; i < 3; i++) statuses.push((await putAvatar(p, face)).status);
      assert.deepEqual(statuses, [200, 200, 429]);
    } finally {
      siteConfig.avatarLimit = was;
    }
  });
  await test('it shows on the account, the profile, games and comments; and is served as a PNG with nosniff, an ETag and caching', async () => {
    const p = await person(uniqueName('face'));
    const r = await putAvatar(p, face);
    assert.equal(r.status, 200, JSON.stringify(r.data));
    const url = r.data.avatar;
    assert.equal(url, `${BASE}/api/users/${p.username}/avatar.png?v=${sha256(face).slice(0, 16)}`);
    assert.equal((await call('GET', '/api/account', { session: p.session })).data.user.avatar, url);
    assert.equal((await call('GET', `/api/users/${p.username}`)).data.user.avatar, url);
    const g = (await publish(p, { title: 'With a face' })).data;
    assert.equal(g.game.owner.avatar, url);
    assert.equal((await call('GET', `/api/games/${g.id}`)).data.game.owner.avatar, url);
    const c = await call('POST', `/api/games/${g.id}/comments`, { session: p.session, body: { body: 'Me!' } });
    assert.equal(c.data.comment.author.avatar, url);
    const img = await call('GET', new URL(url).pathname + new URL(url).search);
    assert.equal(img.status, 200);
    assert.equal(img.headers.get('content-type'), 'image/png');
    assert.equal(img.headers.get('x-content-type-options'), 'nosniff');
    assert.equal(img.headers.get('cross-origin-resource-policy'), 'same-origin');
    assert.equal(img.headers.get('cache-control'), 'public, max-age=3600');
    assert.equal(img.headers.get('etag'), `"${sha256(face)}"`);
    assert.equal(img.headers.get('access-control-allow-origin'), null);
    assert.ok(Buffer.from(img.data).equals(Buffer.from(face)));
    assert.equal((await call('GET', new URL(url).pathname, { headers: { 'If-None-Match': img.headers.get('etag') } })).status, 304);
    assert.equal((await call('GET', '/api/users/nobody-here/avatar.png')).status, 404);
  });
  await test('people remove theirs, admins remove anyone’s (logged), and then the letter avatar is back', async () => {
    const p = await person(uniqueName('face'));
    await putAvatar(p, face);
    let r = await call('DELETE', '/api/account/avatar', { session: p.session });
    assert.equal(r.status, 200);
    assert.equal(r.data.avatar, null);
    assert.equal((await call('GET', `/api/users/${p.username}/avatar.png`)).status, 404);
    assert.equal((await call('GET', '/api/account', { session: p.session })).data.user.avatar, null);
    assert.equal((await db.get("SELECT COUNT(*) AS n FROM files WHERE kind = 'avatar' AND user_id = (SELECT id FROM users WHERE username = $1)", p.username)).n, 0);
    await putAvatar(p, face);
    const other = await signUp();
    assert.equal((await call('DELETE', `/api/admin/users/${p.username}/avatar`, { session: other.session })).status, 403);
    r = await call('DELETE', `/api/admin/users/${p.username}/avatar`, { token: ADMIN });
    assert.equal(r.status, 200);
    assert.equal(r.data.removed, true);
    assert.equal((await call('GET', `/api/users/${p.username}`)).data.user.avatar, null);
    const log = (await call('GET', '/api/admin/log', { token: ADMIN })).data.log;
    assert.ok(log.some((x) => x.action === 'remove-avatar' && x.target === `user:${p.username}`));
    assert.equal((await call('GET', `/api/admin/users?q=${p.username}`, { token: ADMIN })).data.users[0].avatar, null);
  });
  await test('a banned account’s avatar isn’t served', async () => {
    const p = await person(uniqueName('face'));
    const url = new URL((await putAvatar(p, face)).data.avatar);
    assert.equal((await call('GET', url.pathname)).status, 200);
    await call('POST', `/api/admin/users/${p.username}/ban`, { token: ADMIN, body: {} });
    assert.equal((await call('GET', url.pathname)).status, 404);
  });

  section('The gallery');
  // Its state as a new site has it: no setting at all.
  const closeLikeNewSite = () => db.run("DELETE FROM settings WHERE name = 'gallery_open'");
  const listed = async (opts) => (await call('GET', '/api/games', opts)).data.games.length;
  await test('a new site’s gallery is closed: the list and the devlogs feed are empty, games and profiles still work', async () => {
    assert.deepEqual(newSiteGallery, { open: false });
    await closeLikeNewSite();
    try {
      assert.deepEqual((await call('GET', '/api/config')).data.gallery, { open: false });
      for (const sort of ['new', 'popular', 'liked', 'shipped']) {
        const r = await call('GET', `/api/games?sort=${sort}&q=a`);
        assert.equal(r.status, 200);
        assert.deepEqual(r.data.games, [], sort);
        assert.deepEqual(r.data.gallery, { open: false });
      }
      assert.deepEqual((await call('GET', '/api/games', { session: fan.session })).data.games, []);
      const d = await call('GET', '/api/devlogs');
      assert.deepEqual(d.data.devlogs, []);
      assert.deepEqual(d.data.gallery, { open: false });
      assert.deepEqual((await call('GET', '/api/devlogs', { session: fan.session })).data.devlogs, []);
      // A game and a profile by their links, and the profile's games.
      assert.equal((await call('GET', `/api/games/${liked.id}`)).status, 200);
      assert.equal((await call('GET', `/api/users/${owner.username}`)).status, 200);
      assert.ok((await call('GET', `/api/games?user=${owner.username}`)).data.games.length > 0);
      // Admins see everything.
      assert.ok(await listed({ token: ADMIN }));
      assert.ok((await call('GET', '/api/devlogs', { token: ADMIN })).data.devlogs.length > 0);
      const boss = await signUp(uniqueName('id'), { overrides: { slack_id: 'U0BOSS' } });
      assert.ok(await listed({ session: boss.session }));
      assert.equal((await call('GET', '/api/admin/stats', { session: boss.session })).data.gallery.open, false);
    } finally {
      await call('POST', '/api/admin/gallery', { token: ADMIN, body: { open: true } });
    }
  });
  await test('only admins can open or close the gallery', async () => {
    await closeLikeNewSite();
    try {
      const rev = await signUp(uniqueName('galrev'));
      await call('POST', `/api/admin/users/${rev.username}/role`, { token: ADMIN, body: { role: 'reviewer' } });
      const boss = await person(uniqueName('id'), { overrides: { slack_id: 'U0BOSS' } });
      for (const body of [{ open: true }, { open: false }]) {
        assert.equal((await call('POST', '/api/admin/gallery', { session: fan.session, body })).status, 403);
        assert.equal((await call('POST', '/api/admin/gallery', { session: rev.session, body })).status, 403);
        assert.equal((await call('POST', '/api/admin/gallery', { body })).status, 401);
        assert.equal((await call('POST', '/api/admin/gallery', { token: 'wrong', body })).status, 401);
        // An editor token is never enough, even an admin's, and neither is
        // an admin's session from another site (no Origin of this one).
        assert.equal((await call('POST', '/api/admin/gallery', { token: boss.token, body })).status, 403);
        assert.equal((await call('POST', '/api/admin/gallery', { session: boss.session, site: false, body })).status, 403);
      }
      for (const body of [{}, { open: 'yes' }, { open: 1 }, { open: null }]) {
        const r = await call('POST', '/api/admin/gallery', { token: ADMIN, body });
        assert.equal(r.status, 422, JSON.stringify(body));
        assert.equal(r.data.field, 'open');
      }
      assert.deepEqual((await call('GET', '/api/config')).data.gallery, { open: false });
      assert.equal(await db.get("SELECT value FROM settings WHERE name = 'gallery_open'"), null);
      assert.deepEqual((await call('GET', '/api/games')).data.games, []);
    } finally {
      await call('POST', '/api/admin/gallery', { token: ADMIN, body: { open: true } });
    }
  });
  await test('an admin opens the gallery and closes it again; /api/config, the lists and the log follow', async () => {
    await closeLikeNewSite();
    try {
      const boss = await signUp(uniqueName('id'), { overrides: { slack_id: 'U0BOSS' } });
      let r = await call('POST', '/api/admin/gallery', { session: boss.session, body: { open: true } });
      assert.equal(r.status, 200, JSON.stringify(r.data));
      assert.deepEqual(r.data, { open: true });
      assert.deepEqual((await call('GET', '/api/config')).data.gallery, { open: true });
      assert.equal((await call('GET', '/api/admin/stats', { session: boss.session })).data.gallery.open, true);
      assert.ok(await listed());
      assert.ok(await listed({ session: fan.session }));
      assert.deepEqual((await call('GET', '/api/games')).data.gallery, { open: true });
      assert.ok((await call('GET', '/api/devlogs')).data.devlogs.length > 0);
      // Opening it twice is fine.
      assert.deepEqual((await call('POST', '/api/admin/gallery', { token: ADMIN, body: { open: true } })).data, { open: true });

      r = await call('POST', '/api/admin/gallery', { session: boss.session, body: { open: false } });
      assert.equal(r.status, 200, JSON.stringify(r.data));
      assert.deepEqual(r.data, { open: false });
      assert.deepEqual((await call('GET', '/api/config')).data.gallery, { open: false });
      assert.equal((await db.get("SELECT value FROM settings WHERE name = 'gallery_open'")).value, 'false');
      assert.deepEqual((await call('GET', '/api/games')).data.games, []);
      assert.deepEqual((await call('GET', '/api/devlogs')).data.devlogs, []);
      assert.ok(await listed({ session: boss.session }));

      const log = (await call('GET', '/api/admin/log', { token: ADMIN })).data.log;
      const mine = log.filter((x) => x.actor === `@${boss.username}`).map((x) => [x.action, x.target]);
      assert.deepEqual(mine, [['close-gallery', 'gallery'], ['open-gallery', 'gallery']]);
      assert.ok(log.some((x) => x.actor === 'admin token' && x.action === 'open-gallery'));
    } finally {
      await call('POST', '/api/admin/gallery', { token: ADMIN, body: { open: true } });
    }
  });
}

/** The migrations on a database that already holds rows, as the live one does. */
/** The Users table, which email-tools copies to Loops (src/loops.js). */
async function loopsTests() {
  section('Loops (the Users table)');
  const LIST = 'cmxf83oiv085c0kx21yqs3k9f';
  const iso = (ms) => new Date(Number(ms)).toISOString();
  const rowsOf = (who) => [...at.users.entries()].filter(([, r]) => r.fields.Email === `${who}@example.test`);
  const row = (who, check = () => true, what = 'the Users row') => eventually(() => {
    const [r] = rowsOf(who);
    return r && check(r[1].fields) ? r : null;
  }, what, 8000);
  const userOf = (p) => db.get('SELECT * FROM users WHERE username = $1', p.username);
  // The people the earlier sections made would go first (the oldest first); they aren't what this checks.
  await db.run('UPDATE users SET loops_due_at = NULL');

  await test('everyone who signs up gets a row in the Users table, on Cupid’s Loops list', async () => {
    const p = await signUp(uniqueName('loops'));
    const [id, r] = await row(p.who);
    const f = r.fields;
    assert.equal(r.table, 'Users');
    assert.equal(f.Name, `${p.who} Tester`);
    assert.equal(f['First Name'], p.who);
    assert.equal(f['Last Name'], 'Tester');
    assert.equal(f['Loops - Special - setFullName'], `${p.who} Tester`);
    assert.equal(f.Username, p.username);
    assert.match(f['Slack ID'], /^U0/);
    assert.equal(f['Loops List - Cupid'], LIST);
    const u = await eventually(async () => { const x = await userOf(p); return x.loops_due_at === null && x; }, 'the sync to finish');
    assert.equal(f['Loops - cupidSignUpAt'], iso(u.created_at));
    assert.equal(u.loops_record_id, id);
    assert.equal(u.loops_error, null);
    // Nothing they haven't done yet, and no email kept on the account.
    assert.equal(f['Loops - cupidCreatedProjectAt'], undefined);
    assert.equal(f['Loops - cupidSubmittedProjectAt'], undefined);
    assert.ok(!JSON.stringify(u).includes('@example.test'));
  });

  let m;
  let id;
  await test('making a game and shipping fill in its milestones, on the same row', async () => {
    m = await maker('loopy');
    const g = await db.get('SELECT created_at FROM games WHERE id = $1', m.id);
    [id] = await row(m.p.who, (f) => f['Loops - cupidCreatedProjectAt'] === iso(g.created_at), 'the first game’s date');
    m.ht.add(m.project, 2 * HOUR);
    const r = await ship(m);
    assert.equal(r.status, 201, JSON.stringify(r.data));
    const [again, rec] = await row(m.p.who, (f) => f['Loops - cupidSubmittedProjectAt'], 'the first ship’s date');
    assert.equal(again, id);
    assert.equal(rec.fields['Loops - cupidSubmittedProjectAt'], iso(r.data.ship.createdAt));
    assert.equal(rowsOf(m.p.who).length, 1);
  });

  await test('someone whose Hack Club sign-in has run out still gets their milestones, on their row by its id', async () => {
    await db.run('UPDATE users SET hackclub_token = NULL WHERE username = $1', m.p.username);
    delete at.users.get(id).fields['Loops - cupidCreatedProjectAt'];
    const before = at.requests.length;
    await db.run('UPDATE users SET loops_due_at = $2 WHERE username = $1', m.p.username, Date.now());
    await row(m.p.who, (f) => f['Loops - cupidCreatedProjectAt'], 'the milestone again');
    const sent = at.requests.slice(before).filter((q) => q.table === 'Users');
    assert.equal(sent.length, 1);
    assert.equal(sent[0].id, id);
    assert.equal(sent[0].body.fields.Email, undefined);
  });

  await test('someone without a row who can’t be asked waits until they next sign in', async () => {
    const p = await signUp(uniqueName('loops'));
    await row(p.who);
    await eventually(async () => (await userOf(p)).loops_due_at === null, 'the first sync');
    at.users.delete((await userOf(p)).loops_record_id);
    await db.run('UPDATE users SET hackclub_token = NULL, loops_record_id = NULL, loops_due_at = $2 WHERE username = $1', p.username, Date.now());
    const waiting = await eventually(async () => { const u = await userOf(p); return u.loops_error && u; }, 'the sync to stop');
    assert.equal(waiting.loops_due_at, null);
    assert.match(waiting.loops_error, /sign in with Hack Club again/);
    assert.equal(rowsOf(p.who).length, 0);
    const cb = await hackclubCallback(p.who);
    assert.equal(cb.status, 302);
    await row(p.who, () => true, 'the row after signing in');
    const u = await eventually(async () => { const x = await userOf(p); return x.loops_due_at === null && x; }, 'the sync to finish');
    assert.equal(u.loops_error, null);
    assert.equal(rowsOf(p.who).length, 1);
  });
}

async function finalRejectTests() {
  section('Rejecting a game for good');
  const reviewer = await person(uniqueName('rev-final'));
  assert.equal((await call('POST', `/api/admin/users/${reviewer.username}/role`, { token: ADMIN, body: { role: 'reviewer' } })).status, 200);
  const admin = await person(uniqueName('adm-final'));
  assert.equal((await call('POST', `/api/admin/users/${admin.username}/role`, { token: ADMIN, body: { role: 'admin' } })).status, 200);
  const m = await maker('final');
  const body = { feedback: 'This is the starter game with new colors.', auditNote: 'Same code as the starter game.', final: true };
  const reject = (p, id, b) => call('POST', `/api/review/ships/${id}/reject`, { session: p.session, body: b });

  await test('only an admin can reject a game for good, with a reason', async () => {
    m.ht.add(m.project, 2 * HOUR);
    let r = await ship(m);
    assert.equal(r.status, 201, JSON.stringify(r.data));
    const id = r.data.ship.id;
    r = await reject(reviewer, id, body);
    assert.equal(r.status, 403);
    assert.equal(r.data.code, 'admin-only');
    r = await reject(admin, id, { ...body, feedback: '' });
    assert.equal(r.status, 422);
    assert.equal(r.data.field, 'feedback');
    r = await reject(admin, id, body);
    assert.equal(r.status, 200, JSON.stringify(r.data));
    assert.equal(r.data.ship.status, 'rejected');
    assert.equal(r.data.ship.final, true);
    assert.equal((await reject(admin, id, body)).data.code, 'decided');
  });

  await test('its maker sees why, gets a notification, and can’t ship the game again', async () => {
    const [mine] = (await call('GET', `/api/games/${m.id}/ships`, { session: m.p.session })).data.ships;
    assert.equal(mine.final, true);
    assert.equal(mine.feedback, body.feedback);
    assert.equal(mine.auditNote, undefined);
    const [n] = (await call('GET', '/api/account/notifications', { session: m.p.session })).data.notifications;
    assert.equal(n.type, 'ship-rejected');
    assert.equal(n.text, body.feedback);
    assert.equal(n.link, `/play/${m.id}`);
    m.ht.add(m.project, 2 * HOUR);
    const r = await ship(m);
    assert.equal(r.status, 409);
    assert.equal(r.data.code, 'rejected');
  });

  await test('the games list leaves out games whose last ship needs changes or was rejected', async () => {
    const listed = async (mk) => (await call('GET', `/api/games?user=${mk.p.username}`)).data.games.some((g) => g.id === mk.id);
    assert.equal(await listed(m), false);
    assert.equal((await call('GET', `/api/games/${m.id}`)).status, 200);
    const back = await maker('sent-back');
    back.ht.add(back.project, 2 * HOUR);
    let r = await ship(back);
    assert.equal(r.status, 201, JSON.stringify(r.data));
    assert.equal(await listed(back), true);
    const body = { feedback: 'The game crashes when you reach level 2.', auditNote: 'It crashed on level 2.' };
    const id = r.data.ship.id;
    r = await reject(reviewer, id, body);
    assert.equal(r.status, 200, JSON.stringify(r.data));
    // Until an admin sends the review out, it's still waiting.
    assert.equal(await listed(back), true);
    await sendOut(id, 'reject', body);
    assert.equal(await listed(back), false);
    r = await ship(back);
    assert.equal(r.status, 201, JSON.stringify(r.data));
    assert.equal(await listed(back), true);
  });
}

async function notificationTests() {
  section('Notifications (the envelope in the banner)');
  const reviewer = await person(uniqueName('rev-note'));
  assert.equal((await call('POST', `/api/admin/users/${reviewer.username}/role`, { token: ADMIN, body: { role: 'reviewer' } })).status, 200);
  const act = (id, action, body) => call('POST', `/api/review/ships/${id}/${action}`, { session: reviewer.session, body });
  const notes = async (p) => {
    const r = await call('GET', '/api/account/notifications', { session: p.session });
    assert.equal(r.status, 200, JSON.stringify(r.data));
    return r.data;
  };
  const unread = async (p) => (await call('GET', '/api/account', { session: p.session })).data.user.notifications;
  const read = (p) => call('POST', '/api/account/notifications/read', { session: p.session });
  const like = (p, id, liked = true) => call('POST', `/api/games/${id}/like`, { session: p.session, body: { liked } });
  const m = await maker('note');
  await listGame(m.id);

  await test('a reviewer sending a ship back, then approving it, tells its maker, without naming the reviewer', async () => {
    assert.equal(await unread(m.p), 0);
    assert.deepEqual(await notes(m.p), { notifications: [], unread: 0 });
    m.ht.add(m.project, 2 * HOUR);
    let r = await ship(m);
    assert.equal(r.status, 201, JSON.stringify(r.data));
    const id = r.data.ship.id;
    const rejection = { feedback: 'The game crashes on level 2.', auditNote: 'Crashed twice on level 2.' };
    r = await act(id, 'reject', rejection);
    assert.equal(r.status, 200, JSON.stringify(r.data));
    // The maker hears nothing until an admin sends it out.
    assert.equal(await unread(m.p), 0);
    await sendOut(id, 'reject', rejection);
    assert.equal(await unread(m.p), 1);
    let [n] = (await notes(m.p)).notifications;
    assert.equal(n.type, 'ship-returned');
    assert.equal(n.title, 'note game');
    assert.equal(n.text, 'The game crashes on level 2.');
    assert.equal(n.link, `/play/${m.id}`);
    assert.equal(n.actor, null);
    assert.equal(n.unread, true);
    m.ht.add(m.project, HOUR);
    r = await ship(m);
    assert.equal(r.status, 201, JSON.stringify(r.data));
    const approval = { feedback: 'Fixed, and fun.', features: FEATURES, auditNote: AUDIT };
    r = await act(r.data.ship.id, 'approve', approval);
    assert.equal(r.status, 200, JSON.stringify(r.data));
    await sendOut(r.data.ship.id, 'approve', approval);
    const data = await notes(m.p);
    assert.equal(data.unread, 2);
    [n] = data.notifications;
    assert.equal(n.type, 'ship-approved');
    assert.equal(n.actor, null);
    assert.equal(n.text, 'Fixed, and fun.');
    assert.ok(n.coins > 0);
    assert.equal(n.coins, (await call('GET', '/api/account', { session: m.p.session })).data.user.coins);
    // The reviewer hears only about the coins for their reviews, in one row until they read it.
    let paid = (await notes(reviewer)).notifications;
    assert.deepEqual(paid.map((x) => [x.type, x.count, x.coins, x.highQuality, x.link]), [['review-paid', 2, 2, 0, '/review#my-reviews']]);
    assert.equal(paid[0].title, 'note game');
    assert.equal((await read(reviewer)).status, 200);
    const m2 = await maker('note-2');
    m2.ht.add(m2.project, HOUR);
    r = await ship(m2);
    assert.equal(r.status, 201, JSON.stringify(r.data));
    assert.equal((await act(r.data.ship.id, 'approve', approval)).status, 200);
    await sendOut(r.data.ship.id, 'approve', approval, 'high-quality');
    paid = (await notes(reviewer)).notifications;
    assert.deepEqual(paid.map((x) => [x.type, x.count, x.coins, x.highQuality, x.unread]), [['review-paid', 1, 2, 1, true], ['review-paid', 2, 2, 0, false]]);
    await read(reviewer);
  });

  await test('opening the list reads everything; the count can be asked for alone', async () => {
    assert.deepEqual((await call('GET', '/api/account/notifications/unread', { session: m.p.session })).data, { unread: 2 });
    const r = await read(m.p);
    assert.equal(r.status, 200, JSON.stringify(r.data));
    assert.deepEqual(r.data, { unread: 0 });
    const data = await notes(m.p);
    assert.equal(data.unread, 0);
    assert.equal(data.notifications.length, 2);
    assert.ok(data.notifications.every((x) => !x.unread));
    assert.equal(await unread(m.p), 0);
  });

  const fan = await person(uniqueName('nfan'));
  const fan2 = await signUp();
  const fan3 = await signUp();
  await test('likes on one game join one row until it’s read; liking again, or your own game, says nothing', async () => {
    assert.equal((await like(fan, m.id)).status, 200);
    assert.equal((await like(fan2, m.id)).status, 200);
    await like(fan, m.id, false);
    await like(fan, m.id);
    await like(m.p, m.id);
    let likes = (await notes(m.p)).notifications.filter((x) => x.type === 'like');
    assert.equal(likes.length, 1);
    assert.equal(likes[0].count, 2);
    assert.equal(likes[0].actor.username, fan2.username);
    assert.equal(likes[0].title, 'note game');
    assert.equal(likes[0].link, `/play/${m.id}`);
    assert.equal(likes[0].text, null);
    assert.equal(await unread(m.p), 1);
    await read(m.p);
    await like(fan3, m.id);
    await like(fan2, m.id, false);
    await like(fan2, m.id);
    likes = (await notes(m.p)).notifications.filter((x) => x.type === 'like');
    assert.deepEqual(likes.map((x) => [x.count, x.unread, x.actor.username]), [[1, true, fan3.username], [2, false, fan2.username]]);
    assert.equal(await unread(fan), 0);
  });

  await test('a comment tells the game’s owner; a deleted one, a banned author’s, or your own doesn’t show', async () => {
    await read(m.p);
    const post = (p, body) => call('POST', `/api/games/${m.id}/comments`, { session: p.session, body: { body } });
    const first = (await post(fan, 'Level 3 is   great!')).data.comment;
    assert.equal((await post(m.p, 'Thanks!')).status, 201);
    let data = await notes(m.p);
    assert.equal(data.unread, 1);
    const [n] = data.notifications;
    assert.equal(n.type, 'comment');
    assert.equal(n.text, 'Level 3 is great!');
    assert.equal(n.actor.username, fan.username);
    assert.equal(n.link, `/play/${m.id}#comments`);
    const long = (await post(fan3, 'x'.repeat(300))).data.comment;
    assert.ok(long);
    assert.equal((await notes(m.p)).notifications[0].text.length, 140);
    assert.equal((await call('DELETE', `/api/comments/${first.id}`, { session: fan.session })).status, 200);
    assert.equal((await call('POST', `/api/admin/users/${fan3.username}/ban`, { token: ADMIN, body: { reason: 'spam' } })).status, 200);
    data = await notes(m.p);
    assert.equal(data.unread, 0);
    assert.ok(!data.notifications.some((x) => x.type === 'comment'));
    // The banned person's like row stays, without their name.
    const lone = data.notifications.find((x) => x.type === 'like' && x.count === 1);
    assert.equal(lone.actor, null);
  });

  await test('coins from an admin, and orders sent or refused, say so', async () => {
    const p = await person(uniqueName('nshop'));
    assert.equal((await call('POST', `/api/admin/users/${p.username}/coins`, { token: ADMIN, body: { delta: 40, note: 'Prize for the jam' } })).status, 200);
    const item = (await call('POST', '/api/admin/shop/items', { token: ADMIN, body: { name: 'Note stickers', price: 15 } })).data.item;
    const o1 = (await call('POST', `/api/shop/items/${item.id}/order`, { session: p.session })).data.order;
    const o2 = (await call('POST', `/api/shop/items/${item.id}/order`, { session: p.session })).data.order;
    assert.equal((await call('POST', `/api/admin/orders/${o1.id}/reject`, { token: ADMIN, body: { note: 'Out of stock.' } })).status, 200);
    assert.equal((await call('POST', `/api/admin/orders/${o2.id}/fulfil`, { token: ADMIN, body: { note: 'Tracking 1Z999' } })).status, 200);
    const data = await notes(p);
    assert.equal(data.unread, 3);
    assert.deepEqual(data.notifications.map((x) => [x.type, x.item, x.refund, x.delta, x.text, x.link, x.actor]), [
      ['order-sent', 'Note stickers', null, null, 'Tracking 1Z999', '/account#orders', null],
      ['order-refused', 'Note stickers', 15, null, 'Out of stock.', '/account#orders', null],
      ['coins', null, null, 40, 'Prize for the jam', '/account#coins', null],
    ]);
  });

  await test('only you can see or read your notifications, from the site', async () => {
    for (const path of ['/api/account/notifications', '/api/account/notifications/unread']) {
      assert.equal((await call('GET', path)).status, 401, path);
      assert.equal((await call('GET', path, { token: m.p.token })).status, 403, path);
    }
    assert.equal((await call('POST', '/api/account/notifications/read')).status, 401);
    assert.equal((await call('POST', '/api/account/notifications/read', { session: m.p.session, headers: { Origin: 'https://evil.example' } })).status, 403);
    await like(reviewer, m.id);
    assert.equal(await unread(m.p), 1);
    await read(fan);
    assert.equal(await unread(m.p), 1);
  });

  await test('the list shows the latest 20, and goes with the game', async () => {
    const p = await maker('nmany');
    const t = Date.now();
    for (let i = 0; i < 25; i++) {
      await db.run(`INSERT INTO notifications (user_id, type, params, game_id, created_at) VALUES ($1, 'ship-approved', $2::jsonb, $3, $4)`,
        (await db.get('SELECT id FROM users WHERE username = $1', p.p.username)).id, JSON.stringify({ title: 'nmany game', coins: i }), p.id, t + i);
    }
    let data = await notes(p.p);
    assert.equal(data.notifications.length, 20);
    assert.equal(data.unread, 25);
    assert.equal(data.notifications[0].coins, 24);
    assert.equal((await call('DELETE', `/api/games/${p.id}`, { session: p.p.session })).status, 200);
    data = await notes(p.p);
    assert.deepEqual(data, { notifications: [], unread: 0 });
  });
}

async function migrationTests() {
  section('Migrations');
  await test('0003 renames hearts to coins, and adds likes, comments and avatars, on a database with data', async () => {
    const cjs = createRequire(`${ROOT}platform/package.json`).resolve('@electric-sql/pglite');
    const { PGlite } = await import(pathToFileURL(cjs.replace(/\.cjs$/, '.js')).href);
    const dir = `${ROOT}platform/migrations/`;
    const files = readdirSync(dir).filter((f) => /^\d{4}_.*\.sql$/.test(f)).sort();
    const pg = new PGlite();
    await pg.waitReady;
    try {
      for (const f of files.filter((x) => x < '0003')) await pg.exec(readFileSync(dir + f, 'utf8'));
      const t = Date.now();
      await pg.exec(`
        INSERT INTO users (id, username, display_name, hackclub_id, created_at, updated_at) VALUES
          (1, 'old', 'Old', 'ident!old', ${t}, ${t}), (2, 'fan', 'Fan', 'ident!fan', ${t}, ${t});
        INSERT INTO games (id, owner_id, title, created_at, updated_at) VALUES ('0000000001', 1, 'Old game', ${t}, ${t});
        INSERT INTO ships (id, game_id, user_id, game_version, title, status, tracked_seconds, new_seconds, hearts, bonus_hearts, created_at)
          VALUES (1, '0000000001', 1, 1, 'Old game', 'approved', 7200, 7200, 25, 5, ${t});
        INSERT INTO ledger (user_id, delta, reason, ref, created_at) VALUES (1, 20, 'ship', 'ship:1', ${t}), (1, 5, 'bonus', 'ship:1', ${t});
        INSERT INTO files (key, kind, backend, content_type, size, sha256, game_id, created_at)
          VALUES ('games/0000000001/thumbnail-x.png', 'thumbnail', 'db', 'image/png', 3, 'abc', '0000000001', ${t});`);
      for (const f of files.filter((x) => x >= '0003')) await pg.exec(readFileSync(dir + f, 'utf8'));
      const one = async (sql) => (await pg.query(sql)).rows[0];
      assert.deepEqual(await one('SELECT coins, bonus_coins FROM ships WHERE id = 1'), { coins: 25, bonus_coins: 5 });
      // 0016: everyone already there waits to go to the Users table, the earliest first.
      assert.equal(Number((await one('SELECT loops_due_at FROM users WHERE id = 1')).loops_due_at), t);
      assert.equal((await pg.query("SELECT column_name FROM information_schema.columns WHERE column_name LIKE '%heart%'")).rows.length, 0);
      assert.equal((await one('SELECT SUM(delta)::int AS n FROM ledger WHERE user_id = 1')).n, 25);
      assert.equal((await one("SELECT likes FROM games WHERE id = '0000000001'")).likes, 0);
      assert.equal((await one('SELECT COUNT(*)::int AS n FROM files')).n, 1);
      // Likes keep games.likes, and an account that goes takes its likes along.
      await pg.exec(`INSERT INTO likes (game_id, user_id, created_at) VALUES ('0000000001', 2, ${t})`);
      assert.equal((await one("SELECT likes FROM games WHERE id = '0000000001'")).likes, 1);
      await pg.exec('DELETE FROM users WHERE id = 2');
      assert.equal((await one("SELECT likes FROM games WHERE id = '0000000001'")).likes, 0);
      // Avatars belong to an account, and only to one owner.
      await pg.exec(`INSERT INTO files (key, kind, backend, content_type, size, sha256, user_id, created_at) VALUES ('avatars/1-x.png', 'avatar', 'db', 'image/png', 3, 'def', 1, ${t})`);
      await assert.rejects(pg.exec(`INSERT INTO files (key, kind, backend, content_type, size, sha256, game_id, created_at) VALUES ('avatars/x.png', 'avatar', 'db', 'image/png', 3, 'x', '0000000001', ${t})`));
      await assert.rejects(pg.exec(`INSERT INTO files (key, kind, backend, content_type, size, sha256, game_id, user_id, created_at) VALUES ('games/y.png', 'thumbnail', 'db', 'image/png', 3, 'y', '0000000001', 1, ${t})`));
      await assert.rejects(pg.exec(`INSERT INTO files (key, kind, backend, content_type, size, sha256, user_id, created_at) VALUES ('z', 'nonsense', 'db', 'image/png', 3, 'z', 1, ${t})`));
      // Comments go with their game.
      await pg.exec(`INSERT INTO comments (game_id, user_id, body, created_at) VALUES ('0000000001', 1, 'Hi', ${t})`);
      await pg.exec("DELETE FROM games WHERE id = '0000000001'");
      assert.equal((await one('SELECT COUNT(*)::int AS n FROM comments')).n, 0);
    } finally {
      await pg.close();
    }
  });
}

main().catch(async (e) => {
  say(String(e?.stack || e));
  if (process.env.SHOW_SERVER_LOG) say(serverLog.join('\n'));
  await stopSite().catch(() => {});
  process.exit(1);
});
