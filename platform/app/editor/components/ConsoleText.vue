<script setup>
// Console text with the project's file locations as links. The parts come
// from the panel's linkify(): [{text}] or [{text, path, line}] for a link.
// Clicks on links are handled by the output (ConsolePanel.vue).
defineProps({
  parts: { type: Array, required: true },
});
</script>

<!-- One line on purpose: this sits inside pre-wrap text, where any whitespace shows. -->
<template><template v-for="(p, i) in parts" :key="i"><a v-if="p.path" href="#" class="loc-link" :data-path="p.path" :data-line="p.line" :title="`Open ${p.path} at line ${p.line}`">{{ p.text }}</a><template v-else>{{ p.text }}</template></template></template>
