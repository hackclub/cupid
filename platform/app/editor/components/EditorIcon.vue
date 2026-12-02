<script setup>
// One of the editor's icons (ui.js), as the same <span class="icon"> that
// ui.js's icon() makes. Every component draws its icons with this one.
import { computed } from 'vue';
import { iconSvg } from '../ui.js';

const props = defineProps({
  name: { type: String, required: true },
  size: { type: Number, default: 16 },
});

const svg = computed(() => iconSvg(props.name, props.size));
</script>

<template>
  <span class="icon" aria-hidden="true" v-html="svg" />
</template>
