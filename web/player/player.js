// Cupid player.
//
// Standalone:  player.html?game=path/to/game.love   (or drop a .love on the page)
//              Shows the splash while it loads (splash.png in the .love),
//              then starts the game by itself.
// Embedded:    <iframe src="player.html?embed=1">, then postMessage
//              {type: 'run', files: {'main.lua': '...', 'img/a.png': Uint8Array}}
//              or {type: 'run', love: Uint8Array}, with save: the game's
//              save from last time (see Saves below).
//
// Messages sent to the embedding page all carry source: 'love-player':
//   ready, started, log {level, text}, error {text}, quit {code}, title {title},
//   save {data}
// build.py replaces this with a hash of the engine files, so browsers never
// combine a cached love.wasm with a newer love.mjs (or vice versa).
const BUILD = '__LOVE_BUILD__';
// The engine starts downloading now, alongside its JavaScript, instead of
// after that has loaded and run.
const engineResponse = fetch(new URL(`love.wasm?v=${BUILD}`, import.meta.url));
engineResponse.catch(() => {});  // reported by instantiateEngine
const { default: createLove } = await import(`./love.mjs?v=${BUILD}`);

// LÖVE's save folder. It's only in memory: what a game writes there is gone
// when the game stops. cupid.save is how a game keeps things (see Saves).
const SAVE_ROOT = '/home/web_user/.local/share/love';
const GAME_DIR = '/game';
const GAME_FILE = '/game.love';

const params = new URLSearchParams(location.search);
const embedded = params.get('embed') === '1';
const scaleMode = params.get('scale') || document.querySelector('meta[name="love-scale"]')?.content || 'fit';
// ?jit=0 runs all Lua in the interpreter (for comparison or debugging).
const jitEnabled = params.get('jit') !== '0';
const gameUrl = params.get('game') || document.querySelector('meta[name="love-game"]')?.content || null;

const $ = (sel) => document.querySelector(sel);
const canvas = $('#canvas');
const overlay = $('#overlay');
const statusEl = $('#overlay-status');
const progressEl = $('#overlay-progress');
const playButton = $('#play-button');
const filePicker = $('#file-picker');

const splashImage = $('#splash-image');
const splashMark = $('#splash-mark');
const splashCaption = $('#splash-caption');

// Games start without a click, so browsers hold their sound back until the
// first one: keep track of the engine's audio and let it play then.
const audioContexts = new Set();
for (const name of ['AudioContext', 'webkitAudioContext']) {
  const Base = window[name];
  if (!Base) continue;
  window[name] = class extends Base {
    constructor(...args) {
      super(...args);
      audioContexts.add(this);
    }
  };
}
for (const type of ['pointerdown', 'keydown', 'touchend']) {
  window.addEventListener(type, () => {
    for (const ctx of audioContexts) if (ctx.state === 'suspended') ctx.resume().catch(() => {});
  }, { capture: true });
}

document.body.classList.toggle('embed', embedded);

// The editor's shortcuts (run, stop, pause, save) keep working while the
// game has the keyboard: an embedded player passes them on, because an
// editor can't listen for keys inside a player that runs in a sandbox.
if (embedded && window.parent !== window) {
  const mac = /Mac|iPhone|iPad/.test(navigator.platform);
  window.addEventListener('keydown', (e) => {
    const mod = mac ? e.metaKey : e.ctrlKey;
    const lower = e.key.length === 1 ? e.key.toLowerCase() : e.key;
    if (!(e.key === 'F5' || e.key === 'F8' || (mod && (e.key === 'Enter' || lower === 's')))) return;
    e.preventDefault();
    e.stopImmediatePropagation();
    window.parent.postMessage({
      source: 'love-player', type: 'shortcut', key: e.key, code: e.code,
      ctrlKey: e.ctrlKey, metaKey: e.metaKey, shiftKey: e.shiftKey, altKey: e.altKey,
    }, '*');
  }, true);
}
document.body.classList.toggle('pixelated', params.get('pixelated') === '1' || scaleMode === 'integer');

// ---------------------------------------------------------------------------
// Messaging

