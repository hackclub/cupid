// Publishing to the Cupid YSWS site (platform/ in this repository), and
// remixing games from it.
//
//   publishDialog({ project, files, screenshot, platformUrl })
//     The Publish dialog. Games belong to accounts on the site, so it asks
//     you to sign in with Hack Club first (account.js). Then: a title, a
//     description and a thumbnail (a screenshot of the running game, a PNG
//     from the project, or none), and it uploads the project as a .love.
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
//
// Shipping (asking for review, to earn coins) happens on the site, on the
// game's page: the dialog links there when it's done.

import { h, icon, openDialog, confirmDialog, showMenu, toast, formatBytes } from './ui.js';
import { buildLove, unzipToProjectFiles } from './exporter.js';
import { account, accountToken, refreshAccount, signIn, signOut } from './account.js';
import { settings } from './settings.js';

const PUBLISHED_KEY = 'cupid-editor.published';
const REMIXES_KEY = 'cupid-editor.remixes';

// The site checks these too (platform/deploy/env.example).
const MAX_GAME_BYTES = 25 * 1024 * 1024;
const MAX_THUMBNAIL_BYTES = 1024 * 1024;
const MAX_TITLE = 60;
const MAX_DESCRIPTION = 1000;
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
// The dialog

/** A "Sign in with Hack Club" card; resolves with the user or null. */
function signInBody(base, onSignedIn) {
  const err = h('div', { class: 'field-error', role: 'alert' });
  const btn = h('button', { type: 'button', class: 'btn hc-btn' }, icon('heart', 16), 'Sign in with Hack Club');
  btn.addEventListener('click', async () => {
    err.textContent = '';
    try {
      const user = await signIn({ platformUrl: base });
      if (user) onSignedIn(user);
    } catch (e) {
      err.textContent = e.message;
    }
  });
  return h('div', { class: 'signin-card' },
    h('p', {}, `Your games are kept on ${hostOf(base)}, under your account. Sign in with your Hack Club account to publish your game, post devlogs and ship your game for coins.`),
    btn,
    h('p', { style: { fontSize: '12px' } }, 'Don\'t have an account yet? You can make one in the window that opens. It\'s free.'),
    err);
}

/**
 * The Publish dialog. project: {id, name}; files: {path: data};
 * screenshot(): Promise<Blob|null>.
 */
