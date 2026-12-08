<script setup lang="ts">
// A line chart over days or weeks: 2px lines on one axis, a soft wash
// under the first series when asked, a dot at each line's last value, a
// crosshair that snaps to the nearest point with one tooltip for every
// series, and arrow keys doing the same. A last point still filling in
// (today, this week) is dashed. A legend names the lines when there are
// two or more; the panel's table has every number.
type Series = { key: string; label: string; data: (number | null)[]; color: string; area?: boolean };
const props = withDefaults(defineProps<{
  labels: string[];
  series: Series[];
  label: string;
  format?: (v: number) => string;
  valueFormat?: (v: number) => string;
  xFormat?: (l: string) => string;
  tipFormat?: (l: string) => string;
  height?: number;
  partialLast?: boolean;
  /** A level to compare against, such as a budget: a thin gray line. */
  reference?: { value: number; label: string } | null;
}>(), { format: undefined, valueFormat: undefined, xFormat: shortDay, tipFormat: undefined, height: 200, partialLast: false, reference: null });

const wrap = ref<HTMLElement | null>(null);
const width = ref(640);
let ro: ResizeObserver | null = null;
onMounted(() => {
  ro = new ResizeObserver(([e]) => { width.value = Math.max(260, Math.round(e!.contentRect.width)); });
  if (wrap.value) ro.observe(wrap.value);
});
onBeforeUnmount(() => ro?.disconnect());

const fmt = (v: number) => (props.format ? props.format(v) : num(v));
const vFmt = (v: number) => (props.valueFormat ? props.valueFormat(v) : fmt(v));
const tipFmt = (l: string) => (props.tipFormat ? props.tipFormat(l) : props.xFormat(l));
const n = computed(() => props.labels.length);
const max = computed(() => Math.max(props.reference?.value ?? 0, ...props.series.flatMap((s) => s.data.filter((v): v is number => v != null))));
const ticks = computed(() => niceTicks(max.value, 4, !props.format));
const top = computed(() => ticks.value.at(-1) || 1);
const padL = computed(() => 12 + Math.max(...ticks.value.map((t) => fmt(t).length)) * 6.5);
const PAD_R = 14;
const PAD_T = 10;
const PAD_B = 26;
const plotW = computed(() => width.value - padL.value - PAD_R);
const plotH = computed(() => props.height - PAD_T - PAD_B);
const x = (i: number) => padL.value + (n.value <= 1 ? plotW.value / 2 : (i * plotW.value) / (n.value - 1));
const y = (v: number) => PAD_T + plotH.value - (v / top.value) * plotH.value;

/** The line through points first..last, broken where a value is missing. */
function line(data: (number | null)[], first = 0, last = data.length - 1): string {
  let d = '';
  let pen = false;
  for (let i = first; i <= last; i++) {
    const v = data[i];
    if (v == null) { pen = false; continue; }
    d += `${pen ? 'L' : 'M'}${x(i).toFixed(1)},${y(v).toFixed(1)}`;
    pen = true;
  }
  return d;
}
function area(data: (number | null)[], last: number): string {
  const idx = data.map((v, i) => (v == null || i > last ? -1 : i)).filter((i) => i >= 0);
  if (idx.length < 2) return '';
  const base = y(0).toFixed(1);
  return `M${x(idx[0]!).toFixed(1)},${base}${idx.map((i) => `L${x(i).toFixed(1)},${y(data[i]!).toFixed(1)}`).join('')}L${x(idx.at(-1)!).toFixed(1)},${base}Z`;
}
const solidEnd = computed(() => (props.partialLast ? n.value - 2 : n.value - 1));
const lastIndex = (s: Series) => {
  for (let i = s.data.length - 1; i >= 0; i--) if (s.data[i] != null) return i;
  return -1;
};

// About one label every 70px, always including the last.
const xTicks = computed(() => {
  const step = Math.max(1, Math.ceil(n.value / Math.max(2, Math.floor(plotW.value / 70))));
  const out: number[] = [];
  for (let i = n.value - 1; i >= 0; i -= step) out.unshift(i);
  return out;
});

// The crosshair: the nearest point to the pointer, or the one the arrow keys picked.
const active = ref<number | null>(null);
function pick(e: PointerEvent) {
  const box = (e.currentTarget as SVGElement).getBoundingClientRect();
  const px = e.clientX - box.left;
  const i = n.value <= 1 ? 0 : Math.round(((px - padL.value) / plotW.value) * (n.value - 1));
  active.value = Math.max(0, Math.min(n.value - 1, i));
}
function key(e: KeyboardEvent) {
  if (!n.value) return;
  if (e.key === 'ArrowLeft' || e.key === 'ArrowRight') {
    e.preventDefault();
    const d = e.key === 'ArrowLeft' ? -1 : 1;
    active.value = Math.max(0, Math.min(n.value - 1, (active.value ?? n.value - 1) + (active.value === null ? 0 : d)));
  } else if (e.key === 'Escape') active.value = null;
}
const tipLeft = computed(() => (active.value === null ? 0 : x(active.value)));
const tipFlip = computed(() => tipLeft.value > width.value * 0.6);
// The legend shows the hovered point, or the last finished point with data.
const legendIdx = computed(() => {
  if (active.value !== null) return active.value;
  const limit = props.partialLast && n.value > 1 ? n.value - 2 : n.value - 1;
  for (let i = limit; i >= 0; i--) {
    if (props.series.some((s) => s.data[i] != null)) return i;
  }
  for (let i = n.value - 1; i >= 0; i--) {
    if (props.series.some((s) => s.data[i] != null)) return i;
  }
  return -1;
});
const legendValue = (s: Series) => {
  const i = legendIdx.value;
  return i >= 0 && s.data[i] != null ? vFmt(s.data[i]!) : '–';
};
</script>

