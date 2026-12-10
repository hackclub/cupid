<script setup lang="ts">
// Admin › Overview › Referrals (GET /api/admin/analytics/referrals): the
// referral links, their visits and sign-ups in the range, and where
// everyone came from, all time. Accounts from before links were counted are
// split by an estimate (BEFORE_LINKS in src/referrals.js), shown as one.
const props = defineProps<{ data: any }>();
const emit = defineEmits<{ reload: [] }>();
const d = computed(() => props.data);
const t = computed(() => d.value.totals);
const vs = computed(() => `vs the ${d.value.range.days} days before`);
const labels = computed(() => d.value.days.map((x: any) => x.day));
const partial = computed(() => d.value.days.at(-1)?.day === d.value.range.today);
const col = (key: string) => d.value.days.map((x: any) => x[key]);
const sinceDay = computed(() => shortDay(new Date(d.value.since).toISOString().slice(0, 10)));
const show = reactive<Record<string, boolean>>({});
// Links the estimate uses can't be removed.
const estimated = computed(() => new Set(d.value.before.estimate.map((e: any) => e.code).filter(Boolean)));

// Where everyone came from: what was counted, plus each source's share of
// the accounts from before links.
const NO_LINK = 'No link';
const sources = computed(() => {
  const est = (code: string | null) => d.value.before.estimate.find((e: any) => e.code === code)?.signups ?? 0;
  const rows = [
    ...d.value.links.map((l: any) => ({ key: l.code, label: l.label, counted: l.allTime, estimated: est(l.code) })),
    { key: ':none', label: NO_LINK, counted: d.value.noLink.allTime, estimated: est(null) },
  ];
  const total = rows.reduce((n, r) => n + r.counted.signups + r.estimated, 0);
  return rows.map((r) => ({ ...r, total: r.counted.signups + r.estimated, share: total ? (r.counted.signups + r.estimated) / total : null }));
});
const estimateText = computed(() => d.value.before.estimate
  .map((e: any) => `${pct(e.share)} ${e.label ?? 'no link'}`).join(', '));

const form = reactive({ code: '', label: '' });
const errors = reactive<Record<string, string>>({ code: '', label: '' });
const busy = ref(false);
async function makeLink() {
  errors.code = errors.label = '';
  busy.value = true;
  try {
    const r = await send('/api/admin/referral-links', { code: form.code.trim().toLowerCase(), label: form.label });
    toast(`Made ${r.link.url}`, 'good');
    form.code = form.label = '';
    emit('reload');
  } catch (e: any) {
    if (e.data?.field && e.data.field in errors) errors[e.data.field] = e.message;
    else toast(e.message, 'bad');
  } finally {
    busy.value = false;
  }
}
async function removeLink(l: any) {
  if (!confirm(`Remove the link ${l.url}?`)) return;
  try {
    await send(`/api/admin/referral-links/${l.code}`, undefined, 'DELETE');
    emit('reload');
  } catch (e: any) {
    toast(e.message, 'bad');
  }
}

function csvLinks() {
  downloadCsv(`cupid-referrals-${d.value.range.from}-${d.value.range.to}.csv`, ['code', 'where', 'visits', 'visitors', 'sign-ups'],
    d.value.links.map((l: any) => [l.code, l.label, l.visits, l.visitors, l.signups]));
}
function csvSources() {
  downloadCsv('cupid-referrals-all-time.csv', ['source', 'counted sign-ups', `estimated from before ${d.value.before.allTime.signups ? sinceDay.value : ''}`.trim(), 'total', 'verified', 'shipped', 'approved'],
    sources.value.map((s) => [s.label, s.counted.signups, s.estimated, s.total, s.counted.verified, s.counted.shipped, s.counted.approved]));
}
</script>

