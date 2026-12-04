<script setup lang="ts">
// "312 / 400" under a text field, once the text is three quarters of the way
// to the limit.
const props = defineProps<{ value: string; max: number }>();
const n = computed(() => [...(props.value || '')].length);
</script>

<template>
  <div v-if="n >= max * 0.75" :class="['counter', { over: n > max }]" aria-live="polite">{{ n }} / {{ max }}</div>
</template>
