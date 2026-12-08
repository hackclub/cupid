<script setup lang="ts">
// A number with its label, and how it changed against an earlier period
// (an arrow and the percentage, never color alone; for a rate, the change
// in percentage points). A tile can link to where the work is.
const props = withDefaults(defineProps<{
  label: string;
  value: string;
  delta?: number | null;
  vs?: string;
  upIsGood?: boolean;
  sub?: string;
  to?: string;
  /** The delta is a difference between two rates: show it in points. */
  points?: boolean;
}>(), { delta: undefined, vs: '', upIsGood: true, sub: '', to: '', points: false });

const NuxtLink = resolveComponent('NuxtLink');
const tag = computed(() => (!props.to ? 'div' : props.to.startsWith('/') ? NuxtLink : 'a'));
const linkProps = computed(() => (!props.to ? {} : props.to.startsWith('/') ? { to: props.to } : { href: props.to }));

const tone = computed(() => {
  if (props.delta == null || Math.abs(props.delta) < 0.005) return 'same';
  return (props.delta > 0) === props.upIsGood ? 'good' : 'bad';
});
const deltaText = computed(() => {
  if (props.delta == null) return '';
  if (Math.abs(props.delta) < 0.005) return 'no change';
  const pts = Math.round(Math.abs(props.delta) * 100);
  const size = props.points ? `${pts} ${pts === 1 ? 'pt' : 'pts'}` : pct(Math.abs(props.delta));
  return `${props.delta > 0 ? '▲' : '▼'} ${size}`;
});
</script>

<template>
  <component :is="tag" :class="['an-stat', { link: to }]" v-bind="linkProps">
    <span class="an-stat-label">{{ label }}</span>
    <span class="an-stat-value">{{ value }}</span>
    <span v-if="delta != null" :class="['an-delta', tone]">{{ deltaText }} <span class="an-vs">{{ vs }}</span></span>
    <span v-if="sub" class="an-stat-sub">{{ sub }}</span>
  </component>
</template>
