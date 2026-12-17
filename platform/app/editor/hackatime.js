// Coding time for Hackatime (https://hackatime.hackclub.com), Hack Club's time
// tracker, which is how the Cupid YSWS counts hours.
//
// The editor sends its heartbeats to the Cupid site, never to Hackatime: the
// site stamps them with its own clock, checks them, keeps them and sends them
// on to Hackatime with the person's own key (platform/src/heartbeats.js).
// Time counts before signing in too: until then the heartbeats belong to a
// guest, a random token kept in this browser, and signing in hands the token
// to the site, which moves the guest's time to the account. Signing out
// starts a new guest, so the next person's time isn't the last one's.
//
// Only real work counts, as Hack Club asks: a heartbeat goes out when you
// type, click or drag in the editor or an asset tool, at most every 2
// minutes for the same file (plus one when the file is saved). Nothing goes
// out while you're idle or only playing the game. The browser sends no
// times, so a heartbeat that can't reach the site is dropped, not kept for
// later.
//
// Only code counts (Lua, shaders, JSON, text), as WakaTime's "coding". Time
// in the sprite, sound effect and music editors isn't sent at all: only
// coding time counts toward the hours for a Cupid ship.

import { account, siteRequest, onChange as onAccountChange } from './account.js';

const GUEST_KEY = 'cupid-editor.guest';
const SAME_FILE_EVERY = 120; // seconds, as WakaTime plugins do

const LANGUAGES = {
  lua: 'Lua', glsl: 'GLSL', frag: 'GLSL', vert: 'GLSL', json: 'JSON', md: 'Markdown', txt: 'Text', csv: 'CSV',
};
// Files that aren't code: what the asset tools make, and other art, sound
// and font files. None of them is tracked.
const NOT_CODE = new Set(['png', 'sfx', 'song', 'jpg', 'jpeg', 'gif', 'bmp', 'tga', 'wav', 'ogg', 'mp3', 'flac', 'ttf', 'otf', 'fnt', 'ogv', 'love', 'zip']);

const extOf = (path) => (/\.([^./]+)$/.exec(path || '')?.[1] || '').toLowerCase();

// The heartbeats the editor kept itself before the site did (an older
// version): they had no account to go to.
try { localStorage.removeItem('cupid-editor.hackatime-queue'); } catch { /* storage off */ }

/** What Hackatime gets for a file: {category, language}, or null if it isn't tracked. */
export function classify(path) {
  const ext = extOf(path);
  if (NOT_CODE.has(ext)) return null;
  return { category: 'coding', language: LANGUAGES[ext] || 'Text' };
}

