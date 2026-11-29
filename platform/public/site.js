// Shared by every page: helpers, the header (account, coins, staff
// links), the footer's theme and contrast switches, toasts, dialogs and
// the little heart bursts.

export const $ = (sel, root = document) => root.querySelector(sel);
export const $$ = (sel, root = document) => [...root.querySelectorAll(sel)];

/** h('a', {class: 'x', href}, child, 'text') */
export function h(tag, attrs = {}, ...children) {
  const el = document.createElement(tag);
  for (const [k, v] of Object.entries(attrs || {})) {
    if (v == null || v === false) continue;
    if (k === 'class') el.className = v;
    else if (k === 'style' && typeof v === 'object') Object.assign(el.style, v);
    else if (k.startsWith('on') && typeof v === 'function') el.addEventListener(k.slice(2), v);
    else el.setAttribute(k, v === true ? '' : v);
  }
  for (const c of children.flat()) {
    if (c == null || c === false) continue;
    el.append(c instanceof Node ? c : document.createTextNode(String(c)));
  }
  return el;
}

const ICONS = {
  play: '<polygon points="7 4 19 12 7 20 7 4" fill="currentColor" stroke="none"/>',
  search: '<circle cx="11" cy="11" r="7"/><path d="m20 20-3.5-3.5"/>',
  remix: '<path d="M16 3h5v5"/><path d="M4 20 21 3"/><path d="M21 16v5h-5"/><path d="M15 15l6 6"/><path d="M4 4l5 5"/>',
  flag: '<path d="M4 22V4"/><path d="M4 4h13l-2 4 2 4H4"/>',
  expand: '<path d="M8 3H5a2 2 0 0 0-2 2v3"/><path d="M21 8V5a2 2 0 0 0-2-2h-3"/><path d="M3 16v3a2 2 0 0 0 2 2h3"/><path d="M16 21h3a2 2 0 0 0 2-2v-3"/>',
  code: '<path d="m16 18 6-6-6-6"/><path d="m8 6-6 6 6 6"/>',
  download: '<path d="M12 3v12"/><path d="m7 10 5 5 5-5"/><path d="M5 21h14"/>',
  ship: '<path d="M3 17h18l-2 4H5z"/><path d="M12 3v11"/><path d="M12 4l7 8h-7"/>',
  clock: '<circle cx="12" cy="12" r="9"/><path d="M12 7v5l3 2"/>',
  check: '<path d="M20 6 9 17l-5-5"/>',
  x: '<path d="M18 6 6 18"/><path d="m6 6 12 12"/>',
  copy: '<rect x="9" y="9" width="12" height="12"/><path d="M5 15V3h12"/>',
  edit: '<path d="M4 20h4L20 8l-4-4L4 16z"/>',
  image: '<rect x="3" y="4" width="18" height="16"/><circle cx="9" cy="10" r="2"/><path d="m21 17-5-5-9 8"/>',
  user: '<circle cx="12" cy="8" r="4"/><path d="M4 21a8 8 0 0 1 16 0"/>',
  arrow: '<path d="M5 12h14"/><path d="m13 6 6 6-6 6"/>',
  heart: '<path d="M20.8 4.6a5.5 5.5 0 0 0-7.8 0L12 5.7l-1-1.1a5.5 5.5 0 0 0-7.8 7.8l1 1.1L12 21l7.8-7.6 1-1.1a5.5 5.5 0 0 0 0-7.8z"/>',
};

export function icon(name, size = 16) {
  const span = document.createElement('span');
  span.className = 'icon';
  span.setAttribute('aria-hidden', 'true');
  span.innerHTML = `<svg xmlns="http://www.w3.org/2000/svg" width="${size}" height="${size}" viewBox="0 0 24 24" fill="none" stroke="currentColor" stroke-width="2.4" stroke-linecap="square" stroke-linejoin="miter">${ICONS[name] || ''}</svg>`;
  return span;
}

/** The editor's URL, which the server writes into <meta name="cupid-editor-url">. */
export function editorUrl() {
  return document.querySelector('meta[name="cupid-editor-url"]')?.content || 'http://localhost:8765/';
}

/** Where the player runs: '' for this site (then it's sandboxed with no origin), else PLAYER_URL's origin. */
export function playerOrigin() {
  return document.querySelector('meta[name="cupid-player-origin"]')?.content || '';
}

