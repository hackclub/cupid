<script setup lang="ts">
// A small button that sends one request to the API, busy until it's
// answered. A failure shows as a toast. Emits done with the answer (or
// undefined when it failed), so the page can load again.
const props = withDefaults(defineProps<{ label: string; path: string; method?: string; cls?: string }>(), { method: 'POST', cls: '' });
const emit = defineEmits<{ done: [any] }>();
const busy = ref(false);

async function run() {
  busy.value = true;
  let r: any;
  try {
    r = await send(props.path, undefined, props.method);
  } catch (e: any) {
    toast(e.message, 'bad');
  } finally {
    busy.value = false;
  }
  emit('done', r);
}
</script>

<template>
  <button type="button" :class="['c-btn', 'small', cls, { busy }]" :disabled="busy" @click="run"><span v-if="busy" class="spinner" aria-hidden="true" />{{ label }}</button>
</template>
