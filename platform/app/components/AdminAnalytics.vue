<script setup lang="ts">
// Admin › Overview: the program's analytics, in four views like Terra's
// (Activity, Growth, Review pipeline, Economy), and where people come from (Referrals), for a range of UTC days.
// The view and the range live in the address (?view=growth&from=…&to=…).
// While a view reloads, the old one stays, paler, rather than flashing.
import '~/assets/css/analytics.css';

const route = useRoute();
const router = useRouter();

const VIEWS = [
  { id: 'activity', label: 'Activity' },
  { id: 'growth', label: 'Growth' },
  { id: 'review', label: 'Review pipeline' },
  { id: 'economy', label: 'Economy' },
  { id: 'referrals', label: 'Referrals' },
] as const;
type View = (typeof VIEWS)[number]['id'];
const PRESETS = [7, 14, 30, 90];

const DAY_RE = /^\d{4}-\d{2}-\d{2}$/;
const q = (name: string) => {
  const v = route.query[name];
  return typeof v === 'string' ? v : '';
};
const view = computed<View>(() => (VIEWS.some((v) => v.id === q('view')) ? (q('view') as View) : 'activity'));
const from = computed(() => (DAY_RE.test(q('from')) ? q('from') : ''));
const to = computed(() => (DAY_RE.test(q('to')) ? q('to') : ''));

const data = ref<any>(null);
const shown = ref<View | null>(null);
const loading = ref(false);
const failure = ref('');
const loadedAt = ref<number | null>(null);

let seq = 0;
async function load() {
  const mine = ++seq;
  const want = view.value;
  loading.value = true;
  const params = new URLSearchParams();
  if (from.value) params.set('from', from.value);
  if (to.value) params.set('to', to.value);
  try {
    const r = await api(`/api/admin/analytics/${want}${params.size ? `?${params}` : ''}`);
    if (mine !== seq) return;
    data.value = r;
    shown.value = want;
    failure.value = '';
    loadedAt.value = Date.now();
  } catch (e: any) {
    if (mine !== seq) return;
    failure.value = e.message;
  } finally {
    if (mine === seq) loading.value = false;
  }
}
watch(() => [view.value, from.value, to.value], load, { immediate: true });

function go(next: Record<string, string | undefined>) {
  const query = { ...route.query, ...next };
  for (const k of Object.keys(query)) if (!query[k]) delete query[k];
  router.replace({ query, hash: route.hash });
}

const range = computed(() => data.value?.range ?? null);
const today = computed(() => range.value?.today ?? todayUtc());
// Which preset the range is, if it's one.
const preset = computed(() => {
  if (!range.value || range.value.to !== range.value.today) return null;
  if (range.value.from === range.value.firstDay && !PRESETS.includes(range.value.days)) return 'all';
  return PRESETS.includes(range.value.days) ? range.value.days : null;
});
function pickPreset(n: number | 'all') {
  if (n === 'all') go({ from: range.value?.firstDay, to: undefined });
  else go({ from: n === 30 ? undefined : addDays(today.value, -(n - 1)), to: undefined });
}
function pickDate(which: 'from' | 'to', value: string) {
  if (!DAY_RE.test(value)) return;
  go({ [which]: value, ...(which === 'from' && range.value && value > range.value.to ? { to: value } : {}) });
}
const custom = computed(() => Boolean(range.value) && preset.value === null);
const updated = computed(() => (loadedAt.value ? new Date(loadedAt.value).toISOString().slice(11, 16) : ''));
</script>

<template>
  <div class="an">
    <div class="an-top">
      <div class="tabs" role="tablist" aria-label="Analytics">
        <button v-for="v in VIEWS" :key="v.id" type="button" role="tab" :aria-selected="String(v.id === view)" @click="go({ view: v.id === 'activity' ? undefined : v.id })">{{ v.label }}</button>
      </div>
      <div class="grow" />
      <span class="fine">{{ updated ? `Updated ${updated} UTC` : '' }}</span>
      <button type="button" :class="['c-btn', 'small', { busy: loading }]" :disabled="loading" @click="load"><span v-if="loading" class="spinner" aria-hidden="true" />Refresh</button>
    </div>
    <div class="an-filters">
      <div class="tabs" role="group" aria-label="Range">
        <button v-for="n in PRESETS" :key="n" type="button" :aria-pressed="String(preset === n)" @click="pickPreset(n)">{{ n }} days</button>
        <button type="button" :aria-pressed="String(preset === 'all')" @click="pickPreset('all')">All time</button>
      </div>
      <label class="an-date"><span>From</span><input class="c-input" type="date" name="from" :value="range?.from" :min="range?.firstDay" :max="today" @change="pickDate('from', ($event.target as HTMLInputElement).value)"></label>
      <label class="an-date"><span>To</span><input class="c-input" type="date" name="to" :value="range?.to" :min="range?.from" :max="today" @change="pickDate('to', ($event.target as HTMLInputElement).value)"></label>
      <span v-if="custom" class="c-chip violet">{{ range.days }} days</span>
      <span class="fine an-note">All dates are in UTC. Daily charts and range figures cover these dates, while weekly panels cover every week since the first signup. Percentage changes compare this range with the same number of days just before it.</span>
    </div>

    <div v-if="failure" class="notice bad row between mb-16"><span>Couldn’t load {{ VIEWS.find((v) => v.id === view)?.label }} analytics: {{ failure }}</span><button type="button" class="c-btn small" @click="load">Try again</button></div>
    <div v-if="!data && !failure" class="an-loading"><span class="spinner" aria-hidden="true" /> Loading analytics…</div>
    <div v-if="data && shown" :class="{ 'an-stale': loading || shown !== view }" :aria-busy="loading ? 'true' : 'false'">
      <AnalyticsActivity v-if="shown === 'activity'" :data="data" />
      <AnalyticsGrowth v-else-if="shown === 'growth'" :data="data" />
      <AnalyticsReview v-else-if="shown === 'review'" :data="data" />
      <AnalyticsEconomy v-else-if="shown === 'economy'" :data="data" />
      <AnalyticsReferrals v-else-if="shown === 'referrals'" :data="data" @reload="load" />
    </div>
  </div>
</template>
