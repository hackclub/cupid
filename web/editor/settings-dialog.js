// The settings dialog: sections on the left, rows of label + control on
// the right, and a search box that filters rows across all sections.

import { h, icon, openDialog, confirmDialog } from './ui.js';
import { settings } from './settings.js';
import { checkKey } from './hackatime.js';
import { account, accountRequest, refreshAccount, signIn, signOut, onChange as onAccountChange } from './account.js';

function switchControl(key) {
  const btn = h('button', { type: 'button', class: 'switch', role: 'switch', 'aria-checked': String(settings.get(key)) });
  btn.addEventListener('click', () => settings.set(key, !settings.get(key)));
  return { el: btn, sync: () => btn.setAttribute('aria-checked', String(settings.get(key))) };
}

function selectControl(key, options) {
  const sel = h('select', { class: 'select' }, ...options.map(([value, label]) => h('option', { value: String(value) }, label)));
  sel.value = String(settings.get(key));
  sel.addEventListener('change', () => {
    const v = options.find(([value]) => String(value) === sel.value)?.[0];
    settings.set(key, v);
  });
  return { el: sel, sync: () => { sel.value = String(settings.get(key)); } };
}

function segmentedControl(key, options) {
  const wrap = h('div', { class: 'segmented', role: 'group' });
  const buttons = options.map(([value, label, iconName]) => {
    const b = h('button', { type: 'button', 'aria-pressed': String(settings.get(key) === value) }, iconName ? icon(iconName, 14) : null, label);
    b.addEventListener('click', () => settings.set(key, value));
    wrap.append(b);
    return [value, b];
  });
  return { el: wrap, sync: () => { for (const [value, b] of buttons) b.setAttribute('aria-pressed', String(settings.get(key) === value)); } };
}

function textControl(key, placeholder = '') {
  const input = h('input', { type: 'text', class: 'input', spellcheck: 'false', autocomplete: 'off', placeholder });
  input.value = settings.get(key);
  input.addEventListener('change', () => settings.set(key, input.value.trim() || placeholder));
  return { el: input, sync: () => { if (document.activeElement !== input) input.value = settings.get(key); } };
}

// The Hackatime API key: hidden while you're not typing it, checked with
// Hackatime. "Connect with Hackatime" gets it from the sharing site instead
// of pasting it: the site's account connects to Hackatime once
// (platform/src/hackatime.js), and the editor asks the site for the key.
function hackatimeKeyControl() {
  const input = h('input', { type: 'password', class: 'input', spellcheck: 'false', autocomplete: 'off', placeholder: 'Paste your API key', style: 'width: 220px; max-width: 100%; flex: 1 1 160px' });
  input.value = settings.get('hackatimeKey');
  const status = h('div', { class: 'setting-desc', role: 'status', style: 'min-height: 1.4em' });
  let checked = null;
  const setStatus = (text, kind = '') => {
    status.textContent = text;
    status.style.color = kind === 'ok' ? 'var(--ok)' : kind === 'error' ? 'var(--bad)' : '';
  };
  const check = async () => {
    const key = input.value.trim();
    checked = key;
    if (!key) {
      setStatus('');
      return;
    }
    setStatus('Checking…');
    const r = await checkKey(key);
    if (checked === key) setStatus(r.ok ? `Connected. You have tracked ${r.text} today.` : r.error, r.ok ? 'ok' : 'error');
  };
  input.addEventListener('focus', () => { input.type = 'text'; });
  input.addEventListener('blur', () => { input.type = 'password'; });
  input.addEventListener('change', () => {
    check();
    settings.set('hackatimeKey', input.value.trim());
  });
  if (input.value) check();
  const connect = h('button', { type: 'button', class: 'btn green' }, 'Connect Hackatime');
  connect.addEventListener('click', () => connectHackatime(connect, setStatus));
  const el = h('div', { style: 'display: flex; flex-direction: column; align-items: flex-end; gap: 6px; max-width: 100%' },
    h('div', { style: 'display: flex; gap: 8px; align-items: center; flex-wrap: wrap; justify-content: flex-end; max-width: 100%' }, input, connect), status);
  return {
    el,
    sync: () => {
      if (document.activeElement === input) return;
      input.value = settings.get('hackatimeKey');
      if (input.value.trim() !== checked) check();
    },
  };
}