function post(msg) {
  if (embedded && window.parent !== window)
    window.parent.postMessage({ source: 'love-player', ...msg }, '*');
}

let errorLines = null;
let errorTimer = 0;

function flushError() {
  if (errorLines) {
    post({ type: 'error', text: errorLines.join('\n') });
    errorLines = null;
  }
}

// LÖVE's error handler prints "Error: ..." followed by a traceback. Group
// those lines so the embedding page gets the whole error at once.
function output(level, text) {
  post({ type: 'log', level, text });
  (level === 'err' ? console.error : console.log)(text);

  if (text.startsWith('Error: ')) {
    flushError();
    errorLines = [text.slice(7)];
  } else if (errorLines && (text.startsWith('\t') || text.startsWith('stack traceback'))) {
    errorLines.push(text);
  } else {
    flushError();
  }
  clearTimeout(errorTimer);
  errorTimer = setTimeout(flushError, 50);
}

// ---------------------------------------------------------------------------
// Overlay UI

function showStatus(text, { progress = null, error = false } = {}) {
  overlay.hidden = false;
  overlay.classList.remove('leaving');
  statusEl.textContent = text;
  statusEl.classList.toggle('error', error);
  const bar = progressEl.parentElement;
  bar.hidden = progress === false;
  progressEl.classList.toggle('indeterminate', progress === null);
  progressEl.style.width = typeof progress === 'number' ? `${Math.round(progress * 100)}%` : '';
}

// The splash fades into the game.
function hideOverlay() {
  overlay.classList.add('leaving');
  setTimeout(() => {
    if (overlay.classList.contains('leaving')) overlay.hidden = true;
  }, 450);
}

// Errors and the end of the game take the splash's place.
function showMessage(text, options) {
  overlay.classList.add('message');
  showStatus(text, options);
}

function fail(text) {
  showMessage(text, { progress: false, error: true });
  playButton.hidden = true;
  post({ type: 'error', text });
}

// ---------------------------------------------------------------------------
// Canvas fitting. Fixed-size games are scaled to fit the page, keeping their
// aspect ratio. Resizable games get the whole page, like a maximized desktop
// window (they receive love.resize); so do fullscreen and borderless ones:
// the page is their screen.
//
// Games are drawn at the size they're shown, so they're sharp on any screen
// and at any scale. SDL gives the window a pixel ratio (canvas pixels per
// logical pixel; see lovePixelRatio in library_love.js), and LÖVE uses it as
// its DPI scale. Here it's the screen's devicePixelRatio times how much the
// page scales the window, and never below 1: a window shown smaller than its
// size is drawn at its size and scaled down. Pixel-perfect scaling keeps 1, so
// a game's pixels are scaled up whole, and games that set t.highdpi = false
// always get 1.

// The game window's logical size, from the engine (onLoveWindowSize), and
// whether it fills the page.
const gameWindow = { w: 0, h: 0, fill: false };
let pixelRatio = Math.max(1, window.devicePixelRatio || 1);
let ratioTimer = 0;

// How much the page scales a fixed-size window of w x h, in CSS pixels.
function fitScale(w, h) {
  const dpr = window.devicePixelRatio || 1;
  const scale = Math.min(window.innerWidth / w, window.innerHeight / h);
  if (scaleMode === 'integer') return Math.max(1, Math.floor(scale * dpr) / dpr);
  if (scaleMode === 'none') return 1;
  return scale;
}

function ratioFor(w, h, fill) {
  const dpr = window.devicePixelRatio || 1;
  if (fill) return Math.max(1, dpr);
  if (scaleMode === 'integer' || !w || !h) return 1;
  return Math.max(1, dpr * fitScale(w, h));
}

// The engine is about to make the window w x h: SDL reads the pixel ratio
// right after this.
function onWindowSize(w, h, fill) {
  gameWindow.w = w;
  gameWindow.h = h;
  gameWindow.fill = fill;
  clearTimeout(ratioTimer);
  pixelRatio = ratioFor(w, h, fill);
}

