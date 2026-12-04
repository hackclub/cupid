// Runs every step of every guide in the real editor and player (headless
// Chrome or Brave), against a running site, like editor-smoke.mjs. guides.mjs
// checks that each guide's code matches its steps; this checks that each
// step's game actually runs.
//
//   node tools/platform-tests/guide-run.mjs [http://localhost:8787]
//
// For each step it makes a project from the guide's example (its sprites,
// sounds and music), the files of every step up to this one, and that
// step's main.lua with a small bot added to the end. The bot plays: it
// heads for the coin and starts games. The step fails if the game stops or
// the console shows a Lua error.
//
// Last, it runs cupid.lua's own tests (cupid-lua-tests.lua) as a game, and
// fails unless they all pass.

import { spawn } from 'node:child_process';
import { existsSync, mkdtempSync, readFileSync, readdirSync, statSync } from 'node:fs';
import { tmpdir } from 'node:os';
import { join, relative } from 'node:path';
import { fileURLToPath } from 'node:url';

const BASE = (process.argv[2] || 'http://localhost:8787').replace(/\/+$/, '');
const WEB = fileURLToPath(new URL('../../web/', import.meta.url));
const PLAY_MS = Number(process.env.PLAY_MS || 6000);
const sleep = (ms) => new Promise((r) => setTimeout(r, ms));
const say = (s) => process.stdout.write(`${s}\n`);

// Added to the end of main.lua, so that it shares the game's local
// variables. It checks that each one exists, so it works at every step.
const BOT = `

-- Added by guide-run.mjs: plays the game.
do
  local realIsDown = love.keyboard.isDown
  local held = {}
  love.keyboard.isDown = function(...)
    for _, k in ipairs({ ... }) do
      if held[k] then return true end
    end
    return realIsDown(...)
  end
  local realUpdate = love.update or function() end
  local time, startIn = 0, 0.5
  love.update = function(dt)
    time = time + dt
    held = {}
    if state == "title" or state == "over" then
      startIn = startIn - dt
      if startIn <= 0 then
        startIn = 1
        held.space = true
        if love.keypressed then love.keypressed("space") end
      end
    elseif time % 2 < 0.4 then
      -- Now and then, go a random way, to get around walls.
      held[({ "left", "right" })[love.math.random(2)]] = true
      held[({ "up", "down" })[love.math.random(2)]] = true
    elseif coin and player then
      if coin.x > player.x + 4 then held.right = true elseif coin.x < player.x - 4 then held.left = true end
      if coin.y > player.y + 4 then held.down = true elseif coin.y < player.y - 4 then held.up = true end
    else
      held[({ "right", "down", "left", "up" })[math.floor(time) % 4 + 1]] = true
    end
    realUpdate(dt)
  end
end
`;

function filesOf(dir, into = {}) {
  const walk = (d) => {
    for (const f of readdirSync(d)) {
      const p = join(d, f);
      if (statSync(p).isDirectory()) walk(p);
      else into[relative(dir, p).split('\\').join('/')] = readFileSync(p);
    }
  };
  walk(dir);
  return into;
}

function findChrome() {
  if (process.env.CHROME) return process.env.CHROME;
  return [
    '/Applications/Google Chrome.app/Contents/MacOS/Google Chrome',
    '/Applications/Chromium.app/Contents/MacOS/Chromium',
    '/Applications/Brave Browser.app/Contents/MacOS/Brave Browser',
    '/usr/bin/google-chrome', '/usr/bin/chromium', '/usr/bin/chromium-browser',
  ].find((p) => existsSync(p));
}

const guides = JSON.parse(readFileSync(join(WEB, 'guides', 'index.json'), 'utf8'));
if (!guides.length) {
  say('No guides yet.');
  process.exit(0);
}

const port = 9600 + Math.floor(Math.random() * 300);
const browser = spawn(findChrome(), ['--headless=new', `--remote-debugging-port=${port}`, `--user-data-dir=${mkdtempSync(join(tmpdir(), 'cupid-guides-'))}`,
  '--no-first-run', '--window-size=1400,900', '--use-angle=swiftshader', '--enable-unsafe-swiftshader', '--autoplay-policy=no-user-gesture-required', 'about:blank'], { stdio: 'ignore' });
let target;
for (let i = 0; i < 100 && !target; i++) {
  await sleep(100);
  try { target = (await (await fetch(`http://127.0.0.1:${port}/json/list`)).json()).find((t) => t.type === 'page'); } catch { /* starting */ }
}
const ws = new WebSocket(target.webSocketDebuggerUrl);
await new Promise((r) => ws.addEventListener('open', r, { once: true }));
let id = 0;
const waiting = new Map();
ws.addEventListener('message', (e) => {
  const m = JSON.parse(e.data);
  if (m.id && waiting.has(m.id)) { waiting.get(m.id)(m); waiting.delete(m.id); }
});
const send = (method, params = {}) => new Promise((r) => { const i = ++id; waiting.set(i, r); ws.send(JSON.stringify({ id: i, method, params })); });
const js = async (expression) => {
  const r = await send('Runtime.evaluate', { expression, awaitPromise: true, returnByValue: true });
  if (r.result?.exceptionDetails) throw new Error(r.result.exceptionDetails.exception?.description || r.result.exceptionDetails.text);
  return r.result?.result?.value;
};
const waitFor = async (expression, what, ms = 40000) => {
  const until = Date.now() + ms;
  for (;;) {
    if (await js(expression).catch(() => false)) return;
    if (Date.now() > until) throw new Error(`Timed out waiting for ${what}`);
    await sleep(150);
  }
};

