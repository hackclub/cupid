<script setup>
// The top bar: on the left, the file panel's toggle, the logo, the project
// picker (it opens the Projects dialog), and local project actions (save,
// share, export); on the right, the run controls (above the game panel),
// publishing and the account with its coins, then help and settings. On a
// phone, the ⋯ button's menu has what doesn't fit (phone.css).
import { computed, onBeforeUnmount, onMounted, ref } from 'vue';
import {
  state, isActiveRun, saveAll, run, stop, togglePause, toggleSidebar, openProjectsDialog, share, showExportMenu, publish, showHelpMenu, showSettings, showMoreMenu,
} from '../store.js';
import EditorIcon from './EditorIcon.vue';
import EditorBrand from './EditorBrand.vue';
import EditorAccount from './EditorAccount.vue';
import { reviewing } from '../review.js';

const active = computed(() => isActiveRun(state.runState));
const paused = computed(() => state.runState === 'paused');
const canPause = computed(() => state.runState === 'running' || paused.value);
// Saves every changed file, the same as Ctrl+Shift+S; it says Saved when there's nothing to save.
const unsaved = computed(() => state.dirty.size > 0);

// When the bar hasn't room for everything, labels turn into icons, one at a
// time in this order, until it fits (editor.css, data-squeeze). It looks
// again whenever the bar or anything in it changes size.
const SQUEEZE = ['github', 'name', 'save', 'devlog', 'brand'];
const bar = ref(null);
let observer = null;
let frame = 0;
function fit() {
  frame = 0;
  const el = bar.value;
  if (!el) return;
  for (let n = 0; n <= SQUEEZE.length; n++) {
    el.dataset.squeeze = SQUEEZE.slice(0, n).join(' ');
    if (el.scrollWidth <= el.clientWidth) break;
  }
}
onMounted(() => {
  // Not in the observer's own callback: fitting resizes what it watches.
  observer = new ResizeObserver(() => { frame ||= requestAnimationFrame(fit); });
  observer.observe(bar.value);
  for (const child of bar.value.children) observer.observe(child);
});
onBeforeUnmount(() => {
  observer?.disconnect();
  cancelAnimationFrame(frame);
});
</script>

<template>
  <header ref="bar" class="topbar">
    <button id="btn-sidebar" class="icon-btn" type="button" title="Toggle file panel (Ctrl+B)" aria-label="Toggle file panel" :aria-pressed="String(state.sidebarVisible)" @click="toggleSidebar"><EditorIcon name="sidebar" /></button>
    <EditorBrand />
    <span class="topbar-sep" aria-hidden="true" />
    <!-- The review editor (review.js) has one project, the ship's files in memory: nothing to pick, save or share. -->
    <span v-if="reviewing" id="project-name" class="project-name review-name" title="Changes you make here are not saved">{{ state.project ? state.project.name : 'Loading…' }}</span>
    <button v-else id="btn-project" class="project-btn" type="button" aria-haspopup="dialog" title="Projects (Ctrl+O)" @click="openProjectsDialog">
      <span id="project-name" class="project-name">{{ state.project ? state.project.name : 'Loading…' }}</span>
      <span class="chev"><EditorIcon name="chevronDown" :size="14" /></span>
    </button>
    <div class="toolbar project-actions" role="toolbar" aria-label="Save, share and export">
      <template v-if="!reviewing">
        <button id="btn-save" class="btn ghost" type="button" :title="unsaved ? 'Save all changes (Ctrl+S saves the open file)' : 'Everything is saved'" :disabled="!unsaved" @click="saveAll()"><EditorIcon name="save" /><span class="label">{{ unsaved ? 'Save' : 'Saved' }}</span></button>
        <button id="btn-share" class="btn ghost" type="button" title="Copy a link that contains this project" @click="share"><EditorIcon name="link" /><span class="label">Share</span></button>
      </template>
      <button id="btn-export" class="btn ghost" type="button" aria-haspopup="menu" title="Export or download the project" @click="showExportMenu($event.currentTarget)"><EditorIcon name="download" /><span class="label">Export</span></button>
    </div>

    <div class="spacer" />

    <div class="toolbar run-controls" role="toolbar" aria-label="Run controls">
      <button id="btn-run" :class="['btn', 'primary', 'run-btn', 'cta', { running: active }]" type="button" :title="active ? 'Save and restart (F5 or Ctrl+Enter)' : 'Save and run (F5 or Ctrl+Enter)'" @click="run()"><EditorIcon name="play" :size="14" /><span class="label">Run</span></button>
      <button id="btn-stop" class="icon-btn" type="button" title="Stop (Shift+F5)" aria-label="Stop" :disabled="!active" @click="stop"><EditorIcon name="stop" /></button>
      <button id="btn-restart" class="icon-btn" type="button" title="Restart (F5)" aria-label="Restart" :disabled="!active" @click="run()"><EditorIcon name="restart" /></button>
      <button id="btn-pause" class="icon-btn" type="button" :title="paused ? 'Resume (F8)' : 'Pause (F8)'" :aria-label="paused ? 'Resume' : 'Pause'" :aria-pressed="String(paused)" :disabled="!canPause" @click="togglePause"><EditorIcon :name="paused ? 'play' : 'pause'" /></button>
    </div>
    <span v-if="!reviewing" class="topbar-sep" aria-hidden="true" />
    <div v-if="!reviewing" class="toolbar site-actions" role="toolbar" aria-label="Devlog and account">
      <button
        id="btn-publish"
        class="btn cta"
        type="button"
        :title="state.devlogNudge ? `${state.devlogNudge} of coding since your last devlog` : 'Say what you worked on, with a screenshot. It saves the game to its page on Cupid.'"
        @click="publish"
      ><EditorIcon name="pencil" :size="14" /><span class="label">Post devlog</span><span v-if="state.devlogNudge" class="devlog-nudge">{{ state.devlogNudge }}</span></button>
      <EditorAccount />
    </div>
    <span class="topbar-sep" aria-hidden="true" />
    <div class="toolbar utility-actions" role="toolbar" aria-label="Help and settings">
      <button id="btn-help" class="icon-btn" type="button" aria-haspopup="menu" title="Help" aria-label="Help" @click="showHelpMenu($event.currentTarget)"><EditorIcon name="help" /></button>
      <button id="btn-settings" class="icon-btn" type="button" title="Settings (Ctrl+,)" aria-label="Settings" @click="showSettings()"><EditorIcon name="settings" /></button>
    </div>
    <button v-if="state.phone" id="btn-more" class="icon-btn" type="button" aria-haspopup="menu" title="More" aria-label="More" @click="showMoreMenu($event.currentTarget)"><EditorIcon name="more" /></button>
  </header>
</template>