const CONNECT_POLL = 2000;
const CONNECT_FOR = 3 * 60_000;
let connecting = null;

const siteUrl = () => String(settings.get('platformUrl') || '').replace(/\/+$/, '');
const siteHost = () => {
  try {
    return new URL(siteUrl()).host;
  } catch {
    return siteUrl();
  }
};

function openHackatimeWindow() {
  const url = `${siteUrl()}/auth/hackatime?next=${encodeURIComponent('/hackatime-connected')}`;
  const w = 520;
  const hgt = 720;
  const left = Math.max(0, Math.round((screenX || 0) + ((outerWidth || w) - w) / 2));
  const top = Math.max(0, Math.round((screenY || 0) + ((outerHeight || hgt) - hgt) / 3));
  return window.open(url, 'cupid-hackatime', `popup=yes,width=${w},height=${hgt},left=${left},top=${top}`);
}

/** {key}, {missing: true} (not connected yet), or throws (with .status and .data). */
async function fetchHackatimeKey() {
  try {
    return { key: (await accountRequest('/api/account/hackatime-key')).key };
  } catch (e) {
    if (e.status === 404 && e.data?.code === 'not-connected') return { missing: true };
    throw e;
  }
}

/**
 * Connect with Hackatime: signs in to the sharing site if needed, asks it for
 * the Hackatime key, and if the account isn't connected yet, opens the site's
 * Hackatime window and asks again every 2 seconds (for 3 minutes, or until
 * the settings close) until it is. Called from the click: windows are only
 * opened while it still counts.
 */
function connectHackatime(button, setStatus) {
  const dialog = button.closest('dialog');
  if (connecting) {
    // A second press while waiting: bring the window back (or open it again).
    if (!connecting.popup || connecting.popup.closed) connecting.popup = openHackatimeWindow();
    else connecting.popup.focus();
    return;
  }
  const job = { popup: null };
  connecting = job;
  const user = account();
  // Signed in, and the site said Hackatime isn't connected: open it right away.
  if (user && !user.hackatime) job.popup = openHackatimeWindow();
  const closePopup = () => {
    try { if (job.popup && !job.popup.closed) job.popup.close(); } catch { /* another origin */ }
  };
  const fail = (text) => {
    closePopup();
    setStatus(text, 'error');
  };

  (async () => {
    if (!user) {
      setStatus(`First, sign in to ${siteHost()} in the window that opened.`);
      let signedIn = null;
      try {
        signedIn = await signIn();
      } catch (e) {
        fail(e.message);
        return;
      }
      if (!signedIn) {
        setStatus('');
        return;
      }
    }
    setStatus('Getting your Hackatime key…');
    let got;
    try {
      got = await fetchHackatimeKey();
    } catch (e) {
      if (e.data?.code === 'hackatime-off') fail(`Hackatime isn't turned on for ${siteHost()}. Paste your key instead.`);
      else fail(e.message);
      return;
    }
    if (got.missing) {
      refreshAccount();
      if (!job.popup) job.popup = openHackatimeWindow();
      if (!job.popup) {
        setStatus('Your browser blocked the Hackatime window. Press Connect Hackatime again.', 'error');
        return;
      }
      setStatus('Finish connecting in the Hackatime window. This message changes when you are done.');
      const until = Date.now() + CONNECT_FOR;
      while (!got.key) {
        await new Promise((r) => setTimeout(r, CONNECT_POLL));
        if (!dialog?.isConnected) {
          closePopup();
          return;
        }
        if (Date.now() > until) {
          fail("Hackatime wasn't connected within 3 minutes. Press Connect Hackatime to try again.");
          return;
        }
        try {
          got = await fetchHackatimeKey();
        } catch (e) {
          if (e.status === 401) {
            fail(`You were signed out of ${siteHost()}. Press Connect Hackatime to sign in again.`);
            return;
          }
          // Anything else may pass (the site or Hackatime was busy): keep waiting.
          got = {};
        }
      }
    }
    closePopup();
    refreshAccount();
    // The row's sync checks the new key and shows "Connected. You have tracked N today."
    if (settings.get('hackatimeKey') === got.key) setStatus('Connected', 'ok');
    settings.set('hackatimeKey', got.key);
  })().finally(() => {
    if (connecting === job) connecting = null;
  });
}