export function formatCount(n) {
  if (n < 1000) return String(n);
  if (n < 1e6) return `${(n / 1000).toFixed(n < 10000 ? 1 : 0).replace(/\.0$/, '')}k`;
  return `${(n / 1e6).toFixed(1).replace(/\.0$/, '')}M`;
}

export const plays = (n) => `${formatCount(n)} play${n === 1 ? '' : 's'}`;
export const likes = (n) => `${formatCount(n)} like${n === 1 ? '' : 's'}`;

/** The coin that goes before an amount of coins. */
export const coin = () => h('span', { class: 'coin', 'aria-hidden': 'true' });

/** What the gallery's pages say while it's closed ({opensAt} from /api/config or a list). */
export function galleryText(gallery) {
  const n = gallery?.opensAt ?? 2;
  return `The gallery opens once ${n} game${n === 1 ? ' has' : 's have'} shipped.`;
}

/** An amount of coins: the coin, the number, and the word for screen readers. */
export const coins = (n) => [coin(), ` ${formatCount(n)}`, h('span', { class: 'sr-only' }, ` coin${n === 1 ? '' : 's'}`)];

export function hoursText(h) {
  if (h == null) return '–';
  if (h < 1) return `${Math.round(h * 60)} min`;
  return `${Math.round(h * 10) / 10} h`;
}

export const secondsToHours = (s) => Math.round(((s || 0) / 3600) * 10) / 10;

export function formatBytes(n) {
  if (n < 1024) return `${n} B`;
  if (n < 1024 * 1024) return `${Math.round(n / 1024)} KB`;
  return `${(n / 1024 / 1024).toFixed(1)} MB`;
}

export function timeAgo(t) {
  const s = Math.round((Date.now() - t) / 1000);
  if (s < 60) return 'just now';
  const m = Math.round(s / 60);
  if (m < 60) return `${m} min ago`;
  const hr = Math.round(m / 60);
  if (hr < 24) return `${hr} h ago`;
  const d = Math.round(hr / 24);
  if (d < 30) return `${d} day${d === 1 ? '' : 's'} ago`;
  return new Date(t).toLocaleDateString(undefined, { year: 'numeric', month: 'short', day: 'numeric' });
}

export function shadeOf(text) {
  let hash = 0;
  for (const c of String(text)) hash = (hash * 31 + c.charCodeAt(0)) >>> 0;
  return hash % 6;
}

/** Someone's avatar: their picture when they uploaded one, otherwise their first letter on a color. */
export function avatar(user, big = false) {
  if (user?.avatar) return h('img', { class: `avatar${big ? ' big' : ''}`, src: user.avatar, alt: '', loading: 'lazy', decoding: 'async' });
  const name = user?.displayName || user?.username || '?';
  const letter = [...(name.match(/[\p{L}\p{N}]/u)?.[0] || '?')][0];
  return h('span', { class: `avatar shade-${shadeOf(user?.username || name)}${big ? ' big' : ''}`, 'aria-hidden': 'true' }, letter);
}

/** A game's thumbnail, or a color block with its first letter. */
export function thumbnail(game) {
  if (game.thumbnail) {
    return h('div', { class: 'thumb' }, h('img', { src: game.thumbnail, alt: '', loading: 'lazy', decoding: 'async' }));
  }
  const letter = [...(game.title.match(/[\p{L}\p{N}]/u)?.[0] || '?')][0].toUpperCase();
  return h('div', { class: `thumb placeholder shade-${shadeOf(game.id)}` }, h('span', {}, letter));
}

export function chip(text, color = '', extra = {}) {
  return h('span', { class: `c-chip ${color}`, ...extra }, text);
}

export const STATUS_CHIP = {
  pending: ['Waiting for review', 'yellow'],
  approved: ['Approved', 'green'],
  rejected: ['Needs changes', 'bad'],
  fulfilled: ['Sent', 'green'],
};

export function statusChip(status) {
  const [text, color] = STATUS_CHIP[status] || [status, ''];
  return chip(text, color, { 'data-status': status });
}

