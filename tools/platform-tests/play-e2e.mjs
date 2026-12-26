// A game really running on its page: the real engine build, the real site
// and a headless Chromium. Twice: with the player sandboxed with no origin
// of its own (the default), and on a separate player host (PLAYER_URL).
//
//   node tools/platform-tests/play-e2e.mjs [dist]
//
// dist is a build of Cupid (python3 build.py), ../../dist by default; the
// player is copied from it into platform/player, and the site is Nuxt's
// build (platform/.output: SKIP_BUILD=1 uses the one there). CHROME is the
// browser to use (by default Google Chrome, Chromium or Playwright's
// Chromium). The game prints a line once it has run for half a second; the
// check passes when that line reaches the console from inside the iframe.

import { spawn, execFileSync } from 'node:child_process';
import { existsSync, mkdtempSync, readdirSync, rmSync } from 'node:fs';
import { homedir, tmpdir } from 'node:os';
import { join, resolve } from 'node:path';
import { createHash, randomBytes } from 'node:crypto';
import { fileURLToPath } from 'node:url';
import { fakeHackatime, fakeHackclub } from '../../platform/dev/standins.mjs';
import { coverPng, zip } from '../../platform/dev/fixtures.mjs';

const ROOT = fileURLToPath(new URL('../../', import.meta.url));
const dist = resolve(process.argv[2] || join(ROOT, 'dist'));
const PORT = Number(process.env.E2E_PORT || 8794);
const sleep = (ms) => new Promise((r) => setTimeout(r, ms));

function findChrome() {
  if (process.env.CHROME) return process.env.CHROME;
  const candidates = [
    '/Applications/Google Chrome.app/Contents/MacOS/Google Chrome',
    '/Applications/Chromium.app/Contents/MacOS/Chromium',
    '/usr/bin/google-chrome', '/usr/bin/chromium', '/usr/bin/chromium-browser',
  ];
  const pw = join(homedir(), 'Library', 'Caches', 'ms-playwright');
  if (existsSync(pw)) {
    for (const d of readdirSync(pw).filter((n) => /^chromium-\d+$/.test(n)).sort().reverse()) {
      candidates.push(join(pw, d, 'chrome-mac-arm64', 'Google Chrome for Testing.app', 'Contents', 'MacOS', 'Google Chrome for Testing'));
      candidates.push(join(pw, d, 'chrome-mac', 'Chromium.app', 'Contents', 'MacOS', 'Chromium'));
      candidates.push(join(pw, d, 'chrome-linux', 'chrome'));
    }
  }
  const found = candidates.find((c) => existsSync(c));
  if (!found) throw new Error('No Chrome found: set CHROME to its path.');
  return found;
}

/** A headless browser and one page, driven over the DevTools protocol (every frame's console included). */
async function browser() {
  const port = 9400 + Math.floor(Math.random() * 400);
  const proc = spawn(findChrome(), ['--headless=new', `--remote-debugging-port=${port}`, `--user-data-dir=${mkdtempSync(join(tmpdir(), 'cupid-e2e-'))}`,
    '--no-first-run', '--autoplay-policy=no-user-gesture-required', '--window-size=1280,900', ...(process.env.CHROME_FLAGS || '').split(' ').filter(Boolean), 'about:blank'], { stdio: 'ignore' });
  let target;
  for (let i = 0; i < 300 && !target; i++) {
    try {
      target = (await (await fetch(`http://127.0.0.1:${port}/json/list`)).json()).find((t) => t.type === 'page');
    } catch { /* not up yet */ }
    if (!target) await sleep(100);
  }
  if (!target) throw new Error('The browser did not start.');
  const ws = new WebSocket(target.webSocketDebuggerUrl);
  await new Promise((r) => ws.addEventListener('open', r, { once: true }));
  let id = 0;
  const pending = new Map();
  const lines = [];
  const send = (method, params = {}, sessionId) => new Promise((res, rej) => {
    const i = ++id;
    pending.set(i, { res, rej });
    ws.send(JSON.stringify({ id: i, method, params, sessionId }));
  });
  ws.addEventListener('message', (e) => {
    const m = JSON.parse(e.data);
    if (m.id && pending.has(m.id)) {
      const p = pending.get(m.id);
      pending.delete(m.id);
      if (m.error) p.rej(new Error(m.error.message));
      else p.res(m.result);
      return;
    }
    if (m.method === 'Runtime.consoleAPICalled') lines.push(m.params.args.map((a) => a.value ?? a.description ?? '').join(' '));
    if (m.method === 'Runtime.exceptionThrown') lines.push(`EXCEPTION ${m.params.exceptionDetails?.exception?.description || m.params.exceptionDetails?.text}`);
    if (m.method === 'Log.entryAdded') lines.push(`LOG ${m.params.entry.level} ${m.params.entry.text} ${m.params.entry.url || ''}`);
    if (m.method === 'Target.attachedToTarget') {
      const sid = m.params.sessionId;
      send('Runtime.enable', {}, sid).catch(() => {});
      send('Log.enable', {}, sid).catch(() => {});
      send('Target.setAutoAttach', { autoAttach: true, waitForDebuggerOnStart: false, flatten: true }, sid).catch(() => {});
      send('Runtime.runIfWaitingForDebugger', {}, sid).catch(() => {});
    }
  });
  await send('Runtime.enable');
  await send('Log.enable');
  await send('Page.enable');
  await send('Target.setAutoAttach', { autoAttach: true, waitForDebuggerOnStart: false, flatten: true });
  return {
    lines,
    send,
    async goto(url) {
      await send('Page.navigate', { url });
      await sleep(1500);
    },
    async eval(expression) {
      const r = await send('Runtime.evaluate', { expression, awaitPromise: true, returnByValue: true });
      if (r.exceptionDetails) throw new Error(r.exceptionDetails.exception?.description || r.exceptionDetails.text);
      return r.result.value;
    },
    close() {
      ws.close();
      proc.kill();
    },
  };
}

