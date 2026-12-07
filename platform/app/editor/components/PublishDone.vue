<script setup>
// After posting a devlog: the game's link, and what comes next.
import { ref } from 'vue';
import EditorIcon from './EditorIcon.vue';

const props = defineProps({
  url: { type: String, required: true },
  updated: { type: Boolean, default: false },
});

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
    <span class="big-heart"><EditorIcon name="heart" :size="40" /></span>
    <h3 style="margin: 0; font: 800 22px/1.1 var(--font-display)">Posted!</h3>
    <div class="share-box" style="width: 100%">
      <input class="input" readonly :value="url">
      <button type="button" :class="['btn', 'small', { 'c-pop': copied }]" @click="copy"><EditorIcon name="copy" :size="14" />{{ copied ? 'Copied!' : 'Copy link' }}</button>
    </div>
    <ol class="publish-steps">
      <li><span class="n">1</span><span>Keep posting devlogs as you build. Each one updates your game on its page.</span></li>
      <li><span class="n">2</span><span>When you have enough coding time, click “Ship this version” on the game's page. Shipping lists your game in the gallery and sends it to a reviewer.</span></li>
      <li><span class="n">3</span><span>If the reviewer approves it, you get coins to spend in the shop.</span></li>
    </ol>
  </div>
</template>
