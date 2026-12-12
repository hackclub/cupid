<script setup>
// The sidebar: its header (new file, new folder, import), a button for each
// asset tool that makes new files (sprites, sound effects, songs), the file
// tree, the project's size, and the file pickers that importing uses.
// #file-tree is file-tree.js's: app.js mounts the tree in it.
import { computed } from 'vue';
import { state, newFile, newFolder, newAsset, showImportMenu, filesPicked } from '../store.js';
import { formatBytes } from '../ui.js';
import { byteSize } from '../file-types.js';
import EditorIcon from './EditorIcon.vue';

const files = computed(() => [...state.entries.values()].filter((e) => e.kind === 'file'));
const size = computed(() => files.value.reduce((n, e) => n + byteSize(e.data), 0));

async function picked(kind, e) {
  const input = e.target;
  const list = [...input.files];
  input.value = '';
  if (list.length) await filesPicked(kind, list);
}
</script>

<template>
  <aside id="sidebar" aria-label="Project files">
    <div class="panel-header">
      <span class="panel-title">Files</span>
      <div class="panel-actions">
        <button id="btn-new-file" class="icon-btn small" type="button" title="New file (Alt+N)" aria-label="New file" @click="newFile('')"><EditorIcon name="filePlus" /></button>
        <button id="btn-new-folder" class="icon-btn small" type="button" title="New folder" aria-label="New folder" @click="newFolder('')"><EditorIcon name="folderPlus" /></button>
        <button id="btn-import" class="icon-btn small" type="button" title="Import files, folders or a .love/.zip" aria-label="Import" aria-haspopup="menu" @click="showImportMenu($event.currentTarget)"><EditorIcon name="upload" /></button>
      </div>
    </div>
    <div id="asset-new" class="asset-new-row" aria-label="New asset" :hidden="state.assetTools && !state.assetTools.length">
      <button
        v-for="t in state.assetTools"
        :key="t.id"
        type="button"
        class="asset-new"
        :data-tool="t.id"
        :title="`New ${t.newAsset.label.toLowerCase()} (opens the ${t.label.toLowerCase()})`"
        @click="newAsset(t)"
      ><span class="icon" v-html="t.icon || ''" /><span>+ {{ t.newAsset.label }}</span></button>
    </div>
    <div id="file-tree" role="tree" aria-label="Files" />
    <div id="sidebar-footer" class="sidebar-footer">
      <template v-if="state.project"><span>{{ files.length }} file{{ files.length === 1 ? '' : 's' }}</span><span>{{ formatBytes(size) }}</span></template>
    </div>
    <input id="input-files" type="file" multiple hidden @change="picked('files', $event)">
    <input id="input-folder" type="file" webkitdirectory multiple hidden @change="picked('folder', $event)">
    <input id="input-sheet" type="file" accept="image/png,image/gif,image/jpeg,image/webp" hidden @change="picked('sheet', $event)">
    <input id="input-archive" type="file" accept=".love,.zip,application/zip" hidden @change="picked('archive', $event)">
    <input id="input-open-project" type="file" accept=".love,.zip,application/zip" hidden @change="picked('open-project', $event)">
  </aside>
</template>