// Changes the window's pixel ratio: SDL resizes the canvas's backing store
// and the game gets love.resize. While the page is being resized (dragging
// the editor's divider, say) that waits until it settles; the browser
// scales the canvas in between.
function setPixelRatio(ratio, now) {
  clearTimeout(ratioTimer);
  if (Math.abs(ratio - pixelRatio) < 1e-3) return;
  const apply = () => {
    pixelRatio = ratio;
    if (running) Module?._loveweb_refresh_pixel_ratio?.();
  };
  if (now) apply();
  else ratioTimer = setTimeout(apply, 150);
}

function fitCanvas() {
  const sw = window.innerWidth;
  const sh = window.innerHeight;

  if (running && gameWindow.fill) {
    // SDL also resizes these itself when the screen's pixel ratio changes,
    // and reads the ratio then, so it has to be current.
    setPixelRatio(ratioFor(sw, sh, true), true);
    Module?._loveweb_fit_window?.(sw, sh);
    canvas.style.setProperty('--fit-w', `${sw}px`);
    canvas.style.setProperty('--fit-h', `${sh}px`);
    return;
  }

  // Without the engine's size (before the game starts), SDL's inline CSS
  // size is the window size when the pixel ratio isn't 1.
  const w = gameWindow.w || parseFloat(canvas.style.width) || canvas.width;
  const h = gameWindow.h || parseFloat(canvas.style.height) || canvas.height;
  if (!w || !h) return;
  const scale = fitScale(w, h);
  canvas.style.setProperty('--fit-w', `${Math.floor(w * scale)}px`);
  canvas.style.setProperty('--fit-h', `${Math.floor(h * scale)}px`);
  if (running && gameWindow.w) setPixelRatio(ratioFor(w, h, false), false);
}

new MutationObserver(fitCanvas).observe(canvas, { attributes: true, attributeFilter: ['width', 'height', 'style'] });
window.addEventListener('resize', fitCanvas);

$('#btn-fullscreen').addEventListener('click', () => {
  if (document.fullscreenElement) document.exitFullscreen();
  else document.documentElement.requestFullscreen?.();
  canvas.focus();
});

// The game set its window mode. Its window fills the page either way when
// it asks for fullscreen; if it asks just after a click or key press (from
// its options menu, say), the page also goes fullscreen, like the toolbar
// button. Browsers refuse that without one, so a game that starts in
// fullscreen only fills the page. Leaving fullscreen only exits the page's
// fullscreen if the game entered it. The embedded player never does this.
let gameFullscreen = false;
let gameEnteredFullscreen = false;

function onWindowMode(fullscreen) {
  // After the engine has finished changing the window.
  queueMicrotask(fitCanvas);
  if (fullscreen === gameFullscreen) return;
  gameFullscreen = fullscreen;
  if (embedded) return;
  const root = document.documentElement;
  if (fullscreen) {
    if (!document.fullscreenElement && navigator.userActivation?.isActive && root.requestFullscreen)
      root.requestFullscreen().then(() => { gameEnteredFullscreen = true; }, () => {});
  } else if (gameEnteredFullscreen && document.fullscreenElement) {
    document.exitFullscreen().catch(() => {});
  }
}

document.addEventListener('fullscreenchange', () => {
  if (!document.fullscreenElement) gameEnteredFullscreen = false;
});

// ---------------------------------------------------------------------------
// File dialogs. Browsers only open file pickers in response to a click or
// key press. love.window.showFileDialog runs later (in the game's frame), so
// unless the key press or click that led to it still counts, the engine asks
// for a click on this bar first; confirm() opens the picker from that click.
// Saving always goes through the bar: it stands in for the save dialog, and
// the file is downloaded once the game has written it.

let dialogRequest = null;

