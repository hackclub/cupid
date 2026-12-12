<script setup lang="ts">
// A picture for a dialog: a screenshot of the game running on the page, or
// a picture from the computer (made a PNG that fits maxBytes: utils/pictures.ts).
// v-model is {blob, url} or null. When the game isn't running, it emits
// need-game: the page starts it, so the player can get to the moment they want.
const props = withDefaults(defineProps<{ modelValue: { blob: Blob; url: string } | null; screenshot: () => Promise<Blob | null>; maxBytes?: number; name?: string }>(), {
  maxBytes: 1024 * 1024,
  name: 'picture',
});
const emit = defineEmits<{ 'update:modelValue': [value: { blob: Blob; url: string } | null]; 'need-game': [] }>();
const fileEl = ref<HTMLInputElement | null>(null);
const busy = ref(false);

function set(blob: Blob) {
  if (props.modelValue?.url) URL.revokeObjectURL(props.modelValue.url);
  emit('update:modelValue', { blob, url: URL.createObjectURL(blob) });
}

async function takeScreenshot() {
  const png = await props.screenshot();
  if (png) set(png);
  else emit('need-game');
}

async function onFile() {
  const input = fileEl.value;
  const f = input?.files?.[0];
  if (input) input.value = '';
  if (!f) return;
  busy.value = true;
  try {
    set(await pngOf(f, { maxBytes: props.maxBytes }));
  } catch (e: any) {
    toast(e.message, 'bad');
  } finally {
    busy.value = false;
  }
}
</script>

<template>
  <div class="shot-picker">
    <img v-if="modelValue" class="cover-shot" :src="modelValue.url" alt="">
    <div class="shot-picker-buttons">
      <button type="button" class="c-btn small" @click="takeScreenshot"><Icon name="image" :size="14" />Take a screenshot</button>
      <button type="button" :class="['c-btn', 'small', { busy }]" :disabled="busy" @click="fileEl?.click()">Upload a picture</button>
      <input ref="fileEl" type="file" accept="image/png,image/jpeg,image/gif,image/webp" hidden :aria-label="`Upload a ${name}`" @change="onFile">
    </div>
  </div>
</template>
