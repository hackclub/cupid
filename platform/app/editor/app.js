// Cupid editor: boots it. The shell (components/EditorApp.vue) calls boot()
// once it's on the page. This makes the parts that own their DOM in the
// shell's containers (the code editor, the game runner, the file tree, the
// console and the asset tools) and hands them to store.js, listens to the
// keyboard and the window, and opens the first project. The editor's state
// and actions are store.js's.

import { markRaw } from 'vue';
import { toast } from './ui.js';
import { settings, applyTheme } from './settings.js';
import * as fs from './fs-store.js';
import { createEditor } from './code-editor.js';
import { ConsolePanel } from './console.js';
import { Runner } from './runner.js';
import { FileTree, readDataTransfer } from './file-tree.js';
import { initLayout } from './layout.js';
import { initPhone } from './phone.js';
import { loadExampleIndex } from './templates.js';
import { buildLove, buildWebExport, unzipToProjectFiles } from './exporter.js';
import { createShareLink } from './share.js';
import { AssetHost } from './asset-host.js';
import { onChange as onAccountChange, refreshAccount, sharesSession, account } from './account.js';
import { hackatimeProjectOf, startHackatime, onStatus as onHackatimeStatus, refreshStatus as refreshHackatimeStatus } from './hackatime.js';
import { preloadCupid } from './cupid-lib.js';
import { reviewing } from './review.js';
import {
  state, parts, loadApi, attachCompletions, openFirstProject, openFromHash, openFile, openProject, saveAll, collectFiles,
  createFromTemplate, importFiles, publish, newAsset, run, stop, onRunnerState, onGameError, onGameTitle, handleShortcut, pasteFiles,
  onEditorChange, onCursor, showTreeMenu, moveEntry, newFile, renameEntry, deleteEntry, writeFromTool, setToolDirty,
  runQuery, applyAllSettings, onSettingChanged, updateIndentStatus, saveOnLeave, persistTabsNow, flashStatus,
  refreshUser, refreshPublished, refreshYsws, showHackatimeStatus, openReviewCopy,
} from './store.js';

// A change here can't be swapped into a running editor: reload the page.
if (import.meta.hot) import.meta.hot.accept(() => location.reload());

let booted = false;

/** root: the shell's #app element, with the containers in it. */
export function boot(root) {
  // The parts hold on to the shell they were made in: a second shell (the
  // page came back, or changed in development) needs a fresh start.
  if (booted) {
    location.reload();
    return;
  }
  booted = true;
  initPhone();
  init(root).catch((e) => {
    console.error(e);
    state.booting = false;
    toast(`Cupid failed to start: ${e.message}`, { type: 'error', timeout: 10000 });
  });
}