async function startSite(dir, extraEnv) {
  const HC = { clientId: 'e2e', clientSecret: randomBytes(8).toString('hex') };
  const HT = { clientId: 'e2e-ht', clientSecret: randomBytes(8).toString('hex') };
  const hc = await fakeHackclub(HC).start();
  const ht = await fakeHackatime({ ...HT, autoHours: true }).start();
  const child = spawn(process.execPath, [join(ROOT, 'platform', '.output', 'server', 'index.mjs')], {
    cwd: join(ROOT, 'platform'),
    env: {
      PATH: process.env.PATH, CUPID_ROOT: join(ROOT, 'platform'), ENV_FILE: join(dir, 'none'), PORT: String(PORT), HOST: '127.0.0.1', PUBLIC_URL: `http://localhost:${PORT}`, DATABASE_URL: 'pglite:memory',
      HACKCLUB_CLIENT_ID: HC.clientId, HACKCLUB_CLIENT_SECRET: HC.clientSecret, HACKCLUB_AUTH_URL: hc.url,
      HACKATIME_CLIENT_ID: HT.clientId, HACKATIME_CLIENT_SECRET: HT.clientSecret, HACKATIME_URL: ht.url, ...extraEnv,
    },
    stdio: ['ignore', 'inherit', 'inherit'],
  });
  for (let i = 0; i < 100; i++) {
    try {
      await fetch(`http://127.0.0.1:${PORT}/api/config`);
      break;
    } catch {
      await sleep(100);
    }
  }
  return { child, close() { child.kill(); hc.server.close(); ht.server.close(); } };
}

