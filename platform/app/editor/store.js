// The editor's state, and what you can do in it: projects, tabs and files,
// saving, running, exporting, sharing and importing, the Cupid site (the
// account, coins, publishing and Hackatime), and the commands and their
// shortcuts.
//
// The shell (components/EditorApp.vue and the components in it) is drawn
// from `state`, and its buttons call the actions below. The parts that own
// their DOM (the code editor, the game runner, the file tree, the console and
// the asset tools) are made by app.js, in the shell's containers, and kept in
// `parts`.

import { h as vh, markRaw, reactive, toRaw } from 'vue';
import { h, openDialog, promptDialog, confirmDialog, showMenu, toast, downloadBlob, formatBytes, isMac, modKey } from './ui.js';
import { settings, PHONE_QUERY } from './settings.js';
import { openSettings } from './settings-dialog.js';
import { openProjects } from './projects-dialog.js';
import { openPicker } from './palette.js';
import * as fs from './fs-store.js';
import { mimeOf, classifyBytes, languageLabel, iconFor, baseName, dirName } from './file-types.js';
import { createLoveCompletions } from './completions.js';
import { createDocs } from './code-docs.js';
import { findLocation, findCaller } from './console.js';
import { openPopup, showInPopup } from './runner.js';
import { readDataTransfer } from './file-tree.js';
import { needsPng, pngPathFor, formatWarning, pastedItems } from './import-formats.js';
import { BLANK, loadExampleIndex, loadTemplateFiles } from './templates.js';
import FIRST_RUN from './first-run-text.js';
import { buildLove, buildWebExport, unzipToProjectFiles, slugify } from './exporter.js';
import { withCupid, isShippedCupid, CUPID_PATH, cupidLibText } from './cupid-lib.js';
import { forgetSave } from './game-saves.js';
import { createShareLink, readShareHash } from './share.js';
import { checkProject } from './compat.js';
import { account, accountRequest, connectGithub, isGithubRequired, signIn, signOut } from './account.js';
import { publishDialog, published, fetchRemix, fetchOwnGame, linkGame, rememberRemix, changeCover } from './publish.js';
import { formatTime, trackDevlogSince, refreshStatus as refreshHackatimeStatus, trackedNames } from './hackatime.js';
import ShareLink from './components/ShareLink.vue';
import { reviewing, reviewShipId, fetchReviewCopy } from './review.js';

// A change here can't be swapped into a running editor: reload the page.
if (import.meta.hot) import.meta.hot.accept(() => location.reload());

const LS = {
  get(key, fallback = null) {
    try { const v = localStorage.getItem(key); return v === null ? fallback : JSON.parse(v); } catch { return fallback; }
  },
  set(key, value) {
    try { localStorage.setItem(key, JSON.stringify(value)); } catch { /* ignore */ }
  },
};

export { PHONE_QUERY };

export const state = reactive({
  // The open project. Entries are markRaw: their data is never watched.
  project: null,
  entries: new Map(), // path -> {path, kind, data}
  tabs: [],
  active: null,
  saved: new Map(), // path -> text as last saved (open text files)
  dirty: new Set(),
  errors: new Map(), // path -> {line, message}
  problems: [], // web compatibility errors and warnings from the last check
  api: null, // love-api.json (markRaw)
  hasRun: false,
  lastError: false,

  // The shell
  booting: true,
  firstRun: false, // no projects: the first-run screen (EditorFirstRun.vue) shows, and no project is open
  sidebarVisible: LS.get('lws.sidebar', innerWidth > 860),
  emptyEditor: false, // "No file open"
  preview: null, // {entry, id}: a file shown in #preview
  cursor: '',
  indent: '',
  lang: '',
  engine: '',
  status: { text: '', id: 0 }, // the status bar's message (flashStatus)
  hackatime: null, // {text, on, title}
  runState: 'idle', // the runner's: idle | loading | running | paused | stopped | crashed
  gameTitle: 'Game',
  dropping: false, // files are being dragged over the page
  assetTools: null, // the asset tools that make new files (markRaw), once they've loaded
  phone: matchMedia(PHONE_QUERY).matches, // phone.js keeps it current
  phoneView: 'code', // on a phone, the view that fills the screen: code | game | files | docs

  // The Cupid site
  user: null, // account()
  githubRequired: false, // whether the site requires connecting GitHub
  ysws: null, // {coins, verification, ships, ...} from /api/account/ysws
  coinsBump: false, // new coins: the counter lights up
  published: null, // what this project was published as (publish.js)
  devlogNudge: '', // the time since the last devlog, once it's 2 h or more
});

/** What app.js makes: {editor, runner, consolePanel, tree, assets, tracker}. */
export const parts = {
  editor: null,
  runner: null,
  consolePanel: null,
  tree: null,
  assets: null, // the sprite, sound and music editors (asset-host.js)
  tracker: null, // Hackatime (hackatime.js)
};

export async function loadApi() {
  try {
    // Bundled with the editor; loaded when it's needed.
    state.api = markRaw((await import('./love-api.json')).default);
    state.engine = `LÖVE ${state.api.version}`;
    attachCompletions();
  } catch (e) {
    console.warn('love-api.json could not be loaded', e);
  }
  try {
    // The docs for hovering a name and typing a call's arguments (code-docs.js).
    apiDocs = markRaw((await import('./api-docs.json')).default);
    attachCompletions();
  } catch (e) {
    console.warn('api-docs.json could not be loaded', e);
  }
}

let apiDocs = null;
let cupidText = null; // the shipped cupid.lua, for its functions' docs

export function attachCompletions() {
  const { editor } = parts;
  if (!editor || editor.kind !== 'codemirror') return;
  if (cupidText == null) cupidLibText().then((t) => { cupidText = t; }, () => {});
  // An open file's text in the editor, or the saved text.
  const textOf = (path) => {
    if (editor.has(path)) return editor.getText(path);
    const data = state.entries.get(path)?.data;
    return typeof data === 'string' ? data : null;
  };
  const source = createLoveCompletions(state.api, editor.cm, filePaths, () => editor.docs, textOf);
  editor.completionSource = source;
  editor.docs = createDocs({
    api: state.api, docs: apiDocs, inferType: source.inferType,
    sources: {
      paths: filePaths,
      // cupid.lua is the shipped library unless the project has its own.
      text: (path) => textOf(path) ?? (path === CUPID_PATH ? cupidText : null),
    },
  });
}

const filePaths = () => [...state.entries.values()].filter((e) => e.kind === 'file').map((e) => e.path);

// ---------------------------------------------------------------------------
// Projects

export async function openProject(id) {
  if (state.project && state.dirty.size) await saveAll({ quiet: true });
  const project = await fs.getProject(id);
  if (!project) return;
  // Projects from before Hackatime names were fixed keep the name they have now.
  if (!project.hackatime) {
    project.hackatime = project.name;
    await fs.updateProject(id, { hackatime: project.name });
  }
  clearWorkspace(project);
  state.firstRun = false;
  if (!reviewing) LS.set('lws.lastProject', id);

  state.gameTitle = project.name;
  document.title = `${project.name} · Cupid`;
  parts.tree.setProject(id);
  await dropShippedCupid();
  await refreshEntries();
  refreshPublished();

  const tabs = (project.tabs || []).filter((p) => state.entries.get(p)?.kind === 'file');
  if (!tabs.length && state.entries.has('main.lua')) tabs.push('main.lua');
  state.tabs = tabs;
  const active = tabs.includes(project.active) ? project.active : tabs[0];
  if (active) await openFile(active, { persist: false });
  else showEmptyEditor();
  parts.consolePanel.separator(`Opened ${project.name}`);
}

/** Closes what's open (the game, tabs, tools) and makes `project` (or none) the open one. */
function clearWorkspace(project) {
  parts.runner.destroy();
  for (const path of state.tabs) parts.editor.close(path);
  parts.assets.closeAll();
  Object.assign(state, { project, tabs: [], active: null, hasRun: false, lastError: false });
  onRunnerState('idle');
  state.saved.clear();
  state.dirty.clear();
  state.errors.clear();
}

/**
 * The project to open when the editor starts: the one that was open last.
 * With no projects (a new visitor, or someone who deleted them all), the
 * first-run screen instead.
 */
export async function openFirstProject() {
  const projects = await fs.listProjects();
  const last = LS.get('lws.lastProject');
  const target = projects.find((p) => p.id === last) || projects[0];
  if (target) await openProject(target.id);
  else showFirstRun();
}

/** No project is open: the first-run screen (components/EditorFirstRun.vue) asks how to start. */
function showFirstRun() {
  if (state.project) {
    clearWorkspace(null);
    state.entries = new Map();
    parts.tree.setEntries([]);
    showEmptyEditor();
    refreshPublished();
  }
  state.gameTitle = 'Game';
  document.title = 'Editor · Cupid';
  state.firstRun = true;
}

/**
 * The first-run screen's Start: creates a new project from the chosen
 * template (BLANK or an example from examples/index.json), the same way
 * the Projects dialog makes one.
 */
export async function startFirstGame(template, name) {
  try {
    await createFromTemplate(template || BLANK, name);
  } catch (e) {
    toast(FIRST_RUN.failed(e.message), { type: 'error' });
  }
}

/**
 * Removes the project's cupid.lua when it's an unchanged copy of a version
 * the editor shipped (from an older project, a remix or an imported .love):
 * the game then gets the latest version when it runs (cupid-lib.js). A
 * cupid.lua that someone changed stays.
 */
