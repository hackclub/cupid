<script setup lang="ts">
// Bars over days or weeks, side by side or stacked: at most 24px wide,
// rounded at the top and square on the baseline, with a 2px gap between
// touching bars. Hovering (or the arrow keys) picks a day or week and one
// tooltip lists every series. A last bar still filling in is paler.
type Series = { key: string; label: string; data: number[]; color: string };
const props = withDefaults(defineProps<{
  labels: string[];
  series: Series[];
  label: string;
  stacked?: boolean;
  format?: (v: number) => string;
  valueFormat?: (v: number) => string;
  xFormat?: (l: string) => string;
  tipFormat?: (l: string) => string;
  height?: number;
  partialLast?: boolean;
  /** Names the tooltip's total, for stacked bars. */
  totalLabel?: string;
}>(), { stacked: false, format: undefined, valueFormat: undefined, xFormat: shortDay, tipFormat: undefined, height: 200, partialLast: false, totalLabel: 'Total' });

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
const totals = computed(() => props.labels.map((_, i) => props.series.reduce((s, x) => s + (x.data[i] || 0), 0)));
const max = computed(() => (props.stacked ? Math.max(0, ...totals.value) : Math.max(0, ...props.series.flatMap((s) => s.data))));
const ticks = computed(() => niceTicks(max.value, 4, !props.format));
const top = computed(() => ticks.value.at(-1) || 1);
const padL = computed(() => 12 + Math.max(...ticks.value.map((t) => fmt(t).length)) * 6.5);
const PAD_R = 8;
const PAD_T = 10;
const PAD_B = 26;
const plotW = computed(() => width.value - padL.value - PAD_R);
const plotH = computed(() => props.height - PAD_T - PAD_B);
const band = computed(() => plotW.value / Math.max(1, n.value));
const groups = computed(() => (props.stacked ? 1 : props.series.length));
const barW = computed(() => Math.max(2, Math.min(24, (band.value * 0.75 - (groups.value - 1) * 2) / groups.value)));
const y = (v: number) => PAD_T + plotH.value - (v / top.value) * plotH.value;
const center = (i: number) => padL.value + band.value * (i + 0.5);

type Bar = { key: string; d: string; color: string; pale: boolean };
const bars = computed<Bar[]>(() => {
  const out: Bar[] = [];
  for (let i = 0; i < n.value; i++) {
    const pale = props.partialLast && i === n.value - 1;
    if (props.stacked) {
      const x0 = center(i) - barW.value / 2;
      const parts = props.series.map((s) => ({ s, v: s.data[i] || 0 })).filter((p) => p.v > 0);
      let base = 0;
      parts.forEach((p, k) => {
        const yTop = y(base + p.v);
        const yBottom = y(base) - (k > 0 ? 2 : 0);
        const h = yBottom - yTop;
        const topMost = k === parts.length - 1;
        if (h > 0) out.push({ key: `${i}-${p.s.key}`, color: p.s.color, pale, d: topMost ? roundedTop(x0, yTop, barW.value, h) : `M${x0},${yTop}h${barW.value}v${h}h${-barW.value}Z` });
        base += p.v;
      });
    } else {
      const total = groups.value * barW.value + (groups.value - 1) * 2;
      props.series.forEach((s, k) => {
        const v = s.data[i] || 0;
        if (v <= 0) return;
        const x0 = center(i) - total / 2 + k * (barW.value + 2);
        out.push({ key: `${i}-${s.key}`, color: s.color, pale, d: roundedTop(x0, y(v), barW.value, y(0) - y(v)) });
      });
    }
  }
  return out;
});

const xTicks = computed(() => {
  const step = Math.max(1, Math.ceil(n.value / Math.max(2, Math.floor(plotW.value / 70))));
  const out: number[] = [];
  for (let i = n.value - 1; i >= 0; i -= step) out.unshift(i);
  return out;
});

const active = ref<number | null>(null);
function pick(e: PointerEvent) {
  const box = (e.currentTarget as SVGElement).getBoundingClientRect();
  const i = Math.floor((e.clientX - box.left - padL.value) / band.value);
  active.value = i >= 0 && i < n.value ? i : null;
}
function key(e: KeyboardEvent) {
  if (!n.value) return;
  if (e.key === 'ArrowLeft' || e.key === 'ArrowRight') {
    e.preventDefault();
    const d = e.key === 'ArrowLeft' ? -1 : 1;
    active.value = active.value === null ? n.value - 1 : Math.max(0, Math.min(n.value - 1, active.value + d));
  } else if (e.key === 'Escape') active.value = null;
}
const tipFlip = computed(() => active.value !== null && center(active.value) > width.value * 0.6);
</script>

<template>
  <div ref="wrap" class="an-chart">
    <ul v-if="series.length > 1" class="an-legend">
      <li v-for="s in series" :key="s.key"><svg width="10" height="10" aria-hidden="true"><rect width="10" height="10" rx="2" :fill="s.color" /></svg>{{ s.label }}</li>
      <li v-if="partialLast" class="subtle">Paler: in progress</li>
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
        <text
          v-for="i in xTicks" :key="`x${i}`"
          :x="band < 36 && n > 1 && i === n - 1 ? padL + plotW : center(i)" :y="height - 8"
          :text-anchor="band < 36 && n > 1 && i === n - 1 ? 'end' : 'middle'"
        >{{ xFormat(labels[i]!) }}</text>
      </g>
      <rect v-if="active !== null" class="an-band" :x="padL + band * active" :y="PAD_T" :width="band" :height="plotH" />
      <path v-for="b in bars" :key="b.key" :d="b.d" :fill="b.color" :fill-opacity="b.pale ? 0.45 : 1" />
      <rect :x="padL" :y="0" :width="Math.max(0, plotW)" :height="height" fill="transparent" />
    </svg>
    <div v-if="active !== null" :class="['an-tip', { flip: tipFlip }]" :style="{ left: `${center(active)}px` }" role="status">
      <div class="an-tip-head">{{ tipFmt(labels[active]!) }}<span v-if="partialLast && active === n - 1"> (so far)</span></div>
      <div v-for="s in series" :key="s.key" class="an-tip-row">
        <svg width="12" height="10" aria-hidden="true"><rect x="1" y="0" width="10" height="10" rx="2" :fill="s.color" /></svg>
        <b>{{ vFmt(s.data[active] || 0) }}</b> <span>{{ s.label }}</span>
      </div>
      <div v-if="stacked && series.length > 1" class="an-tip-row total"><b>{{ vFmt(totals[active] || 0) }}</b> <span>{{ totalLabel }}</span></div>
    </div>
  </div>
</template>
