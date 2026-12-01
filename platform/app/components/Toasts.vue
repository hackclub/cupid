<script setup lang="ts">
// The toasts (toast() in composables/site.ts).
const toasts = useToasts();
</script>

<template>
  <div id="toasts" aria-live="polite">
    <div v-for="t in toasts" :key="t.id" :class="['toast', t.kind, { out: t.out }]" role="status">{{ t.message }}</div>
  </div>
</template>