// Who's signed in to the Cupid site, with Sign in / Sign out.
function accountControl() {
  const wrap = h('div', { style: 'display: flex; gap: 8px; align-items: center; flex-wrap: wrap; justify-content: flex-end' });
  const render = () => {
    const user = account();
    if (user) {
      const out = h('button', { type: 'button', class: 'btn ghost' }, icon('logOut', 14), 'Sign out');
      out.addEventListener('click', () => signOut());
      wrap.replaceChildren(h('span', { class: 'c-chip pink' }, icon('heart', 12), `@${user.username}`), out);
    } else {
      const btn = h('button', { type: 'button', class: 'btn hc-btn' }, 'Sign in with Hack Club');
      btn.addEventListener('click', () => signIn().catch(() => {}));
      wrap.replaceChildren(btn);
    }
  };
  render();
  return { el: wrap, sync: render };
}

function stepperControl(key, { min, max, step = 1, unit = '' }) {
  const out = h('output', {});
  const show = () => { out.textContent = `${settings.get(key)}${unit}`; };
  const change = (d) => settings.set(key, Math.min(max, Math.max(min, settings.get(key) + d)));
  const wrap = h('div', { class: 'number-stepper' },
    h('button', { type: 'button', 'aria-label': 'Decrease', onclick: () => change(-step) }, '−'),
    out,
    h('button', { type: 'button', 'aria-label': 'Increase', onclick: () => change(step) }, '+'));
  show();
  return { el: wrap, sync: show };
}

/**
 * sections: [{id, label, icon, rows: [{key?, label, desc?, control(): {el, sync}, keywords?}] | render()}]
 */
