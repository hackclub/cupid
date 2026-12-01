<script setup>
// One of ui.js's icons, as the same <span class="icon"> its icon() makes.
import { computed } from 'vue';
import { icon } from '../ui.js';

const props = defineProps({
  name: { type: String, required: true },
  size: { type: Number, default: 16 },
});

const svg = computed(() => icon(props.name, props.size).innerHTML);
</script>

<template>
  <span class="icon" aria-hidden="true" v-html="svg" />
</template>