async function dropShippedCupid() {
  const data = await fs.readFile(state.project.id, CUPID_PATH);
  if (data !== undefined && await isShippedCupid(data)) await fs.deleteEntry(state.project.id, CUPID_PATH);
}

async function refreshEntries() {
  const list = await fs.listEntries(state.project.id);
  state.entries = new Map(list.map((e) => [e.path, markRaw(e)]));
  parts.tree.setEntries(list);
}

let persistTimer = 0;
function persistTabs() {
  clearTimeout(persistTimer);
  const id = state.project?.id;
  const data = { tabs: [...state.tabs], active: state.active };
  persistTimer = setTimeout(() => { if (id) fs.updateProject(id, data).catch(() => {}); }, 300);
}

/** Remembers the open tabs now (the page is going away). */
export function persistTabsNow() {
  if (state.project) fs.updateProject(state.project.id, { tabs: [...state.tabs], active: state.active }).catch(() => {});
}

/**
 * A name for a new project: not one that a project in this browser has, or
 * that already has coding time (a deleted project's, or one in another
 * browser), since the name is also its Hackatime project.
 */
async function uniqueProjectName(base) {
  const names = new Set((await fs.listProjects()).flatMap((p) => [p.name, p.hackatime].filter(Boolean)));
  const free = [];
  for (let i = 1; free.length < 10; i++) {
    const name = i === 1 ? base : `${base} ${i}`;
    if (!names.has(name)) free.push(name);
  }
  const tracked = await trackedNames(free);
  const name = free.find((n) => !tracked.has(n));
  if (name) return name;
  for (let i = 11; ; i++) if (!names.has(`${base} ${i}`) && !tracked.has(`${base} ${i}`)) return `${base} ${i}`;
}

export async function createFromTemplate(template, name) {
  const files = await loadTemplateFiles(template);
  const project = await fs.createProject(await uniqueProjectName(name || template.name), files);
  // An example can choose the files that open first (examples/index.json).
  const open = (template.open || []).filter((p) => p in files);
  if (open.length) await fs.updateProject(project.id, { tabs: open, active: open[0] });
  await openProject(project.id);
  toast(`Created “${project.name}”`, { type: 'success' });
  return project;
}

/** Opens a project from the page's address (#project=, #edit=, #remix=, #template= or a share link), if it has one. */
export async function openFromHash() {
  return (await openProjectHash()) || (await importOwnGameHash()) || (await importRemixHash()) || (await importTemplateHash()) || (await importShareHash());
}

