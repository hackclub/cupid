// Runs games in the embedded player (player.html?embed=1).
//
// Every run gets a fresh iframe, i.e. a fresh engine instance. So that Run
// doesn't wait for the page and the engine to load, the next one is made
// ahead of time and kept hidden (the "spare"); a run shows it and sends it
// the game. Messages from stale iframes are ignored.

// Where games run. A copy of the editor on its own host name uses the
// player next to it. When the site serves the editor (at /editor/),
// CUPID_CONFIG names the site's player instead (playerUrl) and the sandbox that
// it runs in (playerSandbox), so that game code never shares an origin with
// the site and its cookies.
import { readSave, writeSave } from './game-saves.js';

const CONFIG = globalThis.CUPID_CONFIG || {};
const SANDBOX = CONFIG.playerUrl ? (CONFIG.playerSandbox ?? 'allow-scripts allow-pointer-lock allow-downloads') : null;
const PLAYER_URL = `${CONFIG.playerUrl || 'player.html'}?embed=1`;

function playerUrl(query = {}) {
  const extra = new URLSearchParams(query).toString();
  return extra ? `${PLAYER_URL}&${extra}` : PLAYER_URL;
}

export class Runner {
  /**
   * host: element the iframe goes into.
   * handlers: {onState(state), onLog(level, text), onError(text), onTitle(title), onQuit(code), onShortcut(event)}
   */
  constructor(host, handlers) {
    this.host = host;
    this.handlers = handlers;
    this.frame = null;
    this.pending = null;
    this.state = 'idle'; // idle | loading | running | paused | stopped
    this.paused = false;
    this.stopTimer = 0;
    this.runId = 0;
    this.spare = null; // {frame, src, ready}
    this.spareTimer = 0;
    this.src = PLAYER_URL;
    window.addEventListener('message', (e) => this.onMessage(e));
  }

  newFrame(src) {
    const frame = document.createElement('iframe');
    frame.className = 'game-frame';
    frame.title = 'Game';
    frame.setAttribute('allow', 'autoplay; fullscreen; gamepad; clipboard-read; clipboard-write');
    if (SANDBOX) frame.setAttribute('sandbox', SANDBOX);
    frame.src = src;
    frame.addEventListener('load', () => this.hookKeys(frame));
    return frame;
  }

  /**
   * Loads the player for the next run, hidden, once the page has been idle
   * for a moment. query: as for run(); defaults to the last run's.
   */
  prepare(query) {
    if (query) this.src = playerUrl(query);
    clearTimeout(this.spareTimer);
    this.spareTimer = setTimeout(() => {
      const make = () => {
        if (document.hidden || this.spare?.src === this.src) return;
        this.dropSpare();
        const frame = this.newFrame(this.src);
        frame.classList.add('spare');
        frame.setAttribute('aria-hidden', 'true');
        frame.tabIndex = -1;
        this.spare = { frame, src: this.src, ready: false };
        this.host.append(frame);
      };
      if (window.requestIdleCallback) requestIdleCallback(make, { timeout: 3000 });
      else make();
    }, 1500);
  }

  dropSpare() {
    this.spare?.frame.remove();
    this.spare = null;
  }

  setState(state) {
    this.state = state;
    this.handlers.onState?.(state);
  }

  get active() {
    return this.state === 'loading' || this.state === 'running' || this.state === 'paused' || this.state === 'crashed';
  }

  /** game: {files: {path: string|Uint8Array}} or {love: Uint8Array} */
  /** query: extra player.html parameters, e.g. {scale: 'integer', jit: '0'} */
  /** saveKey: where the game's saves are kept (game-saves.js), or null for none */
  run(game, { focus = true, query = {}, saveKey = null } = {}) {
    this.destroy();
    clearTimeout(this.spareTimer);
    this.focusOnStart = focus;
    this.saveKey = saveKey;
    this.runId++;
    this.src = playerUrl(query);
    this.paused = false;
    const spare = this.spare;
    this.spare = null;
    if (spare && spare.src === this.src) {
      // Loaded ahead of time (it reads the saved files when it gets the game).
      spare.frame.classList.remove('spare');
      spare.frame.removeAttribute('aria-hidden');
      spare.frame.removeAttribute('tabindex');
      this.frame = spare.frame;
      this.pending = game;
      this.setState('loading');
      if (spare.ready) this.send();
      return;
    }
    spare?.frame.remove();
    this.frame = this.newFrame(this.src);
    this.pending = game;
    this.host.append(this.frame);
    this.setState('loading');
  }

