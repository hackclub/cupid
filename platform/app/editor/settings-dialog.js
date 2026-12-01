// The settings dialog: sections on the left, rows of label + control on
// the right, and a search box that filters rows across all sections.

import { h, icon, openDialog, confirmDialog } from './ui.js';
import { settings } from './settings.js';
import { formatTime, lastStatus, refreshStatus, onStatus as onHackatimeStatus } from './hackatime.js';
import { account, refreshAccount, signIn, onChange as onAccountChange } from './account.js';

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

// Hackatime: the site keeps the editor's coding time, before signing in too,
// and sends it to Hackatime once the account is connected to Hackatime with
// Hackatime's own sign-in (OAuth, on the site: platform/src/hackatime.js and
// heartbeats.js). The editor never holds a Hackatime key.
function hackatimeControl() {
  const status = h('div', { class: 'setting-desc', role: 'status', style: 'min-height: 1.4em; text-align: right' });
  const button = h('button', { type: 'button', class: 'btn green' }, 'Connect Hackatime');
  const setStatus = (text, kind = '') => {
    status.textContent = text;
    status.style.color = kind === 'ok' ? 'var(--ok)' : kind === 'error' ? 'var(--bad)' : '';
  };
  const show = () => {
    if (connecting) return; // connecting shows its own progress
    const s = lastStatus();
    button.hidden = false;
    button.textContent = 'Connect Hackatime';
    if (!s) {
      setStatus('Checking…');
      button.hidden = true;
    } else if (s.error) {
      setStatus(s.error, 'error');
      button.hidden = true;
    } else if (!s.signedIn) {
      setStatus(`${formatTime(s.seconds)} today, kept on ${siteHost()} until you sign in and connect.`);
    } else if (s.hackatime === 'connected') {
      setStatus(`Connected. ${formatTime(s.seconds)} today.`, 'ok');
      button.hidden = true;
    } else if (s.hackatime === 'stopped') {
      setStatus('Hackatime stopped taking your time. Connect it again to send what’s waiting.', 'error');
      button.textContent = 'Reconnect';
    } else if (s.hackatime === 'banned') {
      setStatus('Hackatime has banned this account.', 'error');
      button.hidden = true;
    } else if (s.hackatime === 'off') {
      setStatus(`Hackatime isn’t set up on ${siteHost()} yet.`, 'error');
      button.hidden = true;
    } else {
      setStatus(`${formatTime(s.seconds)} today, waiting for Hackatime.`);
    }
  };
  button.addEventListener('click', () => connectHackatime(button, setStatus, show));
  refreshStatus();
  show();
  return {
    el: h('div', { style: 'display: flex; flex-direction: column; align-items: flex-end; gap: 6px; max-width: 100%' }, button, status),
    sync: show,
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

/**
 * Connect Hackatime: signs in to the site if needed, then opens the site's
 * Hackatime window and asks the site every 2 seconds (for 3 minutes, or
 * until the settings close) until sending works. Called from the click:
 * windows are only opened while it still counts. done() runs at the end.
 */
function connectHackatime(button, setStatus, done) {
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
  // Signed in and not sending yet: open the window right away, from the click.
  if (user && (!user.hackatime || lastStatus()?.hackatime === 'stopped')) job.popup = openHackatimeWindow();
  const closePopup = () => {
    try { if (job.popup && !job.popup.closed) job.popup.close(); } catch { /* another origin */ }
  };
  // After a failure, its message stays until the status changes again.
  let failed = false;
  const fail = (text) => {
    failed = true;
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
    let s = await refreshStatus();
    if (s?.hackatime === 'off') return fail(`Hackatime isn’t set up on ${siteHost()} yet.`);
    if (s?.hackatime === 'connected') {
      closePopup();
      return;
    }
    if (!job.popup) job.popup = openHackatimeWindow();
    if (!job.popup) return fail('Your browser blocked the Hackatime window. Press Connect Hackatime again.');
    setStatus('Finish connecting in the Hackatime window. This message changes when you are done.');
    const until = Date.now() + CONNECT_FOR;
    for (;;) {
      await new Promise((r) => setTimeout(r, CONNECT_POLL));
      if (!dialog?.isConnected) return closePopup();
      if (Date.now() > until) return fail("Hackatime wasn't connected within 3 minutes. Press Connect Hackatime to try again.");
      await refreshAccount();
      if (!account()) return fail(`You were signed out of ${siteHost()}. Press Connect Hackatime to sign in again.`);
      s = await refreshStatus();
      if (s?.hackatime === 'connected') break;
    }
    closePopup();
  })().finally(() => {
    if (connecting === job) connecting = null;
    if (!failed) done();
  });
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
      id: 'hackatime', label: 'Hackatime', icon: 'clock', rows: [
        { label: 'Hackatime', desc: h('span', {}, h('a', { href: 'https://hackatime.hackclub.com', target: '_blank', rel: 'noopener' }, 'Hackatime'), ' counts your coding hours for Cupid. The site keeps the time you spend here, from before you sign in too, and sends all of it to Hackatime once you connect it.'), keywords: 'wakatime time tracking hack club hours connect sign in', control: () => hackatimeControl() },
        { key: 'hackatimeArt', label: 'Send design time to Hackatime', desc: 'When you work in the sprite, sound effect and music editors, Hackatime records that time as designing. Only coding time counts toward your hours for Cupid ships.', keywords: 'sprite sound music designing art', control: () => switchControl('hackatimeArt') },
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
  const offHackatime = onHackatimeStatus(() => { for (const s of syncs) s(); });
  const off = () => { offSettings(); offAccount(); offHackatime(); };
  render();
  return openDialog({
    title: 'Settings',
    body: h('div', { class: 'settings-layout' }, nav, content),
    className: 'settings-dialog',
    onOpen: () => search.focus(),
  }).finally(off);
}
