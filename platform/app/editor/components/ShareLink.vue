<script setup>
// The Share link dialog's body (store.js share()): what the link does, the
// link, and a Copy button.
import { ref } from 'vue';
import { toast } from '../ui.js';
import EditorIcon from './EditorIcon.vue';

const props = defineProps({
  url: { type: String, required: true },
  message: { type: String, required: true },
});

const input = ref(null);

async function copy() {
  input.value.select();
  try { await navigator.clipboard.writeText(props.url); } catch { document.execCommand('copy'); }
  toast('Link copied', { type: 'success' });
}
</script>

<template>
  <div class="field">
    <p class="dialog-message">{{ message }}</p>
    <div class="share-box">
      <input ref="input" class="input" type="text" :value="url" readonly aria-label="Share link">
      <button type="button" class="btn primary" @click="copy"><EditorIcon name="copy" />Copy</button>
    </div>
  </div>
</template>
