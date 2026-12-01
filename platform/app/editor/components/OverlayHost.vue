<script setup>
// Every overlay the editor shows, from ui.js: its dialogs (one on top of
// another when a dialog opens a dialog), the one open menu and the toasts.
// ui.js changes the store; this draws it. It is mounted once, in a
// <div id="editor-overlays"> at the end of document.body.
import EditorDialog from './EditorDialog.vue';
import EditorMenu from './EditorMenu.vue';
import EditorToasts from './EditorToasts.vue';

defineProps({
  // shallowReactive { dialogs: [], menu: null, toasts: [], toastHost: null }
  store: { type: Object, required: true },
});
</script>

<template>
  <EditorDialog v-for="d in store.dialogs" :key="d.id" :dialog="d" />
  <EditorMenu v-if="store.menu" :key="store.menu.id" :menu="store.menu" />
  <EditorToasts :toasts="store.toasts" :host="store.toastHost" />
</template>