/** A game's card in a grid. */
export function card(game, { showOwner = true } = {}) {
  const meta = [h('span', {}, plays(game.plays))];
  if (game.likes > 0) meta.push(h('span', { 'aria-hidden': 'true' }, '·'), h('span', { class: 'like-count' }, likes(game.likes)));
  if (game.hackatime?.seconds) meta.push(h('span', { 'aria-hidden': 'true' }, '·'), h('span', {}, hoursText(game.hackatime.seconds / 3600)));
  if (showOwner && game.owner) meta.unshift(h('span', {}, game.owner.displayName), h('span', { 'aria-hidden': 'true' }, '·'));
  const thumb = thumbnail(game);
  if (game.approvedHours > 0) thumb.append(h('span', { class: 'card-badge c-chip green' }, 'Shipped'));
  return h('a', { class: 'card c-card', href: `/play/${game.id}` },
    thumb,
    h('div', { class: 'card-body' },
      h('h3', { class: 'card-title', title: game.title }, game.title),
      h('p', { class: 'card-meta' }, meta)));
}

export function skeletons(n) {
  return Array.from({ length: n }, () => h('div', { class: 'card c-card skeleton', 'aria-hidden': 'true' },
    h('div', { class: 'thumb' }),
    h('div', { class: 'card-body' }, h('div', { class: 'line wide' }), h('div', { class: 'line' }))));
}

// ---------------------------------------------------------------------------
// Talking to the site

export async function api(path, options = {}) {
  const res = await fetch(path, options);
  let data = null;
  try {
    data = await res.json();
  } catch { /* not JSON */ }
  if (!res.ok) {
    const err = new Error(data?.error || `The request failed (error ${res.status}).`);
    err.status = res.status;
    err.data = data;
    throw err;
  }
  return data;
}

/** JSON requests from the site's pages. */
export function send(path, body, method = 'POST') {
  return api(path, {
    method,
    headers: body === undefined ? {} : { 'Content-Type': 'application/json' },
    body: body === undefined ? undefined : JSON.stringify(body),
  });
}

let accountPromise = null;
/** /api/account: {user, eligible} (user is null when signed out). */
export function accountDetails(fresh = false) {
  if (fresh) accountPromise = null;
  accountPromise ??= api('/api/account').catch(() => ({ user: null }));
  return accountPromise;
}
export const account = (fresh) => accountDetails(fresh).then((d) => d.user);

let configPromise = null;
export function siteConfig() {
  configPromise ??= api('/api/config');
  return configPromise;
}

/** A local path from ?next= to go back to (never another site). */
export function nextPath(fallback = '/') {
  const next = new URLSearchParams(location.search).get('next') || '';
  return /^\/(?![/\\])\S*$/.test(next) ? next : fallback;
}

export const signInUrl = () => `/signin?next=${encodeURIComponent(location.pathname + location.search)}`;

/** Shows an API error next to its field ([data-error-for="field"]), or in the form's general one, and wiggles it. */
export function showError(form, err) {
  clearErrors(form);
  const field = err?.data?.field;
  const target = (field && form.querySelector(`[data-error-for="${field}"]`)) || form.querySelector('[data-error-for="form"]');
  if (target) target.textContent = err?.message || String(err);
  else toast(err?.message || String(err), 'bad');
  const input = field && form.querySelector(`[name="${field}"]`);
  const shake = input || target || form;
  shake.classList.remove('c-nope');
  void shake.offsetWidth;
  shake.classList.add('c-nope');
  if (input) input.focus();
}

export function clearErrors(form) {
  for (const el of form.querySelectorAll('[data-error-for]')) el.textContent = '';
}

/** Runs fn with the button showing it's busy. */
export async function busy(button, fn) {
  const was = button.disabled;
  button.disabled = true;
  button.classList.add('busy');
  const spin = h('span', { class: 'spinner', 'aria-hidden': 'true' });
  button.prepend(spin);
  try {
    return await fn();
  } finally {
    spin.remove();
    button.classList.remove('busy');
    button.disabled = was;
  }
}

// ---------------------------------------------------------------------------
// Feedback: toasts, a copy button, dialogs, heart bursts

export function toast(message, kind = '') {
  let host = $('#toasts');
  if (!host) {
    host = h('div', { id: 'toasts', 'aria-live': 'polite' });
    document.body.append(host);
  }
  const el = h('div', { class: `toast ${kind}`, role: 'status' }, message);
  host.append(el);
  setTimeout(() => {
    el.classList.add('out');
    el.addEventListener('animationend', () => el.remove(), { once: true });
    setTimeout(() => el.remove(), 400);
  }, 3400);
}

