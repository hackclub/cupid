<script setup>
// The editor: its shell, drawn from store.js's state. The page
// (pages/editor/index.vue) loads it in the browser only, once the editor's
// config is set. When the shell is on the page, app.js boots the editor:
// it puts the parts that own their DOM in the shell's containers (#editor-host,
// #tool-host, #game-stage, #file-tree and #console-panel), which Vue
// renders once and never replaces.
import { onMounted, ref } from 'vue';
import { state } from '../store.js';
import { boot } from '../app.js';
import EditorTopBar from './EditorTopBar.vue';
import EditorPhoneTabs from './EditorPhoneTabs.vue';
import EditorSidebar from './EditorSidebar.vue';
import EditorPane from './EditorPane.vue';
import EditorGamePanel from './EditorGamePanel.vue';
import EditorDropOverlay from './EditorDropOverlay.vue';
import EditorFirstRun from './EditorFirstRun.vue';

const root = ref(null);

onMounted(() => boot(root.value));
</script>

<template>
  <!-- layout.js sets the panes' sizes on #app (a style) and adds .resizing while a splitter is dragged.
       While the first-run screen covers it (no projects), it's inert.
       On a phone, data-view says which view fills the screen (phone.css). -->
  <div id="app" ref="root" :class="{ booting: state.booting, 'sidebar-hidden': !state.sidebarVisible, resizing: state.dropping }" :data-view="state.phone ? state.phoneView : undefined" :inert="state.firstRun || undefined">
    <EditorTopBar />
    <EditorPhoneTabs v-if="state.phone" />
    <main id="workspace">
      <EditorSidebar />
      <div class="splitter v" data-split="sidebar" role="separator" aria-orientation="vertical" aria-label="Resize file panel" tabindex="0" />
      <EditorPane />
      <div class="splitter v" data-split="right" role="separator" aria-orientation="vertical" aria-label="Resize game panel" tabindex="0" />
      <EditorGamePanel />
    </main>
  </div>
  <EditorFirstRun v-if="state.firstRun" />
  <EditorDropOverlay />
  <!-- ui.js puts its toasts here. -->
  <div id="toasts" aria-live="polite" />
</template>
