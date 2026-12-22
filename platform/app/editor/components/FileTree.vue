<script setup>
// The file tree in the sidebar, drawn from a FileTree's state (file-tree.js).
// Rows are a flat list of treeitems with aria-level, as before; folders open
// and close, the keyboard moves a roving tabindex, and drags move files or
// import them from the desktop. It reports what the user wants through the
// tree's callbacks: the app does the file operations.
import { computed, onBeforeUnmount, onMounted, ref, watchEffect } from 'vue';
import { dirName } from '../file-types.js';
import FileTreeNode from './FileTreeNode.vue';
import EditorIcon from './EditorIcon.vue';

const INTERNAL_TYPE = 'application/x-lws-path';

const props = defineProps({
  /** The FileTree (file-tree.js): its state, callbacks and root element. */
  tree: { type: Object, required: true },
});
const state = props.tree.state;
const opts = props.tree.opts;
const container = props.tree.root;

/** Every visible row in order: folders first, then names, numbers by value. */
const rows = computed(() => {
  // render() bumps the version: entries' data and isDirty() aren't reactive.
  void state.version;
  const out = [];
  const walk = (node, depth) => {
    const kids = [...node.children.values()].sort((a, b) => {
      if (a.kind !== b.kind) return a.kind === 'dir' ? -1 : 1;
      return a.name.localeCompare(b.name, undefined, { sensitivity: 'base', numeric: true });
    });
    for (const child of kids) {
      const isDir = child.kind === 'dir';
      const open = isDir && state.expanded.has(child.path);
      out.push({
        path: child.path, name: child.name, kind: child.kind, data: child.data,
        depth, open, dirty: !isDir && !!opts.isDirty?.(child.path),
      });
      if (open) walk(child, depth + 1);
    }
  };
  walk(buildTree(state.entries), 0);
  return out;
});

function buildTree(entries) {
  const rootNode = { path: '', kind: 'dir', children: new Map() };
  const nodes = new Map([['', rootNode]]);
  const ensureDir = (path) => {
    if (nodes.has(path)) return nodes.get(path);
    const parent = ensureDir(dirName(path));
    const node = { path, name: path.split('/').pop(), kind: 'dir', children: new Map() };
    parent.children.set(node.name, node);
    nodes.set(path, node);
    return node;
  };
  for (const e of entries) {
    if (e.kind === 'dir') ensureDir(e.path);
    else {
      const parent = ensureDir(dirName(e.path));
      const name = e.path.split('/').pop();
      parent.children.set(name, { path: e.path, name, kind: 'file', data: e.data });
    }
  }
  return rootNode;
}

const rowAt = (path) => (path == null ? undefined : rows.value.find((r) => r.path === path));

/** Roving tabindex: the one row Tab lands on. */
const tabPath = computed(() => (rowAt(state.focusPath) || rowAt(state.active) || rows.value[0])?.path);

const rowRefs = new Map();
const setRowRef = (path, comp) => {
  if (comp) rowRefs.set(path, comp);
  else rowRefs.delete(path);
};

function focusRow(row) {
  if (!row) return;
  state.focusPath = row.path;
  rowRefs.get(row.path)?.focus();
}

// --- Pointer --------------------------------------------------------------

function onClick(row) {
  if (row.kind === 'dir') props.tree.toggle(row.path);
  else opts.onOpen(row.path);
  focusRow(row);
}

function onDblClick(row) {
  if (row.kind === 'file') opts.onOpen(row.path, { pin: true });
}

function onMenuButton(row, point) {
  state.focusPath = row.path;
  opts.onContextMenu(row.path, row.kind, point);
}

function onRowContextMenu(row, e) {
  e.preventDefault(); // and tells the tree's own listener a row had it
  opts.onContextMenu(row.path, row.kind, { x: e.clientX, y: e.clientY });
}

function onRootContextMenu(e) {
  if (e.defaultPrevented) return;
  e.preventDefault();
  opts.onContextMenu('', 'root', { x: e.clientX, y: e.clientY });
}

// --- Keyboard -------------------------------------------------------------