  /** Sends the waiting game to the player, which has said it is ready. */
  send() {
    const game = this.pending;
    this.pending = null;
    if (game) this.post({ type: 'run', ...game, save: this.saveKey ? readSave(this.saveKey) : '' });
  }

  post(msg) {
    this.frame?.contentWindow?.postMessage(msg, '*');
  }

  onMessage(e) {
    const msg = e.data;
    if (!msg || msg.source !== 'love-player') return;
    if (this.spare && e.source === this.spare.frame.contentWindow) {
      if (msg.type === 'ready') this.spare.ready = true;
      else if (msg.type === 'error') this.dropSpare(); // a run will load it again and report this
      return;
    }
    if (!this.frame || e.source !== this.frame.contentWindow) return;
    switch (msg.type) {
      case 'shortcut':
        // The player passes the editor's shortcuts on (see hookKeys).
        this.handlers.onShortcut?.({
          key: String(msg.key || ''), code: String(msg.code || ''), ctrlKey: !!msg.ctrlKey, metaKey: !!msg.metaKey,
          shiftKey: !!msg.shiftKey, altKey: !!msg.altKey, preventDefault() {}, stopImmediatePropagation() {},
        });
        break;
      case 'ready':
        this.send();
        break;
      case 'started':
        this.setState('running');
        if (this.focusOnStart) this.focus();
        this.prepare();
        break;
      case 'log':
        this.handlers.onLog?.(msg.level, msg.text);
        break;
      case 'error':
        // An error before 'started' means the engine itself failed to load.
        if (this.state === 'loading') {
          this.pending = null;
          this.setState('crashed');
        }
        this.handlers.onError?.(msg.text);
        break;
      case 'title':
        this.handlers.onTitle?.(msg.title);
        break;
      case 'save': {
        if (!this.saveKey) break;
        const problem = writeSave(this.saveKey, msg.data);
        if (problem) this.handlers.onLog?.('err', `The game's save wasn't kept: ${problem}.`);
        break;
      }
      case 'screenshot':
        this.shots?.get(msg.id)?.(msg.png || null);
        this.shots?.delete(msg.id);
        break;
      case 'quit':
        clearTimeout(this.stopTimer);
        this.handlers.onQuit?.(msg.code);
        this.destroy();
        this.setState('stopped');
        break;
      default:
        break;
    }
  }

  /** A PNG Blob of what the game shows now (null when nothing runs). */
  screenshot({ maxWidth = 640 } = {}) {
    if (!this.frame || (this.state !== 'running' && this.state !== 'paused')) return Promise.resolve(null);
    this.shots ??= new Map();
    const id = Math.random().toString(36).slice(2);
    return new Promise((resolve) => {
      this.shots.set(id, resolve);
      this.post({ type: 'screenshot', id, maxWidth });
      setTimeout(() => { if (this.shots.delete(id)) resolve(null); }, 2000);
    });
  }

  /** Ask the game to quit; force it after a moment if it doesn't. */
  stop() {
    if (!this.frame) return;
    if (this.state === 'loading' || this.state === 'crashed') {
      this.destroy();
      this.setState('stopped');
      return;
    }
    if (this.paused) this.post({ type: 'pause', paused: false });
    this.post({ type: 'stop' });
    clearTimeout(this.stopTimer);
    const id = this.runId;
    this.stopTimer = setTimeout(() => {
      if (id !== this.runId || !this.frame) return;
      this.destroy();
      this.setState('stopped');
    }, 1500);
  }