function requestGesture({ type, title, acceptLabel, cancelLabel, name }, confirm, cancel) {
  const bar = $('#dialog-bar');
  const ok = $('#dialog-ok');
  const no = $('#dialog-cancel');
  const what = type === 'savefile' ? `Save “${name}”` : type === 'openfolder' ? 'Open a folder' : 'Open a file';
  $('#dialog-title').textContent = title ? `${title}${type === 'savefile' ? ` (${name})` : ''}` : what;
  ok.textContent = acceptLabel || (type === 'savefile' ? 'Save' : type === 'openfolder' ? 'Choose folder…' : 'Choose file…');
  no.textContent = cancelLabel || 'Cancel';

  const close = () => {
    bar.hidden = true;
    ok.onclick = no.onclick = null;
    dialogRequest = null;
    canvas.focus();
  };
  ok.onclick = () => { confirm(); close(); };
  no.onclick = () => { close(); cancel(); };
  dialogRequest = { cancel: no.onclick };
  bar.hidden = false;
  ok.focus();
}

// Keys pressed on the bar aren't game input.
for (const type of ['keydown', 'keyup', 'keypress']) {
  $('#dialog-bar').addEventListener(type, (e) => {
    e.stopPropagation();
    if (type === 'keydown' && e.key === 'Escape') dialogRequest?.cancel();
  });
}

// ---------------------------------------------------------------------------
// Engine

let Module = null;
let running = false;

// Combined download progress of the engine and the game.
const downloads = { engine: [0, 0], game: [0, 0] };

function showDownloadProgress() {
  if (running || overlay.hidden) return;
  const loaded = downloads.engine[0] + downloads.game[0];
  const total = downloads.engine[1] + downloads.game[1];
  if (total > 0 && loaded < total)
    showStatus(embedded ? `Loading… ${(loaded / 1e6).toFixed(1)} / ${(total / 1e6).toFixed(1)} MB` : '', { progress: loaded / total });
}

// Size of a response body as it will be read, or 0 if unknown (compressed
// responses report the compressed length).
function bodySize(res) {
  return res.headers.get('content-encoding') ? 0 : Number(res.headers.get('content-length')) || 0;
}

// Counts a response's bytes as they arrive, for the progress bar.
async function countDownload(res) {
  try {
    const reader = res.body.getReader();
    for (;;) {
      const { done, value } = await reader.read();
      if (done) break;
      downloads.engine[0] += value.length;
      showDownloadProgress();
    }
  } catch { /* the engine's own read reports the failure */ }
}

// Compiles the engine while it streams in. The browser gets the response
// from the network itself (progress is counted on a copy): browsers only
// keep compiled code for next time when it comes from such a response.
function instantiateEngine(imports, done) {
  engineResponse.then((res) => {
    if (!res.ok) throw new Error(`love.wasm: ${res.status} ${res.statusText}`);
    downloads.engine[1] = bodySize(res);
    if (res.body) countDownload(res.clone());
    return WebAssembly.instantiateStreaming(res, imports);
  }).then(({ instance, module }) => done(instance, module))
    .catch((e) => fail(`Could not load the LÖVE engine.\n${e?.message || e}`));
  return {};
}

const engineReady = createLove({
  canvas,
  locateFile: (path, prefix) => `${prefix}${path}?v=${BUILD}`,
  instantiateWasm: instantiateEngine,
  print: (t) => output('out', t),
  printErr: (t) => output('err', t),
  onLoveQuit: (code) => onQuit(code),
  onLoveWindowMode: onWindowMode,
  onLoveWindowSize: onWindowSize,
  lovePixelRatio: () => pixelRatio,
  loveRequestGesture: requestGesture,
  onAbort: (what) => fail(`The engine crashed: ${what}`),
}).then((M) => {
  Module = M;
  return M;
}).catch((e) => {
  fail(`Could not load the LÖVE engine.\n${e?.message || e}`);
  throw e;
});

function mkdirp(FS, path) {
  let cur = '';
  for (const part of path.split('/').filter(Boolean)) {
    cur += '/' + part;
    if (!FS.analyzePath(cur).exists) FS.mkdir(cur);
  }
}

