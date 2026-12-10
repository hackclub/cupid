<script setup>
// On a phone, the strip under the top bar: one view fills the screen at a
// time (phone.css), and these tabs switch between them. Opening a file shows
// the code; Run shows the game. Docs is the bottom panel of a wide screen:
// the docs, the guide and the console.
import { state, setPhoneView } from '../store.js';
import EditorIcon from './EditorIcon.vue';

const VIEWS = [
  { id: 'code', label: 'Code', icon: 'code' },
  { id: 'game', label: 'Game', icon: 'monitor' },
  { id: 'files', label: 'Files', icon: 'folder' },
  { id: 'docs', label: 'Docs', icon: 'book' },
];
</script>

<template>
  <nav id="phone-views" class="panel-header has-tabs" aria-label="Views">
    <div class="panel-tabs" role="tablist">
      <button
        v-for="v in VIEWS"
        :key="v.id"
        type="button"
        class="panel-tab"
        role="tab"
        :data-phone-view="v.id"
        :aria-selected="String(state.phoneView === v.id)"
        @click="setPhoneView(v.id)"
      >
        <EditorIcon :name="v.icon" :size="14" />
        <span>{{ v.label }}</span>
        <span v-if="v.id === 'docs' && state.lastError" class="phone-error-dot" title="The game hit an error: see the console" />
      </button>
    </div>
  </nav>
</template>
