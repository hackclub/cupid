<script setup lang="ts">
// Copies text, and says so.
const props = withDefaults(defineProps<{ text: string | (() => string); label?: string }>(), { label: 'Copy' });
const copied = ref(false);
async function copy() {
  try {
    await navigator.clipboard.writeText(typeof props.text === 'function' ? props.text() : props.text);
    copied.value = true;
    setTimeout(() => { copied.value = false; }, 1600);
  } catch {
    toast("Couldn't copy that. Select the text and copy it yourself.", 'bad');
  }
}
</script>

<template>
  <button type="button" :class="['c-btn', 'small', { 'c-pop': copied }]" @click="copy"><Icon name="copy" :size="14" /><span>{{ copied ? 'Copied' : label }}</span></button>
</template>
