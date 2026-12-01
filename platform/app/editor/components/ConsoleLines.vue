<script setup>
// A run of console lines. The output keeps its lines in runs of up to 50, so
// a new line re-renders only the last run, not all 5000. A run has no element
// of its own: its lines are children of #console-output, as before.
import ConsoleLine from './ConsoleLine.vue';

const props = defineProps({
  lines: { type: Array, required: true },
  /** 'all' | 'out' | 'err' */
  level: { type: String, default: 'all' },
  /** Lowercase text a line must contain to show. */
  filter: { type: String, default: '' },
  timestamps: Boolean,
});

function shows(line) {
  if (props.level === 'out' && line.level !== 'out' && line.level !== 'meta') return false;
  if (props.level === 'err' && line.level !== 'err') return false;
  return !props.filter || line.search.includes(props.filter);
}
</script>

<template>
  <ConsoleLine v-for="line in lines" :key="line.id" :line="line" :timestamps="timestamps" :hidden="!shows(line)" />
</template>
