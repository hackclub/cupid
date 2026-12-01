<script setup>
// After publishing: the game's link, and what to do next on the site.
import { ref } from 'vue';
import { icon } from '../ui.js';

const props = defineProps({
  url: { type: String, required: true },
  updated: { type: Boolean, default: false },
});

const heart = icon('heart', 40).innerHTML;
const copyIcon = icon('copy', 14).innerHTML;
const copied = ref(false);

async function copy() {
  try {
    await navigator.clipboard.writeText(props.url);
    copied.value = true;
  } catch { /* ignore */ }
}
</script>

<template>
  <div class="publish-done">
    <span class="big-heart"><span class="icon" aria-hidden="true" v-html="heart" /></span>
    <h3 style="margin: 0; font: 800 22px/1.1 var(--font-display)">{{ updated ? 'Updated!' : 'Published!' }}</h3>
    <div class="share-box" style="width: 100%">
      <input class="input" readonly :value="url">
      <button type="button" :class="['btn', 'small', { 'c-pop': copied }]" @click="copy"><span class="icon" aria-hidden="true" v-html="copyIcon" />{{ copied ? 'Copied!' : 'Copy link' }}</button>
    </div>
    <ol class="publish-steps">
      <li><span class="n">1</span><span>Post a devlog on the game's page. Say what you made since last time, and add a screenshot.</span></li>
      <li><span class="n">2</span><span>When the game is playable and you have tracked enough time, press Ship on the game's page.</span></li>
      <li><span class="n">3</span><span>A reviewer plays your game. For each hour of coding that the reviewer approves, you get coins to spend in the shop.</span></li>
    </ol>
  </div>
</template>
