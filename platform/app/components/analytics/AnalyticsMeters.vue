<script setup lang="ts">
// Ranked bars, one per row (funnel steps, hours by stage, shop items): a
// name, a bar on a track of the same blue, and the figure; the bar drops
// under the name where the list is narrow. Rows can link somewhere.
type Row = { key: string; label: string; value: number; display?: string; sub?: string; href?: string; color?: string };
const props = withDefaults(defineProps<{ rows: Row[]; max?: number | null; label: string; compact?: boolean }>(), { max: null, compact: false });
const top = computed(() => props.max ?? Math.max(1, ...props.rows.map((r) => r.value)));
const share = (v: number) => `${Math.max(0, Math.min(100, (v / top.value) * 100))}%`;
</script>

<template>
  <ol :class="['an-meters', { compact }]" :aria-label="label">
    <li v-for="r in rows" :key="r.key">
      <div class="an-meter-name">
        <NuxtLink v-if="r.href && r.href.startsWith('/')" :to="r.href">{{ r.label }}</NuxtLink>
        <template v-else>{{ r.label }}</template>
        <span v-if="r.sub" class="an-meter-sub">{{ r.sub }}</span>
      </div>
      <div class="an-meter-track" aria-hidden="true"><span v-if="r.value > 0" :style="{ width: share(r.value), background: r.color || undefined }" /></div>
      <div class="an-meter-fig">{{ r.display ?? num(r.value) }}</div>
    </li>
  </ol>
</template>
