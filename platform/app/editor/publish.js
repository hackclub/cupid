// Publishing to the Cupid YSWS site (platform/ in this repository), and
// remixing games from it.
//
//   publishDialog({ project, files, screenshot, platformUrl })
//     The Post devlog dialog. Games belong to accounts on the site, so it
//     asks you to sign in with Hack Club first (account.js). Then: what you
//     worked on and a screenshot (of the running game, or a PNG from the
//     project), and the first time the game's title and description; it
//     uploads the project as a .love with the devlog. The first one makes
//     the game's page, unlisted until it's shipped.
//     Which game a project was published as is kept in localStorage under
//     "cupid-editor.published" ({[projectId]: {id, url, ...}}), so
//     publishing the same project again updates the game (same link).
//     Resolves with {id, url, version}, {deleted: id}, or null.
//       screenshot(): a PNG Blob of the running game, or null (runner.js)
//
//   published(projectId)        what this project was published as, or null
//   fetchRemix(platformUrl, id) -> {name, files, remixOf, title}
//     A published game's source, to open as a new project
//     (<editor>#remix=<id>). Call rememberRemix(newProjectId, id) after
//     creating it so its first publish records the remix.
//   fetchOwnGame(platformUrl, id) -> {name, files, game}
//     Your own game's source, to open as a project that updates it
//     (<editor>#edit=<id>, for a browser that lost the project). Call
//     linkGame(newProjectId, game) after creating it.
//   linkGame(projectId, game)   makes posting from the project update game.
//     The Post devlog dialog does this too when a project that isn't
//     linked picks one of your games instead of making a new one.
//
// Shipping (asking for review, to earn coins, which lists the game) happens
// on the site, on the game's page: the dialog links there when it's done.
//
// The dialog's content is a Vue component (components/PublishDialog.vue,
// with PublishSignIn, PublishForm and PublishDone); this module talks to
// the site for it.

import { hackatimeProjectOf } from './hackatime.js';
import { createApp } from 'vue';
import { h, openDialog, formatBytes } from './ui.js';
import { buildLove, unzipToProjectFiles } from './exporter.js';
import { account, accountToken, isGithubRequired } from './account.js';
import { settings } from './settings.js';
import PublishDialog from './components/PublishDialog.vue';

const PUBLISHED_KEY = 'cupid-editor.published';
const REMIXES_KEY = 'cupid-editor.remixes';

// The site checks these too (platform/deploy/env.example).
const MAX_GAME_BYTES = 25 * 1024 * 1024;
const MAX_THUMBNAIL_BYTES = 1024 * 1024;
const MAX_TITLE = 60;
const MAX_DESCRIPTION = 1000;
const MAX_DEVLOG = 2000;
const MAX_SHOT_BYTES = 2 * 1024 * 1024;
export const ENGINE_VERSION = '12.0';

const baseUrl = (url) => String(url || settings.get('platformUrl') || '').replace(/\/+$/, '');
const hostOf = (base) => { try { return new URL(base).host; } catch { return base; } };

function readJSON(key, fallback) {
  try {
    const v = JSON.parse(localStorage.getItem(key));
    return v && typeof v === 'object' ? v : fallback;
  } catch {
    return fallback;
  }
}
function writeJSON(key, value) {
  try { localStorage.setItem(key, JSON.stringify(value)); } catch { /* storage full */ }
}

/** What this project was published as on the current site: {id, url, title, version, ...} or null. */
export function published(projectId, platformUrl) {
  const base = baseUrl(platformUrl);
  const p = readJSON(PUBLISHED_KEY, {})[projectId];
  return p && p.platformUrl === base ? p : null;
}
function savePublished(projectId, entry) {
  const all = readJSON(PUBLISHED_KEY, {});
  if (entry) all[projectId] = entry;
  else delete all[projectId];
  writeJSON(PUBLISHED_KEY, all);
}

/** Makes posting a devlog from the project update game ({id, title, ...} from the site). */
export function linkGame(projectId, game, platformUrl) {
  const base = baseUrl(platformUrl);
  savePublished(projectId, {
    id: game.id, url: game.playUrl || `${base}/play/${game.id}`, platformUrl: base,
    owner: account(base)?.username, title: game.title, description: game.description || '',
    version: game.version, updatedAt: Date.now(),
  });
  return published(projectId, base);
}

export function rememberRemix(projectId, gameId) {
  const all = readJSON(REMIXES_KEY, {});
  all[projectId] = gameId;
  writeJSON(REMIXES_KEY, all);
}
const remixOf = (projectId) => readJSON(REMIXES_KEY, {})[projectId] || null;

// ---------------------------------------------------------------------------
// Talking to the site