<template>
  <div ref="wrap" class="an-chart">
    <ul v-if="series.length > 1 || reference" class="an-legend">
      <li v-for="s in series" :key="s.key"><svg width="16" height="8" aria-hidden="true"><line x1="0" y1="4" x2="16" y2="4" :stroke="s.color" stroke-width="2" stroke-linecap="round" /></svg>{{ s.label }} <b>{{ legendValue(s) }}</b></li>
      <li v-if="reference"><svg width="16" height="8" aria-hidden="true"><line x1="0" y1="4" x2="16" y2="4" stroke="#8f879f" stroke-width="1" stroke-dasharray="3 2" /></svg>{{ reference.label }} <b>{{ vFmt(reference.value) }}</b></li>
      <li v-if="legendIdx >= 0" class="an-legend-at">{{ tipFmt(labels[legendIdx]!) }}<template v-if="partialLast && legendIdx === n - 1"> (so far)</template></li>
    </ul>
    <svg
      :width="width" :height="height" :viewBox="`0 0 ${width} ${height}`" role="img" :aria-label="label" tabindex="0" class="an-svg"
      @pointermove="pick" @pointerleave="active = null" @keydown="key" @blur="active = null"
    >
      <g class="an-grid">
        <template v-for="t in ticks" :key="t">
          <line :x1="padL" :x2="width - PAD_R" :y1="y(t)" :y2="y(t)" :class="t === 0 ? 'base' : ''" />
          <text :x="padL - 6" :y="y(t) + 4" text-anchor="end">{{ fmt(t) }}</text>
        </template>
        <text v-for="i in xTicks" :key="`x${i}`" :x="x(i)" :y="height - 8" :text-anchor="n > 1 && i === n - 1 ? 'end' : n > 1 && i === 0 ? 'start' : 'middle'">{{ xFormat(labels[i]!) }}</text>
      </g>
      <line v-if="reference" class="an-ref" :x1="padL" :x2="width - PAD_R" :y1="y(reference.value)" :y2="y(reference.value)" />
      <template v-for="s in series" :key="s.key">
        <path v-if="s.area" :d="area(s.data, n - 1)" :fill="s.color" fill-opacity="0.1" />
        <path :d="line(s.data, 0, Math.max(0, solidEnd))" fill="none" :stroke="s.color" stroke-width="2" stroke-linejoin="round" stroke-linecap="round" />
        <path v-if="partialLast && n > 1" :d="line(s.data, n - 2, n - 1)" fill="none" :stroke="s.color" stroke-width="2" stroke-dasharray="3 3" stroke-linecap="round" />
        <circle v-if="lastIndex(s) >= 0" :cx="x(lastIndex(s))" :cy="y(s.data[lastIndex(s)]!)" r="4" :fill="s.color" stroke="#fff" stroke-width="2" />
      </template>
      <g v-if="active !== null" class="an-cross">
        <line :x1="x(active)" :x2="x(active)" :y1="PAD_T" :y2="PAD_T + plotH" />
        <template v-for="s in series" :key="s.key">
          <circle v-if="s.data[active] != null" :cx="x(active)" :cy="y(s.data[active]!)" r="4" :fill="s.color" stroke="#fff" stroke-width="2" />
        </template>
      </g>
      <rect :x="padL" :y="0" :width="Math.max(0, plotW)" :height="height" fill="transparent" />
    </svg>
    <div v-if="active !== null" :class="['an-tip', { flip: tipFlip }]" :style="{ left: `${tipLeft}px` }" role="status">
      <div class="an-tip-head">{{ tipFmt(labels[active]!) }}<span v-if="partialLast && active === n - 1"> (so far)</span></div>
      <div v-for="s in series" :key="s.key" class="an-tip-row">
        <svg width="12" height="8" aria-hidden="true"><line x1="0" y1="4" x2="12" y2="4" :stroke="s.color" stroke-width="2" stroke-linecap="round" /></svg>
        <b>{{ s.data[active] == null ? '–' : vFmt(s.data[active]!) }}</b> <span>{{ s.label }}</span>
      </div>
    </div>
  </div>
</template>
