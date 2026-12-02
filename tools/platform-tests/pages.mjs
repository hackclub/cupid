// The site as it runs: Nuxt's build (platform/.output), with the site's API
// inside it, on a fresh PGlite database, with the stand-ins for Hack Club
// Auth, Hackatime, Airtable and GitHub. test.mjs checks the API itself; this
// checks the pages and what Nuxt adds around the API.
//
//   node tools/platform-tests/pages.mjs          (builds first)
//   SKIP_BUILD=1 node tools/platform-tests/pages.mjs

import assert from 'node:assert/strict';
import { spawn, execFileSync } from 'node:child_process';
import { createHash, randomBytes } from 'node:crypto';
import { mkdtempSync, rmSync } from 'node:fs';
import { tmpdir } from 'node:os';
import { join } from 'node:path';
import { fileURLToPath } from 'node:url';
import { fakeAirtable, fakeGitHub, fakeHackatime, fakeHackclub } from '../../platform/dev/standins.mjs';
import { coverPng, zip } from '../../platform/dev/fixtures.mjs';

const PLATFORM = fileURLToPath(new URL('../../platform/', import.meta.url));
const PORT = Number(process.env.PAGES_PORT || 8795);
const BASE = `http://127.0.0.1:${PORT}`;
const say = (s) => process.stdout.write(`${s}\n`);
const sleep = (ms) => new Promise((r) => setTimeout(r, ms));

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

async function call(method, path, { body, headers = {}, cookies = {}, token } = {}) {
  const h = { ...headers };
  if (token) h.Authorization = `Bearer ${token}`;
  if (Object.keys(cookies).length) h.Cookie = Object.entries(cookies).map(([k, v]) => `${k}=${encodeURIComponent(v)}`).join('; ');
  if (body && !(body instanceof FormData) && typeof body !== 'string') {
    h['Content-Type'] = 'application/json';
    body = JSON.stringify(body);
  } else if (typeof body === 'string' && !h['Content-Type']) {
    h['Content-Type'] = 'application/json';
  }
  const res = await fetch(`${BASE}${path}`, { method, headers: h, body, redirect: 'manual' });
  const text = await res.text();
  const set = {};
  for (const c of res.headers.getSetCookie()) {
    const [pair] = c.split(';');
    const i = pair.indexOf('=');
    set[pair.slice(0, i)] = decodeURIComponent(pair.slice(i + 1));
  }
  let data = null;
  try { data = JSON.parse(text); } catch { /* not JSON */ }
  return { status: res.status, headers: res.headers, text, data, cookies: set };
}

const HC = { clientId: 'pages-hc', clientSecret: randomBytes(12).toString('hex') };
const HT = { clientId: 'pages-ht', clientSecret: randomBytes(12).toString('hex') };
const AT = { token: 'pat-pages', baseId: 'appPAGES' };
const ADMIN = randomBytes(24).toString('base64url');
const hc = fakeHackclub(HC);
const ht = fakeHackatime(HT);
const at = fakeAirtable(AT);
const gh = fakeGitHub();

const DATA = mkdtempSync(join(tmpdir(), 'cupid-pages-db-'));

let server = null;
const log = [];

async function start() {
  await hc.start();
  await ht.start();
  await at.start();
  await gh.start();
  server = spawn(process.execPath, [join(PLATFORM, '.output', 'server', 'index.mjs')], {
    cwd: PLATFORM,
    env: {
      ...process.env,
      // Not NODE_ENV=production: that refuses PGlite (production needs PostgreSQL).
      CUPID_ROOT: PLATFORM,
      ENV_FILE: join(PLATFORM, 'dev', 'no.env'),
      HOST: '127.0.0.1',
      PORT: String(PORT),
      PUBLIC_URL: BASE,
      DATABASE_URL: `pglite:${join(DATA, 'pg')}`,
      SECRET: randomBytes(32).toString('base64url'),
      TRUST_PROXY: '1',
      ADMIN_TOKEN: ADMIN,
      ADMIN_SLACK_IDS: 'U0BOSS',
      HACKCLUB_CLIENT_ID: HC.clientId, HACKCLUB_CLIENT_SECRET: HC.clientSecret, HACKCLUB_AUTH_URL: hc.url,
      HACKATIME_CLIENT_ID: HT.clientId, HACKATIME_CLIENT_SECRET: HT.clientSecret, HACKATIME_URL: ht.url, HACKATIME_SEND: 'off',
      AIRTABLE_TOKEN: AT.token, AIRTABLE_BASE_ID: AT.baseId, AIRTABLE_URL: at.url,
      GITHUB_API_URL: gh.url,
      SPONSOR_NAME: 'Orpheus <HQ>', SPONSOR_URL: 'https://hackclub.com/team/',
    },
    stdio: ['ignore', 'pipe', 'pipe'],
  });
  for (const s of [server.stdout, server.stderr]) s.on('data', (d) => log.push(...String(d).split('\n').filter(Boolean)));
  for (let i = 0; i < 600; i++) {
    try {
      if ((await fetch(`${BASE}/api/config`)).ok) return;
    } catch { /* not listening yet */ }
    await sleep(100);
  }
  throw new Error(`The site didn't start:\n${log.join('\n')}`);
}