async function init(root) {
  const $ = (sel) => root.querySelector(sel);
  if (reviewing) fs.useMemory();
  applyTheme();
  initLayout(root);

  const consolePanel = new ConsolePanel($('#console-panel'), {
    fileExists: (p) => state.entries.get(p)?.kind === 'file',
    onOpenLocation: (path, line) => openFile(path, { line }),
    onCopied: (n) => flashStatus(`Copied ${n} console line${n === 1 ? '' : 's'}`),
  });
  parts.consolePanel = consolePanel;

  parts.runner = new Runner($('#game-stage'), {
    onState: onRunnerState,
    onLog: (level, text) => {
      // A Lua panic kills the engine without going through LÖVE's error screen.
      if (/^PANIC: /.test(text)) onGameError(text);
      else consolePanel.log(level, text);
    },
    onError: onGameError,
    onTitle: onGameTitle,
    onQuit: (code) => consolePanel.info(code ? `Game exited with code ${code}.` : 'Game exited.'),
    onShortcut: (e) => handleShortcut(e, true),
  });

  parts.tree = new FileTree($('#file-tree'), {
    onOpen: (path, opts) => openFile(path, { focus: opts?.focusEditor }),
    onContextMenu: showTreeMenu,
    onMove: moveEntry,
    onDropFiles: async (dt, dir) => importFiles(await readDataTransfer(dt), dir),
    isDirty: (p) => state.dirty.has(p),
    onEmptyAction: () => newFile(''),
    onKeyAction: (action, path, kind) => {
      if (action === 'rename') renameEntry(path, kind);
      if (action === 'delete') deleteEntry(path, kind);
    },
  });

  const assets = new AssetHost($('#tool-host'), {
    read: (p) => state.entries.get(p)?.data,
    exists: (p) => state.entries.get(p)?.kind === 'file',
    list: () => [...state.entries.values()].filter((e) => e.kind === 'file').map((e) => e.path),
    write: writeFromTool,
    open: (p) => openFile(p, { focus: true }),
    setDirty: setToolDirty,
  });
  parts.assets = assets;
  const toolsReady = assets.load().then((tools) => { state.assetTools = markRaw(tools.filter((t) => t.newAsset)); });

  listen();
  listenToSite();
  updateIndentStatus();
  loadApi();
  parts.runner.prepare(runQuery()); // the engine loads while the editor does
  preloadCupid(); // cupid.lua too, while this deploy's copy is on the server (cupid-lib.js)

  parts.editor = await createEditor($('#editor-host'), { onChange: onEditorChange, onCursor, onStatus: flashStatus });
  attachCompletions();
  applyAllSettings();
  settings.onChange(onSettingChanged);
  state.booting = false;
  await toolsReady;

  if (reviewing) {
    await openReviewCopy();
    return;
  }
  let opened = false;
  try {
    opened = await openFromHash();
  } catch (e) {
    toast(`Could not open the shared project: ${e.message}`, { type: 'error', timeout: 6000 });
  }
  if (!opened) await openFirstProject();
  window.addEventListener('hashchange', () => openFromHash().catch((e) => toast(e.message, { type: 'error' })));
  onHackatimeStatus(showHackatimeStatus);
  parts.tracker = startHackatime({
    projectName: () => hackatimeProjectOf(state.project),
    root: $('#editor-pane'),
    current: () => state.active,
    position: (path) => parts.editor.positionOf(path),
  });
}

/** The keyboard, and the page coming and going. */
function listen() {
  window.addEventListener('keydown', (e) => {
    if (handleShortcut(e)) {
      e.preventDefault();
      e.stopPropagation();
    }
  }, true);

  // Before the code editor, which would take a pasted picture as empty text.
  window.addEventListener('paste', (e) => {
    if (!pasteFiles(e)) return;
    e.preventDefault();
    e.stopPropagation();
  }, true);

  // Auto save when leaving the page (and the code editor: EditorPane.vue).
  window.addEventListener('blur', saveOnLeave);
  document.addEventListener('fullscreenchange', () => { if (!document.fullscreenElement) parts.runner.focus(); });

  window.addEventListener('beforeunload', (e) => {
    if (state.dirty.size && !reviewing) {
      e.preventDefault();
      e.returnValue = '';
    }
  });
  // Remember open tabs when the page goes away.
  window.addEventListener('pagehide', persistTabsNow);
}

/** The Cupid site: who's signed in, their coins, and where this project is published. */
function listenToSite() {
  onAccountChange(() => { refreshUser(); refreshYsws(); });
  settings.onChange((key) => {
    if (key === 'platformUrl') { refreshPublished(); refreshUser(); refreshYsws(); }
  });
  let lastFocus = 0;
  window.addEventListener('focus', () => {
    if (Date.now() - lastFocus < 60_000) return;
    lastFocus = Date.now();
    if (account() || sharesSession()) refreshAccount().then(() => refreshYsws());
    refreshHackatimeStatus();
  });
  refreshUser();
  // Sharing the site's session, someone may have signed in on the site.
  if (account() || sharesSession()) refreshAccount().then(() => refreshYsws());
}

// For debugging and automated checks.
window.studio = {
  state,
  store: fs,
  get editor() { return parts.editor; },
  get runner() { return parts.runner; },
  run, stop, openFile, openProject, saveAll, collectFiles, buildLove, buildWebExport, createShareLink, unzipToProjectFiles,
  createFromTemplate, loadExampleIndex, importFiles, publish, newAsset,
  get assets() { return parts.assets; },
};