<template>
  <div class="an-view">
    <h2 class="an-h">In the selected range</h2>
    <div class="an-stats">
      <AnalyticsStat label="Visits from links" :value="num(t.visits)" :delta="change(t.visits, t.prev.visits)" :vs="vs" :sub="`${countOf(t.visitors, 'person', 'people')}, each counted once a day per link`" />
      <AnalyticsStat label="Sign-ups from links" :value="num(t.linkSignups)" :delta="change(t.linkSignups, t.prev.linkSignups)" :vs="vs" :sub="t.signups ? `${pct(t.linkSignups / t.signups)} of ${countOf(t.signups, 'sign-up')}` : 'no sign-ups in this range'" />
      <AnalyticsStat label="Sign-ups per visitor" :value="t.visitors ? pct(t.linkSignups / t.visitors, 1) : '–'" sub="sign-ups from links ÷ people who visited" />
    </div>

    <AnalyticsPanel title="Links" description="Post a link and people who open it count for it. A visit is one person on one day. Someone who makes an account within 30 days of opening a link counts as a sign-up from it (from the last link they opened).">
      <template #actions>
        <button type="button" class="c-btn small" @click="csvLinks"><Icon name="download" :size="14" />CSV</button>
      </template>
      <div v-if="d.links.length" class="table-wrap">
        <table class="data an-table">
          <thead><tr><th>Where it’s posted</th><th>Link</th><th /><th class="n">Visits</th><th class="n">Visitors</th><th class="n">Sign-ups</th><th /></tr></thead>
          <tbody>
            <tr v-for="l in d.links" :key="l.code">
              <td><b>{{ l.label }}</b></td>
              <td class="mono">{{ l.url }}</td>
              <td><CopyButton :text="l.url" /></td>
              <td class="n">{{ num(l.visits) }}</td>
              <td class="n">{{ num(l.visitors) }}</td>
              <td class="n"><b>{{ num(l.signups) }}</b></td>
              <td><button v-if="!l.allTime.signups && !l.visits && !estimated.has(l.code)" type="button" class="c-btn small danger" @click="removeLink(l)">Remove</button></td>
            </tr>
          </tbody>
        </table>
      </div>
      <div v-else class="empty"><h3>No links yet</h3></div>
      <form class="row mt-16" @submit.prevent="makeLink">
        <div class="field"><label for="ref-code">Code (in the link)</label><input id="ref-code" v-model="form.code" class="c-input" name="code" placeholder="hack-club-newsletter" maxlength="48" autocomplete="off"><span class="error" data-error-for="code">{{ errors.code }}</span></div>
        <div class="field grow"><label for="ref-label">Where it’s posted</label><input id="ref-label" v-model="form.label" class="c-input wide" name="label" placeholder="The Hack Club newsletter" maxlength="100"><span class="error" data-error-for="label">{{ errors.label }}</span></div>
        <button type="submit" :class="['c-btn', 'primary', { busy }]" :disabled="busy"><span v-if="busy" class="spinner" aria-hidden="true" />Make a link</button>
      </form>
    </AnalyticsPanel>

    <AnalyticsPanel title="Per day" description="Each UTC day’s sign-ups, with a link and without, and the visits from links.">
      <template #actions>
        <button type="button" class="c-btn small" :aria-pressed="String(!!show.days)" @click="show.days = !show.days">{{ show.days ? 'Hide numbers' : 'Show numbers' }}</button>
      </template>
      <div class="an-grid2">
        <div>
          <h3 class="an-h">Sign-ups</h3>
          <AnalyticsBarChart :labels="labels" :partial-last="partial" stacked label="Bar chart of sign-ups per day, with a referral link and without"
            :series="[{ key: 'link', label: 'From a link', data: col('linkSignups'), color: SERIES[0]! }, { key: 'other', label: 'No link', data: col('otherSignups'), color: SERIES[1]! }]" />
        </div>
        <div>
          <h3 class="an-h">Visits from links</h3>
          <AnalyticsBarChart :labels="labels" :partial-last="partial" label="Bar chart of visits from referral links per day"
            :series="[{ key: 'visits', label: 'Visits', data: col('visits'), color: SERIES[2]! }]" />
        </div>
      </div>
      <div v-if="show.days" class="table-wrap mt-16">
        <table class="data an-table">
          <thead><tr><th>Day (UTC)</th><th class="n">Sign-ups from a link</th><th class="n">Without one</th><th class="n">Visits from links</th></tr></thead>
          <tbody>
            <tr v-for="x in [...d.days].reverse()" :key="x.day">
              <td class="mono">{{ x.day }}{{ x.day === d.range.today ? ' (so far)' : '' }}</td>
              <td class="n"><b>{{ num(x.linkSignups) }}</b></td><td class="n">{{ num(x.otherSignups) }}</td><td class="n">{{ num(x.visits) }}</td>
            </tr>
          </tbody>
        </table>
      </div>
    </AnalyticsPanel>

    <AnalyticsPanel title="Where everyone came from" :description="`All time. Links were first counted on ${sinceDay}. The ${countOf(d.before.allTime.signups, 'account')} made before then are split by an estimate (${estimateText}), shown separately. Verified, shipped and approved count only the people whose link is known.`">
      <template #actions>
        <button type="button" class="c-btn small" @click="csvSources"><Icon name="download" :size="14" />CSV</button>
      </template>
      <div class="table-wrap">
        <table class="data an-table">
          <thead><tr><th>Source</th><th class="n">Counted</th><th class="n">Estimated, from before</th><th class="n">Total</th><th class="n">Share</th><th class="n">Verified</th><th class="n">Shipped</th><th class="n">Approved</th></tr></thead>
          <tbody>
            <tr v-for="s in sources" :key="s.key">
              <td><b>{{ s.label }}</b></td>
              <td class="n">{{ num(s.counted.signups) }}</td>
              <td class="n">{{ s.estimated ? `≈ ${num(s.estimated)}` : '–' }}</td>
              <td class="n"><b>{{ s.estimated ? `≈ ${num(s.total)}` : num(s.total) }}</b></td>
              <td class="n">{{ pct(s.share) }}</td>
              <td class="n">{{ num(s.counted.verified) }}</td>
              <td class="n">{{ num(s.counted.shipped) }}</td>
              <td class="n">{{ num(s.counted.approved) }}</td>
            </tr>
          </tbody>
        </table>
      </div>
    </AnalyticsPanel>
  </div>
</template>
