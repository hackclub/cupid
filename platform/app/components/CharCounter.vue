<script setup lang="ts">
// "12 / 400" under a text field.
const props = defineProps<{ value: string; max: number }>();
const n = computed(() => [...(props.value || '')].length);
</script>

<template>
  <div :class="['counter', { over: n > max }]" aria-live="polite">{{ n }} / {{ max }}</div>
</template>
