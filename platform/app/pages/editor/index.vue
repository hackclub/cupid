<script setup lang="ts">
// The editor: the Cupid site's own page at /editor. The server renders a
// light loading screen in the editor's frame (EditorLoading.vue); the editor
// itself (app/editor/: EditorApp.vue and the modules it uses) touches the
// window and localStorage as it loads, so it only runs in the browser, and
// loads once it knows where the site's player is (/api/config). Its look
// comes from its own stylesheets, not the site's.
import type { Component } from 'vue';
import '~/editor/editor.css';
import '~/editor/assets/assets.css';
import '~/editor/portal.css';
import '~/editor/phone.css';
import EditorLoading from '~/editor/components/EditorLoading.vue';

definePageMeta({ layout: false });
useHead({
  title: 'Editor',
  meta: [
    { name: 'description', content: 'Make LÖVE 12 games in your browser: code, sprites, sound effects and music. Ship them for the Cupid YSWS.' },
    { name: 'color-scheme', content: 'dark light' },
    // On a phone, the touch keyboard shrinks the page instead of covering
    // it, where the browser can (app/editor/phone.js).
    { name: 'viewport', content: 'width=device-width, initial-scale=1, interactive-widget=resizes-content' },
  ],
  // The saved theme, before the first paint (see app/editor/settings.js).
  script: [{ innerHTML: THEME, tagPosition: 'head' }],
});

const editor = shallowRef<Component | null>(null);
// If the editor's code can't load, say so instead of spinning forever.
const failed = ref(false);

onMounted(async () => {
  const slow = setTimeout(() => { failed.value = true; }, 20000);
  try {
    const config = await api<any>('/api/config');
    const origin = config.playerOrigin || '';
    // Games run in the site's player, sandboxed away from the site (runner.js).
    // settings.js and runner.js read this when they're first imported.
    (globalThis as any).CUPID_CONFIG = {
      platformUrl: location.origin,
      playerUrl: `${origin}/player/player.html`,
      playerSandbox: `allow-scripts allow-pointer-lock allow-downloads${origin ? ' allow-same-origin' : ''}`,
    };
    editor.value = (await import('~/editor/components/EditorApp.vue')).default;
  } catch (e) {
    console.error(e);
    failed.value = true;
  } finally {
    clearTimeout(slow);
  }
});
</script>

<script lang="ts">
const THEME = `(function () {
    var t = 'system';
    var s = null;
    try {
      s = JSON.parse(localStorage.getItem('cupid.settings') || localStorage.getItem('smitten.settings') || '{}');
      if (s && s.theme) t = s.theme;
      else if (localStorage.getItem('lws.theme')) t = JSON.parse(localStorage.getItem('lws.theme'));
    } catch (e) {}
    if (t !== 'light' && t !== 'dark') t = matchMedia('(prefers-color-scheme: dark)').matches ? 'dark' : 'light';
    document.documentElement.dataset.theme = t;
    if (s && s.contrast === 'high') document.documentElement.dataset.contrast = 'high';
  })();`;
</script>

<template>
  <component :is="editor" v-if="editor" />
  <EditorLoading v-else :failed="failed" />
</template>