  setPaused(paused) {
    if (!this.frame || (this.state !== 'running' && this.state !== 'paused')) return;
    this.paused = paused;
    this.post({ type: 'pause', paused });
    this.setState(paused ? 'paused' : 'running');
    if (!paused) this.focus();
  }

  focus() {
    if (!this.frame) return;
    this.frame.focus();
    this.post({ type: 'focus' });
  }

  destroy() {
    clearTimeout(this.stopTimer);
    if (this.frame) {
      this.frame.remove();
      this.frame = null;
    }
    this.pending = null;
  }

  /**
   * When the player is same-origin, we can listen for the editor's shortcuts
   * inside it. Without this, F5 in the game would reload the whole editor.
   * An embedded player also passes F5, F8, Ctrl+Enter and Ctrl+S on to us
   * ('shortcut' messages), which is what works when it runs in a sandbox.
   */
  hookKeys(frame) {
    try {
      const win = frame.contentWindow;
      win.addEventListener('keydown', (e) => {
        if (this.handlers.onShortcut?.(e)) {
          e.preventDefault();
          e.stopImmediatePropagation();
        }
      }, true);
    } catch {
      /* cross-origin: nothing to do */
    }
  }
}

/**
 * Open an empty window synchronously (inside the click handler, so popup
 * blockers allow it); fill it later with showInPopup().
 */
export function openPopup() {
  // With a sandboxed player, the window is the editor's pop-out page (/editor/popout), which holds it.
  const win = window.open(SANDBOX ? '/editor/popout' : '', '_blank', 'popup,width=840,height=660');
  if (win && !SANDBOX) {
    try {
      win.document.title = 'LÖVE';
      win.document.body.style.cssText = 'margin:0;background:#0d0d10;color:#8b8899;font:14px system-ui;display:grid;place-items:center;height:100vh';
      win.document.body.textContent = 'Packing game…';
    } catch { /* ignore */ }
  }
  return win;
}

/**
 * Load the game in a window from openPopup(). The player fetches it from a
 * blob: URL (player.html?game=blob:...), which works because blob URLs are
 * same-origin. It keeps the game's saves in this origin's localStorage
 * under saveKey, where game-saves.js finds them.
 */
export function showInPopup(win, loveBytes, title, saveKey = null) {
  if (SANDBOX) {
    showInSandboxedPopup(win, loveBytes, title, saveKey);
    return;
  }
  const url = URL.createObjectURL(new Blob([loveBytes], { type: 'application/zip' }));
  win.location.href = `player.html?${new URLSearchParams({ game: url, ...(saveKey ? { save: saveKey } : {}) })}`;

  // Show the project name instead of the blob id on the player's start screen.
  let tries = 0;
  const rename = setInterval(() => {
    tries++;
    try {
      const el = win.document.getElementById('overlay-title');
      if (el && win.location.pathname.endsWith('player.html')) {
        clearInterval(rename);
        win.document.title = title;
        const fix = () => { if (el.textContent !== title) el.textContent = title; };
        fix();
        new win.MutationObserver(fix).observe(el, { childList: true, characterData: true, subtree: true });
      }
    } catch { /* not loaded yet */ }
    if (tries > 100 || win.closed) clearInterval(rename);
  }, 50);

  // The blob must stay alive while the window downloads it.
  const check = setInterval(() => {
    if (win.closed) {
      clearInterval(check);
      URL.revokeObjectURL(url);
    }
  }, 2000);
}

/**
 * The pop-out when games run in a sandbox: the window is /editor/popout (the
 * editor's own page, app/pages/editor/popout.vue), which runs the game in a
 * sandboxed frame. It takes the
 * game once its script has loaded.
 */
function showInSandboxedPopup(win, loveBytes, title, saveKey) {
  let tries = 0;
  const hand = () => {
    if (win.closed) return;
    let play = null;
    try { play = win.cupidPlay; } catch { /* not loaded yet */ }
    if (typeof play === 'function') play(loveBytes, title, saveKey);
    else if (++tries < 300) setTimeout(hand, 50);
  };
  hand();
}