function onKey(row, e) {
  const list = rows.value;
  const i = list.findIndex((r) => r.path === row.path);
  const { path, kind } = row;
  const isDir = kind === 'dir';
  const setOpen = (open) => { props.tree.toggle(path, open); focusRow(row); };
  switch (e.key) {
    case 'ArrowDown': e.preventDefault(); focusRow(list[i + 1]); break;
    case 'ArrowUp': e.preventDefault(); focusRow(list[i - 1]); break;
    case 'Home': e.preventDefault(); focusRow(list[0]); break;
    case 'End': e.preventDefault(); focusRow(list[list.length - 1]); break;
    case 'ArrowRight':
      e.preventDefault();
      if (isDir && !state.expanded.has(path)) setOpen(true);
      else focusRow(list[i + 1]);
      break;
    case 'ArrowLeft':
      e.preventDefault();
      if (isDir && state.expanded.has(path)) setOpen(false);
      else focusRow(rowAt(dirName(path) || null));
      break;
    case 'Enter':
    case ' ':
      e.preventDefault();
      if (isDir) setOpen(!state.expanded.has(path));
      else opts.onOpen(path, { focusEditor: e.key === 'Enter' });
      break;
    case 'F2':
      e.preventDefault();
      opts.onKeyAction?.('rename', path, kind);
      break;
    case 'Delete':
    case 'Backspace':
      if (e.key === 'Backspace' && !e.metaKey) break;
      e.preventDefault();
      opts.onKeyAction?.('delete', path, kind);
      break;
    case 'ContextMenu': {
      e.preventDefault();
      const r = e.currentTarget.getBoundingClientRect();
      opts.onContextMenu(path, kind, { x: r.left + 24, y: r.bottom });
      break;
    }
    default: break;
  }
}

// --- Drag and drop --------------------------------------------------------

/** The folder a drop lands in: '' is the project's top level. null: none. */
const dropDir = ref(null);
/** The row being dragged. */
const dragging = ref(null);

watchEffect(() => container.classList.toggle('drop-target', dropDir.value === ''));

/** The drag's types, when it carries a tree path or files from the desktop. */
function dropTypes(e) {
  const types = [...e.dataTransfer.types];
  return types.includes(INTERNAL_TYPE) || types.includes('Files') ? types : null;
}

const dirFor = (row) => (row.kind === 'dir' ? row.path : dirName(row.path));

function onDragStart(row, e) {
  e.dataTransfer.setData(INTERNAL_TYPE, row.path);
  e.dataTransfer.setData('text/plain', row.path);
  e.dataTransfer.effectAllowed = 'move';
  dragging.value = row.path;
}

function onDragEnd() {
  dragging.value = null;
  dropDir.value = null;
}

function dragOver(e, dir) {
  const types = dropTypes(e);
  if (!types) return;
  e.preventDefault();
  e.stopPropagation();
  e.dataTransfer.dropEffect = types.includes(INTERNAL_TYPE) ? 'move' : 'copy';
  dropDir.value = dir;
}

function drop(e, dir) {
  const types = dropTypes(e);
  if (!types) return;
  e.preventDefault();
  e.stopPropagation();
  dropDir.value = null;
  dragging.value = null;
  document.body.classList.remove('dragging-files');
  if (types.includes(INTERNAL_TYPE)) {
    const from = e.dataTransfer.getData(INTERNAL_TYPE);
    if (from && dirName(from) !== dir && from !== dir) opts.onMove(from, dir);
  } else {
    opts.onDropFiles(e.dataTransfer, dir);
  }
}

// The empty space around the rows is the top level. Rows stop their drags,
// and mark their right-clicks handled, before these see them.
const rootDragOver = (e) => dragOver(e, '');
const rootDrop = (e) => drop(e, '');
const rootDragLeave = (e) => {
  if (!container.contains(e.relatedTarget)) dropDir.value = null;
};
const rootListeners = {
  contextmenu: onRootContextMenu, dragover: rootDragOver, dragleave: rootDragLeave, drop: rootDrop,
};

onMounted(() => {
  for (const [type, fn] of Object.entries(rootListeners)) container.addEventListener(type, fn);
});
onBeforeUnmount(() => {
  for (const [type, fn] of Object.entries(rootListeners)) container.removeEventListener(type, fn);
  container.classList.remove('drop-target');
});
</script>

<template>
  <div v-if="!rows.length" class="tree-empty">
    <p>This project has no files yet.</p>
    <button type="button" class="btn small" @click="opts.onEmptyAction?.('new-file')"><EditorIcon name="filePlus" />New file</button>
    <p class="hint">or drop files and folders here, or paste a picture</p>
  </div>
  <template v-else>
    <FileTreeNode
      v-for="row in rows"
      :key="row.path"
      :ref="(c) => setRowRef(row.path, c)"
      :node="row"
      :active="row.path === state.active"
      :focusable="row.path === tabPath"
      :drop-target="row.kind === 'dir' && row.path === dropDir"
      :dragging="row.path === dragging"
      @click="onClick(row)"
      @dblclick="onDblClick(row)"
      @contextmenu="onRowContextMenu(row, $event)"
      @keydown="onKey(row, $event)"
      @dragstart="onDragStart(row, $event)"
      @dragend="onDragEnd"
      @dragover="dragOver($event, dirFor(row))"
      @drop="drop($event, dirFor(row))"
      @menu="onMenuButton(row, $event)"
    />
  </template>
</template>