export function copyButton(text, label = 'Copy') {
  const b = h('button', { type: 'button', class: 'c-btn small' }, icon('copy', 14), h('span', {}, label));
  b.addEventListener('click', async () => {
    try {
      await navigator.clipboard.writeText(typeof text === 'function' ? text() : text);
      b.lastChild.textContent = 'Copied';
      b.classList.add('c-pop');
      setTimeout(() => { b.lastChild.textContent = label; b.classList.remove('c-pop'); }, 1600);
    } catch {
      toast("Couldn't copy that. Select the text and copy it yourself.", 'bad');
    }
  });
  return b;
}

/**
 * A dialog: {title, body: [nodes], actions: [{label, value, primary, danger}]}.
 * Resolves with the chosen value, or null when closed.
 */
export function dialog({ title, body = [], actions = [{ label: 'OK', value: true, primary: true }], onSubmit }) {
  return new Promise((resolve) => {
    const form = h('form', { method: 'dialog' });
    const d = h('dialog', { class: 'c-dialog', 'aria-label': title });
    const buttons = actions.map((a) => h('button', {
      type: a.submit ? 'submit' : 'button',
      class: `c-btn ${a.primary ? 'primary' : a.danger ? 'danger' : 'ghost'}`,
      value: String(a.value),
      onclick: a.submit ? null : () => { d.close(); resolve(a.value); },
    }, a.label));
    form.append(h('div', { class: 'dialog-body' }, h('h2', {}, title), ...body), h('div', { class: 'dialog-foot' }, ...buttons));
    form.addEventListener('submit', async (e) => {
      e.preventDefault();
      if (onSubmit) {
        const btn = form.querySelector('button[type="submit"]');
        try {
          const value = await busy(btn, () => onSubmit(form));
          if (value === false) return;
          d.close();
          resolve(value ?? true);
        } catch (err) {
          showError(form, err);
        }
      } else {
        d.close();
        resolve(true);
      }
    });
    d.append(form);
    d.addEventListener('close', () => { setTimeout(() => d.remove(), 300); resolve(null); });
    document.body.append(d);
    d.showModal();
  });
}

const BURST_COLORS = ['var(--pink)', 'var(--red)', 'var(--yellow)', 'var(--violet)', 'var(--blue)'];

/** Hearts flying out of a point (or the middle of an element). */
export function burst(at, count = 14) {
  if (matchMedia('(prefers-reduced-motion: reduce)').matches) return;
  let x = innerWidth / 2;
  let y = innerHeight / 2;
  if (at instanceof Element) {
    const r = at.getBoundingClientRect();
    x = r.left + r.width / 2;
    y = r.top + r.height / 2;
  } else if (at) ({ x, y } = at);
  const host = h('div', { class: 'burst', style: { left: `${x}px`, top: `${y}px` }, 'aria-hidden': 'true' });
  for (let i = 0; i < count; i++) {
    const angle = (Math.PI * 2 * i) / count + Math.random() * 0.5;
    const dist = 60 + Math.random() * 90;
    const s = h('span', {}, '♥');
    s.style.setProperty('--x', `${Math.cos(angle) * dist}px`);
    s.style.setProperty('--y', `${Math.sin(angle) * dist - 30}px`);
    s.style.setProperty('--r', `${(Math.random() - 0.5) * 120}deg`);
    s.style.setProperty('--s', `${14 + Math.random() * 18}px`);
    s.style.setProperty('--c', BURST_COLORS[i % BURST_COLORS.length]);
    host.append(s);
  }
  document.body.append(host);
  setTimeout(() => host.remove(), 1000);
}

/** Counts a number up (or down) in an element. */
export function countTo(el, to, { from = Number(el.dataset.value || 0), ms = 700 } = {}) {
  el.dataset.value = String(to);
  if (from === to || matchMedia('(prefers-reduced-motion: reduce)').matches) {
    el.textContent = formatCount(to);
    return;
  }
  const start = performance.now();
  const step = (now) => {
    const t = Math.min(1, (now - start) / ms);
    const eased = 1 - (1 - t) ** 3;
    el.textContent = formatCount(Math.round(from + (to - from) * eased));
    if (t < 1) requestAnimationFrame(step);
  };
  requestAnimationFrame(step);
}

