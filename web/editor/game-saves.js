// Game saves: what a game keeps with cupid.save (lua/cupid.lua). The player
// hands each new save to the page, and this keeps it in the browser's
// localStorage, one per project ("project:<id>"), apart from the project's
// files. The game made the save, so it's checked before it's kept or given
// back: at most SAVE_LIMIT bytes of JSON, an object whose names are 1 to 32
// letters, digits, - and _. The site checks saves the same way
// (platform/public/game-saves.js).

export const SAVE_LIMIT = 4096;
const NAME = /^[A-Za-z0-9_-]{1,32}$/;

/** Why a save can't be kept, or null when it can. '' is no save. */
export function saveProblem(data) {
  if (typeof data !== 'string') return 'it isn’t text';
  if (data === '') return null;
  const size = new TextEncoder().encode(data).length;
  if (size > SAVE_LIMIT) return `it’s ${size} bytes, and a game gets ${SAVE_LIMIT}`;
  let value;
  try {
    value = JSON.parse(data);
  } catch {
    return 'it isn’t JSON';
  }
  if (!value || typeof value !== 'object' || Array.isArray(value)) return 'it isn’t a JSON object';
  const bad = Object.keys(value).find((name) => !NAME.test(name));
  if (bad !== undefined) return `“${bad.slice(0, 40)}” isn’t a save name`;
  return null;
}

const storageKey = (key) => `cupid-save:${key}`;

/** The save kept for this key, or '' (also when it no longer passes the checks). */
export function readSave(key) {
  try {
    const data = localStorage.getItem(storageKey(key)) || '';
    return saveProblem(data) ? '' : data;
  } catch {
    return '';
  }
}

/** Keeps a save. Returns why it couldn't, or null. */
export function writeSave(key, data) {
  const problem = saveProblem(data);
  if (problem) return problem;
  try {
    if (data === '' || data === '{}') localStorage.removeItem(storageKey(key));
    else localStorage.setItem(storageKey(key), data);
  } catch {
    return 'the browser’s storage for this site is full';
  }
  return null;
}

/** Forgets a save. Returns how many bytes it was. */
export function forgetSave(key) {
  const size = new TextEncoder().encode(readSave(key)).length;
  try {
    localStorage.removeItem(storageKey(key));
  } catch { /* nothing kept */ }
  return size;
}
