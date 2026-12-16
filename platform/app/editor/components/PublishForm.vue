<script setup>
// The Post devlog dialog's form: who's posting, what they worked on, a
// screenshot, and (the first time, or under "Title and description") the
// game page's title and description. PublishDialog.vue keeps the state; the
// screenshot's menu is its too ('choose-thumb' with the screenshot button).
// games: your games on the site, when this project isn't linked to one; the
// "Game" menu then picks one to update (target, its id) or a new one ('').
import { ref, watch, onBeforeUnmount } from 'vue';
import EditorIcon from './EditorIcon.vue';
import { timeAgo } from '../../utils/format';

const props = defineProps({
  user: { type: Object, required: true },
  existing: { type: Object, default: null },
  /** The screenshot: {blob, url, label} or null */
  thumb: { type: Object, default: null },
  progress: { type: String, default: '' },
  error: { type: String, default: '' },
  limits: { type: Object, required: true },
  /** When the devlog's unsent draft was saved, if it was restored. */
  draftAt: { type: Number, default: null },
  /** Your games on the site, to pick one to update ([] hides the menu). */
  games: { type: Array, default: () => [] },
  /** Why the picked game was picked already: 'hackatime', 'title' or ''. */
  guess: { type: String, default: '' },
});
const title = defineModel('title', { type: String, default: '' });
const description = defineModel('description', { type: String, default: '' });
const devlog = defineModel('devlog', { type: String, default: '' });
const cover = defineModel('cover', { type: Boolean, default: false });
const target = defineModel('target', { type: String, default: '' });
const emit = defineEmits(['choose-thumb', 'sign-out', 'discard-draft']);

const devlogInput = ref(null);
const titleInput = ref(null);
const details = ref(null);
const thumbBox = ref(null);
const short = (url) => url.replace(/^https?:\/\//, '');

// The screenshot lights up when it changes.
const pop = ref(false);
let popTimer = 0;
watch(() => props.thumb, (thumb) => {
  if (thumb) pop.value = true;
  clearTimeout(popTimer);
  popTimer = setTimeout(() => { pop.value = false; }, 400);
}, { immediate: true });

const focusTimer = setTimeout(() => devlogInput.value?.focus(), 30);
onBeforeUnmount(() => {
  clearTimeout(focusTimer);
  clearTimeout(popTimer);
});

defineExpose({
  focusDevlog: () => devlogInput.value?.focus(),
  focusTitle: () => {
    if (details.value) details.value.open = true;
    titleInput.value?.focus();
  },
});
</script>

<template>
  <div class="publish-who">
    <EditorIcon name="heart" :size="14" />
    <span>Posting as <strong>{{ user.displayName || user.username }}</strong> @{{ user.username }}</span>
    <span class="spacer" />
    <button type="button" class="btn small ghost" @click="emit('sign-out')">Sign out</button>
  </div>
  <div v-if="games.length" class="field publish-target">
    <label for="publish-target">Game</label>
    <select id="publish-target" v-model="target" class="input">
      <option value="">A new game</option>
      <option v-for="g in games" :key="g.id" :value="g.id">Update “{{ g.title }}”</option>
    </select>
    <div v-if="guess === 'hackatime'" class="setting-desc">This project’s coding time already counts toward this game, so posting updates it.</div>
    <div v-else-if="guess === 'title'" class="setting-desc">This game has the same name as this project. If it’s a different game, pick “A new game”.</div>
    <div v-else class="setting-desc">If you already posted this game from another project or browser, pick it here so that its page is updated.</div>
  </div>
  <div class="publish-grid">
    <div style="display: grid; gap: 12px; align-content: start">
      <div class="field"><label>What did you work on?</label><textarea ref="devlogInput" v-model="devlog" class="input" :maxlength="String(limits.devlog)" rows="5" placeholder="What you built or fixed, and what you're working on next." aria-label="What did you work on?" spellcheck="true" />
        <div v-if="draftAt" class="setting-desc publish-draft">This is what you wrote {{ timeAgo(draftAt) }} and didn’t post. <button type="button" class="btn small ghost" @click="emit('discard-draft')">Discard it</button></div>
      </div>
      <template v-if="!existing">
        <div class="field"><label>Game title</label><input ref="titleInput" v-model="title" class="input" :maxlength="String(limits.title)" aria-label="Game title" spellcheck="true"></div>
        <div class="field"><label>Game description</label><textarea v-model="description" class="input" :maxlength="String(limits.description)" rows="3" placeholder="What is your game? How do you play it? List the keys, the goal and anything else that a player needs to know." aria-label="Game description" /></div>
      </template>
    </div>
    <div class="field">
      <label>Screenshot</label>
      <button ref="thumbBox" type="button" :class="['publish-thumb', { 'c-pop': pop }]" title="Choose a screenshot" @click="emit('choose-thumb', thumbBox)">
        <img v-if="thumb" :src="thumb.url" alt="Screenshot">
        <span v-else>No screenshot<br>Click to choose one</span>
      </button>
      <div class="setting-desc">{{ thumb ? thumb.label : 'Run the game and take a screenshot, or pick a picture from the project.' }}</div>
      <label class="publish-check"><input v-model="cover" type="checkbox"> Also use it as the game’s cover</label>
    </div>
  </div>
  <details v-if="existing" ref="details" class="publish-details">
    <summary>Game title and description</summary>
    <div style="display: grid; gap: 12px; margin-top: 10px">
      <div class="field"><label>Game title</label><input ref="titleInput" v-model="title" class="input" :maxlength="String(limits.title)" aria-label="Game title" spellcheck="true"></div>
      <div class="field"><label>Game description</label><textarea v-model="description" class="input" :maxlength="String(limits.description)" rows="3" aria-label="Game description" /></div>
    </div>
  </details>
  <p v-if="existing" class="settings-note">Posting adds this devlog and updates your game at <a :href="existing.url" target="_blank" rel="noopener">{{ short(existing.url) }}</a>.</p>
  <p v-else class="settings-note">This action creates an <strong>Unlisted</strong> page for {{ title.trim() || 'your game' }}.</p>
  <div class="setting-desc" aria-live="polite">{{ progress }}</div>
  <div class="field-error" role="alert">{{ error }}</div>
</template>