/** <editor>#project=<id>: opens a project saved in this browser. */
async function openProjectHash() {
  const m = /[#&]project=([\w-]+)/.exec(location.hash);
  if (!m) return false;
  history.replaceState(null, '', location.pathname + location.search);
  const project = await fs.getProject(m[1]);
  if (!project) {
    toast('That project is no longer saved in this browser.', { type: 'error' });
    return false;
  }
  await openProject(project.id);
  return true;
}

async function importShareHash() {
  const shared = await readShareHash();
  if (!shared) return false;
  history.replaceState(null, '', location.pathname + location.search);
  const project = await fs.createProject(await uniqueProjectName(shared.name), shared.files);
  await openProject(project.id);
  toast(`Opened shared project “${project.name}”`, { type: 'success' });
  return true;
}

/** <editor>#template=<id>: a new project from one of the examples. */
async function importTemplateHash() {
  const m = /[#&]template=([\w-]+)/.exec(location.hash);
  if (!m) return false;
  history.replaceState(null, '', location.pathname + location.search);
  const template = (await loadExampleIndex()).find((t) => t.id === m[1]);
  if (!template) {
    toast(`The editor has no example called “${m[1]}”.`, { type: 'error' });
    return false;
  }
  await createFromTemplate(template);
  return true;
}

/**
 * <editor>#edit=<id>: your own game, from the site, as a project that updates
 * it. For a browser that doesn't have the project anymore (the game page
 * links here then).
 */
async function importOwnGameHash() {
  const m = /[#&]edit=([\w-]+)/.exec(location.hash);
  if (!m) return false;
  history.replaceState(null, '', location.pathname + location.search);
  let r;
  try {
    r = await fetchOwnGame(null, m[1]);
  } catch (e) {
    toast(e.status === 401 ? 'Sign in on the site first, then open the game again.' : e.message, { type: 'error', timeout: 6000 });
    return false;
  }
  const project = await fs.createProject(await uniqueProjectName(r.name), r.files);
  linkGame(project.id, r.game);
  await openProject(project.id);
  toast(`This is “${r.game.title}” as it is on the site. Posting a devlog from here updates it.`, { type: 'success', timeout: 6000 });
  return true;
}

async function importRemixHash() {
  const m = /[#&]remix=([\w-]+)/.exec(location.hash);
  if (!m) return false;
  history.replaceState(null, '', location.pathname + location.search);
  const r = await fetchRemix(null, m[1]);
  const project = await fs.createProject(await uniqueProjectName(r.name), r.files);
  rememberRemix(project.id, r.remixOf);
  await openProject(project.id);
  toast(`This is a copy of “${r.title}” that you can change.`, { type: 'success' });
  return true;
}

export async function openArchiveAsProject(file) {
  try {
    const files = await unzipToProjectFiles(new Uint8Array(await file.arrayBuffer()));
    if (!Object.keys(files).length) throw new Error('The archive is empty.');
    const name = file.name.replace(/\.(love|zip)$/i, '') || 'Imported game';
    const project = await fs.createProject(await uniqueProjectName(name), files);
    await openProject(project.id);
    toast(`Imported ${Object.keys(files).length} files from ${file.name}`, { type: 'success' });
    if (!files['main.lua']) toast('This archive has no main.lua at its root, so it will not run as is.', { type: 'error', timeout: 6000 });
  } catch (e) {
    toast(`Could not open ${file.name}: ${e.message}`, { type: 'error', timeout: 6000 });
  }
}

function validateProjectName(name) {
  if (!name) return 'Please enter a name.';
  if (name.length > 80) return 'That name is too long.';
  return '';
}

/** What the Projects dialog (projects-dialog.js) can do. Rename, duplicate and remove resolve with the new list (null: nothing changed). */
const projectActions = {
  current: () => state.project?.id,
  open: (p) => openProject(p.id),
  async create(template, name) {
    try {
      await createFromTemplate(template, name);
    } catch (e) {
      toast(`Could not create the project: ${e.message}`, { type: 'error' });
    }
  },
  async rename(p) {
    const name = await promptDialog({ title: 'Rename project', label: 'Name', value: p.name, okLabel: 'Rename', validate: validateProjectName });
    if (!name) return null;
    await fs.updateProject(p.id, { name });
    if (p.id === state.project?.id) {
      state.project.name = name;
      document.title = `${name} · Cupid`;
    }
    return fs.listProjects();
  },
  async duplicate(p) {
    if (p.id === state.project?.id) await saveAll({ quiet: true });
    await fs.duplicateProject(p.id, await uniqueProjectName(`${p.name} copy`));
    const list = await fs.listProjects();
    toast(`Duplicated “${p.name}”`, { type: 'success' });
    return list;
  },
  async remove(p) {
    const ok = await confirmDialog({
      title: 'Delete project?',
      message: `“${p.name}” and all of its files will be deleted from this browser. This cannot be undone.`,
      okLabel: 'Delete project', danger: true,
    });
    if (!ok) return null;
    const current = p.id === state.project?.id;
    await fs.deleteProject(p.id);
    forgetSave(saveKeyOf(p.id));
    const list = await fs.listProjects();
    if (!list.length) showFirstRun(); // the Projects dialog closes for it
    else if (current) await openProject(list[0].id);
    toast(`Deleted “${p.name}”`);
    return list;
  },
};

/**
 * The review editor's one project (review.js): the ship's files, in memory.
 * Its id stays the same for the ship, so the game's saves (cupid.save) are
 * there again the next time the ship is opened.
 */
export async function openReviewCopy() {
  try {
    const { ship, files } = await fetchReviewCopy(unzipToProjectFiles);
    const project = await fs.createProject(`${ship.gameTitle} v${ship.gameVersion}`, files, [], `review-${reviewShipId}`);
    await openProject(project.id);
  } catch (e) {
    parts.consolePanel.error(e.message);
    toast(e.message, { type: 'error', timeout: 8000 });
  }
}

export async function openProjectsDialog() {
  if (reviewing) return;
  const [projects, examples] = await Promise.all([fs.listProjects(), loadExampleIndex()]);
  const res = await openProjects({ projects, templates: [BLANK, ...examples], actions: projectActions });
  if (res === 'open-archive') pickFiles('open-project');
}

// ---------------------------------------------------------------------------
// Tabs & files

function isText(path) {
  return typeof state.entries.get(path)?.data === 'string';
}

export async function openFile(path, { line, focus = false, persist = true } = {}) {
  const { editor, assets } = parts;
  const entry = state.entries.get(path);
  if (!entry || entry.kind !== 'file') {
    toast(`“${path}” does not exist in this project.`, { type: 'error' });
    return;
  }
  if (!state.tabs.includes(path)) {
    const i = state.tabs.indexOf(state.active);
    state.tabs.splice(i < 0 ? state.tabs.length : i + 1, 0, path);
  }
  state.active = path;
  state.emptyEditor = false;
  if (state.phone) setPhoneView('code');

  if (assets.toolFor(path)) {
    editor.hide();
    hidePreview();
    if (!assets.show(path)) showPreview(entry);
    state.cursor = '';
  } else if (typeof entry.data === 'string') {
    assets.hide();
    hidePreview();
    if (!editor.has(path)) state.saved.set(path, entry.data);
    editor.open(path, entry.data);
    const marks = state.errors.get(path);
    if (marks) editor.setError(path, marks);
    if (line) editor.gotoLine(line);
    else if (focus) editor.focus();
  } else {
    assets.hide();
    editor.hide();
    showPreview(entry);
    state.cursor = '';
  }
  state.lang = languageLabel(path, entry.data);
  parts.tree.setActive(path);
  if (persist) persistTabs();
}

export async function closeTab(path) {
  if (!path || !state.tabs.includes(path)) return;
  if (state.dirty.has(path)) {
    const res = await openDialog({
      title: 'Save changes?',
      body: vh('p', { class: 'dialog-message' }, `“${baseName(path)}” has unsaved changes.`),
      actions: [
        { label: "Don't save", value: 'discard', ghost: true, left: true },
        { label: 'Cancel', value: null },
        { label: 'Save', value: 'save', primary: true, submit: true },
      ],
    });
    if (!res) return;
    if (res === 'save') await saveFile(path);
  }
  const i = state.tabs.indexOf(path);
  state.tabs.splice(i, 1);
  parts.editor.close(path);
  parts.assets.close(path);
  state.saved.delete(path);
  state.dirty.delete(path);
  if (state.active === path) {
    state.active = null;
    const next = state.tabs[Math.min(i, state.tabs.length - 1)];
    if (next) await openFile(next);
    else showEmptyEditor();
  }
  parts.tree.render();
  persistTabs();
}

function showEmptyEditor() {
  state.active = null;
  parts.editor?.hide();
  parts.assets?.hide();
  hidePreview();
  state.emptyEditor = true;
  state.cursor = '';
  state.lang = '';
  parts.tree.setActive(null);
  persistTabs();
}

export function cycleTab(dir) {
  if (state.tabs.length < 2) return;
  const i = state.tabs.indexOf(state.active);
  openFile(state.tabs[(i + dir + state.tabs.length) % state.tabs.length]);
}

let autoSaveTimer = 0;
export function onEditorChange(path) {
  if (!path) return;
  if (settings.get('autoSave') === 'delay') {
    clearTimeout(autoSaveTimer);
    autoSaveTimer = setTimeout(() => saveAll({ quiet: true, auto: true }), 1000);
  }
  const wasDirty = state.dirty.has(path);
  const isDirty = parts.editor.getText(path) !== state.saved.get(path);
  if (wasDirty === isDirty) return;
  if (isDirty) state.dirty.add(path);
  else state.dirty.delete(path);
  parts.tree.render();
}

/** The code editor's cursor moved. */
export function onCursor(line, col, sel) {
  state.cursor = `Ln ${line}, Col ${col}${sel > 1 ? ` (${sel} cursors)` : ''}`;
}

/** auto: an auto save while typing, which leaves trailing spaces and the last line alone. */
async function saveFile(path, { auto = false } = {}) {
  const { editor, assets, tracker } = parts;
  if (assets.has(path)) {
    await assets.save(path);
    tracker?.saved(path);
    return true;
  }
  if (!editor.has(path)) return false;
  if (!auto) editor.normalize(path, { trim: settings.get('trimWhitespaceOnSave'), finalNewline: settings.get('finalNewlineOnSave') });
  const text = editor.getText(path);
  await fs.writeFile(state.project.id, path, text);
  const entry = state.entries.get(path);
  if (entry) entry.data = text;
  state.saved.set(path, text);
  state.dirty.delete(path);
  tracker?.saved(path, { auto });
  return true;
}

export async function saveAll({ quiet = false, auto = false } = {}) {
  const paths = [...state.dirty];
  for (const p of paths) await saveFile(p, { auto });
  if (paths.length) {
    parts.tree.render();
    if (!quiet) flashStatus(`Saved ${paths.length} file${paths.length === 1 ? '' : 's'}`);
  }
  return paths.length;
}

async function saveActive() {
  if (!state.active) return;
  if (parts.assets.has(state.active)) {
    try {
      await saveFile(state.active);
      flashStatus(`Saved ${baseName(state.active)}`);
      parts.tree.render();
    } catch (e) {
      toast(`Couldn't save ${baseName(state.active)}: ${e.message}`, { type: 'error' });
    }
    return;
  }
  if (!isText(state.active)) return;
  await saveFile(state.active);
  parts.tree.render();
  flashStatus(`Saved ${baseName(state.active)}`);
  if (settings.get('autorun')) run({ focus: false });
}

/** Auto save when you leave the code editor or the page. */
export function saveOnLeave() {
  if (settings.get('autoSave') === 'blur' && state.dirty.size) saveAll({ quiet: true });
}

let statusTimer = 0;
/** A short message on the left of the status bar. */
export function flashStatus(text) {
  state.status = { text, id: state.status.id + 1 };
  clearTimeout(statusTimer);
  statusTimer = setTimeout(() => { state.status.text = ''; }, 2500);
}

// Binary previews (components/EditorPreview.vue draws them).
let previewId = 0;

function hidePreview() {
  state.preview = null;
}

function showPreview(entry) {
  state.preview = { entry: markRaw(entry), id: ++previewId };
}

// ---------------------------------------------------------------------------
// File operations

const INVALID_NAME = /[\\:*?"<>|]/;

function validatePath(path, { allowExisting = null } = {}) {
  if (!path) return 'Please enter a name.';
  if (INVALID_NAME.test(path)) return 'Names cannot contain \\ : * ? " < > |';
  if (path.split('/').some((s) => !s || s === '.' || s === '..')) return 'That is not a valid path.';
  if (state.entries.has(path) && path !== allowExisting) return `“${path}” already exists.`;
  return '';
}

const joinPath = (dir, name) => (dir ? `${dir}/${name}` : name);

export async function newFile(dir = '') {
  const defaultName = state.entries.has(joinPath(dir, 'untitled.lua')) ? '' : 'untitled.lua';
  const name = await promptDialog({
    title: 'New file', label: dir ? `In ${dir}/` : 'File name (use / for folders)', value: defaultName, placeholder: 'player.lua', okLabel: 'Create',
    selectBase: true, validate: (v) => validatePath(fs.normalizePath(joinPath(dir, v))),
  });
  if (!name) return;
  const path = fs.normalizePath(joinPath(dir, name));
  await fs.writeFile(state.project.id, path, '');
  await refreshEntries();
  await openFile(path, { focus: true });
}

export async function newFolder(dir = '') {
  const name = await promptDialog({
    title: 'New folder', label: dir ? `In ${dir}/` : 'Folder name', placeholder: 'assets', okLabel: 'Create',
    validate: (v) => validatePath(fs.normalizePath(joinPath(dir, v))),
  });
  if (!name) return;
  const path = fs.normalizePath(joinPath(dir, name));
  await fs.createDir(state.project.id, path);
  parts.tree.expanded.add(path);
  parts.tree.reveal(`${path}/x`, false);
  await refreshEntries();
}

function remapPaths(moved) {
  for (const [from, to] of moved) {
    const ti = state.tabs.indexOf(from);
    if (ti >= 0) state.tabs[ti] = to;
    if (state.active === from) state.active = to;
    for (const map of [state.saved, state.errors]) {
      if (map.has(from)) { map.set(to, map.get(from)); map.delete(from); }
    }
    if (state.dirty.delete(from)) state.dirty.add(to);
    parts.editor.rename(from, to);
    parts.assets.rename(from);
  }
}

export async function renameEntry(path, kind) {
  const name = await promptDialog({
    title: kind === 'dir' ? 'Rename folder' : 'Rename file', label: 'New name', value: baseName(path), okLabel: 'Rename', selectBase: kind !== 'dir',
    validate: (v) => validatePath(fs.normalizePath(joinPath(dirName(path), v)), { allowExisting: path }),
  });
  if (!name) return;
  const to = fs.normalizePath(joinPath(dirName(path), name));
  if (to === path) return;
  await doMove(path, to);
}

export async function moveEntry(from, toDir) {
  const to = joinPath(toDir, baseName(from));
  if (state.entries.has(to)) {
    toast(`“${to}” already exists.`, { type: 'error' });
    return;
  }
  await doMove(from, to);
  if (toDir) parts.tree.toggle(toDir, true);
}

async function doMove(from, to) {
  const { assets } = parts;
  try {
    // Asset tools keep their path: save what's moving first.
    for (const p of [...state.dirty]) if (assets.has(p) && (p === from || p.startsWith(`${from}/`))) await saveFile(p);
    const moved = await fs.renameEntry(state.project.id, from, to);
    remapPaths(moved);
    await refreshEntries();
    if (state.active && assets.toolFor(state.active) && !assets.has(state.active)) await openFile(state.active, { persist: false });
    if (state.active) {
      parts.tree.setActive(state.active);
      state.lang = languageLabel(state.active, state.entries.get(state.active)?.data);
    }
    persistTabs();
  } catch (e) {
    toast(e.message, { type: 'error' });
  }
}

export async function deleteEntry(path, kind) {
  const isDir = kind === 'dir';
  const inside = isDir ? [...state.entries.values()].filter((e) => e.kind === 'file' && e.path.startsWith(`${path}/`)).length : 0;
  const ok = await confirmDialog({
    title: isDir ? 'Delete folder?' : 'Delete file?',
    message: isDir
      ? `“${path}” and the ${inside} file${inside === 1 ? '' : 's'} in it will be deleted. This cannot be undone.`
      : `“${path}” will be deleted. This cannot be undone.`,
    okLabel: 'Delete', danger: true,
  });
  if (!ok) return;
  const affected = state.tabs.filter((p) => p === path || p.startsWith(`${path}/`));
  const wasActive = affected.includes(state.active);
  for (const p of affected) {
    state.dirty.delete(p);
    state.errors.delete(p);
    state.saved.delete(p);
    parts.editor.close(p);
    parts.assets.close(p);
  }
  state.tabs = state.tabs.filter((p) => !affected.includes(p));
  await fs.deleteEntry(state.project.id, path);
  await refreshEntries();
  if (wasActive) {
    state.active = null;
    if (state.tabs.length) await openFile(state.tabs[0]);
    else showEmptyEditor();
  }
  persistTabs();
  toast(`Deleted ${baseName(path)}`);
}

async function duplicateFile(path) {
  if (state.dirty.has(path)) await saveFile(path);
  const base = baseName(path);
  const dot = base.lastIndexOf('.');
  const stem = dot > 0 ? base.slice(0, dot) : base;
  const ext = dot > 0 ? base.slice(dot) : '';
  let n = 1;
  let target;
  do { target = joinPath(dirName(path), `${stem} copy${n > 1 ? ` ${n}` : ''}${ext}`); n++; } while (state.entries.has(target));
  await fs.writeFile(state.project.id, target, state.entries.get(path).data);
  await refreshEntries();
  await openFile(target);
}

function downloadFile(path) {
  const entry = state.entries.get(path);
  const data = parts.editor.has(path) ? parts.editor.getText(path) : entry.data;
  downloadBlob(new Blob([data], { type: mimeOf(path) }), baseName(path));
}

export function showTreeMenu(path, kind, point) {
  const dir = kind === 'dir' ? path : kind === 'file' ? dirName(path) : '';
  const items = [];
  if (kind === 'file') {
    items.push({ label: 'Open', icon: 'file', action: () => openFile(path, { focus: true }) }, '-');
  }
  items.push(
    { label: dir ? 'New file here…' : 'New file…', icon: 'filePlus', action: () => newFile(dir) },
    { label: dir ? 'New folder here…' : 'New folder…', icon: 'folderPlus', action: () => newFolder(dir) },
  );
  if (kind === 'root') items.push({ label: 'Import files…', icon: 'upload', action: () => importTarget('files', '') });
  if (kind !== 'root') {
    items.push('-', { label: 'Rename…', icon: 'pencil', shortcut: 'F2', action: () => renameEntry(path, kind) });
    if (kind === 'file') {
      items.push(
        { label: 'Duplicate', icon: 'copy', action: () => duplicateFile(path) },
        { label: 'Download', icon: 'download', action: () => downloadFile(path) },
      );
    } else {
      items.push({ label: 'Import files here…', icon: 'upload', action: () => importTarget('files', path) });
    }
    items.push('-', { label: 'Delete', icon: 'trash', danger: true, shortcut: 'Del', action: () => deleteEntry(path, kind) });
  }
  showMenu(point, items);
}

// ---------------------------------------------------------------------------
// Import

// The sidebar's file pickers (components/EditorSidebar.vue): files, folder,
// archive (unpacked into the project) and open-project (a .love or .zip
// opened as a new project).
let importDir = '';

function pickFiles(kind) {
  document.getElementById(`input-${kind}`)?.click();
}

function importTarget(type, dir) {
  importDir = dir;
  pickFiles(type);
}

/** Files chosen in one of the sidebar's file pickers. */
export async function filesPicked(kind, files) {
  if (kind === 'open-project') await openArchiveAsProject(files[0]);
  else if (kind === 'sheet') await importSheet(files[0]);
  else if (kind === 'folder') await importFiles(files.map((file) => ({ path: file.webkitRelativePath || file.name, file })), importDir);
  else await importFiles(files.map((file) => ({ path: file.name, file })), importDir);
}

/** A spritesheet: pick its frames (assets/sheet.js), saved as a new sprite in sprites/. */
async function importSheet(file) {
  if (!state.project || !file) return;
  const stem = file.name.replace(/\.[^.]+$/, '').replace(/[\\:*?"<>|]/g, '-') || 'sprite';
  let name = `sprites/${stem}.png`;
  for (let n = 2; state.entries.has(name); n++) name = `sprites/${stem}-${n}.png`;
  let res;
  try {
    const { importSheetDialog, sheetFromBytes } = await import('./assets/sheet.js');
    const sheet = await sheetFromBytes(new Uint8Array(await file.arrayBuffer()));
    res = await importSheetDialog({
      ui: { openDialog }, ...sheet, name,
      exists: (p) => state.entries.has(p), normalize: fs.normalizePath, validate: (p) => validatePath(p),
    });
  } catch (e) {
    toast(`Couldn't open ${file.name} as a spritesheet: ${e.message}`, { type: 'error' });
    return;
  }
  if (!res) return;
  await fs.writeFiles(state.project.id, { [res.path]: res.png });
  await refreshEntries();
  parts.tree.reveal(res.path);
  await openFile(res.path, { focus: true });
}

/** Files dropped on the page (not on the file tree). onGamePanel: a single .love or .zip there opens as a new project. */
export async function dropFiles(dataTransfer, onGamePanel) {
  const items = await readDataTransfer(dataTransfer);
  const archives = items.filter((i) => /\.(love|zip)$/i.test(i.path));
  // With no project open (the first-run screen), a .love opens wherever it lands.
  if (items.length === 1 && archives.length === 1 && (onGamePanel || !state.project)) {
    await openArchiveAsProject(archives[0].file);
    return;
  }
  await importFiles(items, '');
}

/**
 * Pictures and files pasted anywhere but in a text field, or in the sprite
 * editor (which draws a pasted picture on the sprite). Returns whether it
 * took them.
 */
export function pasteFiles(e) {
  const files = [...(e.clipboardData?.files || [])];
  const at = document.activeElement;
  if (!files.length || !state.project || state.firstRun || document.querySelector('dialog[open]')) return false;
  if (at?.closest?.('input, textarea, select, .sprite-tool')) return false;
  // Text from a spreadsheet or a document brings a picture of itself along: in the code, the text is what's meant.
  if (at?.closest?.('[contenteditable]') && e.clipboardData.types.includes('text/plain')) return false;
  importFiles(pastedItems(files, (p) => state.entries.has(p)));
  return true;
}

/**
 * Offers to turn pictures that LÖVE can't load (GIF, AVIF, ICO) into PNG
 * files. Changes `files` (path → data) in place.
 */
async function convertPictures(files) {
  const paths = Object.keys(files).filter((p) => needsPng(p) && files[p] instanceof Uint8Array);
  if (!paths.length) return;
  const one = paths.length === 1;
  const ok = await confirmDialog({
    title: one ? `Convert ${baseName(paths[0])} to PNG?` : `Convert ${paths.length} pictures to PNG?`,
    message: `LÖVE can’t load ${one ? `“${baseName(paths[0])}”` : `${paths.slice(0, 3).map(baseName).join(', ')}${paths.length > 3 ? ', …' : ''}`} as ${one ? 'it is' : 'they are'}, but it can load a PNG copy. An animated picture keeps only its first frame.`,
    okLabel: 'Convert to PNG', cancelLabel: 'Import without converting',
  });
  if (!ok) return;
  const [{ decodeImage }, { encodePNG }] = await Promise.all([import('./assets/sheet.js'), import('./assets/png.js')]);
  const failed = [];
  for (const path of paths) {
    try {
      const { width, height, data } = await decodeImage(files[path]);
      files[pngPathFor(path, (p) => p in files || state.entries.has(p))] = await encodePNG(data, width, height);
      delete files[path];
    } catch {
      failed.push(baseName(path));
    }
  }
  if (failed.length) toast(`Couldn’t convert ${failed.join(', ')}, so ${failed.length === 1 ? 'it was' : 'they were'} imported without converting.`, { type: 'error' });
}

/** items: [{path, file}] */
export async function importFiles(items, dir = '') {
  if (!items.length || !state.project) return;
  const files = {};
  try {
    const loose = {}; // not from an archive: a .love or .zip is a game that has what it needs
    for (const { path, file } of items) {
      const bytes = new Uint8Array(await file.arrayBuffer());
      if (/\.(love|zip)$/i.test(path)) {
        const unzipped = await unzipToProjectFiles(bytes);
        for (const [p, d] of Object.entries(unzipped)) files[fs.normalizePath(joinPath(dir, p))] = d;
      } else {
        loose[fs.normalizePath(joinPath(dir, path))] = classifyBytes(path, bytes);
      }
    }
    await convertPictures(loose);
    Object.assign(files, loose);
  } catch (e) {
    toast(`Import failed: ${e.message}`, { type: 'error' });
    return;
  }
  const paths = Object.keys(files);
  if (!paths.length) return;
  const existing = paths.filter((p) => state.entries.has(p));
  if (existing.length) {
    const ok = await confirmDialog({
      title: 'Replace files?',
      message: existing.length === 1
        ? `“${existing[0]}” already exists. Replace it?`
        : `${existing.length} files already exist (${existing.slice(0, 3).join(', ')}${existing.length > 3 ? ', …' : ''}). Replace them?`,
      okLabel: 'Replace', danger: true,
    });
    if (!ok) return;
  }
  await fs.writeFiles(state.project.id, files);
  await dropShippedCupid();
  await refreshEntries();
  // Refresh open buffers that were replaced.
  const { editor } = parts;
  for (const p of existing) {
    if (!editor.has(p)) continue;
    const data = files[p];
    if (typeof data === 'string') {
      editor.setText(p, data);
      state.saved.set(p, data);
      state.dirty.delete(p);
    } else {
      editor.close(p);
      state.saved.delete(p);
    }
  }
  if (state.active && existing.includes(state.active)) await openFile(state.active);
  toast(`Imported ${paths.length} file${paths.length === 1 ? '' : 's'}`, { type: 'success' });
  const warning = formatWarning(paths);
  if (warning) toast(warning, { type: 'info', timeout: 10000 });
  if (paths.length === 1) await openFile(paths[0]);
}

// ---------------------------------------------------------------------------
// Running

export async function collectFiles() {
  await saveAll({ quiet: true });
  return fs.getAllFiles(state.project.id);
}

const COMPAT_KIND = { error: 'danger', warning: 'warning', info: 'info' };

/** Logs web-compatibility issues; returns how many are errors. */
async function reportCompat(files) {
  let issues;
  try {
    issues = await checkProject(files);
  } catch (e) {
    console.warn('Compatibility check failed', e);
    return 0;
  }
  for (const i of issues) parts.consolePanel.info(`${i.path}:${i.line}: ${i.message}`, COMPAT_KIND[i.severity]);
  setProblems(issues);
  return issues.filter((i) => i.severity === 'error').length;
}

/** The status bar's summary of the last compatibility check: its errors and warnings. */
function setProblems(issues) {
  state.problems = issues.filter((i) => i.severity !== 'info');
}

export function showProblems() {
  const items = state.problems.map((i) => ({
    label: `${i.path}:${i.line}`, hint: i.message, icon: i.severity === 'error' ? 'alert' : 'info',
    run: () => openFile(i.path, { line: i.line, focus: true }),
  }));
  openPicker({ placeholder: 'Go to a web compatibility issue', items, emptyText: 'No issues' });
}

/** Where a project's game saves (cupid.save) are kept: game-saves.js. */
export function saveKeyOf(projectId) {
  return `project:${projectId}`;
}

export function forgetSaves() {
  if (!state.project) return;
  const size = forgetSave(saveKeyOf(state.project.id));
  toast(size ? `Forgot this project's saves (${formatBytes(size)}). The next run starts without them.` : 'This project has no saves to forget.');
}

/** The player options that come from the settings. */
export function runQuery() {
  const query = {};
  if (settings.get('scaleMode') !== 'fit') query.scale = settings.get('scaleMode');
  if (!settings.get('jit')) query.jit = '0';
  return query;
}

/** focus: give the game keyboard focus once it starts (not for auto-run). */
export async function run({ focus = settings.get('focusGameOnRun') } = {}) {
  if (!state.project) return;
  const { consolePanel } = parts;
  const files = await collectFiles();
  if (!files['main.lua']) {
    consolePanel.error('There is no main.lua at the root of the project. LÖVE needs one to start the game.');
    toast('Add a main.lua to run the game.', { type: 'error' });
    return;
  }
  if (state.phone) setPhoneView('game');
  if (settings.get('clearConsoleOnRun')) consolePanel.clear();
  consolePanel.separator(`Run · ${new Date().toLocaleTimeString()}`);
  state.errors.clear();
  parts.editor.clearErrors();
  state.lastError = false;
  state.hasRun = true;
  state.gameTitle = state.project.name;
  // require("cupid") works even when the project has no cupid.lua.
  let game;
  try {
    game = await withCupid(files);
  } catch (e) {
    consolePanel.error(e.message);
    toast('Reload the editor to run the game.', { type: 'error' });
    return;
  }
  parts.runner.run({ files: game }, { focus, query: runQuery(), saveKey: saveKeyOf(state.project.id) });
  if (settings.get('compatCheck')) reportCompat(files);
  else setProblems([]);
}

export function stop() {
  if (parts.runner.active) parts.runner.stop();
}

export function togglePause() {
  const { runner } = parts;
  if (runner.state === 'running' || runner.state === 'paused') runner.setPaused(runner.state !== 'paused');
}

/** Runner states in which a game is on the stage. */
export const isActiveRun = (s) => s === 'loading' || s === 'running' || s === 'paused' || s === 'crashed';

export function onRunnerState(s) {
  state.runState = s;
  if (!isActiveRun(s) && s !== 'idle') state.gameTitle = state.project?.name || 'Game';
}

export function onGameError(text) {
  parts.consolePanel.error(text);
  state.lastError = true;
  const isFile = (p) => state.entries.get(p)?.kind === 'file';
  const loc = findLocation(text, isFile);
  if (!loc) return;
  // Each file's marks: the error's line, and the line that called the
  // function that failed (often where the bad value came from).
  const marks = new Map([[loc.path, [{ line: loc.line, message: text.split('\n')[0] }]]]);
  const caller = findCaller(text, loc, isFile);
  if (caller) {
    const where = caller.path === loc.path ? `line ${loc.line}` : `${loc.path}:${loc.line}`;
    const message = caller.name ? `Called ${caller.name} here; it failed on ${where}.` : `Called the function that failed on ${where} from here.`;
    marks.set(caller.path, [...(marks.get(caller.path) ?? []), { line: caller.line, message, caller: true }]);
  }
  for (const [path, list] of marks) {
    state.errors.set(path, list);
    if (parts.editor.has(path)) parts.editor.setError(path, list);
  }
}

/** The game's window title changed (love.window.setTitle). */
export function onGameTitle(title) {
  state.gameTitle = title || state.project?.name || 'Game';
}

export async function popOutGame() {
  const win = openPopup();
  if (!win) {
    toast('The browser blocked the new window. Allow pop-ups for this site and try again.', { type: 'error', timeout: 6000 });
    return;
  }
  try {
    const files = await collectFiles();
    showInPopup(win, await buildLove(files), state.project.name, saveKeyOf(state.project.id));
  } catch (e) {
    win.close();
    toast(`Could not open the game: ${e.message}`, { type: 'error' });
  }
}

export function toggleGameFullscreen() {
  const { runner } = parts;
  if (document.fullscreenElement) document.exitFullscreen();
  else runner.host.requestFullscreen?.().then(() => runner.focus()).catch(() => toast('Fullscreen is not available here.', { type: 'error' }));
}

// ---------------------------------------------------------------------------
// Export & share

async function exportLove() {
  try {
    const files = await collectFiles();
    const bytes = await buildLove(files);
    downloadBlob(new Blob([bytes], { type: 'application/zip' }), `${slugify(state.project.name)}.love`);
    warnCompat(files);
    toast(`Exported ${slugify(state.project.name)}.love (${formatBytes(bytes.length)})`, { type: 'success' });
  } catch (e) {
    toast(`Export failed: ${e.message}`, { type: 'error' });
  }
}

async function exportWeb() {
  flashStatus('Building web export…');
  try {
    const files = await collectFiles();
    const bytes = await buildWebExport(files, state.project.name);
    downloadBlob(new Blob([bytes], { type: 'application/zip' }), `${slugify(state.project.name)}-web.zip`);
    warnCompat(files);
    toast(`Exported ${slugify(state.project.name)}-web.zip (${formatBytes(bytes.length)}). Upload it to itch.io as an HTML game.`, { type: 'success', timeout: 6000 });
  } catch (e) {
    toast(`Web export failed: ${e.message}`, { type: 'error' });
  }
}

async function warnCompat(files) {
  if (!settings.get('compatCheck')) return;
  parts.consolePanel.separator(`Web compatibility · ${new Date().toLocaleTimeString()}`);
  const errors = await reportCompat(files);
  if (errors) toast(`${errors} part${errors === 1 ? '' : 's'} of this game won't work on the web. See the console.`, { type: 'error', timeout: 6000 });
}

export async function share() {
  if (reviewing) return;
  let link;
  try {
    link = await createShareLink(state.project.name, await collectFiles());
  } catch (e) {
    await openDialog({
      title: 'Can’t create a share link',
      body: vh('p', { class: 'dialog-message' }, e.message),
      actions: [
        { label: 'Export .love', value: 'love', ghost: true, left: true },
        { label: 'OK', value: null, primary: true, submit: true },
      ],
    }).then((r) => r === 'love' && exportLove());
    return;
  }
  let copied = false;
  try {
    await navigator.clipboard.writeText(link.url);
    copied = true;
  } catch { /* show the dialog instead */ }
  await openDialog({
    title: 'Share link',
    body: vh(ShareLink, {
      url: link.url,
      message: `${copied ? 'Copied to your clipboard. ' : ''}Anyone with this link gets their own copy of “${state.project.name}” (${formatBytes(link.size)} compressed, stored entirely in the link).`,
    }),
    actions: [{ label: 'Done', value: null, primary: true, submit: true }],
    onOpen: (dlg) => dlg.querySelector('.share-box input')?.select(),
  });
}

/** anchor: the button the menu opens under. */
export function showExportMenu(anchor) {
  showMenu(anchor, [
    { heading: 'Export' },
    { label: 'Download .love', icon: 'package', action: exportLove },
    { label: 'Export for web (.zip for itch.io)', icon: 'globe', action: exportWeb },
    '-',
    { label: 'Open game in new window', icon: 'popout', action: popOutGame },
    { label: 'Copy share link', icon: 'link', action: share },
  ]);
}

export function showImportMenu(anchor) {
  showMenu(anchor, [
    { label: 'Import files…', icon: 'upload', action: () => importTarget('files', '') },
    { label: 'Import folder…', icon: 'folderUp', action: () => importTarget('folder', '') },
    { label: 'Import spritesheet…', icon: 'image', action: () => pickFiles('sheet') },
    { label: 'Unpack .love / .zip here…', icon: 'archive', action: () => importTarget('archive', '') },
    '-',
    { label: 'Open .love / .zip as new project…', icon: 'package', action: () => pickFiles('open-project') },
  ]);
}

// ---------------------------------------------------------------------------
// Commands, settings, palette

const alt = isMac ? '⌥' : 'Alt';

/**
 * Every command the user can run: shown in the command palette and in the
 * shortcuts list. `keys` is for display; handleShortcut does the matching.
 */
function commandList() {
  const m = modKey;
  return [
    ['Run', [
      { id: 'run', label: 'Run game', keys: [['F5'], [m, 'Enter']], icon: 'play', run: () => run() },
      { id: 'stop', label: 'Stop game', keys: [['Shift', 'F5']], icon: 'stop', run: stop },
      { id: 'pause', label: 'Pause or resume game', keys: [['F8']], icon: 'pause', run: togglePause },
      { id: 'autorun', label: () => `${settings.get('autorun') ? 'Turn off' : 'Turn on'} run after saving`, icon: 'zap', run: () => toggleSetting('autorun', 'Run after saving') },
      { id: 'fullscreen', label: 'Game fullscreen', icon: 'maximize', run: toggleGameFullscreen },
      { id: 'popout', label: 'Open game in a new window', icon: 'popout', run: popOutGame },
      { id: 'compat', label: 'Check web compatibility', icon: 'alert', run: async () => { await saveAll({ quiet: true }); parts.consolePanel.separator('Web compatibility'); const n = await reportCompat(await collectFiles()); if (!state.problems.length) flashStatus('No web compatibility issues'); else if (n) showProblems(); } },
    ]],
    ['Files', [
      { id: 'quickOpen', label: 'Go to file', keys: [[m, 'P']], icon: 'search', run: quickOpen },
      { id: 'symbol', label: 'Go to function in file', keys: [[m, 'Shift', 'O']], icon: 'hash', run: goToSymbol },
      { id: 'searchFiles', label: 'Search all files', keys: [[m, 'Shift', 'F']], icon: 'search', run: searchAllFiles },
      { id: 'save', label: 'Save', keys: [[m, 'S']], icon: 'save', run: saveActive },
      { id: 'saveAll', label: 'Save all', keys: [[m, 'Shift', 'S']], icon: 'save', run: () => saveAll() },
      { id: 'newFile', label: 'New file', keys: [[alt, 'N']], icon: 'filePlus', run: () => newFile('') },
      { id: 'newFolder', label: 'New folder', icon: 'folderPlus', run: () => newFolder('') },
      { id: 'closeTab', label: 'Close tab', keys: [[alt, 'W']], icon: 'x', run: () => closeTab(state.active) },
      { id: 'nextTab', label: 'Next tab', keys: [[alt, ']']], run: () => cycleTab(1) },
      { id: 'prevTab', label: 'Previous tab', keys: [[alt, '[']], run: () => cycleTab(-1) },
      { id: 'import', label: 'Import files', icon: 'upload', run: () => importTarget('files', '') },
      ...(parts.assets?.tools || []).filter((t) => t.newAsset).map((t) => ({ id: `new-${t.id}`, label: `New ${t.newAsset.label.toLowerCase()}`, icon: { sprite: 'palette', sfx: 'volume', music: 'music' }[t.id] || 'plus', run: () => newAsset(t) })),
    ]],
    ['Project', [
      { id: 'projects', label: 'Open project', keys: [[m, 'O']], icon: 'folderOpen', run: openProjectsDialog },
      { id: 'publish', label: 'Post a devlog (saves the game to Cupid)', icon: 'pencil', run: publish },
      { id: 'site', label: 'Open the Cupid site', icon: 'globe', run: () => openSite('/') },
      { id: 'share', label: 'Copy share link', icon: 'link', run: share },
      { id: 'exportLove', label: 'Download .love', icon: 'package', run: exportLove },
      { id: 'exportWeb', label: 'Export for web (.zip)', icon: 'globe', run: exportWeb },
    ]],
    ['Editor', [
      { id: 'find', label: 'Find', keys: [[m, 'F']], icon: 'search', run: () => parts.editor.openSearch() },
      { id: 'replace', label: 'Find and replace', keys: [[m, 'H']], run: () => parts.editor.openSearch() },
      { id: 'gotoLine', label: 'Go to line', keys: [[m, 'G']], run: goToLine },
      { id: 'wrap', label: () => `${settings.get('wordWrap') ? 'Turn off' : 'Turn on'} word wrap`, keys: [[alt, 'Z']], icon: 'wrap', run: () => toggleSetting('wordWrap', 'Word wrap') },
      { id: 'zoomIn', label: 'Increase font size', keys: [[m, '=']], run: () => zoomEditor(1) },
      { id: 'zoomOut', label: 'Decrease font size', keys: [[m, '-']], run: () => zoomEditor(-1) },
      { id: 'zoomReset', label: 'Reset font size', keys: [[m, '0']], run: () => zoomEditor(0) },
      { id: 'rename', label: 'Rename variable', keys: [['F2']], run: () => editorAction('renameAtCursor', 'Put the cursor on a name to rename it') },
      { id: 'reindent', label: 'Fix indentation', keys: [['Shift', alt, 'F']], run: () => editorAction('reindent') },
      { id: 'comment', label: 'Toggle comment', keys: [[m, '/']] },
      { id: 'complete', label: 'Show suggestions', keys: [['Ctrl', 'Space']] },
      { id: 'selectNext', label: 'Select next match', keys: [[m, 'D']] },
      { id: 'indent', label: 'Indent / outdent', keys: [['Tab'], ['Shift', 'Tab']] },
    ]],
    ['View', [
      { id: 'palette', label: 'Command palette', keys: [[m, 'Shift', 'P'], ['F1']], icon: 'command', run: commandPalette },
      { id: 'settings', label: 'Settings', keys: [[m, ',']], icon: 'settings', run: () => showSettings() },
      { id: 'shortcuts', label: 'Keyboard shortcuts', icon: 'keyboard', run: () => showSettings('shortcuts') },
      { id: 'sidebar', label: 'Toggle file panel', keys: [[m, 'B']], icon: 'sidebar', run: toggleSidebar },
      { id: 'theme', label: () => `Switch to ${document.documentElement.dataset.theme === 'dark' ? 'light' : 'dark'} theme`, icon: 'sun', run: () => settings.set('theme', document.documentElement.dataset.theme === 'dark' ? 'light' : 'dark') },
      { id: 'showGuide', label: 'Show Guide tab', icon: 'book', run: () => parts.consolePanel.setTab('guide') },
      { id: 'showDocs', label: 'Show Docs tab', icon: 'code', run: () => parts.consolePanel.setTab('docs') },
      { id: 'showConsole', label: 'Show Console tab', icon: 'terminal', run: () => parts.consolePanel.setTab('console') },
      { id: 'clearConsole', label: 'Clear console', icon: 'clear', run: () => parts.consolePanel.clear() },
      { id: 'copyConsole', label: 'Copy console output', icon: 'copy', run: () => parts.consolePanel.copyAll() },
    ]],
    ['Help', [
      { id: 'docs', label: 'LÖVE documentation', icon: 'book', run: () => window.open('https://love2d.org/wiki/Main_Page', '_blank', 'noopener') },
      { id: 'source', label: 'Cupid on GitHub', icon: 'globe', run: () => window.open('https://github.com/Mostlime12195/cupid', '_blank', 'noopener') },
    ]],
  ];
}

const labelOf = (c) => (typeof c.label === 'function' ? c.label() : c.label);

function commandPalette() {
  const items = [];
  for (const [group, cmds] of commandList()) {
    for (const c of cmds) if (c.run) items.push({ label: labelOf(c), hint: group, keys: c.keys, icon: c.icon || 'command', run: c.run });
  }
  openPicker({ placeholder: 'Type a command', items });
}

export function showSettings(section) {
  const shortcutGroups = commandList().map(([group, cmds]) => [group, cmds.filter((c) => c.keys).map((c) => ({ label: labelOf(c), keys: c.keys }))]).filter(([, rows]) => rows.length);
  openSettings({ section, shortcutGroups });
}

export function showHelpMenu(anchor) {
  showMenu(anchor, [
    { label: 'Command palette', icon: 'command', shortcut: `${modKey} Shift P`, action: commandPalette },
    { label: 'Keyboard shortcuts', icon: 'keyboard', action: () => showSettings('shortcuts') },
    '-',
    { label: 'Guides: make your first game', icon: 'book', action: () => openSite('/guides') },
    { label: 'How the Cupid YSWS works', icon: 'heart', action: () => openSite('/#faq') },
    { label: 'LÖVE documentation', icon: 'book', action: () => window.open('https://love2d.org/wiki/Main_Page', '_blank', 'noopener') },
    { label: 'cupid.lua reference', icon: 'code', action: () => openSite('/docs/cupid') },
    { label: 'Lua compatibility notes', icon: 'info', action: () => window.open('https://github.com/Mostlime12195/cupid#lua-compatibility', '_blank', 'noopener') },
    { label: 'Cupid on GitHub', icon: 'globe', action: () => window.open('https://github.com/Mostlime12195/cupid', '_blank', 'noopener') },
  ]);
}

function toggleSetting(key, label) {
  settings.set(key, !settings.get(key));
  flashStatus(`${label}: ${settings.get(key) ? 'on' : 'off'}`);
}

function zoomEditor(dir) {
  const size = dir === 0 ? 13 : Math.min(28, Math.max(9, settings.get('editorFontSize') + dir));
  settings.set('editorFontSize', size);
  flashStatus(`Font size ${size}px`);
}

export function goToLine() {
  parts.editor.openGotoLine();
}

export function applyAllSettings() {
  for (const [k, v] of Object.entries(settings.all())) onSettingChanged(k, v);
}

export function onSettingChanged(key, value) {
  const { editor, consolePanel } = parts;
  switch (key) {
    case 'editorFontSize':
      document.documentElement.style.setProperty('--editor-font-size', `${value}px`);
      editor?.remeasure();
      break;
    case 'consoleTab': consolePanel.setTab(value, { persist: false }); break;
    case 'consoleTimestamps': consolePanel.setTimestamps(value); break;
    case 'consoleWrap': consolePanel.setWrap(value); break;
    case 'autoSave': clearTimeout(autoSaveTimer); break;
    default: break;
  }
  if (['tabSize', 'insertSpaces', 'wordWrap', 'lineNumbers', 'highlightActiveLine', 'closeBrackets', 'autocomplete', 'showWhitespace', 'syntaxCheck'].includes(key)) {
    editor?.applySettings(settings.all());
  }
  if (key === 'tabSize' || key === 'insertSpaces') updateIndentStatus();
}

export function updateIndentStatus() {
  state.indent = settings.get('insertSpaces') ? `Spaces: ${settings.get('tabSize')}` : `Tab size: ${settings.get('tabSize')}`;
}

function quickOpen() {
  const files = filePaths();
  // Open tabs first (most useful when the query is empty), then the rest.
  const ordered = [...state.tabs.filter((p) => files.includes(p) && p !== state.active), ...files.filter((p) => !state.tabs.includes(p) || p === state.active)];
  openPicker({
    placeholder: 'Go to file',
    items: ordered.map((p) => ({ label: p, icon: iconFor(p, state.entries.get(p).data), run: () => openFile(p, { focus: true }) })),
    emptyText: 'No matching files',
  });
}

/** Functions defined in the open Lua file. */
function goToSymbol() {
  const path = state.active;
  if (!path || !path.endsWith('.lua') || !parts.editor.has(path)) {
    flashStatus('Open a Lua file to list its functions');
    return;
  }
  const items = [];
  const re = /^\s*(?:local\s+)?function\s+([\w.:]+)\s*\(|^\s*(?:local\s+)?([\w.:]+)\s*=\s*function\s*\(/;
  parts.editor.getText(path).split('\n').forEach((text, i) => {
    const m = re.exec(text);
    if (m) items.push({ label: m[1] || m[2], hint: `line ${i + 1}`, icon: 'hash', run: () => openFile(path, { line: i + 1, focus: true }) });
  });
  openPicker({ placeholder: `Go to function in ${baseName(path)}`, items, emptyText: 'No functions in this file' });
}

/** Runs one of the code editor's commands on the open file (from the command palette). */
function editorAction(name, failText) {
  const { editor } = parts;
  if (!state.active || !editor.has(state.active) || typeof editor[name] !== 'function') {
    flashStatus('Open a code file first');
    return;
  }
  // Let the palette give focus back to the editor first.
  setTimeout(() => {
    editor.focus();
    if (!editor[name]() && failText) flashStatus(failText);
  }, 0);
}

const SEARCH_LIMIT = 300;

/** Ctrl+Shift+F: every line in the project's text files that has the query in it (case doesn't matter). */
function searchAllFiles() {
  if (!state.project) return;
  const { editor } = parts;
  const files = filePaths()
    .filter((p) => isText(p) && (editor.has(p) || typeof state.entries.get(p)?.data === 'string'))
    .map((p) => ({ path: p, lines: (editor.has(p) ? editor.getText(p) : state.entries.get(p).data).split(/\r\n|\r|\n/) }));
  // The open file first.
  files.sort((a, b) => (b.path === state.active) - (a.path === state.active));
  const selected = editor.selectedText?.() || '';
  const search = (q) => {
    if (!q) return [];
    const needle = q.toLowerCase();
    const out = [];
    for (const { path, lines } of files) {
      for (let i = 0; i < lines.length && out.length < SEARCH_LIMIT; i++) {
        const col = lines[i].toLowerCase().indexOf(needle);
        if (col < 0) continue;
        const indent = lines[i].length - lines[i].trimStart().length;
        const label = lines[i].trim().slice(0, 200);
        const start = col - indent;
        const marks = [];
        for (let k = start; k < start + needle.length && k < label.length; k++) marks.push(k);
        const line = i + 1;
        out.push({
          item: {
            label, hint: `${path}:${line}`, icon: iconFor(path, state.entries.get(path)?.data),
            run: async () => {
              await openFile(path, { line, focus: true });
              editor.selectAt?.(line, col + 1, needle.length);
            },
          },
          marks,
        });
      }
    }
    return out;
  };
  openPicker({ placeholder: 'Search all files', items: [], search, initialQuery: selected, emptyText: 'No matches in this project' });
}

// ---------------------------------------------------------------------------
// Sidebar and keyboard

export function setSidebarVisible(visible, persist = true) {
  state.sidebarVisible = visible;
  if (persist) LS.set('lws.sidebar', visible);
}

export function toggleSidebar() {
  if (state.phone) setPhoneView(state.phoneView === 'files' ? 'code' : 'files');
  else setSidebarVisible(!state.sidebarVisible);
}

/** On a phone: show one view (code, game, files or docs). Focus in the
 *  view it leaves goes, so the touch keyboard closes. */
export function setPhoneView(view) {
  if (view === state.phoneView) return;
  const focused = document.activeElement;
  if (focused instanceof HTMLElement && focused.closest('#workspace')) focused.blur();
  state.phoneView = view;
}

/** Returns true when the event was a shortcut (and has been handled). */
export function handleShortcut(e, fromGame = false) {
  const mod = isMac ? e.metaKey : e.ctrlKey;
  const key = e.key;
  const lower = key.length === 1 ? key.toLowerCase() : key;
  if (document.querySelector('dialog[open]')) return key === 'F5' && !fromGame; // just block reloads
  if (state.firstRun) return false; // no project to run, save or search

  if (key === 'F5' && !mod) { if (e.shiftKey) stop(); else run(); return true; }
  if (mod && key === 'Enter') { run(); return true; }
  if (key === 'F8') { togglePause(); return true; }
  if (mod && lower === 's') { if (e.shiftKey) saveAll(); else saveActive(); return true; }
  if (fromGame) return false;

  if (key === 'F1' || (mod && e.shiftKey && lower === 'p')) { commandPalette(); return true; }
  if (mod && !e.shiftKey && key === ',') { showSettings(); return true; }
  if (mod && e.shiftKey && lower === 'o') { goToSymbol(); return true; }
  if (mod && e.shiftKey && !e.altKey && lower === 'f') { searchAllFiles(); return true; }
  if (mod && !e.altKey && (key === '=' || key === '+')) { zoomEditor(1); return true; }
  if (mod && !e.altKey && key === '-') { zoomEditor(-1); return true; }
  if (mod && !e.altKey && key === '0') { zoomEditor(0); return true; }
  if (e.altKey && !mod && e.code === 'KeyZ') { toggleSetting('wordWrap', 'Word wrap'); return true; }
  if (mod && !e.shiftKey && lower === 'p') { quickOpen(); return true; }
  if (mod && !e.shiftKey && lower === 'o') { openProjectsDialog(); return true; }
  if (mod && !e.shiftKey && lower === 'b') { toggleSidebar(); return true; }
  if (e.altKey && !mod && e.code === 'KeyW') { closeTab(state.active); return true; }
  if (e.altKey && !mod && e.code === 'KeyN') { newFile(''); return true; }
  if (e.altKey && !mod && e.code === 'BracketRight') { cycleTab(1); return true; }
  if (e.altKey && !mod && e.code === 'BracketLeft') { cycleTab(-1); return true; }
  return false;
}

// ---------------------------------------------------------------------------
// Asset tools: new sprites, sounds and songs

/** A tool wrote a file (its own, or a baked .wav next to it). */
export async function writeFromTool(path, data) {
  if (!state.project) return;
  const isNew = state.entries.get(path)?.kind !== 'file';
  await fs.writeFile(state.project.id, path, data);
  if (isNew) await refreshEntries();
  else {
    state.entries.get(path).data = data;
    parts.tree.render();
  }
}

/** A tool's file has unsaved changes, or not anymore. */
export function setToolDirty(path, dirty) {
  if (dirty) state.dirty.add(path);
  else state.dirty.delete(path);
  parts.tree.render();
}

export async function newAsset(tool) {
  if (!state.project) return;
  const { folder, ext, label } = tool.newAsset;
  const stem = label.toLowerCase().replace(/\s+/g, '-');
  let n = 1;
  let guess;
  do { guess = `${stem}${n > 1 ? `-${n}` : ''}`; n++; } while (state.entries.has(`${folder}/${guess}${ext}`));
  const withExt = (v) => (v.toLowerCase().endsWith(ext) ? v : `${v}${ext}`);
  const name = await promptDialog({
    title: `New ${label.toLowerCase()}`, label: `File name, in ${folder}/`, value: `${guess}${ext}`, okLabel: 'Create', selectBase: true,
    validate: (v) => validatePath(fs.normalizePath(`${folder}/${withExt(v)}`)),
  });
  if (!name) return;
  const path = fs.normalizePath(`${folder}/${withExt(name)}`);
  try {
    const files = await tool.newAsset.create(path.slice(0, -ext.length));
    await fs.writeFiles(state.project.id, files);
  } catch (e) {
    toast(`Couldn't create ${baseName(path)}: ${e.message}`, { type: 'error' });
    return;
  }
  await refreshEntries();
  parts.tree.reveal(path);
  await openFile(path, { focus: true });
}

// ---------------------------------------------------------------------------
// The Cupid site: account, coins, publishing, Hackatime

export const siteUrl = () => String(settings.get('platformUrl') || '').replace(/\/+$/, '');
const openSite = (path) => window.open(`${siteUrl()}${path}`, '_blank', 'noopener');
const COINS_KEY = 'cupid-editor.coins';

/** The coin balance. Older sites call the currency hearts. */
export const coinsOf = (data) => {
  const n = Number(data?.coins ?? data?.hearts);
  return Number.isFinite(n) ? n : null;
};

/** The coin balance to show. */
export const coins = () => coinsOf(state.ysws) ?? coinsOf(state.user) ?? 0;

// The nudge on the Post devlog button counts from the project's last devlog
// (when it was last posted from this browser), or from the start.
trackDevlogSince(() => (state.project ? published(state.project.id)?.updatedAt || 0 : null));

/** What this project was published as, for the Post devlog button. */
export function refreshPublished() {
  state.published = state.project ? published(state.project.id) : null;
}

/** Who's signed in (account.js), for the top bar. */
export function refreshUser() {
  state.user = account();
  state.githubRequired = isGithubRequired();
}

export async function publish() {
  if (!state.project || reviewing) return;
  let files;
  try {
    files = await collectFiles();
  } catch (e) {
    toast(e.message, { type: 'error' });
    return;
  }
  if (!files['main.lua']) {
    toast('Add a file called main.lua at the top of the project before you post. LÖVE needs it to start the game.', { type: 'error', timeout: 6000 });
    return;
  }
  if (settings.get('compatCheck')) {
    const errors = await reportCompat(files);
    if (errors) toast(`${errors} part${errors === 1 ? '' : 's'} of this game won't work on the web. See the console.`, { type: 'error', timeout: 6000 });
  }
  // A hidden game may not draw, and the screenshot waits for its next frame.
  if (state.phone && isActiveRun(state.runState)) setPhoneView('game');
  const res = await publishDialog({ project: toRaw(state.project), files, screenshot: () => parts.runner.screenshot() });
  refreshPublished();
  refreshUser();
  if (res?.id) {
    refreshYsws();
    refreshHackatimeStatus();
  }
}

/** Sign in with Hack Club (from a click: it opens a window). */
export function signInToSite() {
  signIn().catch((e) => toast(e.message, { type: 'error' }));
}

/** Connect GitHub (from a click: opens the OAuth popup). */
export function connectGithubToSite() {
  connectGithub().then((u) => {
    if (u?.github) {
      refreshUser();
      toast('GitHub is connected. Cupid will create repositories for your games automatically.', { type: 'success' });
    }
  }).catch((e) => toast(e.message, { type: 'error' }));
}

/**
 * Makes a screenshot of the running game the published game's cover, after
 * showing it. (Any picture can be the cover: the game's page takes uploads.)
 */
async function changeCoverFromGame() {
  if (!state.project || !isActiveRun(state.runState)) {
    toast('Run the game first. The cover is a screenshot of it.', { type: 'info' });
    return;
  }
  // A hidden game may not draw, and the screenshot waits for its next frame.
  if (state.phone) setPhoneView('game');
  const shot = await parts.runner.screenshot().catch(() => null);
  if (!shot) {
    toast('Couldn’t take a screenshot of the game. Try again while it runs.', { type: 'error' });
    return;
  }
  const url = URL.createObjectURL(shot);
  try {
    const ok = await confirmDialog({
      title: 'Change cover',
      message: h('span', { class: 'cover-preview' }, h('img', { src: url, alt: 'Screenshot of the game' }), 'This screenshot of your game will be its cover on the site.'),
      okLabel: 'Use as cover',
    });
    if (!ok) return;
    await changeCover(state.project.id, shot);
    toast('Changed the cover.', { type: 'success' });
  } catch (e) {
    toast(e.message, { type: 'error' });
  } finally {
    URL.revokeObjectURL(url);
  }
}

/** The account menu's items, without Sign out (the ⋯ menu has them too). */
function accountItems() {
  const user = state.user;
  const p = state.project && published(state.project.id);
  const pending = (state.ysws?.ships || []).filter((x) => x.status === 'pending').length;
  const n = coins();
  const needsGh = state.githubRequired && !user.github;
  return [
    { heading: `@${user.username}${user.verified === false ? ' · not verified yet' : ''}` },
    needsGh ? { label: 'Connect GitHub', icon: 'github', shortcut: 'required', action: connectGithubToSite } : null,
    p ? { label: 'This game\'s page (ship it here)', icon: 'rocket', action: () => window.open(p.url, '_blank', 'noopener') } : null,
    p ? { label: 'Change cover', icon: 'image', action: changeCoverFromGame } : null,
    { label: 'Your games and ships', icon: 'user', shortcut: pending ? `${pending} in review` : undefined, action: () => openSite('/account') },
    { label: `Shop · ${n} coin${n === 1 ? '' : 's'}`, icon: 'coin', action: () => openSite('/shop') },
  ];
}

const signOutItem = () => ({ label: 'Sign out', icon: 'logOut', action: () => signOut() });

export function showAccountMenu(anchor) {
  if (!state.user) return;
  showMenu(anchor, [...accountItems(), '-', signOutItem()].filter(Boolean));
}

/** On a phone, the top bar's ⋯ button: what doesn't fit on the bar. */
export function showMoreMenu(anchor) {
  const user = state.user;
  showMenu(anchor, [
    { label: 'Post devlog', icon: 'pencil', shortcut: state.devlogNudge || undefined, action: publish },
    { label: 'Copy share link', icon: 'link', action: share },
    { label: 'Download .love', icon: 'package', action: exportLove },
    { label: 'Export for web (.zip for itch.io)', icon: 'globe', action: exportWeb },
    '-',
    ...(user ? accountItems() : [{ label: 'Sign in', icon: 'user', action: signInToSite }]),
    '-',
    { label: 'Help', icon: 'help', action: () => showHelpMenu(anchor) },
    { label: 'Settings', icon: 'settings', action: () => showSettings() },
    user ? '-' : null,
    user ? signOutItem() : null,
  ].filter(Boolean));
}

/** Asks the site for the coin balance and ships; celebrates new coins. */
let yswsTimer = 0;
let bumpTimer = 0;
export async function refreshYsws() {
  clearTimeout(yswsTimer);
  yswsTimer = setTimeout(refreshYsws, 5 * 60_000);
  if (!account()) { state.ysws = null; return; }
  let ysws;
  try {
    ysws = await accountRequest('/api/account/ysws');
  } catch {
    return; // offline, or an older site: keep what we have
  }
  state.ysws = ysws;
  if (typeof ysws.githubRequired === 'boolean') state.githubRequired = ysws.githubRequired;
  const key = `${COINS_KEY}:${siteUrl()}:${account()?.username}`;
  const before = LS.get(key, null);
  const now = coinsOf(ysws) ?? 0;
  LS.set(key, now);
  refreshUser();
  if (before !== null && now > Number(before)) {
    const got = now - Number(before);
    state.coinsBump = true;
    clearTimeout(bumpTimer);
    bumpTimer = setTimeout(() => { state.coinsBump = false; }, 1500);
    toast(`A reviewer approved your game, and you got ${got} coin${got === 1 ? '' : 's'}.`, { type: 'success', timeout: 6000 });
  }
}

function siteHostName() {
  try {
    return new URL(siteUrl()).host;
  } catch {
    return 'the Cupid site';
  }
}

// Today's time, as the site keeps it (hackatime.js), and what it still needs.
export function showHackatimeStatus(s) {
  const host = siteHostName();
  const set = (text, title, on = true) => { state.hackatime = { text, title, on }; };
  if (!s || s.error) {
    set('Time not saved', s?.error ? `${s.error} Your coding time is only kept while ${host} can be reached.` : 'Checking your coding time…', false);
    return;
  }
  // Two hours on the project since its last devlog: the Post devlog button says so.
  if ('sinceDevlog' in s) state.devlogNudge = s.sinceDevlog >= 2 * 3600 ? formatTime(s.sinceDevlog) : '';
  const today = `${formatTime(s.seconds)} today`;
  if (!s.signedIn) {
    set(`${today} · sign in`, `Your coding time is kept on ${host}. Sign in and connect Hackatime, and all of it is sent there, earlier time too. Click for Hackatime settings.`, false);
  } else if (s.hackatime === 'connected') {
    set(today, 'Coding time on this project today. It goes to Hackatime a few minutes after you work. Only coding time counts for Cupid ships.');
  } else if (s.hackatime === 'stopped') {
    set('Reconnect Hackatime', 'Hackatime stopped taking your time. Connect it again in Settings › Hackatime, and the time waiting is sent.', false);
  } else if (s.hackatime === 'off') {
    set('Hackatime is off', `Hackatime isn't set up on ${host}.`, false);
  } else if (s.hackatime === 'banned') {
    set('Hackatime banned', 'Hackatime has banned this account.', false);
  } else {
    set(`${today} · connect Hackatime`, 'Your coding time is kept until you connect Hackatime, then all of it is sent. Click to connect it.', false);
  }
}
