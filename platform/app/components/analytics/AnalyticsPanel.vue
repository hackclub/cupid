<script setup lang="ts">
// A panel of Admin › Overview: a box with a title strip, what it counts,
// the charts, and an optional footer. Actions (show the numbers, CSV) sit
// in the strip.
defineProps<{ title: string; description?: string }>();
</script>

<template>
  <section class="box an-panel">
    <div class="box-head">
      <h2>{{ title }}</h2>
      <div v-if="$slots.actions" class="an-actions"><slot name="actions" /></div>
    </div>
    <p v-if="description" class="an-desc">{{ description }}</p>
    <slot />
    <p v-if="$slots.footer" class="an-foot"><slot name="footer" /></p>
  </section>
</template>
