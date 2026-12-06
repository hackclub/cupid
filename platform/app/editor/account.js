// The editor's account on the Cupid YSWS site (platform/), for
// publishing, coins and Hackatime.
//
// When the site serves the editor itself (/editor/ on the site's origin, as
// on cupid.hackclub.com), the editor is part of the site: it uses the site's
// own sign-in (its session cookie), so signing in on either signs in both,
// and signing out of either signs out both. Signing in opens the site's
// sign-in page in a small window and waits until the site says who's signed
// in. Other tabs hear about it on the "cupid-account" BroadcastChannel.
//
// An editor on another origin (an older copy on its own host, or one running
// locally) can't use the site's cookie: it gets an editor token instead, as
// described at the end of this comment.
//
//   account(platformUrl?)       the signed-in user {username, displayName, ...} or null
//   signIn({platformUrl}?)      opens the site's sign-in popup; resolves with the user, or null.
//                               Call it from a click (or key press): browsers only allow
//                               popups then.
//   signOut({platformUrl}?)     signs the editor out (and revokes its token on the site)
//   onChange(fn)                fn(user, platformUrl) after any change, in this tab or
//                               another; returns an unsubscribe function
//   accountEvents               the EventTarget behind onChange ('change' events,
//                               event.detail = {user, platformUrl})
//   refreshAccount(platformUrl?) asks the site who's signed in (a changed display
//                               name, or a token revoked in the site's settings)
//   accountToken(platformUrl?)  the bearer token for the site's API (publish.js)
//   clearAccount(platformUrl?)  forgets the account (the site said the token is gone)
//   accountRequest(path, {method, body, platformUrl}?)
//                               calls the site's API as the signed-in editor; resolves
//                               with the JSON, or throws an Error with .status and .data
//                               (a 401 forgets the account)
//
// platformUrl defaults to the editor's "platformUrl" setting. Accounts are
// kept per site in localStorage under "cupid-editor.account" (with no token
// when the editor shares the site's session).
//
// How an editor on another origin signs in (platform/src/account.js has the
// site's side):
//   1. The editor makes a random verifier and state, and opens
//      <site>/editor-auth?origin=<this origin>&state=…&challenge=<SHA-256 of the verifier>.
//   2. There, the person signs in to the site if needed, sees which editor
//      is asking and allows it. The site makes a one-time code bound to the
//      account, this origin and the challenge.
//   3. The popup posts {state, code} to this window, addressed to this
//      origin only. If the popup lost track of this window, it shows the
//      code instead, to paste into the waiting dialog here.
//   4. The editor swaps the code and the verifier for a token (POST
//      /api/auth/editor/token). Without the verifier, a code is useless.

import { h, openDialog } from './ui.js';
import { settings } from './settings.js';

const KEY = 'cupid-editor.account';
const MESSAGE = 'cupid-sign-in';
const CHANNEL = 'cupid-account';
const SIGN_IN_POLL = 1500;
const SIGN_IN_FOR = 15 * 60_000;

export const accountEvents = new EventTarget();

const baseUrl = (url) => String(url || settings.get('platformUrl') || '').replace(/\/+$/, '');
const hostOf = (base) => {
  try {
    return new URL(base).host;
  } catch {
    return base;
  }
};

function readAll() {
  try {
    const v = JSON.parse(localStorage.getItem(KEY));
    return v && typeof v === 'object' ? v : {};
  } catch {
    return {};
  }
}

function writeAll(all) {
  try {
    localStorage.setItem(KEY, JSON.stringify(all));
  } catch (e) {
    console.warn("Couldn't save the account:", e);
  }
}

function emit(platformUrl) {
  const base = baseUrl(platformUrl);
  accountEvents.dispatchEvent(new CustomEvent('change', { detail: { user: account(base), platformUrl: base } }));
}

function save(base, entry) {
  const all = readAll();
  const before = JSON.stringify(all[base] ?? null);
  if (entry) all[base] = entry;
  else delete all[base];
  writeAll(all);
  if (JSON.stringify(entry ?? null) !== before) emit(base);
}

/** The signed-in user on the site ({username, displayName, hasPassword, hackclub, hackatime, github, createdAt}), or null. */
export function account(platformUrl) {
  return readAll()[baseUrl(platformUrl)]?.user || null;
}

