<script setup>
// The editor pane: the tabs, the editor area and the status bar. In the
// editor area, #editor-host is the code editor's (code-editor.js) and
// #tool-host the asset tools' (asset-host.js shows and hides it); Vue
// renders them once and leaves them alone. The rest shows what the state
// says: a binary file's preview, "No file open", or the editor loading.
import { state, saveOnLeave } from '../store.js';
import { modKey } from '../ui.js';
import EditorIcon from './EditorIcon.vue';
import EditorTabs from './EditorTabs.vue';
import EditorPreview from './EditorPreview.vue';
import EditorStatusBar from './EditorStatusBar.vue';
</script>

<template>
  <section id="editor-pane" aria-label="Editor">
    <EditorTabs />
    <div id="editor-area">
      <div id="editor-host" @focusout="saveOnLeave" />
      <div id="preview" :hidden="!state.preview">
        <EditorPreview v-if="state.preview" :key="state.preview.id" :entry="state.preview.entry" />
      </div>
      <div id="tool-host" hidden />
      <div id="editor-empty" class="empty-state" :hidden="!state.emptyEditor">
        <span class="empty-icon"><EditorIcon name="code" :size="32" /></span>
        <h2>No file open</h2>
        <p>Pick a file in the sidebar, or find one by name.</p>
        <ul class="shortcut-list">
          <li><span>Go to file</span><span><kbd class="mod">{{ modKey }}</kbd><kbd>P</kbd></span></li>
          <li><span>Command palette</span><span><kbd class="mod">{{ modKey }}</kbd><kbd>Shift</kbd><kbd>P</kbd></span></li>
          <li><span>Run the game</span><span><kbd>F5</kbd></span></li>
          <li><span>Settings</span><span><kbd class="mod">{{ modKey }}</kbd><kbd>,</kbd></span></li>
        </ul>
      </div>
      <div id="editor-loading" class="loading-state"><span class="spinner" aria-hidden="true" />Loading editor…</div>
    </div>
    <EditorStatusBar />
  </section>
</template>
