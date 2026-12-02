<script setup>
// What the editor's page shows until the editor has loaded
// (pages/editor/index.vue): the editor's frame, its top bar with the logo,
// and "Loading editor…". The server renders it, so the first paint already
// has the editor's frame in the saved theme.
import EditorBrand from './EditorBrand.vue';

defineProps({
  /** The editor's code couldn't load. */
  failed: { type: Boolean, default: false },
});
</script>

<template>
  <div id="app" class="booting">
    <header class="topbar">
      <!-- The file panel's button goes here: the logo stays put when the editor arrives. -->
      <span class="icon-btn loading-spacer" aria-hidden="true" />
      <EditorBrand />
    </header>
    <main id="workspace" class="workspace-loading">
      <div class="loading-state" role="status">
        <template v-if="failed">Cupid could not load. Check your connection and reload the page.</template>
        <template v-else><span class="spinner" aria-hidden="true" />Loading editor…</template>
      </div>
    </main>
  </div>
</template>