/** Signs in through the stand-in, makes the account, gets an editor token and publishes a game. */
async function publishGame() {
  const base = `http://localhost:${PORT}`;
  const jar = new Map();
  const keep = (res) => { for (const c of res.headers.getSetCookie()) { const [p] = c.split(';'); const i = p.indexOf('='); jar.set(p.slice(0, i), p.slice(i + 1)); } };
  const cookie = () => [...jar].map(([k, v]) => `${k}=${v}`).join('; ');
  let r = await fetch(`${base}/auth/hackclub`, { redirect: 'manual' });
  keep(r);
  r = await fetch(r.headers.get('location'), { redirect: 'manual' });
  r = await fetch(r.headers.get('location'), { redirect: 'manual', headers: { Cookie: cookie() } });
  keep(r);
  r = await fetch(`${base}/api/auth/signup`, { method: 'POST', headers: { 'Content-Type': 'application/json', Origin: base, Cookie: cookie() }, body: JSON.stringify({ username: 'e2e-maker' }) });
  keep(r);
  const verifier = randomBytes(32).toString('base64url');
  const challenge = createHash('sha256').update(verifier).digest('base64url');
  const { code } = await (await fetch(`${base}/api/auth/editor/code`, { method: 'POST', headers: { 'Content-Type': 'application/json', Origin: base, Cookie: cookie() }, body: JSON.stringify({ origin: 'http://localhost:8765', challenge }) })).json();
  const { token } = await (await fetch(`${base}/api/auth/editor/token`, { method: 'POST', headers: { 'Content-Type': 'application/json', Origin: 'http://localhost:8765' }, body: JSON.stringify({ code, verifier }) })).json();
  const form = new FormData();
  form.append('meta', JSON.stringify({ title: 'E2E', description: 'Prints, then draws pink.', devlog: 'First version.' }));
  form.append('game', new Blob([zip({
    'main.lua': `local t, said = 0, false
function love.load() print("CUPID-E2E loaded " .. love.system.getOS()) end
function love.update(dt) t = t + dt; if t > 0.5 and not said then said = true; print("CUPID-E2E running") end end
function love.draw() love.graphics.clear(1, 0.24, 0.55) end`,
  })]), 'e2e.love');
  form.append('thumbnail', new Blob([coverPng(0)]), 't.png');
  form.append('devlogImage', new Blob([coverPng(1)], { type: 'image/png' }), 'devlog.png');
  const res = await (await fetch(`${base}/api/games`, { method: 'POST', headers: { Authorization: `Bearer ${token}` }, body: form })).json();
  if (!res.id) throw new Error(`Publishing failed: ${JSON.stringify(res)}`);
  return res.id;
}

async function check(name, extraEnv) {
  const dir = mkdtempSync(join(tmpdir(), 'cupid-e2e-data-'));
  const site = await startSite(dir, extraEnv);
  const b = await browser();
  try {
    const id = await publishGame();
    await b.goto(`http://localhost:${PORT}/play/${id}`);
    const sandbox = await b.eval(`(async () => { for (let i = 0; i < 50 && !document.querySelector('.cover'); i++) await new Promise(r => setTimeout(r, 100)); document.querySelector('.cover').click(); await new Promise(r => setTimeout(r, 200)); const f = document.querySelector('#stage iframe'); return f.getAttribute('sandbox') + ' | ' + f.src; })()`);
    const until = Date.now() + 30_000;
    while (Date.now() < until && !b.lines.some((l) => l.includes('CUPID-E2E running'))) await sleep(200);
    const ok = b.lines.some((l) => l.includes('CUPID-E2E running'));
    console.log(`${ok ? 'ok  ' : 'FAIL'} ${name}: ${sandbox}`);
    if (!ok) console.log(b.lines.slice(-30).map((l) => `       ${l}`).join('\n'));

    // The player opened directly on the site's host, outside the sandboxed
    // iframe: the game still runs, but with no origin, so no session.
    b.lines.length = 0;
    await b.goto(`http://localhost:${PORT}/player/player.html?game=/api/games/${id}/e2e.love`);
    const untilDirect = Date.now() + 30_000;
    while (Date.now() < untilDirect && !b.lines.some((l) => l.includes('CUPID-E2E running'))) await sleep(200);
    const runs = b.lines.some((l) => l.includes('CUPID-E2E running'));
    const origin = await b.eval('self.origin');
    const direct = runs && origin === 'null';
    console.log(`${direct ? 'ok  ' : 'FAIL'} ${name}, opened directly: origin ${origin}, game ${runs ? 'runs' : "doesn't run"}`);
    if (!direct) console.log(b.lines.slice(-30).map((l) => `       ${l}`).join('\n'));
    return ok && direct;
  } finally {
    b.close();
    site.close();
    rmSync(dir, { recursive: true, force: true });
  }
}

execFileSync('sh', [join(ROOT, 'platform', 'scripts', 'copy-player.sh'), dist], { stdio: 'inherit' });
if (!process.env.SKIP_BUILD) {
  execFileSync(process.execPath, [join(ROOT, 'platform', 'node_modules', 'nuxt', 'bin', 'nuxt.mjs'), 'build'], { cwd: join(ROOT, 'platform'), stdio: ['ignore', 'ignore', 'inherit'] });
}
const a = await check('player sandboxed, no origin of its own', {});
const c = await check('player on its own host (PLAYER_URL)', { PLAYER_URL: `http://127.0.0.1:${PORT}` });
process.exit(a && c ? 0 : 1);