export function lightbox(src) {
  const box = h('div', { class: 'lightbox', role: 'dialog', 'aria-label': 'Picture' }, h('img', { src, alt: '' }));
  const close = () => { box.remove(); removeEventListener('keydown', onKey); };
  const onKey = (e) => { if (e.key === 'Escape') close(); };
  box.addEventListener('click', close);
  addEventListener('keydown', onKey);
  document.body.append(box);
}

/** A character counter under a textarea. */
export function counter(input, max) {
  const el = h('div', { class: 'counter', 'aria-live': 'polite' });
  const update = () => {
    const n = [...input.value].length;
    el.textContent = `${n} / ${max}`;
    el.classList.toggle('over', n > max);
  };
  input.addEventListener('input', update);
  update();
  return el;
}

// ---------------------------------------------------------------------------
// The header

const COINS_KEY = 'cupid.coins-seen';

/** Shows the coins balance in the header, counting up from what this browser saw last. */
export function showCoins(n, { celebrate = false } = {}) {
  const chip = $('#coins-chip');
  if (!chip) return;
  const num = chip.querySelector('.n');
  let seen = null;
  try { seen = Number(localStorage.getItem(COINS_KEY)); } catch { /* none */ }
  const from = Number.isFinite(seen) && seen !== null ? seen : n;
  countTo(num, n, { from });
  if (from !== n || celebrate) {
    chip.classList.remove('bump');
    void chip.offsetWidth;
    chip.classList.add('bump');
    if (n > from) burst(chip, 8);
  }
  try { localStorage.setItem(COINS_KEY, String(n)); } catch { /* fine */ }
}

/** Puts a new avatar in the header's account link (after it changed on the account page). */
export function showAvatar(user) {
  document.querySelector('.account-link .avatar')?.replaceWith(avatar(user));
}

for (const a of document.querySelectorAll('[data-editor-link]')) a.href = editorUrl();

const section = location.pathname.split('/')[1] || '';
for (const a of document.querySelectorAll('[data-nav]')) {
  if (a.dataset.nav === section) a.setAttribute('aria-current', 'page');
}

const slot = document.querySelector('#topbar-account .account-slot');
if (slot && !('noAccountLink' in document.body.dataset)) {
  account().then((user) => {
    const items = [];
    if (user) {
      items.push(h('a', { class: 'coins-chip', id: 'coins-chip', href: '/account#coins', title: 'Your coins' },
        coin(), h('span', { class: 'n', 'data-value': '0' }, '0'), h('span', { class: 'sr-only' }, 'coins')));
      items.push(h('a', { class: 'account-link', href: '/account', title: `Signed in as @${user.username}` }, avatar(user), h('span', {}, user.displayName)));
      for (const a of document.querySelectorAll('[data-role]')) {
        const rank = { reviewer: 1, admin: 2 };
        if ((rank[user.role] || 0) >= rank[a.dataset.role]) a.hidden = false;
      }
    } else {
      items.push(h('a', { class: 'c-btn small ink', href: signInUrl() }, 'Sign in'));
    }
    slot.replaceWith(...items);
    if (user) showCoins(user.coins);
  });
} else if (slot) slot.remove();

// ---------------------------------------------------------------------------
// The footer: theme (system → light → dark) and high contrast

function setPref(key, value) {
  try {
    if (value) localStorage.setItem(key, value);
    else localStorage.removeItem(key);
  } catch { /* private mode: this page only */ }
  window.cupidApplyTheme?.();
}

function syncToggles() {
  const choice = document.documentElement.dataset.themeChoice || 'system';
  const label = $('[data-theme-label]');
  if (label) label.textContent = choice[0].toUpperCase() + choice.slice(1);
  $('#contrast-toggle')?.setAttribute('aria-pressed', String(document.documentElement.dataset.contrast === 'high'));
}

$('#theme-toggle')?.addEventListener('click', () => {
  const order = ['system', 'light', 'dark'];
  const choice = document.documentElement.dataset.themeChoice || 'system';
  setPref('cupid.theme', order[(order.indexOf(choice) + 1) % order.length]);
  syncToggles();
});
$('#contrast-toggle')?.addEventListener('click', () => {
  setPref('cupid.contrast', document.documentElement.dataset.contrast === 'high' ? '' : 'high');
  syncToggles();
});
syncToggles();