async function request(url, options = {}) {
  let res;
  try {
    res = await fetch(url, options);
  } catch {
    throw new Error(`Couldn't reach ${hostOf(url)}. Check your internet connection, and check that the site is running.`);
  }
  let data = null;
  try { data = await res.json(); } catch { /* not JSON */ }
  if (!res.ok) throw Object.assign(new Error(data?.error || `The site sent back an error (${res.status}).`), { status: res.status, data });
  return data;
}

/** Uploads with progress (fetch can't report upload progress). */
function upload(method, url, body, token, onProgress) {
  return new Promise((resolve, reject) => {
    const xhr = new XMLHttpRequest();
    xhr.open(method, url);
    if (token) xhr.setRequestHeader('Authorization', `Bearer ${token}`);
    xhr.upload.onprogress = (e) => { if (e.lengthComputable) onProgress(e.loaded / e.total); };
    xhr.onload = () => {
      let data = null;
      try { data = JSON.parse(xhr.responseText); } catch { /* not JSON */ }
      if (xhr.status >= 200 && xhr.status < 300) resolve(data);
      else reject(Object.assign(new Error(data?.error || `The site sent back an error (${xhr.status}).`), { status: xhr.status, data }));
    };
    xhr.onerror = () => reject(new Error(`Couldn't reach ${hostOf(url)}. Check your internet connection, and check that the site is running.`));
    xhr.send(body);
  });
}

const asBytes = (data) => (typeof data === 'string' ? new TextEncoder().encode(data) : data);
const isPng = (bytes) => bytes?.length > 8 && bytes[0] === 0x89 && bytes[1] === 0x50 && bytes[2] === 0x4e && bytes[3] === 0x47;

// ---------------------------------------------------------------------------
// Sending the game, and removing it

/**
 * Packs the project and uploads it as a new game, or as a new version of
 * existing. say(text) tells how it's going. Remembers what the project was
 * published as, and resolves with {id, url, version}. Throws an Error with
 * the site's .status and .data; .gone when existing isn't on the site
 * anymore or belongs to another account (it's forgotten then).
 */
async function sendGame({ base, project, files, existing, user, title, description, devlog, shot, cover, say }) {
  const thumbnail = cover ? shot : null;
  say('Packing the game…');
  const love = await buildLove(files);
  if (love.length > MAX_GAME_BYTES) throw new Error(`The packed game is ${formatBytes(love.length)}, but the limit is 25 MB. Remove files that the game doesn't use, or make its images and sounds smaller.`);
  if (shot.size > MAX_SHOT_BYTES) throw new Error('The screenshot is bigger than 2 MB. Pick a smaller one.');
  if (thumbnail && thumbnail.size > MAX_THUMBNAIL_BYTES) throw new Error('A cover can be at most 1 MB, and this screenshot is bigger. Untick “Also use it as the game’s cover”, or pick a smaller one.');
  const form = new FormData();
  form.append('meta', JSON.stringify({
    title,
    description,
    engineVersion: ENGINE_VERSION,
    remixOf: existing ? undefined : remixOf(project.id) || undefined,
    // The project its Hackatime heartbeats use (hackatime.js).
    hackatimeProject: hackatimeProjectOf(project),
    devlog,
  }));
  form.append('game', new Blob([love], { type: 'application/zip' }), 'game.love');
  if (thumbnail) form.append('thumbnail', thumbnail, 'thumbnail.png');
  form.append('devlogImage', shot, 'devlog.png');
  const onProgress = (f) => say(f < 1 ? `Uploading… ${Math.round(f * 100)}%` : 'Saving…');
  let res;
  if (existing) {
    try {
      res = await upload('PUT', `${base}/api/games/${existing.id}`, form, accountToken(base), onProgress);
    } catch (e) {
      if (e.status !== 404 && e.status !== 403) throw e;
      savePublished(project.id, null);
      throw Object.assign(new Error(e.status === 404 ? "That game isn't on the site anymore. Press Post devlog to make it a new game." : 'That game belongs to another account. Press Post devlog to make it a new game.'), { gone: true });
    }
  } else {
    res = await upload('POST', `${base}/api/games`, form, accountToken(base), onProgress);
  }
  const game = { ...(res.game || {}), id: res.id || res.game?.id };
  const url = game.playUrl || `${base}/play/${game.id}`;
  savePublished(project.id, {
    id: game.id, url, platformUrl: base, owner: user.username,
    title: game.title || title, description, version: game.version, updatedAt: Date.now(),
  });
  return { id: game.id, url, version: game.version };
}

/**
 * Makes shot (a screenshot of the running game) the published game's cover,
 * without posting a devlog.
 */
