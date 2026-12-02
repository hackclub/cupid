<script>
// Each font preview loads its font under a name of its own.
let fontCounter = 0;
</script>

<script setup>
// A file that neither the code editor nor an asset tool opens, in #preview:
// an image, a sound, a font or another binary file, with its path, its
// size and a Download button. Its parts go straight into #preview, whose
// styles center them.
import { onBeforeUnmount, ref } from 'vue';
import { downloadBlob, formatBytes } from '../ui.js';
import { kindOf, mimeOf, baseName } from '../file-types.js';
import EditorIcon from './EditorIcon.vue';

const props = defineProps({
  /** {path, data} with data a Uint8Array */
  entry: { type: Object, required: true },
});

const { path, data } = props.entry;
const kind = kindOf(path, data);
const blob = new Blob([data], { type: mimeOf(path) });
const url = URL.createObjectURL(blob);
onBeforeUnmount(() => URL.revokeObjectURL(url));
const size = formatBytes(data.byteLength);
const download = () => downloadBlob(blob, baseName(path));

// An image: its size once it loads; a small one is drawn bigger, in sharp pixels.
const dims = ref(''); // '' while it loads, then "W × H", or 'error'
const pixelated = ref(false);
const width = ref('');
function loaded(e) {
  const img = e.target;
  dims.value = `${img.naturalWidth} × ${img.naturalHeight}`;
  if (img.naturalWidth <= 128 && img.naturalHeight <= 128) {
    pixelated.value = true;
    width.value = `${Math.min(512, img.naturalWidth * Math.floor(256 / Math.max(img.naturalWidth, img.naturalHeight) || 1))}px`;
  }
}

// A font: sample text in a few sizes, which you can change.
const family = kind === 'font' ? `lws-preview-${++fontCounter}` : '';
const sampleText = 'The quick brown fox jumps over the lazy dog. 0123456789 ÄÖÜ ❤';
const sample = ref(sampleText);
const fontStatus = ref('');
if (kind === 'font') {
  new FontFace(family, data).load().then((face) => { document.fonts.add(face); }).catch(() => {
    fontStatus.value = 'This font cannot be previewed in the browser.';
  });
}
</script>

<template>
  <template v-if="kind === 'image'">
    <div :class="['preview-checker', { pixelated }]"><img :src="url" :alt="baseName(path)" :style="width ? { width } : null" @load="loaded" @error="dims = 'error'"></div>
    <div class="preview-meta">
      <strong>{{ path }}</strong>
      <span v-if="dims === 'error'">This image format cannot be previewed in the browser, but LÖVE may still load it.</span>
      <span v-else-if="dims"><strong>{{ dims }}</strong> px</span>
      <span v-else>…</span>
      <span>{{ size }}</span>
      <button type="button" class="btn small" @click="download"><EditorIcon name="download" :size="14" />Download</button>
    </div>
  </template>
  <template v-else-if="kind === 'audio'">
    <div class="preview-icon"><EditorIcon name="music" :size="48" /></div>
    <div class="preview-audio"><audio controls :src="url" preload="metadata" /></div>
    <div class="preview-meta">
      <strong>{{ path }}</strong>
      <span>{{ size }}</span>
      <button type="button" class="btn small" @click="download"><EditorIcon name="download" :size="14" />Download</button>
    </div>
  </template>
  <template v-else-if="kind === 'font'">
    <div class="preview-font">
      <input v-model="sample" class="input" type="text" aria-label="Sample text" spellcheck="false">
      <div v-for="px in [14, 20, 32, 48]" :key="px" class="sample" :style="`font-family: &quot;${family}&quot;, var(--font-ui); font-size: ${px}px`">{{ sample }}</div>
    </div>
    <div class="preview-meta">
      <strong>{{ path }}</strong>
      <span>{{ size }}</span>
      <span>{{ fontStatus }}</span>
      <button type="button" class="btn small" @click="download"><EditorIcon name="download" :size="14" />Download</button>
    </div>
  </template>
  <template v-else>
    <div class="preview-icon"><EditorIcon name="binary" :size="48" /></div>
    <p>This is a binary file and can’t be edited here.</p>
    <div class="preview-meta">
      <strong>{{ path }}</strong>
      <span>{{ size }}</span>
      <button type="button" class="btn small" @click="download"><EditorIcon name="download" :size="14" />Download</button>
    </div>
  </template>
</template>
