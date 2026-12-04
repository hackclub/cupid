// The editor in a real browser (headless Chrome or Brave), against a running
// site (node platform/dev/run.mjs, or its --built mode): it boots, opens and
// edits files, opens its dialogs and menus, makes a file, runs the game, and
// logs no errors on the way.
//
//   node tools/platform-tests/editor-smoke.mjs [http://localhost:8787]
//
// CHROME is the browser to use (by default Chrome, Chromium or Brave).

import { spawn } from 'node:child_process';
import { existsSync, mkdtempSync } from 'node:fs';
import { tmpdir } from 'node:os';
import { join } from 'node:path';

const BASE = (process.argv[2] || 'http://localhost:8787').replace(/\/+$/, '');
const sleep = (ms) => new Promise((r) => setTimeout(r, ms));
const say = (s) => process.stdout.write(`${s}\n`);

function findChrome() {
  if (process.env.CHROME) return process.env.CHROME;
  return [
    '/Applications/Google Chrome.app/Contents/MacOS/Google Chrome',
    '/Applications/Chromium.app/Contents/MacOS/Chromium',
    '/Applications/Brave Browser.app/Contents/MacOS/Brave Browser',
    '/usr/bin/google-chrome', '/usr/bin/chromium', '/usr/bin/chromium-browser',
  ].find((p) => existsSync(p));
}

