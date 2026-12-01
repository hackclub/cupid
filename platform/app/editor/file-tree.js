// The file tree in the sidebar. It only renders and reports user intent;
// the app performs the actual file operations. The tree itself is a Vue
// component (components/FileTree.vue) drawn from this object's state.

import { createApp, reactive, shallowReactive } from 'vue';
import { dirName } from './file-types.js';
import FileTreeView from './components/FileTree.vue';

export class FileTree {
  /**
   * opts: {
   *   onOpen(path), onContextMenu(path, kind, point), onMove(from, toDir),
   *   onDropFiles(dataTransfer, toDir), isDirty(path), onEmptyAction(action)
   * }
   */
  constructor(root, opts) {
    this.root = root;
    this.opts = opts;
    this.storageKey = null;
    // Entries are swapped whole (setEntries); render() bumps the version for
    // what Vue can't see change: an entry's data, and isDirty().
    this.state = shallowReactive({
      entries: [],
      expanded: reactive(new Set()),
      active: null,
      focusPath: null,
      version: 0,
    });
    this.app = createApp(FileTreeView, { tree: this });
    this.app.mount(root);
  }

  get entries() { return this.state.entries; }
  set entries(entries) { this.state.entries = entries; }

  /** Open folders' paths. A Set: changes to it show in the tree. */
  get expanded() { return this.state.expanded; }
  set expanded(paths) { this.state.expanded = reactive(new Set(paths)); }

  get active() { return this.state.active; }
  set active(path) { this.state.active = path; }

  get focusPath() { return this.state.focusPath; }
  set focusPath(path) { this.state.focusPath = path; }

  /** Restore expanded folders for a project. */
  setProject(projectId) {
    this.storageKey = `lws.expanded.${projectId}`;
    try {
      this.expanded = JSON.parse(localStorage.getItem(this.storageKey) || '[]');
    } catch {
      this.expanded = [];
    }
  }

  saveExpanded() {
    if (!this.storageKey) return;
    try { localStorage.setItem(this.storageKey, JSON.stringify([...this.expanded])); } catch { /* ignore */ }
  }

  /** entries: [{path, kind: 'file'|'dir', data}] */
  setEntries(entries) {
    this.entries = entries;
    this.render();
  }

  setActive(path) {
    this.active = path;
    if (path) this.reveal(path, false);
    this.render();
  }

  reveal(path, render = true) {
    let d = dirName(path);
    while (d) {
      this.expanded.add(d);
      d = dirName(d);
    }
    this.saveExpanded();
    if (render) this.render();
  }

  toggle(path, open = !this.expanded.has(path)) {
    if (open) this.expanded.add(path);
    else this.expanded.delete(path);
    this.saveExpanded();
    this.render();
  }

  /** Draw the tree again, with fresh isDirty() and file icons (Vue updates the page before the next frame). */
  render() {
    this.state.version++;
  }

  /** The row element for a path, once Vue has drawn it. */
  rowFor(path) {
    if (path == null) return null;
    return [...this.root.querySelectorAll('.tree-row')].find((r) => r.dataset.path === path) || null;
  }

  /** Take the tree off the page. */
  destroy() {
    this.app.unmount();
  }
}

/**
 * Read dropped files and folders. Returns [{path, file}] where path is
 * relative (folders keep their name as the first path component).
 */
export async function readDataTransfer(dataTransfer) {
  const out = [];
  const items = [...(dataTransfer.items || [])].filter((i) => i.kind === 'file');
  const entries = items.map((i) => i.webkitGetAsEntry?.()).filter(Boolean);
  if (!entries.length) {
    for (const file of dataTransfer.files || []) out.push({ path: file.name, file });
    return out;
  }
  const readEntry = async (entry, prefix) => {
    if (entry.isFile) {
      const file = await new Promise((res, rej) => entry.file(res, rej));
      out.push({ path: prefix + entry.name, file });
    } else if (entry.isDirectory) {
      const reader = entry.createReader();
      // readEntries returns results in batches until it returns an empty list.
      for (;;) {
        const batch = await new Promise((res, rej) => reader.readEntries(res, rej));
        if (!batch.length) break;
        for (const child of batch) await readEntry(child, `${prefix}${entry.name}/`);
      }
    }
  };
  for (const entry of entries) await readEntry(entry, '');
  return out;
}