function buildSections(shortcutGroups) {
  return [
    {
      id: 'appearance', label: 'Appearance', icon: 'sun', rows: [
        { key: 'theme', label: 'Theme', desc: 'System uses the same theme as your operating system.', control: () => segmentedControl('theme', [['system', 'System', 'monitor'], ['light', 'Light', 'sun'], ['dark', 'Dark', 'moon']]) },
        { key: 'contrast', label: 'Contrast', desc: 'High contrast adds a border around every control and uses pure black and white.', keywords: 'accessibility a11y borders', control: () => segmentedControl('contrast', [['normal', 'Normal'], ['high', 'High', 'contrast']]) },
        { key: 'editorFontSize', label: 'Font size in the code editor', desc: `You can also press ${navigator.platform.includes('Mac') ? '⌘' : 'Ctrl'} + and ${navigator.platform.includes('Mac') ? '⌘' : 'Ctrl'} − in the code editor.`, control: () => stepperControl('editorFontSize', { min: 9, max: 28, unit: ' px' }) },
      ],
    },
    {
      id: 'editor', label: 'Editor', icon: 'code', rows: [
        { key: 'tabSize', label: 'Tab size', control: () => selectControl('tabSize', [[2, '2 spaces'], [3, '3 spaces'], [4, '4 spaces'], [8, '8 spaces']]) },
        { key: 'insertSpaces', label: 'Indent with spaces', desc: 'When this is off, the editor indents with tab characters.', control: () => switchControl('insertSpaces') },
        { key: 'wordWrap', label: 'Word wrap', desc: 'Wrap long lines so that they fit the width of the editor (Alt+Z).', control: () => switchControl('wordWrap') },
        { key: 'lineNumbers', label: 'Line numbers', control: () => switchControl('lineNumbers') },
        { key: 'highlightActiveLine', label: 'Highlight the current line', control: () => switchControl('highlightActiveLine') },
        { key: 'showWhitespace', label: 'Show whitespace', desc: 'Show a dot for each space and an arrow for each tab.', control: () => switchControl('showWhitespace') },
        { key: 'closeBrackets', label: 'Close brackets and quotes automatically', control: () => switchControl('closeBrackets') },
        { key: 'autocomplete', label: 'Show suggestions while you type', desc: 'Suggests names from the LÖVE API, Lua keywords and names from your files. You can always press Ctrl+Space to show suggestions.', control: () => switchControl('autocomplete') },
      ],
    },
    {
      id: 'files', label: 'Files', icon: 'file', rows: [
        { key: 'autoSave', label: 'Auto save', desc: 'Either way, your files are stored in this browser.', control: () => selectControl('autoSave', [['off', 'Off'], ['delay', 'After a short delay'], ['blur', 'When you leave the editor']]) },
        { key: 'trimWhitespaceOnSave', label: 'Trim trailing whitespace when saving', control: () => switchControl('trimWhitespaceOnSave') },
        { key: 'finalNewlineOnSave', label: 'End files with a newline when saving', control: () => switchControl('finalNewlineOnSave') },
      ],
    },
    {
      id: 'run', label: 'Running', icon: 'play', rows: [
        { key: 'autorun', label: 'Run after saving', desc: 'Restart the game every time you save a file.', control: () => switchControl('autorun') },
        { key: 'focusGameOnRun', label: 'Focus the game when it starts', desc: 'Your key presses go to the game instead of the editor.', control: () => switchControl('focusGameOnRun') },
        { key: 'clearConsoleOnRun', label: 'Clear the console on each run', control: () => switchControl('clearConsoleOnRun') },
        { key: 'compatCheck', label: 'Check web compatibility', desc: 'Before each run and each export, list any code that can\'t work in a browser.', control: () => switchControl('compatCheck') },
        { key: 'scaleMode', label: 'Game scaling', desc: 'How a game with a fixed window size fits in the game panel. Pixel-perfect only scales by whole numbers, so the pixels stay sharp.', control: () => selectControl('scaleMode', [['fit', 'Fit'], ['integer', 'Pixel-perfect'], ['none', 'Actual size']]) },
        { key: 'jit', label: 'JIT compiler for Lua', desc: 'Compiles Lua code that runs often to WebAssembly, so that it runs faster. Turn it off to compare the speed, or to check whether the compiler causes a bug.', control: () => switchControl('jit') },
      ],
    },
    {
      id: 'console', label: 'Console', icon: 'terminal', rows: [
        { key: 'consoleTimestamps', label: 'Show timestamps', control: () => switchControl('consoleTimestamps') },
        { key: 'consoleWrap', label: 'Wrap long lines', control: () => switchControl('consoleWrap') },
      ],
    },
    {
      id: 'publish', label: 'Cupid site', icon: 'rocket', rows: [
        { key: 'platformUrl', label: 'Site address', desc: 'Publish sends your games to this site. You ship your games there for coins, and remix links come from there too.', keywords: 'ysws publishing platform server', control: () => textControl('platformUrl', 'http://localhost:8787') },
        { label: 'Account', desc: 'Sign in with Hack Club to publish your games, post devlogs and ship.', keywords: 'sign in hack club login', control: () => accountControl() },
      ],
    },
    {
      id: 'hackatime', label: 'Hackatime', icon: 'clock', rows: [
        { key: 'hackatimeKey', label: 'Hackatime', desc: h('span', {}, h('a', { href: 'https://hackatime.hackclub.com', target: '_blank', rel: 'noopener' }, 'Hackatime'), ' tracks your coding hours for Cupid. Press Connect Hackatime to get your key through your Cupid account in one click, or paste the key from your ', h('a', { href: 'https://hackatime.hackclub.com/my/settings', target: '_blank', rel: 'noopener' }, 'Hackatime settings'), '. Your key is saved in this browser.'), keywords: 'wakatime time tracking hack club hours api key', control: () => hackatimeKeyControl() },
        { key: 'hackatimeArt', label: 'Send design time to Hackatime', desc: 'When you work in the scene, sprite, sound effect and music editors, Hackatime records that time as designing. Only coding time counts toward your hours for Cupid ships.', keywords: 'scene sprite sound music designing art', control: () => switchControl('hackatimeArt') },
      ],
    },
    {
      id: 'shortcuts', label: 'Keyboard shortcuts', icon: 'keyboard', searchable: false,
      render: () => {
        const body = h('div', { class: 'shortcuts' });
        for (const [title, rows] of shortcutGroups) {
          body.append(h('h3', {}, title));
          for (const { label, keys } of rows) {
            const k = h('span', {});
            keys.forEach((combo, i) => {
              if (i) k.append(h('span', { class: 'setting-desc', style: 'display:inline;margin:0 6px' }, 'or'));
              for (const key of combo) k.append(h('kbd', {}, key));
            });
            body.append(h('div', { class: 'shortcut' }, h('span', {}, label), k));
          }
        }
        return body;
      },
    },
  ];
}