export async function publishDialog({ project, files, screenshot, platformUrl } = {}) {
  const base = baseUrl(platformUrl);
  let user = account(base);
  if (user) refreshAccount(base).then((u) => { if (!u && user) toast('You were signed out of the site. Sign in again to publish.', { type: 'error' }); });
  let existing = published(project.id, base);

  const body = h('div', {});
  let finish = null;
  let result = null;

  // Thumbnail: a screenshot of the running game, a PNG from the project, or none.
  const pngs = Object.keys(files).filter((p) => /\.png$/i.test(p) && isPng(asBytes(files[p]))).sort();
  let thumb = null; // {blob, url, label}
  const setThumb = (blob, label) => {
    if (thumb?.url) URL.revokeObjectURL(thumb.url);
    thumb = blob ? { blob, url: URL.createObjectURL(blob), label } : null;
    renderThumb();
  };
  const thumbBox = h('button', { type: 'button', class: 'publish-thumb', title: 'Choose a thumbnail' });
  const thumbNote = h('div', { class: 'setting-desc' });
  function renderThumb() {
    thumbBox.replaceChildren(thumb ? h('img', { src: thumb.url, alt: 'Thumbnail' }) : h('span', {}, 'No thumbnail', h('br'), 'Click to choose one'));
    thumbNote.textContent = thumb ? thumb.label : 'People play games that have a picture more often. You need a thumbnail to ship your game.';
    if (thumb) thumbBox.classList.add('c-pop');
    setTimeout(() => thumbBox.classList.remove('c-pop'), 400);
  }
  async function useScreenshot() {
    const blob = await screenshot?.();
    if (blob) setThumb(blob, 'This screenshot of your game was taken just now.');
    else toast('Run the game first, then take a screenshot of it.', { type: 'info' });
  }
  thumbBox.addEventListener('click', async () => {
    showMenu(thumbBox, [
      { label: 'Screenshot of the running game', icon: 'image', action: useScreenshot },
      ...(pngs.length ? [{ heading: 'From the project' }] : []),
      ...pngs.slice(0, 12).map((p) => ({ label: p, icon: 'image', action: () => setThumb(new Blob([asBytes(files[p])], { type: 'image/png' }), p) })),
      '-',
      { label: 'No thumbnail', icon: 'x', action: () => setThumb(null) },
    ]);
  });
  // Start with a screenshot when the game is running, else the first PNG called cover/thumbnail/icon.
  screenshot?.().then((blob) => {
    if (blob && !thumb) setThumb(blob, 'This screenshot of your game was taken just now.');
    else if (!thumb) {
      const guess = pngs.find((p) => /(cover|thumb|thumbnail|icon|screenshot|title)\.png$/i.test(p));
      if (guess) setThumb(new Blob([asBytes(files[guess])], { type: 'image/png' }), guess);
      else renderThumb();
    }
  });

  const titleInput = h('input', { class: 'input', maxlength: String(MAX_TITLE), value: existing?.title || project.name, 'aria-label': 'Title', spellcheck: 'true' });
  const descInput = h('textarea', { class: 'input', maxlength: String(MAX_DESCRIPTION), rows: '4', placeholder: 'What is your game? How do you play it? List the keys, the goal and anything else that a player needs to know.', 'aria-label': 'Description' });
  descInput.value = existing?.description || '';
  const err = h('div', { class: 'field-error', role: 'alert' });
  const progress = h('div', { class: 'setting-desc', 'aria-live': 'polite' });

  function renderSignIn() {
    body.replaceChildren(signInBody(base, (u) => { user = u; existing = published(project.id, base); renderForm(); }));
    setActions([{ label: 'Cancel', value: null, ghost: true }]);
  }

  function renderForm() {
    const switchBtn = h('button', { type: 'button', class: 'btn small ghost' }, 'Sign out');
    switchBtn.addEventListener('click', async () => { await signOut({ platformUrl: base }); user = null; renderSignIn(); });
    body.replaceChildren(...[
      h('div', { class: 'publish-who' },
        icon('heart', 14),
        h('span', {}, 'Publishing as ', h('strong', {}, user.displayName || user.username), ` @${user.username}`),
        h('span', { class: 'spacer' }),
        switchBtn),
      h('div', { class: 'publish-grid' },
        h('div', { style: { display: 'grid', gap: '12px' } },
          h('div', { class: 'field' }, h('label', {}, 'Title'), titleInput),
          h('div', { class: 'field' }, h('label', {}, 'Description'), descInput)),
        h('div', { class: 'field' }, h('label', {}, 'Thumbnail'), thumbBox, thumbNote)),
      existing ? h('p', { class: 'settings-note' }, 'Publishing again updates your game at ', h('a', { href: existing.url, target: '_blank', rel: 'noopener' }, existing.url.replace(/^https?:\/\//, '')), '. The link stays the same.') : null,
      progress,
      err].filter(Boolean));
    renderThumb();
    const actions = [];
    if (existing) actions.push({ label: 'Remove from the site', value: 'delete', ghost: true, left: true });
    actions.push({ label: 'Cancel', value: null, ghost: true }, { label: existing ? 'Update' : 'Publish', value: 'publish', primary: true, submit: true });
    setActions(actions);
    setTimeout(() => titleInput.focus(), 30);
  }

  function renderDone(game, updated) {
    const url = game.playUrl || `${base}/play/${game.id}`;
    const copy = h('button', { type: 'button', class: 'btn small' }, icon('copy', 14), 'Copy link');
    copy.addEventListener('click', async () => {
      try { await navigator.clipboard.writeText(url); copy.lastChild.textContent = 'Copied!'; copy.classList.add('c-pop'); } catch { /* ignore */ }
    });
    body.replaceChildren(h('div', { class: 'publish-done' },
      h('span', { class: 'big-heart' }, icon('heart', 40)),
      h('h3', { style: { margin: 0, font: '800 22px/1.1 var(--font-display)' } }, updated ? 'Updated!' : 'Published!'),
      h('div', { class: 'share-box', style: { width: '100%' } }, h('input', { class: 'input', readonly: true, value: url }), copy),
      h('ol', { class: 'publish-steps' },
        h('li', {}, h('span', { class: 'n' }, '1'), h('span', {}, 'Post a devlog on the game\'s page. Say what you made since last time, and add a screenshot.')),
        h('li', {}, h('span', { class: 'n' }, '2'), h('span', {}, 'When the game is playable and you have tracked enough time, press Ship on the game\'s page.')),
        h('li', {}, h('span', { class: 'n' }, '3'), h('span', {}, 'A reviewer plays your game. For each hour of coding that the reviewer approves, you get coins to spend in the shop.')))));
    setActions([{ label: 'Close', value: 'done', ghost: true }, { label: 'Open the game\'s page', value: 'open', primary: true, submit: true }]);
  }

  let footer = null;
  function setActions(actions) {
    if (!footer) return;
    footer.replaceChildren(...actions.map((a) => {
      const b = h('button', {
        type: a.submit ? 'submit' : 'button',
        class: `btn ${a.primary ? 'pink' : ''} ${a.ghost ? 'ghost' : ''} ${a.left ? 'left' : ''}`,
        value: a.value ?? '',
      }, a.label);
      if (!a.submit) b.addEventListener('click', () => onAction(a.value));
      return b;
    }));
  }

  let busy = false;
  async function doPublish() {
    if (busy) return;
    const title = titleInput.value.trim();
    err.textContent = '';
    if (!title) { err.textContent = 'Give your game a title.'; titleInput.focus(); return; }
    busy = true;
    footer.querySelectorAll('button').forEach((b) => { b.disabled = true; });
    try {
      progress.textContent = 'Packing the game…';
      const love = await buildLove(files);
      if (love.length > MAX_GAME_BYTES) throw new Error(`The packed game is ${formatBytes(love.length)}, but the limit is 25 MB. Remove files that the game doesn't use, or make its images and sounds smaller.`);
      if (thumb && thumb.blob.size > MAX_THUMBNAIL_BYTES) throw new Error('The thumbnail is bigger than 1 MB. Pick a smaller one.');
      const form = new FormData();
      form.append('meta', JSON.stringify({
        title,
        description: descInput.value.trim(),
        engineVersion: ENGINE_VERSION,
        remixOf: existing ? undefined : remixOf(project.id) || undefined,
        // The project name its Hackatime heartbeats use (hackatime.js).
        hackatimeProject: project.name,
      }));
      form.append('game', new Blob([love], { type: 'application/zip' }), 'game.love');
      if (thumb) form.append('thumbnail', thumb.blob, 'thumbnail.png');
      const onProgress = (f) => { progress.textContent = f < 1 ? `Uploading… ${Math.round(f * 100)}%` : 'Saving…'; };
      let res;
      if (existing) {
        try {
          res = await upload('PUT', `${base}/api/games/${existing.id}`, form, accountToken(base), onProgress);
        } catch (e) {
          if (e.status !== 404 && e.status !== 403) throw e;
          savePublished(project.id, null);
          existing = null;
          throw new Error(e.status === 404 ? "That game isn't on the site anymore. Press Publish to publish it as a new game." : 'That game belongs to another account. Press Publish to publish it as a new game.');
        }
      } else {
        res = await upload('POST', `${base}/api/games`, form, accountToken(base), onProgress);
      }
      const game = { ...(res.game || {}), id: res.id || res.game?.id };
      const url = game.playUrl || `${base}/play/${game.id}`;
      savePublished(project.id, {
        id: game.id, url, platformUrl: base, owner: user.username,
        title: game.title || title, description: descInput.value.trim(), version: game.version, updatedAt: Date.now(),
      });
      result = { id: game.id, url, version: game.version };
      progress.textContent = '';
      renderDone({ ...game, playUrl: url }, Boolean(existing));
    } catch (e) {
      progress.textContent = '';
      err.textContent = e.data?.code === 'sign-in' || e.status === 401 ? 'You were signed out of the site. Sign in again.' : e.message;
      if (e.status === 401) { user = null; renderSignIn(); }
    } finally {
      busy = false;
      footer?.querySelectorAll('button').forEach((b) => { b.disabled = false; });
    }
  }

  async function onAction(value) {
    if (value === null) finish(null);
    else if (value === 'done') finish(result);
    else if (value === 'open') { window.open(result?.url || existing?.url, '_blank', 'noopener'); finish(result); }
    else if (value === 'delete') {
      const ok = await confirmDialog({ title: 'Remove from the site?', message: `This deletes “${existing.title}” from ${hostOf(base)}, along with its page, devlogs and plays. Your project in this editor won't be deleted.`, okLabel: 'Remove', danger: true });
      if (!ok) return;
      try {
        const token = accountToken(base);
        await request(`${base}/api/games/${existing.id}`, { method: 'DELETE', headers: token ? { Authorization: `Bearer ${token}` } : {} });
        savePublished(project.id, null);
        toast('Your game was removed from the site.', { type: 'success' });
        finish({ deleted: existing.id });
      } catch (e) {
        err.textContent = e.message;
      }
    } else if (value === 'publish') doPublish();
  }

  const done = openDialog({
    title: existing ? 'Update your game' : 'Publish your game',
    body,
    className: 'publish-dialog',
    wide: true,
    actions: [],
    onOpen: (dlg, fin) => {
      finish = fin;
      footer = dlg.querySelector('.dialog-footer');
      if (!footer) {
        footer = h('div', { class: 'dialog-footer' });
        (dlg.querySelector('form') || dlg).append(footer);
      }
      const form = dlg.querySelector('form');
      form?.addEventListener('submit', (e) => {
        e.preventDefault();
        if (result) onAction('open');
        else doPublish();
      });
      if (user) renderForm();
      else renderSignIn();
    },
  });
  const value = await done;
  if (thumb?.url) URL.revokeObjectURL(thumb.url);
  return value === null ? result : value;
}

// ---------------------------------------------------------------------------
// Remixing

export async function fetchRemix(platformUrl, gameId) {
  const base = baseUrl(platformUrl);
  if (!/^[0-9a-zA-Z_-]{4,32}$/.test(String(gameId))) throw new Error("That isn't a valid game ID.");
  const { game } = await request(`${base}/api/games/${gameId}`);
  const src = game.gameUrl || game.sourceUrl || `${base}/api/games/${gameId}/game.love`;
  let res;
  try {
    res = await fetch(new URL(src, base));
  } catch {
    throw new Error(`Couldn't reach ${hostOf(base)} to download the game.`);
  }
  if (!res.ok) throw new Error(`The game couldn't be downloaded (error ${res.status}).`);
  const files = await unzipToProjectFiles(new Uint8Array(await res.arrayBuffer()));
  return { name: `${game.title} (remix)`.slice(0, 80), files, remixOf: game.id, title: game.title };
}