const githubReqByBase = new Map();
/** Whether the site requires GitHub to publish and ship (from /api/account). */
export function isGithubRequired(platformUrl) {
  const base = baseUrl(platformUrl);
  if (githubReqByBase.has(base)) return githubReqByBase.get(base);
  return Boolean(readAll()[base]?.githubRequired);
}

export function accountToken(platformUrl) {
  return readAll()[baseUrl(platformUrl)]?.token || null;
}

/** Whether this editor is served by the site itself, and so shares its sign-in (see the top). */
export function sharesSession(platformUrl) {
  try {
    return new URL(baseUrl(platformUrl)).origin === location.origin;
  } catch {
    return false;
  }
}

// The site's pages and other editor tabs say when who's signed in changes.
const channel = typeof BroadcastChannel === 'function' ? new BroadcastChannel(CHANNEL) : null;
const announce = () => { try { channel?.postMessage({ changed: Date.now() }); } catch { /* closed */ } };
channel?.addEventListener('message', () => { if (sharesSession()) refreshAccount(); });

/** Forgets the account without asking the site (it already said the token doesn't work). */
export function clearAccount(platformUrl) {
  save(baseUrl(platformUrl), null);
}

/** fn(user, platformUrl) after every change. Returns an unsubscribe function. */
export function onChange(fn) {
  const listener = (e) => fn(e.detail.user, e.detail.platformUrl);
  accountEvents.addEventListener('change', listener);
  return () => accountEvents.removeEventListener('change', listener);
}

// Other tabs, and switching sites in Settings.
addEventListener('storage', (e) => { if (e.key === KEY) emit(); });

// An editor that shares the site's session drops a token it signed in with
// before (when it still worked like an editor on another origin): from now
// on the site's own sign-in is the one that counts.
if (sharesSession()) {
  const entry = readAll()[baseUrl()];
  if (entry?.token) {
    fetch(`${baseUrl()}/api/auth/editor/token`, { method: 'DELETE', headers: { Authorization: `Bearer ${entry.token}` } }).catch(() => {});
    save(baseUrl(), entry.user ? { user: entry.user, shared: true } : null);
  }
}
settings.onChange((key) => { if (key === 'platformUrl') emit(); });

async function api(base, path, { method = 'GET', body, token } = {}) {
  const headers = {};
  if (token) headers.Authorization = `Bearer ${token}`;
  if (body) headers['Content-Type'] = 'application/json';
  let res;
  try {
    res = await fetch(`${base}${path}`, { method, headers, body: body ? JSON.stringify(body) : undefined });
  } catch {
    throw new Error(`Couldn't reach ${hostOf(base)}. Check your internet connection, and check that the site is running.`);
  }
  let data = null;
  try {
    data = await res.json();
  } catch { /* not JSON */ }
  if (!res.ok) throw Object.assign(new Error(data?.error || `The site sent back an error (${res.status}).`), { status: res.status, data });
  return data;
}

/** Asks the site who's signed in, and updates (or clears) the account. Offline, it keeps what it has. */
export async function refreshAccount(platformUrl) {
  const base = baseUrl(platformUrl);
  const shared = sharesSession(base);
  const entry = readAll()[base];
  if (!entry && !shared) return null;
  try {
    // Sharing the site's session, the cookie goes along by itself.
    const data = await api(base, '/api/account', { token: shared ? null : entry.token });
    if (typeof data.githubRequired === 'boolean') githubReqByBase.set(base, data.githubRequired);
    const { user } = data;
    if (!user) throw Object.assign(new Error('Signed out.'), { status: 401 });
    const githubRequired = typeof data.githubRequired === 'boolean' ? data.githubRequired : Boolean(entry?.githubRequired);
    save(base, shared ? { user, shared: true, githubRequired } : { ...entry, user, githubRequired });
    return user;
  } catch (e) {
    if (e.status === 401) {
      save(base, null);
      return null;
    }
    return entry?.user ?? null;
  }
}

/**
 * Calls the site's API with the editor's token, e.g.
 * accountRequest('/api/account/games'). Throws an Error with
 * .status and .data (the site's {error, code}); 401 when not signed in (or
 * signed out by the site, which forgets the account here too).
 */
export async function accountRequest(path, { method = 'GET', body, platformUrl } = {}) {
  const base = baseUrl(platformUrl);
  const shared = sharesSession(base);
  const token = accountToken(base);
  if (!token && !(shared && account(base))) throw Object.assign(new Error(`Sign in to ${hostOf(base)} first.`), { status: 401, data: { code: 'sign-in' } });
  try {
    return await api(base, path, { method, body, token: shared ? null : token });
  } catch (e) {
    if (e.status === 401 && (shared || accountToken(base) === token)) save(base, null);
    throw e;
  }
}

