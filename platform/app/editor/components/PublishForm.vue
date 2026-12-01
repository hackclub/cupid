<script setup>
// The Publish dialog's form: who's publishing, the title, the description
// and the thumbnail. PublishDialog.vue keeps the state; the thumbnail's
// menu is its too ('choose-thumb' with the thumbnail button).
import { ref, watch, onBeforeUnmount } from 'vue';
import { icon } from '../ui.js';

const props = defineProps({
  user: { type: Object, required: true },
  existing: { type: Object, default: null },
  /** {blob, url, label} or null */
  thumb: { type: Object, default: null },
  progress: { type: String, default: '' },
  error: { type: String, default: '' },
  limits: { type: Object, required: true },
});
const title = defineModel('title', { type: String, default: '' });
const description = defineModel('description', { type: String, default: '' });
const emit = defineEmits(['choose-thumb', 'sign-out']);

const heart = icon('heart', 14).innerHTML;
const titleInput = ref(null);
const thumbBox = ref(null);
const short = (url) => url.replace(/^https?:\/\//, '');

// The thumbnail lights up when it changes.
const pop = ref(false);
let popTimer = 0;
watch(() => props.thumb, (thumb) => {
  if (thumb) pop.value = true;
  clearTimeout(popTimer);
  popTimer = setTimeout(() => { pop.value = false; }, 400);
}, { immediate: true });

const focusTimer = setTimeout(() => titleInput.value?.focus(), 30);
onBeforeUnmount(() => {
  clearTimeout(focusTimer);
  clearTimeout(popTimer);
});

defineExpose({ focusTitle: () => titleInput.value?.focus() });
</script>

<template>
  <div class="publish-who">
    <span class="icon" aria-hidden="true" v-html="heart" />
    <span>Publishing as <strong>{{ user.displayName || user.username }}</strong> @{{ user.username }}</span>
    <span class="spacer" />
    <button type="button" class="btn small ghost" @click="emit('sign-out')">Sign out</button>
  </div>
  <div class="publish-grid">
    <div style="display: grid; gap: 12px">
      <div class="field"><label>Title</label><input ref="titleInput" v-model="title" class="input" :maxlength="String(limits.title)" aria-label="Title" spellcheck="true"></div>
      <div class="field"><label>Description</label><textarea v-model="description" class="input" :maxlength="String(limits.description)" rows="4" placeholder="What is your game? How do you play it? List the keys, the goal and anything else that a player needs to know." aria-label="Description" /></div>
    </div>
    <div class="field">
      <label>Thumbnail</label>
      <button ref="thumbBox" type="button" :class="['publish-thumb', { 'c-pop': pop }]" title="Choose a thumbnail" @click="emit('choose-thumb', thumbBox)">
        <img v-if="thumb" :src="thumb.url" alt="Thumbnail">
        <span v-else>No thumbnail<br>Click to choose one</span>
      </button>
      <div class="setting-desc">{{ thumb ? thumb.label : 'People play games that have a picture more often. You need a thumbnail to ship your game.' }}</div>
    </div>
  </div>
  <p v-if="existing" class="settings-note">Publishing again updates your game at <a :href="existing.url" target="_blank" rel="noopener">{{ short(existing.url) }}</a>. The link stays the same.</p>
  <div class="setting-desc" aria-live="polite">{{ progress }}</div>
  <div class="field-error" role="alert">{{ error }}</div>
</template>
