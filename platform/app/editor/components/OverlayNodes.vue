<script setup>
// An element that holds DOM nodes made outside Vue (with ui.js's h()). They
// go in the way h() puts in its children: an array is flattened one level,
// null and false are skipped, and anything that isn't a Node becomes text.
import { onMounted, ref } from 'vue';

const props = defineProps({
  nodes: { default: null },
  tag: { type: String, default: 'div' },
});

const el = ref(null);

onMounted(() => {
  for (const c of [props.nodes].flat()) {
    if (c == null || c === false) continue;
    el.value.append(c instanceof Node ? c : document.createTextNode(String(c)));
  }
});
</script>

<template>
  <component :is="tag" ref="el" />
</template>
