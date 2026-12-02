<script setup>
// The open files' tabs. A tab shows when its file has unsaved changes (a
// dot on its close button) or an error from the last run; a click opens it,
// the close button or a middle click closes it.
import { onUpdated, ref } from 'vue';
import { state, openFile, closeTab } from '../store.js';
import { baseName, dirName, iconFor, assetKind } from '../file-types.js';
import EditorIcon from './EditorIcon.vue';

const el = ref(null);

/** A folder after the name, when two open files have the same name. */
const dupeDir = (path) => (state.tabs.some((p) => p !== path && baseName(p) === baseName(path)) ? dirName(path) : '');

function onClick(e, path) {
  if (e.target.closest('.tab-close')) closeTab(path);
  else if (path !== state.active) openFile(path);
}

function onAuxClick(e, path) {
  if (e.button !== 1) return;
  e.preventDefault();
  closeTab(path);
}

// Keep the open tab in view.
onUpdated(() => el.value?.querySelector('[aria-selected="true"]')?.scrollIntoView({ block: 'nearest', inline: 'nearest' }));
</script>

<template>
  <div id="tabs" ref="el" role="tablist" aria-label="Open files">
    <div
      v-for="path in state.tabs"
      :key="path"
      :class="['tab', { dirty: state.dirty.has(path), 'has-error': state.errors.has(path) }]"
      role="tab"
      :tabindex="path === state.active ? '0' : '-1'"
      :aria-selected="String(path === state.active)"
      :title="path"
      :data-path="path"
      :data-asset="assetKind(path)"
      @click="onClick($event, path)"
      @auxclick="onAuxClick($event, path)"
      @keydown.enter.space.prevent="openFile(path, { focus: true })"
    >
      <EditorIcon :name="iconFor(path, state.entries.get(path)?.data)" :size="14" />
      <span class="tab-name">{{ baseName(path) }}</span>
      <span v-if="dupeDir(path)" class="tab-dir">{{ dupeDir(path) }}</span>
      <button type="button" class="tab-close" tabindex="-1" title="Close (Alt+W)" :aria-label="`Close ${baseName(path)}`"><EditorIcon name="x" :size="13" /></button>
    </div>
  </div>
</template>
