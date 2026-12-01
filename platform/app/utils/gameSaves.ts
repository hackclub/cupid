// Game saves on the site: what a game keeps with cupid.save (cupid.lua).
// The player runs in a sandbox with no storage of its own, so it asks the
// page around it (player.html?saves=parent): {type: 'load-save'} before the
// game starts, answered with {type: 'save-data', data}, then {type: 'save',
// data} for each new save. This page keeps them in the browser's
// localStorage, one per game, and checks them first: the game made them.
// The rules are the editor's (web/editor/game-saves.js): at most SAVE_LIMIT
// bytes of JSON, an object whose names are 1 to 32 letters, digits, - and _.
// Browser only.

const SAVE_LIMIT = 4096;
const NAME = /^[A-Za-z0-9_-]{1,32}$/;

function saveProblem(data: unknown): string | null {
  if (typeof data !== 'string') return 'it isn’t text';
  if (data === '') return null;
  const size = new TextEncoder().encode(data).length;
  if (size > SAVE_LIMIT) return `it’s ${size} bytes, and a game gets ${SAVE_LIMIT}`;
  let value: unknown;
  try {
    value = JSON.parse(data);
  } catch {
    return 'it isn’t JSON';
  }
  if (!value || typeof value !== 'object' || Array.isArray(value)) return 'it isn’t a JSON object';
  if (Object.keys(value).some((name) => !NAME.test(name))) return 'it has a name that isn’t allowed';
  return null;
}

const storageKey = (key: string) => `cupid-save:${key}`;

function readSave(key: string): string {
  try {
    const data = localStorage.getItem(storageKey(key)) || '';
    return saveProblem(data) ? '' : data;
  } catch {
    return '';
  }
}

function writeSave(key: string, data: unknown): string | null {
  const problem = saveProblem(data);
  if (problem) return problem;
  try {
    if (data === '' || data === '{}') localStorage.removeItem(storageKey(key));
    else localStorage.setItem(storageKey(key), data as string);
  } catch {
    return 'the browser’s storage for this site is full';
  }
  return null;
}

/** The query that makes the player ask this page for saves. */
export const SAVES_QUERY = { saves: 'parent' };

const keys = new WeakMap<object, string>(); // a player frame's window -> its save key
let listening = false;

/** Keeps the saves of the game in this player frame (already on the page) under key. */
export function keepSaves(frame: HTMLIFrameElement, key: string) {
  if (!listening) {
    listening = true;
    window.addEventListener('message', (e) => {
      const frameKey = e.source && keys.get(e.source);
      if (!frameKey || e.data?.source !== 'love-player') return;
      if (e.data.type === 'load-save') {
        (e.source as Window).postMessage({ type: 'save-data', data: readSave(frameKey) }, '*');
      } else if (e.data.type === 'save') {
        const problem = writeSave(frameKey, e.data.data);
        if (problem) console.warn(`The game's save wasn't kept: ${problem}.`);
      }
    });
  }
  if (frame.contentWindow) keys.set(frame.contentWindow, key);
}