const randomToken = () => btoa(String.fromCharCode(...crypto.getRandomValues(new Uint8Array(32))))
  .replace(/\+/g, '-').replace(/\//g, '_').replace(/=+$/, '');

let memoryGuest = null;

/** This browser's guest token (made the first time it's needed). */
export function guestToken() {
  try {
    let token = localStorage.getItem(GUEST_KEY);
    if (!token) {
      token = randomToken();
      localStorage.setItem(GUEST_KEY, token);
    }
    return token;
  } catch {
    memoryGuest ??= randomToken();
    return memoryGuest;
  }
}

function newGuest() {
  memoryGuest = null;
  try { localStorage.removeItem(GUEST_KEY); } catch { /* storage off */ }
}

/** The start of today here, for "today's time". */
const todayStart = () => {
  const d = new Date();
  d.setHours(0, 0, 0, 0);
  return d.getTime();
};

// The latest status from the site: {seconds, waiting, signedIn, hackatime}
// (see /api/heartbeats/status), or {error} when it can't be reached.
let current = null;
const listeners = new Set();
const publish = (status) => {
  current = status;
  for (const fn of listeners) fn(status);
};

/** fn(status) whenever it changes; returns an unsubscribe function. */
export function onStatus(fn) {
  listeners.add(fn);
  return () => listeners.delete(fn);
}

export const lastStatus = () => current;

// The open project's name: today's time counts only that project, so that
// time on your other projects doesn't show up in this one.
let openProject = () => null;

// When the open project's last devlog was posted (0 for none, null when
// unknown): the site answers with the time since then (sinceDevlog), for
// the nudge on the Post devlog button.
let devlogSince = () => null;
export function trackDevlogSince(fn) {
  devlogSince = fn;
}

/** Asks the site for today's time on the open project and how sending to Hackatime stands. */
export async function refreshStatus() {
  try {
    publish(await siteRequest('/api/heartbeats/status', { method: 'POST', body: { guest: guestToken(), since: todayStart(), project: openProject() || undefined, devlogSince: devlogSince() ?? undefined } }));
  } catch (e) {
    publish({ error: e.message, code: e.data?.code });
  }
  return current;
}

// Signing in moves this browser's guest time to the account (any request
// with both does, so the status asks); signing out starts a new guest.
let signedIn = Boolean(account());
onAccountChange((user) => {
  const now = Boolean(user);
  if (signedIn && !now) newGuest();
  signedIn = now;
  refreshStatus();
});

/**
 * The Hackatime project a Cupid project's time goes to. It's the project's
 * name when it's first tracked, and stays that when the project is renamed,
 * so that renaming doesn't split a game's time into two projects (or send
 * it to another game that has the new name).
 */
export const hackatimeProjectOf = (project) => project?.hackatime || project?.name || 'Cupid';

/**
 * Which of these names already have coding time (in this browser's guest
 * time, the account's, or on Hackatime): a new project can't take one, or
 * its time would mix with the earlier project's. Empty when the site can't
 * be reached.
 */
export async function trackedNames(names) {
  if (!names.length) return new Set();
  try {
    const r = await siteRequest('/api/heartbeats/projects', { method: 'POST', body: { guest: guestToken(), projects: names } });
    return new Set(Object.entries(r?.projects || {}).filter(([, s]) => s > 0).map(([n]) => n));
  } catch {
    return new Set();
  }
}

/** A short "1 h 5 min" for seconds. */
export function formatTime(seconds) {
  const m = Math.floor((seconds || 0) / 60);
  if (m < 60) return `${m} min`;
  return `${Math.floor(m / 60)} h${m % 60 ? ` ${m % 60} min` : ''}`;
}

/**
 * Starts tracking for an open project.
 *   root: the element whose input counts as work (the editor)
 *   projectName(): the project's name (Hackatime's "project")
 *   current(): the file you're working on right now: a project path, or null
 *   position(path): where the cursor is in it, {lineno, cursorpos, lines}, or null
 * Returns { saved(path, {auto}), stop() }: call saved(path) when a file is saved.
 */
export function startHackatime({ projectName, root, current: currentFile, position = () => null }) {
  let last = { entity: null, time: 0 };

  const beat = (path, { isWrite = false } = {}) => {
    if (!path) return;
    const kind = classify(path);
    if (!kind) return;
    const time = Date.now() / 1000;
    if (!isWrite && last.entity === path && time - last.time < SAME_FILE_EVERY) return;
    last = { entity: path, time };
    const heartbeat = { project: projectName(), entity: path, category: kind.category, language: kind.language, isWrite };
    // After the key or click has moved the cursor, its line and column, and
    // the file's line count (Telescreen charts them; without them every
    // heartbeat sits at line 0).
    setTimeout(() => {
      const at = position(path);
      if (at) Object.assign(heartbeat, at);
      siteRequest('/api/heartbeats', { method: 'POST', body: { guest: guestToken(), since: todayStart(), heartbeat, devlogSince: devlogSince() ?? undefined } })
        .then((r) => publish(r.status))
        .catch((e) => publish({ error: e.message, code: e.data?.code }));
    }, 0);
  };

  // Typing, clicking and dragging in the editor is work on the current file.
  const onInput = (e) => {
    if (e.target.closest?.('#right-pane, .dialog, .menu, #sidebar, .topbar')) return;
    beat(currentFile());
  };
  root.addEventListener('keydown', onInput, true);
  root.addEventListener('pointerdown', onInput, true);
  openProject = projectName;
  refreshStatus();

  return {
    // An auto save counts as typing, so it doesn't send a heartbeat after every pause.
    saved(path, { auto = false } = {}) { beat(path, { isWrite: !auto }); },
    stop() {
      if (openProject === projectName) openProject = () => null;
      root.removeEventListener('keydown', onInput, true);
      root.removeEventListener('pointerdown', onInput, true);
    },
  };
}
