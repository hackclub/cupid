// User preferences: defaults, persistence and change notifications.

const KEY = 'cupid.settings';
// Where this editor publishes to: CUPID_CONFIG, which the editor's page
// (app/pages/editor/index.vue) sets from the site before the editor loads.
const CONFIG = globalThis.CUPID_CONFIG || {};
const OLD_KEYS = ['smitten.settings']; // the project's earlier name

// Settings that come from CUPID_CONFIG only, never from what was saved: the
// site this copy of the editor belongs to isn't a preference.
const FIXED = new Set(['platformUrl']);

/** The editor on a phone or a tablet, one view at a time (phone.css): 860 px
 * wide or less, or a touch screen 500 px tall or less (a phone on its side). */
export const PHONE_QUERY = '(max-width: 860px), (pointer: coarse) and (max-height: 500px)';

export const DEFAULTS = {
  // Appearance
  theme: 'system',          // 'system' | 'light' | 'dark'
  contrast: 'normal',       // 'normal' | 'high'
  editorFontSize: 13,       // px
  // Editor
  tabSize: 2,
  insertSpaces: true,
  wordWrap: matchMedia(PHONE_QUERY).matches, // on by default on a phone or a tablet
  lineNumbers: true,
  highlightActiveLine: true,
  closeBrackets: true,
  autocomplete: true,
  // The docs popups (code-docs.js). Touch screens can't hover, and a tap
  // would open docs over the code, so these start smaller there.
  hoverDocs: !matchMedia('(hover: none)').matches,
  signatureHelp: matchMedia('(hover: none)').matches ? 'short' : 'full', // 'full' | 'short' | 'off'
  showWhitespace: false,
  syntaxCheck: true,
  autoSave: 'delay',        // 'off' | 'delay' | 'blur'
  trimWhitespaceOnSave: true,
  finalNewlineOnSave: true,
  // Running
  autorun: false,
  focusGameOnRun: true,
  clearConsoleOnRun: true,
  compatCheck: true,
  scaleMode: 'fit',         // 'fit' | 'integer' | 'none'
  jit: true,
  // Bottom-right panel (Docs / Guide / Console)
  consoleTab: 'docs',       // 'docs' | 'guide' | 'console'
  consoleTimestamps: false,
  consoleWrap: true,
  // Publishing and the YSWS (account.js, publish.js)
  platformUrl: CONFIG.platformUrl || 'http://localhost:8787',
};

let values = load();
const listeners = new Set();

function load() {
  let saved = {};
  try {
    const raw = localStorage.getItem(KEY) ?? OLD_KEYS.map((k) => localStorage.getItem(k)).find((v) => v != null);
    saved = JSON.parse(raw || '{}') || {};
  } catch { /* ignore */ }
  // Preferences from before there was a settings menu.
  const legacy = (k) => { try { const v = localStorage.getItem(k); return v === null ? undefined : JSON.parse(v); } catch { return localStorage.getItem(k); } };
  const migrated = {};
  if (saved.theme === undefined && ['light', 'dark'].includes(legacy('lws.theme'))) migrated.theme = legacy('lws.theme');
  if (saved.autorun === undefined && typeof legacy('lws.autorun') === 'boolean') migrated.autorun = legacy('lws.autorun');
  if (saved.clearConsoleOnRun === undefined && typeof legacy('lws.clearOnRun') === 'boolean') migrated.clearConsoleOnRun = legacy('lws.clearOnRun');
  const v = { ...DEFAULTS, ...migrated };
  for (const k of Object.keys(DEFAULTS)) if (k in saved && !FIXED.has(k) && typeof saved[k] === typeof DEFAULTS[k]) v[k] = saved[k];
  return v;
}

function persist() {
  try { localStorage.setItem(KEY, JSON.stringify(values)); } catch { /* ignore */ }
}

export const settings = {
  get(key) { return values[key]; },
  all() { return { ...values }; },
  set(key, value) {
    if (!(key in DEFAULTS) || values[key] === value) return;
    values[key] = value;
    persist();
    for (const fn of listeners) fn(key, value);
  },
  reset() {
    const old = values;
    values = { ...DEFAULTS };
    persist();
    for (const k of Object.keys(DEFAULTS)) if (old[k] !== values[k]) for (const fn of listeners) fn(k, values[k]);
  },
  /** fn(key, value) runs after every change. Returns an unsubscribe function. */
  onChange(fn) {
    listeners.add(fn);
    return () => listeners.delete(fn);
  },
};

// ---------------------------------------------------------------------------
// Theme

const darkQuery = matchMedia('(prefers-color-scheme: dark)');

export function resolvedTheme() {
  const t = values.theme;
  return t === 'system' ? (darkQuery.matches ? 'dark' : 'light') : t;
}

export function applyTheme() {
  document.documentElement.dataset.theme = resolvedTheme();
  if (values.contrast === 'high') document.documentElement.dataset.contrast = 'high';
  else delete document.documentElement.dataset.contrast;
}

darkQuery.addEventListener('change', () => { if (values.theme === 'system') applyTheme(); });
settings.onChange((key) => { if (key === 'theme' || key === 'contrast') applyTheme(); });