/** shortcutGroups: [[title, [{label, keys: [[...combo]]}]]] */
export function openSettings({ section = 'appearance', shortcutGroups = [] } = {}) {
  const sections = buildSections(shortcutGroups);
  const nav = h('nav', { class: 'settings-nav', 'aria-label': 'Settings sections' });
  const content = h('div', { class: 'settings-content' });
  const search = h('input', { class: 'input', type: 'search', placeholder: 'Search settings', 'aria-label': 'Search settings', spellcheck: 'false' });
  const searchWrap = h('div', { class: 'settings-search' }, icon('search', 14), search);
  const syncs = [];
  let current = sections.some((s) => s.id === section) ? section : 'appearance';

  const row = (r) => {
    const c = r.control();
    syncs.push(c.sync);
    return h('div', { class: 'setting-row' },
      h('div', { class: 'setting-text' },
        h('div', { class: 'setting-label' }, r.label),
        r.desc ? h('div', { class: 'setting-desc' }, r.desc) : null),
      h('div', { class: 'setting-control' }, c.el));
  };

  const render = () => {
    syncs.length = 0;
    const q = search.value.trim().toLowerCase();
    for (const b of nav.querySelectorAll('button[data-id]')) b.setAttribute('aria-current', String(!q && b.dataset.id === current));
    const children = [searchWrap];
    if (q) {
      let any = false;
      for (const s of sections) {
        if (s.searchable === false) continue;
        const rows = s.rows.filter((r) => `${r.label} ${r.desc || ''} ${s.label}`.toLowerCase().includes(q));
        if (!rows.length) continue;
        any = true;
        children.push(h('div', { class: 'settings-section' }, h('h3', {}, s.label), ...rows.map(row)));
      }
      if (!any) children.push(h('div', { class: 'settings-empty' }, 'No settings match your search.'));
    } else {
      const s = sections.find((x) => x.id === current);
      children.push(h('div', { class: 'settings-section' }, h('h3', {}, s.label), ...(s.render ? [s.render()] : s.rows.map(row))));
    }
    content.replaceChildren(...children);
  };

  for (const s of sections) {
    nav.append(h('button', {
      type: 'button', 'data-id': s.id,
      onclick: () => { current = s.id; search.value = ''; render(); content.scrollTop = 0; },
    }, icon(s.icon, 15), s.label));
  }
  nav.append(h('div', { class: 'nav-spacer' }));
  nav.append(h('button', {
    type: 'button',
    onclick: async () => {
      if (await confirmDialog({ title: 'Reset settings', message: 'Put every setting back to its default?', okLabel: 'Reset' })) settings.reset();
    },
  }, icon('restart', 15), 'Reset to defaults'));

  search.addEventListener('input', render);
  const offSettings = settings.onChange(() => { for (const s of syncs) s(); });
  const offAccount = onAccountChange(() => { for (const s of syncs) s(); });
  const off = () => { offSettings(); offAccount(); };
  render();
  return openDialog({
    title: 'Settings',
    body: h('div', { class: 'settings-layout' }, nav, content),
    className: 'settings-dialog',
    onOpen: () => search.focus(),
  }).finally(off);
}