// ---------------------------------------------------------------------------
// Saves. A game keeps things for next time with cupid.save (in cupid.lua),
// which writes them all to SAVE_FILE as one small JSON object. The player
// puts last time's save there before the game starts, and passes each new
// one to whoever keeps it:
//
//   embedded (the editor)   It comes with {type: 'run', save}, and each new
//                           one goes back as {type: 'save', data}.
//   ?saves=parent (a game's The player asks with {type: 'load-save'}, the
//   page on the site)       page answers {type: 'save-data', data}, and new
//                           ones go back as {type: 'save', data}.
//   otherwise (an exported  This page's localStorage, under ?save= or the
//   game)                   game's address.
//
// The game can write anything to the file, so whoever keeps it checks it
// again (size, JSON, names). Here only the size is checked.

const SAVE_FILE = '/cupid/save.json';
const SAVE_LIMIT = 4096;
const savesToParent = window.parent !== window && (embedded || params.get('saves') === 'parent');
let lastSave = '';
let saveTimer = 0;
let saveWaiting = false;

function localSaveKey() {
  const name = params.get('save') || (gameUrl && !gameUrl.startsWith('blob:') ? new URL(gameUrl, location.href).href.split(/[?#]/)[0] : '');
  return name ? `cupid-save:${name}` : null;
}

function byteLength(text) {
  return new TextEncoder().encode(text).length;
}

/** Last time's save ('' for none), for a player that isn't embedded. */
function loadSave() {
  if (savesToParent) {
    return new Promise((resolve) => {
      const done = (data) => {
        window.removeEventListener('message', onMessage);
        clearTimeout(timer);
        resolve(typeof data === 'string' ? data : '');
      };
      const onMessage = (e) => {
        if (e.source === window.parent && e.data?.type === 'save-data') done(e.data.data);
      };
      window.addEventListener('message', onMessage);
      // A page that doesn't keep saves never answers.
      const timer = setTimeout(() => done(''), 5000);
      window.parent.postMessage({ source: 'love-player', type: 'load-save' }, '*');
    });
  }
  try {
    const key = localSaveKey();
    return Promise.resolve((key && localStorage.getItem(key)) || '');
  } catch {
    return Promise.resolve(''); // a sandbox with no storage
  }
}

// An embedded player gets the save with the game: it may have been loaded
// long before (the editor keeps one ready for the next run).
const saveLoaded = embedded ? null : loadSave();

function putSave(M, data) {
  mkdirp(M.FS, SAVE_FILE.slice(0, SAVE_FILE.lastIndexOf('/')));
  lastSave = typeof data === 'string' && byteLength(data) <= SAVE_LIMIT ? data : '';
  M.FS.writeFile(SAVE_FILE, lastSave);
}

/** Calls saveChanged whenever the game has written the save file. */
function watchSave(M) {
  if (M.FS.close.watchesSave) return;
  const close = M.FS.close;
  M.FS.close = function (stream) {
    const wrote = stream?.path === SAVE_FILE && (stream.flags & 3) !== 0;
    const result = close.apply(this, arguments);
    if (wrote) saveChanged();
    return result;
  };
  M.FS.close.watchesSave = true;
}

// The first save goes out at once, and then at most one every half second
// (games that save every frame would flood the page otherwise).
function saveChanged() {
  if (saveTimer) {
    saveWaiting = true;
    return;
  }
  flushSave();
  saveTimer = setTimeout(() => {
    saveTimer = 0;
    if (saveWaiting) saveChanged();
  }, 500);
}

function flushSave() {
  saveWaiting = false;
  if (!Module) return;
  let data;
  try {
    if (Module.FS.stat(SAVE_FILE).size > SAVE_LIMIT) {
      output('err', `The save is over ${SAVE_LIMIT} bytes, so it wasn't kept.`);
      return;
    }
    data = Module.FS.readFile(SAVE_FILE, { encoding: 'utf8' });
  } catch {
    return; // the game removed it
  }
  if (data === lastSave) return;
  lastSave = data;
  if (savesToParent) {
    window.parent.postMessage({ source: 'love-player', type: 'save', data }, '*');
    return;
  }
  try {
    const key = localSaveKey();
    if (key && data && data !== '{}') localStorage.setItem(key, data);
    else if (key) localStorage.removeItem(key);
  } catch { /* no storage here */ }
}

// The last save before the page goes away, if it was held back.
function flushWaitingSave() {
  if (saveWaiting) flushSave();
}
document.addEventListener('visibilitychange', () => document.hidden && flushWaitingSave());
window.addEventListener('pagehide', flushWaitingSave);

function writeFiles(M, files) {
  for (const [rawPath, data] of Object.entries(files)) {
    const path = `${GAME_DIR}/${rawPath.replace(/^\/+/, '')}`;
    mkdirp(M.FS, path.slice(0, path.lastIndexOf('/')));
    M.FS.writeFile(path, typeof data === 'string' ? data : new Uint8Array(data));
  }
}

/** game: {love: Uint8Array} | {files: {path: string|Uint8Array}}, and save: last time's save */
async function start(game) {
  if (running) return;
  if (embedded) showStatus('Starting…', { progress: null });
  const M = await engineReady;
  mkdirp(M.FS, SAVE_ROOT);
  putSave(M, embedded ? game.save : await saveLoaded);
  watchSave(M);

  let arg;
  if (game.love) {
    // The file system keeps these bytes as they are instead of copying them.
    const love = game.love instanceof Uint8Array ? game.love : new Uint8Array(game.love);
    M.FS.writeFile(GAME_FILE, love, { canOwn: true });
    arg = GAME_FILE;
  } else {
    mkdirp(M.FS, GAME_DIR);
    writeFiles(M, game.files);
    arg = GAME_DIR;
  }

  running = true;
  hideOverlay();
  $('#toolbar').hidden = false;
  canvas.focus();
  post({ type: 'started' });

  // SDL writes the LÖVE window title to document.title. Report it to the
  // embedding page, but keep a packaged game's page title over LÖVE's
  // default "Untitled".
  const pageTitle = document.title;
  let lastTitle = '';
  const onTitle = () => {
    if (document.title === 'Untitled' && pageTitle !== 'Cupid Player') document.title = pageTitle;
    if (document.title !== lastTitle) {
      lastTitle = document.title;
      post({ type: 'title', title: lastTitle });
    }
  };
  new MutationObserver(onTitle).observe(document.head, { subtree: true, childList: true, characterData: true });

  M._ljit_configure?.(jitEnabled ? 1 : 0, 0);
  try {
    M.callMain([arg]);
  } catch (e) {
    if (e?.name !== 'ExitStatus') fail(`The engine crashed while starting: ${e?.message || e}`);
  }
  fitCanvas();
}

async function onQuit(code) {
  running = false;
  // A dialog left open has no game to report back to.
  $('#dialog-bar').hidden = true;
  dialogRequest = null;
  flushError();
  flushWaitingSave();
  post({ type: 'quit', code });
  if (!embedded) {
    showMessage(code ? `The game exited with code ${code}.` : 'The game has quit.', { progress: false });
    playButton.hidden = false;
    playButton.onclick = () => location.reload();
  }
}

// ---------------------------------------------------------------------------
// Getting the game

async function fetchWithProgress(url) {
  // Revalidate so an updated game is never served stale from the HTTP cache.
  const res = await fetch(url, { cache: 'no-cache' });
  if (!res.ok) throw new Error(`${res.status} ${res.statusText}`);
  downloads.game[1] = bodySize(res);
  if (!res.body) return new Uint8Array(await res.arrayBuffer());
  const reader = res.body.getReader();
  const chunks = [];
  let received = 0;
  for (;;) {
    const { done, value } = await reader.read();
    if (done) break;
    chunks.push(value);
    received += value.length;
    downloads.game[0] = received;
    showDownloadProgress();
  }
  const out = new Uint8Array(received);
  let off = 0;
  for (const c of chunks) { out.set(c, off); off += c.length; }
  return out;
}

// ---------------------------------------------------------------------------
// The splash: splash.png at the top of the .love, if there is one, or
// Cupid's heart. It stays up while the game loads, and for at least its
// duration, then fades into the game. splash.json, next to it, can change
// the rest:
//
//   { "image": "splash.png", "background": "#1a1c2c", "duration": 2,
//     "madeWith": true, "pixel": false }

const SPLASH_DEFAULTS = { image: '', background: '', duration: 1, madeWith: true };

/** One file out of a zip (stored or deflated), or null. */
async function readZipFile(zip, name) {
  const view = new DataView(zip.buffer, zip.byteOffset, zip.byteLength);
  let end = zip.length - 22;
  while (end >= 0 && view.getUint32(end, true) !== 0x06054b50) end--;
  if (end < 0) return null;
  let at = view.getUint32(end + 16, true);
  const count = view.getUint16(end + 10, true);
  const decoder = new TextDecoder();
  for (let i = 0; i < count && view.getUint32(at, true) === 0x02014b50; i++) {
    const method = view.getUint16(at + 10, true);
    const size = view.getUint32(at + 20, true);
    const nameLength = view.getUint16(at + 28, true);
    const extra = view.getUint16(at + 30, true) + view.getUint16(at + 32, true);
    const local = view.getUint32(at + 42, true);
    if (decoder.decode(zip.subarray(at + 46, at + 46 + nameLength)) === name) {
      const start = local + 30 + view.getUint16(local + 26, true) + view.getUint16(local + 28, true);
      const data = zip.subarray(start, start + size);
      if (method === 0) return data;
      if (method !== 8 || typeof DecompressionStream === 'undefined') return null;
      const stream = new Blob([data]).stream().pipeThrough(new DecompressionStream('deflate-raw'));
      return new Uint8Array(await new Response(stream).arrayBuffer());
    }
    at += 46 + nameLength + extra;
  }
  return null;
}

/** "#1a1c2c" or [r, g, b] (0 to 1) as a CSS color, or ''. */
function cssColor(c) {
  if (typeof c === 'string' && /^#[0-9a-f]{3,8}$/i.test(c)) return c;
  if (Array.isArray(c) && c.length >= 3 && c.every((n) => typeof n === 'number'))
    return `rgb(${c.slice(0, 3).map((n) => Math.round(Math.min(1, Math.max(0, n)) * 255)).join(' ')}${c.length > 3 ? ` / ${c[3]}` : ''})`;
  return '';
}

/** True for a background light enough to want dark text on it. */
function isLight(c) {
  let rgb = Array.isArray(c) ? c.slice(0, 3) : null;
  if (typeof c === 'string' && /^#[0-9a-f]{6}$/i.test(c)) rgb = [1, 3, 5].map((i) => parseInt(c.slice(i, i + 2), 16) / 255);
  return !!rgb && 0.2126 * rgb[0] + 0.7152 * rgb[1] + 0.0722 * rgb[2] > 0.6;
}

async function readSplash(game) {
  if (!game.love) return { ...SPLASH_DEFAULTS };
  let settings = {};
  try {
    const json = await readZipFile(game.love, 'splash.json');
    if (json) settings = JSON.parse(new TextDecoder().decode(json)) || {};
  } catch { /* not a zip, or no readable splash.json */ }
  const splash = { ...SPLASH_DEFAULTS, image: 'splash.png', ...(settings && typeof settings === 'object' ? settings : {}) };
  if (typeof splash.image === 'string' && splash.image) {
    const bytes = await readZipFile(game.love, splash.image.replace(/^\/+/, '')).catch(() => null);
    splash.imageUrl = bytes ? URL.createObjectURL(new Blob([bytes], { type: /\.svg$/i.test(splash.image) ? 'image/svg+xml' : '' })) : '';
  }
  return splash;
}

function showSplash(splash) {
  const background = cssColor(splash.background);
  if (background) overlay.style.setProperty('--splash-bg', background);
  overlay.classList.toggle('light', isLight(splash.background));
  splashImage.hidden = !splash.imageUrl;
  if (splash.imageUrl) splashImage.src = splash.imageUrl;
  splashImage.classList.toggle('pixel', !!splash.pixel);
  // An SVG element has no hidden property, so set the attribute itself.
  splashMark.toggleAttribute('hidden', !!splash.imageUrl || !splash.madeWith);
  splashCaption.hidden = !splash.madeWith;
  overlay.classList.remove('message');
  overlay.hidden = false;
}

async function startWithSplash(game, name) {
  document.title = params.get('title') || name || 'LÖVE game';
  if (embedded) return start(game);
  const splash = await readSplash(game);
  showSplash(splash);
  const shown = new Promise((resolve) => setTimeout(resolve, Math.max(0, Math.min(10, Number(splash.duration) || 0)) * 1000));
  await Promise.all([engineReady, saveLoaded]);
  progressEl.classList.remove('indeterminate');
  progressEl.style.width = '100%';
  await shown;
  return start(game);
}

function acceptDroppedFiles() {
  filePicker.hidden = false;
  const input = filePicker.querySelector('input');
  const load = async (file) => {
    if (!file) return;
    filePicker.hidden = true;
    startWithSplash({ love: new Uint8Array(await file.arrayBuffer()) }, file.name.replace(/\.(love|zip)$/i, ''));
  };
  input.addEventListener('change', () => load(input.files[0]));
  window.addEventListener('dragover', (e) => { e.preventDefault(); document.body.classList.add('dragging'); });
  window.addEventListener('dragleave', () => document.body.classList.remove('dragging'));
  window.addEventListener('drop', (e) => {
    e.preventDefault();
    document.body.classList.remove('dragging');
    if (!running) load(e.dataTransfer.files[0]);
  });
}

if (embedded) {
  showStatus('Loading engine…', { progress: null });
  window.addEventListener('message', (e) => {
    if (e.source !== window.parent || !e.data || typeof e.data !== 'object') return;
    const msg = e.data;
    if (msg.type === 'run') start({ ...(msg.love ? { love: msg.love } : { files: msg.files || {} }), save: msg.save });
    else if (msg.type === 'stop') Module?._loveweb_quit();
    else if (msg.type === 'pause') Module?._loveweb_set_paused(msg.paused ? 1 : 0);
    else if (msg.type === 'focus') canvas.focus();
    else if (msg.type === 'screenshot') screenshot(msg.id, msg.maxWidth);
  });
  engineReady.then(() => post({ type: 'ready' }));
} else if (gameUrl) {
  // Cupid's splash until the game's own arrives with the game.
  showSplash({ ...SPLASH_DEFAULTS });
  showStatus('', { progress: 0 });
  fetchWithProgress(gameUrl)
    .then((love) => startWithSplash({ love }, decodeURIComponent(gameUrl.split('/').pop().replace(/\.(love|zip)$/i, ''))))
    .catch((e) => fail(`Could not download ${gameUrl}: ${e.message}`));
} else {
  showMessage('No game loaded.', { progress: false });
  acceptDroppedFiles();
}

// The game's page on the site asks for a screenshot too: its owner's
// Change cover.
if (!embedded && window.parent !== window) {
  window.addEventListener('message', (e) => {
    if (e.source !== window.parent || e.data?.type !== 'screenshot') return;
    screenshot(e.data.id, e.data.maxWidth, (msg) => window.parent.postMessage({ source: 'love-player', ...msg }, '*'));
  });
}

canvas.addEventListener('pointerdown', () => canvas.focus());

// A picture of the game as it is now, for the editor (a thumbnail to
// publish with) and the game's page (a new cover). WebGL clears its buffer
// once the frame is shown, so this copies it in an animation frame that
// runs right after the engine's.
function screenshot(id, maxWidth = 640, reply = post) {
  requestAnimationFrame(() => {
    const w = canvas.width;
    const h = canvas.height;
    if (!running || !w || !h) {
      reply({ type: 'screenshot', id, png: null });
      return;
    }
    const scale = Math.min(1, maxWidth / w);
    const out = document.createElement('canvas');
    out.width = Math.max(1, Math.round(w * scale));
    out.height = Math.max(1, Math.round(h * scale));
    const ctx = out.getContext('2d');
    ctx.imageSmoothingEnabled = scale < 1;
    ctx.drawImage(canvas, 0, 0, out.width, out.height);
    out.toBlob((png) => reply({ type: 'screenshot', id, png }), 'image/png');
  });
}
