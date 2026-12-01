<script setup lang="ts">
// The editor's pop-out window (runner.js opens it): the game runs in the
// site's player, in a sandboxed frame that fills the window. The editor
// hands the game over with cupidPlay(love, title, saveKey). The message to
// the player has to come from this window (the frame's parent), which is why
// this page exists instead of an empty window that the editor fills in. It
// keeps the game's saves like the editor does (game-saves.js), under the
// same key.
import { readSave, writeSave } from '~/editor/game-saves.js';

definePageMeta({ layout: false });
useHead({ title: 'Packing game…', meta: [{ name: 'color-scheme', content: 'dark' }], bodyAttrs: { class: 'popout' } });

const status = ref('Packing game…');
const frame = ref<HTMLIFrameElement | null>(null);
const player = ref<{ src: string; sandbox: string } | null>(null);
let ready = false;
let pending: Uint8Array | null = null;
let saveKey: string | null = null;

function send() {
  if (!ready || !pending || !frame.value?.contentWindow) return;
  frame.value.contentWindow.postMessage({ type: 'run', love: pending, save: saveKey ? readSave(saveKey) : '' }, '*');
  pending = null;
}

function onMessage(e: MessageEvent) {
  if (!frame.value || e.source !== frame.value.contentWindow || e.data?.source !== 'love-player') return;
  if (e.data.type === 'ready') {
    ready = true;
    send();
  } else if (e.data.type === 'started') {
    frame.value.focus();
  } else if (e.data.type === 'save' && saveKey) {
    const problem = writeSave(saveKey, e.data.data);
    if (problem) console.warn(`The game's save wasn't kept: ${problem}.`);
  }
}

onMounted(async () => {
  addEventListener('message', onMessage);
  const config = await api<any>('/api/config').catch(() => ({ playerOrigin: '' }));
  const origin = config.playerOrigin || '';
  (window as any).cupidPlay = (love: Uint8Array, title: string, key: string | null = null) => {
    document.title = title || 'Game';
    pending = love;
    saveKey = key;
    if (!player.value) {
      player.value = {
        src: `${origin}/player/player.html?embed=1`,
        sandbox: `allow-scripts allow-pointer-lock allow-downloads${origin ? ' allow-same-origin' : ''}`,
      };
      status.value = '';
    }
    nextTick(send);
  };
  // The editor waits for this before handing the game over (runner.js).
  (window as any).cupidPopoutReady = true;
});
onBeforeUnmount(() => removeEventListener('message', onMessage));
</script>

<template>
  <p v-if="status" class="popout-status">{{ status }}</p>
  <iframe v-if="player" ref="frame" class="popout-frame" :title="'Game'" :sandbox="player.sandbox" :src="player.src" allow="autoplay; fullscreen; gamepad; clipboard-read; clipboard-write" />
</template>

<style>
html, body { margin: 0; height: 100%; background: #0d0d10; color: #8b8899; font: 14px system-ui, sans-serif; overflow: hidden; }
body.popout { display: grid; place-items: center; }
.popout-frame { position: fixed; inset: 0; width: 100%; height: 100%; border: 0; display: block; background: #000; }
</style>
