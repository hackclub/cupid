<script setup lang="ts">
// Placeholder cards while games load.
withDefaults(defineProps<{ count?: number }>(), { count: 4 });
</script>

<template>
  <div v-for="i in count" :key="i" class="card c-card skeleton" aria-hidden="true">
    <div class="thumb" />
    <div class="card-body"><div class="line wide" /><div class="line" /></div>
  </div>
</template>