/**
 * Calls the site's API with the editor's token when signed in, and without
 * one otherwise (heartbeats from a guest). Throws as accountRequest does.
 */
export async function siteRequest(path, { method = 'GET', body, platformUrl } = {}) {
  const base = baseUrl(platformUrl);
  const token = accountToken(base);
  try {
    return await api(base, path, { method, body, token });
  } catch (e) {
    if (e.status === 401 && token && accountToken(base) === token) save(base, null);
    throw e;
  }
}

export async function signOut({ platformUrl } = {}) {
  const base = baseUrl(platformUrl);
  const token = accountToken(base);
  if (sharesSession(base)) {
    // One sign-in for the site and the editor: this signs the site out too,
    // before anything here hears of it (and asks the site who's signed in).
    await api(base, '/api/auth/signout', { method: 'POST' }).catch(() => {});
    save(base, null);
    announce();
    return;
  }
  save(base, null);
  if (token) await api(base, '/api/auth/editor/token', { method: 'DELETE', token }).catch(() => {});
}

// ---------------------------------------------------------------------------
// Signing in

const b64url = (bytes) => btoa(String.fromCharCode(...new Uint8Array(bytes))).replace(/\+/g, '-').replace(/\//g, '_').replace(/=+$/, '');
const randomString = (n) => b64url(crypto.getRandomValues(new Uint8Array(n)));

function openPopup(url) {
  const w = 480;
  const hgt = 700;
  const left = Math.max(0, Math.round((screenX || 0) + ((outerWidth || w) - w) / 2));
  const top = Math.max(0, Math.round((screenY || 0) + ((outerHeight || hgt) - hgt) / 3));
  return window.open(url, 'cupid-sign-in', `popup=yes,width=${w},height=${hgt},left=${left},top=${top}`);
}

let pendingSignIn = null;

/**
 * Opens the site's sign-in popup and a dialog that waits for it. Resolves
 * with the user, or null if cancelled. Call it from a click: the popup is
 * opened before anything else happens.
 */
export function signIn({ platformUrl } = {}) {
  if (pendingSignIn) {
    pendingSignIn.popup?.focus();
    return pendingSignIn.promise;
  }
  const base = baseUrl(platformUrl);
  if (sharesSession(base)) return signInOnSite(base);
  const host = hostOf(base);
  let siteOrigin;
  try {
    siteOrigin = new URL(base).origin;
  } catch {
    return Promise.reject(new Error(`"${base}" isn't a valid web address. Check the editor's CUPID_CONFIG (app/pages/editor/index.vue).`));
  }
  const state = randomString(18);
  const verifier = randomString(32);
  // Opened right away, while the click still counts; its address comes once the challenge is ready.
  let popup = openPopup('about:blank');
  let authUrl = null;
  const urlReady = crypto.subtle.digest('SHA-256', new TextEncoder().encode(verifier)).then((digest) => {
    const p = new URLSearchParams({ origin: location.origin, state, challenge: b64url(digest) });
    authUrl = `${base}/editor-auth?${p}`;
    if (popup && !popup.closed) popup.location.href = authUrl;
    return authUrl;
  });

  const pending = { popup };
  pendingSignIn = pending;
  pending.promise = new Promise((resolve) => {
    let finishDialog = null;
    let done = false;
    let timer = 0;

    const status = h('div', { class: 'field-error', role: 'alert' });
    const message = h('p', { class: 'dialog-message', style: { margin: '0 0 12px' } });
    const setMessage = () => {
      message.textContent = popup
        ? `Finish signing in to ${host} in the window that opened. You can also make an account there. It takes a minute, and you don't need an email address.`
        : `Your browser blocked the sign-in window. Press the button below to open it and sign in to ${host}.`;
    };
    setMessage();
    const reopen = h('button', { type: 'button', class: 'btn' }, 'Open the sign-in window');
    reopen.addEventListener('click', async () => {
      popup = openPopup(authUrl || 'about:blank');
      pending.popup = popup;
      if (!authUrl) await urlReady;
      setMessage();
    });
    const codeInput = h('input', {
      type: 'text', class: 'input', autocomplete: 'off', spellcheck: 'false', placeholder: 'Code', 'aria-label': 'Sign-in code',
      style: { flex: '1', fontFamily: 'var(--font-mono)' },
    });
    const useCode = h('button', { type: 'button', class: 'btn' }, 'Use code');

    const finish = (user) => {
      if (done) return;
      done = true;
      clearInterval(timer);
      removeEventListener('message', onMessage);
      if (pendingSignIn === pending) pendingSignIn = null;
      try { if (popup && !popup.closed) popup.close(); } catch { /* cross-origin */ }
      resolve(user);
      finishDialog?.(user ? 'signed-in' : null);
    };

    async function exchange(code) {
      status.textContent = '';
      useCode.disabled = true;
      try {
        const old = accountToken(base);
        const res = await api(base, '/api/auth/editor/token', { method: 'POST', body: { code, verifier } });
        if (typeof res.githubRequired === 'boolean') githubReqByBase.set(base, res.githubRequired);
        save(base, { token: res.token, user: res.user, githubRequired: Boolean(res.githubRequired), signedInAt: Date.now() });
        // Switching accounts: the previous token is no longer needed.
        if (old && old !== res.token) api(base, '/api/auth/editor/token', { method: 'DELETE', token: old }).catch(() => {});
        finish(res.user);
      } catch (e) {
        status.textContent = e.data?.code === 'bad-code'
          ? "That code didn't work. It may have expired. Open the sign-in window and try again."
          : e.message;
        useCode.disabled = false;
      }
    }

    function onMessage(e) {
      if (e.origin !== siteOrigin || e.data?.type !== MESSAGE || e.data.state !== state) return;
      if (e.data.error) finish(null);
      else if (typeof e.data.code === 'string') exchange(e.data.code);
    }
    addEventListener('message', onMessage);

    useCode.addEventListener('click', () => {
      const code = codeInput.value.trim();
      if (code) exchange(code);
    });
    codeInput.addEventListener('keydown', (e) => {
      if (e.key === 'Enter') {
        e.preventDefault();
        useCode.click();
      }
    });

    // A closed popup might only look closed (some sign-in pages cut it off
    // from this window), so it doesn't cancel; the dialog says what to do.
    timer = setInterval(() => {
      if (popup && popup.closed && !done) {
        popup = null;
        message.textContent = `The sign-in window closed. If the window showed you a code, paste the code below. If it didn't, open the window again.`;
      }
    }, 600);

    openDialog({
      title: `Sign in to ${host}`,
      body: h('div', {},
        message,
        h('div', { style: { display: 'flex', gap: '8px', marginBottom: '14px' } }, reopen),
        h('div', { class: 'field', style: { marginBottom: '4px' } },
          h('label', {}, 'Did you get a code instead?'),
          h('div', { style: { display: 'flex', gap: '8px' } }, codeInput, useCode)),
        status),
      actions: [{ label: 'Cancel', value: null, ghost: true }],
      onOpen: (dlg, fin) => { finishDialog = fin; },
    }).then(() => finish(null));
    urlReady.catch((e) => { status.textContent = e.message; });
  });
  return pending.promise;
}

/**
 * Signing in when the editor shares the site's session: the site's own
 * sign-in page in a small window, and a dialog that waits until the site
 * says who's signed in (asking every 1.5 seconds, or at once when a page of
 * the site says so). Resolves with the user, or null if cancelled.
 */
function signInOnSite(base) {
  const host = hostOf(base);
  const url = `${base}/signin?next=${encodeURIComponent('/signed-in')}`;
  let popup = openPopup(url);
  const pending = { popup };
  pendingSignIn = pending;
  pending.promise = new Promise((resolve) => {
    let finishDialog = null;
    let done = false;
    let timer = 0;
    const until = Date.now() + SIGN_IN_FOR;

    const message = h('p', { class: 'dialog-message', style: { margin: '0 0 12px' } });
    const setMessage = () => {
      message.textContent = popup
        ? `Finish signing in to ${host} in the window that opened. You can also make an account there. This signs you in on the site and here at once.`
        : `Your browser blocked the sign-in window. Press the button below to open it and sign in to ${host}.`;
    };
    setMessage();
    const reopen = h('button', { type: 'button', class: 'btn' }, 'Open the sign-in window');
    reopen.addEventListener('click', () => {
      popup = openPopup(url);
      pending.popup = popup;
      setMessage();
    });

    const finish = (user) => {
      if (done) return;
      done = true;
      clearInterval(timer);
      channel?.removeEventListener('message', check);
      if (pendingSignIn === pending) pendingSignIn = null;
      try { if (popup && !popup.closed) popup.close(); } catch { /* cut off by the sign-in pages */ }
      if (user) announce();
      resolve(user);
      finishDialog?.(user ? 'signed-in' : null);
    };

    let asking = false;
    async function check() {
      if (done || asking) return;
      if (Date.now() > until) return finish(null);
      asking = true;
      try {
        const user = await refreshAccount(base);
        if (user) finish(user);
      } finally {
        asking = false;
      }
    }
    channel?.addEventListener('message', check);
    timer = setInterval(check, SIGN_IN_POLL);

    openDialog({
      title: `Sign in to ${host}`,
      body: h('div', {}, message, h('div', { style: { display: 'flex', gap: '8px' } }, reopen)),
      actions: [{ label: 'Cancel', value: null, ghost: true }],
      onOpen: (dlg, fin) => { finishDialog = fin; },
    }).then(() => finish(null));
  });
  return pending.promise;
}

/**
 * Starts the "Connect GitHub" popup flow without opening a nested dialog
 * (used inside PublishGitHub.vue). Returns { promise, popup, reopen, cancel }.
 */
export function startGithubConnect({ platformUrl } = {}) {
  const base = baseUrl(platformUrl);
  const url = `${base}/auth/github?next=${encodeURIComponent('/github-connected')}`;
  let popup = openPopup(url);
  let done = false;
  let asking = false;
  let timer = 0;
  const until = Date.now() + SIGN_IN_FOR;
  let resolvePromise;

  const cleanup = () => {
    clearInterval(timer);
    channel?.removeEventListener('message', check);
    try { if (popup && !popup.closed) popup.close(); } catch { /* cross-origin */ }
  };

  const finish = (user) => {
    if (done) return;
    done = true;
    cleanup();
    if (user) announce();
    resolvePromise(user);
  };

  async function check() {
    if (done || asking) return;
    if (Date.now() > until) return finish(null);
    asking = true;
    try {
      const user = await refreshAccount(base);
      if (user?.github) finish(user);
    } finally {
      asking = false;
    }
  }

  const promise = new Promise((resolve) => { resolvePromise = resolve; });
  channel?.addEventListener('message', check);
  timer = setInterval(check, SIGN_IN_POLL);

  return {
    promise,
    get popup() { return popup; },
    reopen() {
      popup = openPopup(url);
      return popup;
    },
    cancel() {
      finish(null);
    },
  };
}

let pendingGithub = null;

/**
 * Opens "Connect GitHub" in a popup with a waiting dialog (from the editor top
 * bar or account menu). Resolves with the updated user, or null if cancelled.
 */
export function connectGithub({ platformUrl } = {}) {
  if (pendingGithub) {
    pendingGithub.flow.popup?.focus();
    return pendingGithub.promise;
  }
  const flow = startGithubConnect({ platformUrl });
  const pending = { flow };
  pendingGithub = pending;
  pending.promise = new Promise((resolve) => {
    let finishDialog = null;
    let settled = false;
    const message = h('p', { class: 'dialog-message', style: { margin: '0 0 12px' } });
    const setMessage = () => {
      message.textContent = flow.popup
        ? 'Finish connecting GitHub in the window that opened. Cupid will create repositories for your games automatically.'
        : 'Your browser blocked the GitHub window. Press the button below to open it and connect GitHub.';
    };
    setMessage();
    const reopen = h('button', { type: 'button', class: 'btn pink' }, 'Open the GitHub window');
    reopen.addEventListener('click', () => {
      flow.reopen();
      setMessage();
    });
    const done = (user) => {
      if (settled) return;
      settled = true;
      if (pendingGithub === pending) pendingGithub = null;
      flow.cancel();
      resolve(user);
      finishDialog?.(user ? 'connected' : null);
    };
    flow.promise.then((user) => done(user));
    openDialog({
      title: 'Connect GitHub',
      body: h('div', {}, message, h('div', { style: { display: 'flex', gap: '8px' } }, reopen)),
      actions: [{ label: 'Cancel', value: null, ghost: true }],
      onOpen: (dlg, fin) => { finishDialog = fin; },
    }).then(() => done(null));
  });
  return pending.promise;
}