export async function changeCover(projectId, shot, platformUrl) {
  const base = baseUrl(platformUrl);
  const p = published(projectId, base);
  if (!p) throw new Error('Post a devlog first: that makes the game’s page.');
  if (shot.size > MAX_THUMBNAIL_BYTES) throw new Error('This screenshot is bigger than 1 MB, the most that a cover can be.');
  const token = accountToken(base);
  await request(`${base}/api/games/${p.id}/thumbnail`, {
    method: 'PUT',
    headers: { 'Content-Type': 'image/png', ...(token ? { Authorization: `Bearer ${token}` } : {}) },
    body: shot,
  });
}

/** Deletes a published game from the site, and forgets it. */
async function removeGame(base, projectId, game) {
  const token = accountToken(base);
  await request(`${base}/api/games/${game.id}`, { method: 'DELETE', headers: token ? { Authorization: `Bearer ${token}` } : {} });
  savePublished(projectId, null);
}

// ---------------------------------------------------------------------------
// The dialog (components/PublishDialog.vue, in a ui.js dialog)

/**
 * The Publish dialog. project: {id, name}; files: {path: data};
 * screenshot(): Promise<Blob|null>.
 */
export async function publishDialog({ project, files, screenshot, platformUrl } = {}) {
  const base = baseUrl(platformUrl);
  const existing = published(project.id, base);
  const pngs = Object.keys(files).filter((p) => /\.png$/i.test(p) && isPng(asBytes(files[p]))).sort();
  let result = null;
  const site = {
    published: () => published(project.id, base),
    send: async (opts) => {
      result = await sendGame({ base, project, files, ...opts });
      return result;
    },
    remove: (game) => removeGame(base, project.id, game),
    myGames: () => myGames(base),
    link: (game) => linkGame(project.id, game, base),
  };

  const body = document.createElement('div');
  let app = null;
  const done = openDialog({
    title: 'Post a devlog',
    body,
    className: 'publish-dialog',
    wide: true,
    actions: [],
    onOpen: (dlg, finish) => {
      // Its buttons change with what it shows, so it has a footer of its own.
      let footer = dlg.querySelector('.dialog-footer');
      if (!footer) {
        footer = h('div', { class: 'dialog-footer' });
        (dlg.querySelector('form') || dlg).append(footer);
      }
      app = createApp(PublishDialog, {
        base,
        host: hostOf(base),
        project,
        user: account(base),
        githubRequired: isGithubRequired(base),
        existing,
        pngs,
        pngBlob: (p) => new Blob([asBytes(files[p])], { type: 'image/png' }),
        screenshot,
        limits: { title: MAX_TITLE, description: MAX_DESCRIPTION, devlog: MAX_DEVLOG },
        site,
        footer,
        form: dlg.querySelector('form'),
        finish,
      });
      app.mount(body);
    },
  });
  let value;
  try {
    value = await done;
  } finally {
    app?.unmount();
  }
  return value === null ? result : value;
}

// ---------------------------------------------------------------------------
// Remixing

/** The signed-in account's games on the site, newest first. */
async function myGames(base) {
  const token = accountToken(base);
  const { games } = await request(`${base}/api/account/games`, { headers: token ? { Authorization: `Bearer ${token}` } : {} });
  return games || [];
}

/** A game on the site and its files ({path: data}). */
async function downloadGame(base, gameId) {
  if (!/^[0-9a-zA-Z_-]{4,32}$/.test(String(gameId))) throw new Error("That isn't a valid game ID.");
  const token = accountToken(base);
  const { game } = await request(`${base}/api/games/${gameId}`, { headers: token ? { Authorization: `Bearer ${token}` } : {} });
  const src = game.gameUrl || game.sourceUrl || `${base}/api/games/${gameId}/game.love`;
  let res;
  try {
    res = await fetch(new URL(src, base));
  } catch {
    throw new Error(`Couldn't reach ${hostOf(base)} to download the game.`);
  }
  if (!res.ok) throw new Error(`The game couldn't be downloaded (error ${res.status}).`);
  const files = await unzipToProjectFiles(new Uint8Array(await res.arrayBuffer()));
  return { game, files };
}

export async function fetchRemix(platformUrl, gameId) {
  const { game, files } = await downloadGame(baseUrl(platformUrl), gameId);
  return { name: `${game.title} (remix)`.slice(0, 80), files, remixOf: game.id, title: game.title };
}

export async function fetchOwnGame(platformUrl, gameId) {
  const base = baseUrl(platformUrl);
  const { game, files } = await downloadGame(base, gameId);
  if (!game.yours) throw new Error('This game belongs to another account. Use Remix to make your own copy.');
  return { name: game.title.slice(0, 80), files, game };
}