/** A new site's gallery is closed; these checks open it, as an admin would. */
async function openGallery() {
  const r = await call('POST', '/api/admin/gallery', { token: ADMIN, body: { open: true } });
  assert.equal(r.status, 200, `opening the gallery: ${r.text}`);
}

function stop() {
  server?.kill();
  for (const s of [hc, ht, at, gh]) s.server?.close();
  rmSync(DATA, { recursive: true, force: true });
}

/** The hashes of a page's inline scripts that run (not JSON data). */
function inlineScriptHashes(html) {
  const out = [];
  for (const m of html.matchAll(/<script(\s[^>]*)?>([\s\S]*?)<\/script>/gi)) {
    const attrs = m[1] || '';
    if (/\ssrc\s*=/i.test(attrs)) continue;
    const type = /\stype\s*=\s*["']?([^"'\s>]+)/i.exec(attrs)?.[1]?.toLowerCase();
    // Only JSON data blocks need no hash; import maps do.
    if (type === 'application/json' || type?.endsWith('+json')) continue;
    out.push(`'sha256-${createHash('sha256').update(m[2]).digest('base64')}'`);
  }
  return out;
}

/** The stylesheets a page links to (not the ones it only prefetches). */
const stylesheets = (html) => [...html.matchAll(/<link\b[^>]*>/g)].map((m) => m[0])
  .filter((tag) => /\brel="stylesheet"/.test(tag)).map((tag) => tag.match(/\bhref="([^"]+)"/)[1]);
const scriptSrc = (r) => (r.headers.get('content-security-policy') || '').split(';').map((d) => d.trim()).find((d) => d.startsWith('script-src')) || '';

const PAGES = ['/', '/games', '/devlogs', '/shop', '/account', '/review', '/admin'];
const AUTH_PAGES = ['/signin', '/signup', '/editor-auth', '/hackatime-connected'];

async function signUp(who, username) {
  hc.next = who;
  const startRes = await call('GET', '/auth/hackclub?next=/games');
  assert.equal(startRes.status, 302);
  const auth = await fetch(startRes.headers.get('location'), { redirect: 'manual' });
  const back = new URL(auth.headers.get('location'));
  const cb = await call('GET', `${back.pathname}${back.search}`, { cookies: startRes.cookies });
  assert.equal(cb.status, 302, `callback ${cb.status}`);
  const r = await call('POST', '/api/auth/signup', { body: { username }, cookies: cb.cookies, headers: { Origin: BASE } });
  assert.equal(r.status, 201, r.text);
  return { username, session: r.cookies.cupid_session };
}

async function editorToken(session) {
  const b64 = (b) => Buffer.from(b).toString('base64url');
  const verifier = b64(randomBytes(32));
  const challenge = b64(createHash('sha256').update(verifier).digest());
  const code = await call('POST', '/api/auth/editor/code', { body: { origin: BASE, challenge }, cookies: { cupid_session: session }, headers: { Origin: BASE } });
  assert.equal(code.status, 200, code.text);
  const r = await call('POST', '/api/auth/editor/token', { body: { code: code.data.code, verifier }, headers: { Origin: BASE } });
  assert.equal(r.status, 200, r.text);
  return r.data.token;
}

async function main() {
  if (!process.env.SKIP_BUILD) {
    say('Building the site (nuxt build)…');
    execFileSync(process.execPath, [join(PLATFORM, 'node_modules', 'nuxt', 'bin', 'nuxt.mjs'), 'build'], { cwd: PLATFORM, stdio: ['ignore', 'ignore', 'inherit'] });
  }
  await start();
  try {
    await openGallery();
    say('\nPages');
    await test('the pages render with the header and footer, and the pages\' security headers', async () => {
      for (const path of PAGES) {
        const r = await call('GET', path);
        assert.equal(r.status, 200, path);
        assert.match(r.text, /class="topbar"/, path);
        assert.match(r.text, /class="footer"/, path);
        assert.match(r.headers.get('content-type'), /text\/html/, path);
        assert.match(scriptSrc(r), /^script-src 'self'/, path);
        assert.ok(!scriptSrc(r).includes("'unsafe-inline'"), path);
        assert.equal(r.headers.get('x-frame-options'), 'DENY', path);
        assert.equal(r.headers.get('cross-origin-opener-policy'), 'same-origin', path);
        assert.equal(r.headers.get('x-content-type-options'), 'nosniff', path);
      }
    });
    await test("every inline script Nuxt writes into a page is allowed by its hash (the import map too), and nothing else", async () => {
      for (const path of [...PAGES, ...AUTH_PAGES]) {
        const r = await call('GET', path);
        assert.match(r.text, /<script type="importmap">/, `${path}: no import map to check`);
        const allowed = scriptSrc(r);
        for (const hash of inlineScriptHashes(r.text)) assert.ok(allowed.includes(hash), `${path}: ${hash} isn't in ${allowed}`);
      }
    });
    await test('sign-in pages keep their opener (no COOP) and send no referrer', async () => {
      for (const path of AUTH_PAGES) {
        const r = await call('GET', path);
        assert.equal(r.status, 200, path);
        assert.equal(r.headers.get('cross-origin-opener-policy'), null, path);
        assert.equal(r.headers.get('referrer-policy'), 'no-referrer', path);
      }
    });
    await test('unknown paths, old .html pages and partials are 404 pages', async () => {
      const html = { Accept: 'text/html' };
      for (const path of ['/nope', '/games.html', '/partials/header.html', '/site.js']) {
        const r = await call('GET', path, { headers: html });
        assert.equal(r.status, 404, path);
      }
      const r = await call('GET', '/nope', { headers: html });
      assert.match(r.text, /There is nothing at this address/);
      assert.match(r.text, /class="topbar"/);
      assert.match(scriptSrc(r), /^script-src 'self'/);
    });
    await test('every page links to Hack Club, the terms and privacy policy, the fulfillment bounty and security', async () => {
      for (const path of ['/', '/games', '/shop']) {
        const { text } = await call('GET', path);
        for (const href of ['https://hackclub.com/', 'https://hackclub.com/privacy-and-terms', 'https://forms.hackclub.com/bounty', 'https://security.hackclub.com/']) {
          assert.ok(text.includes(`href="${href}"`), `${path} has no link to ${href}`);
        }
        assert.match(text, /Terms &amp; Privacy Policy/);
      }
    });
    await test('the landing page says who runs the program, above the title, linked and escaped', async () => {
      const { text } = await call('GET', '/');
      assert.match(text, /<p class="hero-sponsor">\s*Run by <a href="https:\/\/hackclub\.com\/team\/" rel="noopener">Orpheus &lt;HQ&gt;<\/a>\s*at <a href="https:\/\/hackclub\.com\/" rel="noopener">Hack Club<\/a>\s*<\/p>/);
      assert.ok(text.indexOf('hero-sponsor') < text.indexOf('id="hero-title"'));
    });
    await test('links to the editor point at /editor/', async () => {
      const { text } = await call('GET', '/');
      assert.ok(text.includes(`href="${BASE}/editor/"`), 'no link to the editor');
      assert.ok(text.includes(`href="${BASE}/editor/#template=starter"`), 'no link to the example');
    });

    say('\nThe API, the editor and the player, through Nuxt');
    await test('the API answers with its own headers', async () => {
      const r = await call('GET', '/api/config');
      assert.equal(r.status, 200);
      assert.equal(r.data.sponsor.name, 'Orpheus <HQ>');
      assert.match(r.headers.get('content-security-policy'), /default-src 'none'/);
      assert.equal((await call('GET', '/api/nope')).status, 404);
    });
    await test('request bodies reach the API, and the size limit holds', async () => {
      const guest = randomBytes(32).toString('base64url');
      const r = await call('POST', '/api/heartbeats', { body: { guest, heartbeat: { project: 'p', entity: 'main.lua' } } });
      assert.equal(r.status, 200, r.text);
      assert.equal(r.data.stored, true);
      const big = await call('POST', '/api/heartbeats', { body: JSON.stringify({ guest, pad: 'x'.repeat(70 * 1024) }) });
      assert.equal(big.status, 413);
    });
    await test("the editor is the site's own page, with the editor's CSP (it frames the player)", async () => {
      const r = await call('GET', '/editor', { headers: { Accept: 'text/html' } });
      assert.equal(r.status, 200);
      // The server sends the loading screen; the editor itself runs in the browser.
      assert.match(r.text, /<div id="app" class="booting">/);
      assert.match(r.text, /Loading editor…/);
      assert.ok(!r.text.includes('class="footer"'), "the site's footer isn't on the editor");
      const allowed = scriptSrc(r);
      for (const hash of inlineScriptHashes(r.text)) assert.ok(allowed.includes(hash), `${hash} isn't in ${allowed}`);
      assert.ok(!allowed.includes("'unsafe-inline'"), allowed);
      assert.ok(allowed.includes('https://cdn.jsdelivr.net/npm/fflate@0.8.2/') && !/https:\/\/cdn\.jsdelivr\.net(\s|$)/.test(allowed), allowed);
      assert.match(r.headers.get('content-security-policy'), /frame-src 'self'/);
      assert.equal(r.headers.get('x-frame-options'), 'SAMEORIGIN');
      assert.equal(r.headers.get('cross-origin-opener-policy'), 'same-origin-allow-popups');
      const popout = await call('GET', '/editor/popout', { headers: { Accept: 'text/html' } });
      assert.equal(popout.status, 200);
      assert.equal(popout.headers.get('x-frame-options'), 'SAMEORIGIN');
    });
    await test("the site's styles stay off the editor, and each build's files have a folder of their own", async () => {
      // .footer is one of the site's own rules (assets/css/site.css).
      const styles = async (path) => {
        const page = await call('GET', path, { headers: { Accept: 'text/html' } });
        const hrefs = stylesheets(page.text);
        assert.ok(hrefs.length, `${path} links no stylesheets`);
        for (const href of hrefs) assert.match(href, /^\/_nuxt\/[\w-]+\/[^/]+\.css$/, `${href} isn't in a build's folder`);
        return (await Promise.all(hrefs.map(async (href) => (await call('GET', href)).text))).join('\n');
      };
      assert.ok((await styles('/')).includes('.footer'), "the landing page has the site's styles");
      assert.ok((await styles('/nope')).includes('.footer'), "the 404 page has the site's styles");
      for (const path of ['/editor', '/editor/popout']) assert.ok(!(await styles(path)).includes('.footer'), `${path} has the site's styles`);
    });
    await test("the editor's examples are served with it", async () => {
      const r = await call('GET', '/editor/examples/index.json');
      assert.equal(r.status, 200);
      assert.ok(Array.isArray(r.data) && r.data.some((t) => t.id === 'starter'), r.text.slice(0, 200));
      const lua = await call('GET', '/editor/examples/starter/main.lua');
      assert.equal(lua.status, 200);
      assert.match(lua.text, /function love/);
    });
    await test('the player only runs games from this site', async () => {
      assert.equal((await call('GET', '/player/player.html?game=https://evil.example/x.love')).status, 400);
    });

    say('\nA game\'s page');
    await test('signing in goes through Nuxt (cookies and redirects), and a game page has its title and preview', async () => {
      const ada = await signUp('ada-pages', 'adapages');
      const token = await editorToken(ada.session);
      const f = new FormData();
      f.append('meta', JSON.stringify({ title: 'Jumpy "<b>"', description: 'Jump over "<i>everything</i>".' }));
      f.append('game', new Blob([zip({ 'main.lua': 'function love.draw() end\n' })]), 'game.love');
      f.append('thumbnail', new Blob([coverPng(1)], { type: 'image/png' }), 'thumbnail.png');
      const pub = await call('POST', '/api/games', { token, body: f });
      assert.equal(pub.status, 201, pub.text);
      const id = pub.data.game?.id ?? pub.data.id;
      const r = await call('GET', `/play/${id}`);
      assert.equal(r.status, 200);
      // Text is escaped; in attributes, a quote can't end the value (< and > may stay as they are there).
      assert.match(r.text, /<title>Jumpy (?:"|&quot;)&lt;b&gt;(?:"|&quot;) · Cupid<\/title>/);
      assert.match(r.text, /<meta property="og:title" content="Jumpy &quot;(?:<|&lt;)b(?:>|&gt;)&quot;">/);
      assert.match(r.text, /<meta (?:name="description"|property="og:description") content="Jump over &quot;(?:<|&lt;)i(?:>|&gt;)everything(?:<|&lt;)\/i(?:>|&gt;)&quot;\.">/);
      assert.ok(r.text.includes(`<meta property="og:image" content="${BASE}/api/games/${id}/thumbnail.png?v=`), 'no og:image');
      const source = await call('GET', `/play/${id}/source`);
      assert.equal(source.status, 200);
      assert.match(source.text, /class="topbar"/);
    });
  } finally {
    stop();
  }
  if (failed) say(log.slice(-40).join('\n'));
  say(`\n${passed} passed, ${failed} failed`);
  process.exit(failed ? 1 : 0);
}

main().catch((e) => {
  say(String(e?.stack || e));
  say(log.slice(-40).join('\n'));
  stop();
  process.exit(1);
});