const port = 9600 + Math.floor(Math.random() * 300);
const browser = spawn(findChrome(), ['--headless=new', `--remote-debugging-port=${port}`, `--user-data-dir=${mkdtempSync(join(tmpdir(), 'cupid-smoke-'))}`,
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
const errors = [];
ws.addEventListener('message', (e) => {
  const m = JSON.parse(e.data);
  if (m.id && waiting.has(m.id)) {
    waiting.get(m.id)(m);
    waiting.delete(m.id);
  } else if (m.method === 'Runtime.exceptionThrown') {
    errors.push(`exception: ${m.params.exceptionDetails.exception?.description || m.params.exceptionDetails.text}`);
  } else if (m.method === 'Runtime.consoleAPICalled' && m.params.type === 'error') {
    errors.push(`console.error: ${m.params.args.map((a) => a.value ?? a.description).join(' ')}`);
  } else if (m.method === 'Log.entryAdded' && m.params.entry.level === 'error' && !/favicon/.test(m.params.entry.url || '')) {
    errors.push(`log: ${m.params.entry.text} ${m.params.entry.url || ''}`);
  }
});
const send = (method, params = {}) => new Promise((r) => { const i = ++id; waiting.set(i, r); ws.send(JSON.stringify({ id: i, method, params })); });
const js = async (expression) => {
  const r = await send('Runtime.evaluate', { expression, awaitPromise: true, returnByValue: true });
  if (r.result?.exceptionDetails) throw new Error(r.result.exceptionDetails.exception?.description || r.result.exceptionDetails.text);
  return r.result?.result?.value;
};
const key = async (k, { code = k, mods = 0, text } = {}) => {
  const keyCode = { Escape: 27, Enter: 13, F5: 116, s: 83, p: 80 }[k] ?? k.charCodeAt(0);
  await send('Input.dispatchKeyEvent', { type: 'keyDown', key: k, code, modifiers: mods, windowsVirtualKeyCode: keyCode, ...(text ? { text } : {}) });
  await send('Input.dispatchKeyEvent', { type: 'keyUp', key: k, code, modifiers: mods, windowsVirtualKeyCode: keyCode });
};
const waitFor = async (expression, what, ms = 15000) => {
  const until = Date.now() + ms;
  for (;;) {
    if (await js(expression).catch(() => false)) return;
    if (Date.now() > until) throw new Error(`Timed out waiting for ${what}`);
    await sleep(100);
  }
};
const click = (selector) => js(`(() => { const el = document.querySelector(${JSON.stringify(selector)}); if (!el) throw new Error('no ${selector}'); el.click(); return true; })()`);
const visibleDialog = `[...document.querySelectorAll('dialog')].some((d) => d.open)`;
const MOD = process.platform === 'darwin' ? 4 : 2; // Meta, else Ctrl

let passed = 0;
let failed = 0;
async function step(name, fn) {
  const before = errors.length;
  try {
    await fn();
    if (errors.length > before) throw new Error(errors.slice(before).join('\n'));
    passed++;
    say(`  ok  ${name}`);
  } catch (e) {
    failed++;
    say(`  FAIL ${name}\n       ${String(e?.message || e).split('\n').slice(0, 6).join('\n       ')}`);
  }
}

await send('Runtime.enable');
await send('Log.enable');
await send('Page.enable');

say(`The editor at ${BASE}/editor`);
await step('it boots to the first-run screen, which makes a blank game: its files, the code editor', async () => {
  await send('Page.navigate', { url: `${BASE}/editor` });
  await waitFor('!!window.studio && !document.querySelector("#app").classList.contains("booting")', 'the editor to boot', 30000);
  await waitFor('!!document.querySelector(".cm-editor")', 'CodeMirror');
  // A new visitor has no projects: the first-run screen asks how to start.
  await waitFor('!!document.querySelector(".first-run") && document.querySelector("#app").inert', 'the first-run screen');
  await click('.first-run [data-choice="blank"]');
  await click('#first-run-start');
  await waitFor('!document.querySelector(".first-run") && window.studio.state.project?.name === "My Game"', 'the new project');
  await waitFor(`[...document.querySelectorAll("#file-tree [role=treeitem]")].some((e) => e.textContent.includes("main.lua"))`, 'main.lua in the tree');
});
await step('a file opens in a tab, and typing changes it', async () => {
  await js(`(() => { const item = [...document.querySelectorAll('#file-tree [role=treeitem]')].find((e) => e.textContent.includes('main.lua')); item.click(); return true; })()`);
  await waitFor(`[...document.querySelectorAll('#tabs [role=tab]')].some((t) => t.textContent.includes('main.lua'))`, 'a main.lua tab');
  await js('document.querySelector(".cm-content").focus(), true');
  await send('Input.insertText', { text: '-- smoke\n' });
  await waitFor('document.querySelector(".cm-content").textContent.includes("-- smoke")', 'the typed text');
});
await step('saving keeps the change (Ctrl/Cmd+S)', async () => {
  await key('s', { code: 'KeyS', mods: MOD });
  await waitFor(`(async () => { const f = await window.studio.collectFiles(); const t = typeof f['main.lua'] === 'string' ? f['main.lua'] : new TextDecoder().decode(f['main.lua']); return t.includes('-- smoke'); })()`, 'main.lua saved with the change');
});
await step('settings open and close', async () => {
  await click('#btn-settings');
  await waitFor(visibleDialog, 'the settings dialog');
  await waitFor(`[...document.querySelectorAll('dialog')].some((d) => d.open && /Settings/.test(d.textContent) && /Hackatime/.test(d.textContent))`, 'the settings sections');
  await key('Escape');
  await waitFor(`!(${visibleDialog})`, 'the dialog to close');
});
await step('the command palette opens and closes', async () => {
  await js('document.querySelector(".cm-content").focus(), true');
  await key('p', { code: 'KeyP', mods: MOD | 8, text: undefined });
  await waitFor(`!!document.querySelector('.palette, [role=listbox], .picker') && [...document.querySelectorAll('.palette, .picker, dialog')].some((e) => e.offsetParent !== null || e.open)`, 'the palette');
  await key('Escape');
  await sleep(300);
});
await step('the projects dialog opens and closes', async () => {
  await click('#btn-project');
  await waitFor(visibleDialog, 'the projects dialog');
  await key('Escape');
  await waitFor(`!(${visibleDialog})`, 'the dialog to close');
});
await step('the export menu opens and closes', async () => {
  await click('#btn-export');
  await waitFor(`!!document.querySelector('.menu, [role=menu]')`, 'the export menu');
  await key('Escape');
  await waitFor(`!document.querySelector('.menu, [role=menu]')`, 'the menu to close');
});
await step('a new file, named in a dialog, shows in the tree', async () => {
  await click('#btn-new-file');
  await waitFor(`!!document.querySelector('dialog[open] input')`, 'the name field');
  await js(`(() => { const i = document.querySelector('dialog[open] input'); i.value = 'smoke.lua'; i.dispatchEvent(new Event('input', { bubbles: true })); return true; })()`);
  await js(`(() => { const b = [...document.querySelectorAll('dialog[open] button')].find((x) => /create/i.test(x.textContent)); if (!b) throw new Error('no Create button'); b.click(); return true; })()`);
  await waitFor(`[...document.querySelectorAll('#file-tree [role=treeitem]')].some((e) => e.textContent.includes('smoke.lua'))`, 'smoke.lua in the tree');
});
await step('the game runs, and the console says so', async () => {
  await click('#btn-run');
  await waitFor(`!!document.querySelector('#game-stage iframe')`, 'the player frame', 20000);
  await waitFor(`/running/i.test(document.querySelector('#game-state-label')?.textContent || '') || document.querySelector('#btn-stop') && !document.querySelector('#btn-stop').disabled`, 'the game to start', 30000);
  await click('#btn-stop');
});

say(`\n${passed} passed, ${failed} failed`);
browser.kill();
process.exit(failed ? 1 : 0);