await send('Runtime.enable');
await send('Page.navigate', { url: `${BASE}/editor` });
// A new visitor gets the first-run screen, with no project open; the steps make their own.
await waitFor('!!window.studio && !window.studio.state.booting && (!!window.studio.state.project || window.studio.state.firstRun)', 'the editor');

let passed = 0;
let failed = 0;
for (const guide of guides) {
  const stepsDir = join(WEB, 'guides', guide.slug, 'steps');
  const steps = readdirSync(stepsDir).filter((d) => /^\d\d$/.test(d)).sort();
  const example = guide.example || guide.startsFrom;
  say(`${guide.title} (${steps.length} steps)`);
  for (let i = 0; i < steps.length; i++) {
    const name = `${guide.slug} step ${Number(steps[i])}`;
    try {
      const files = example ? filesOf(join(WEB, 'examples', example)) : {};
      for (const s of steps.slice(0, i + 1)) filesOf(join(stepsDir, s), files);
      files['main.lua'] = Buffer.from(files['main.lua'].toString('utf8') + BOT);
      const payload = Object.fromEntries(Object.entries(files).map(([p, b]) => [p, /\.(lua|sfx|song|json|txt)$/.test(p) ? { text: b.toString('utf8') } : { b64: b.toString('base64') }]));
      await js(`(async () => {
        const src = ${JSON.stringify(payload)};
        const files = {};
        for (const [p, v] of Object.entries(src)) files[p] = v.text !== undefined ? v.text : Uint8Array.from(atob(v.b64), (c) => c.charCodeAt(0));
        const project = await window.studio.store.createProject(${JSON.stringify(name)}, files);
        await window.studio.openProject(project.id);
        return true;
      })()`);
      await sleep(500);
      await js(`window.studio.run(), true`);
      await waitFor(`window.studio.state.runState === 'running' || window.studio.state.runState === 'crashed'`, 'the game to start');
      await sleep(PLAY_MS);
      const result = await js(`JSON.stringify({ state: window.studio.state.runState, console: document.querySelector('#console-output')?.innerText || '' })`).then(JSON.parse);
      await js(`window.studio.stop(), true`);
      if (process.env.VERBOSE) say(`       ${JSON.stringify(result)}`);
      // A Lua error doesn't say "error": it's a line like "main.lua:15:
      // attempt to call…" and a stack traceback, and the game keeps
      // running (it shows LÖVE's error screen).
      if (result.state !== 'running' || /stack traceback|\.lua:\d+:|error/i.test(result.console)) {
        throw new Error(`the game is ${result.state}; the console says:\n${result.console.split('\n').slice(-8).join('\n')}`);
      }
      passed++;
      say(`  ok  ${name}`);
    } catch (e) {
      failed++;
      say(`  FAIL ${name}\n       ${String(e?.message || e).split('\n').join('\n       ')}`);
    }
  }
}

// cupid.lua's own tests, as a game in the player. Their last line says how
// they went: "cupid.lua tests: 14 passed, 0 failed".
{
  const name = 'cupid.lua tests';
  try {
    const tests = readFileSync(fileURLToPath(new URL('./cupid-lua-tests.lua', import.meta.url)), 'utf8');
    await js(`(async () => {
      const project = await window.studio.store.createProject(${JSON.stringify(name)}, { 'main.lua': ${JSON.stringify(tests)} });
      await window.studio.openProject(project.id);
      return true;
    })()`);
    await sleep(500);
    await js(`window.studio.run(), true`);
    await waitFor(`window.studio.state.runState === 'running' || window.studio.state.runState === 'crashed'`, 'the tests to start');
    await waitFor(`/cupid\\.lua tests: \\d+ passed/.test(document.querySelector('#console-output')?.innerText || '') || window.studio.state.runState === 'crashed'`, 'the tests to finish', 20000).catch(() => {});
    const out = await js(`document.querySelector('#console-output')?.innerText || ''`);
    await js(`window.studio.stop(), true`);
    const m = out.match(/cupid\.lua tests: (\d+) passed, (\d+) failed/);
    if (!m || m[2] !== '0' || /stack traceback/.test(out)) throw new Error(`the console says:\n${out.split('\n').slice(-10).join('\n')}`);
    passed++;
    say(`  ok  ${name} (${m[1]})`);
  } catch (e) {
    failed++;
    say(`  FAIL ${name}\n       ${String(e?.message || e).split('\n').join('\n       ')}`);
  }
}

say(`\n${passed} passed, ${failed} failed`);
browser.kill();
process.exit(failed ? 1 : 0);
