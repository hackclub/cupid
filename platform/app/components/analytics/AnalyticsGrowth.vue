<script setup lang="ts">
// Admin › Overview › Growth (GET /api/admin/analytics/growth).
const props = defineProps<{ data: any }>();
const d = computed(() => props.data);
const show = reactive<Record<string, boolean>>({});
const t = computed(() => d.value.totals);
const vs = computed(() => `vs the ${d.value.range.days} days before`);
const labels = computed(() => d.value.days.map((x: any) => x.day));
const partial = computed(() => d.value.days.at(-1)?.day === d.value.range.today);
const col = (key: string) => d.value.days.map((x: any) => x[key]);

const funnelRows = computed(() => d.value.funnel.stages.map((s: any, i: number) => ({
  key: s.key,
  label: s.name,
  value: s.count,
  display: `${num(s.count)} · ${pct(s.ofTotal)}`,
  sub: i === 0 ? 'everyone who signed up in the range' : [
    `${pct(s.fromPrevious)} of the step before`,
    s.medianDaysFromSignup != null ? `median ${days(s.medianDaysFromSignup)} after signing up` : '',
    s.reachedAnyOrder > s.count ? `${num(s.reachedAnyOrder)} in any order` : '',
  ].filter(Boolean).join(' · '),
})));

// Retention: each signup week's share active in each later week.
const maxWeeks = computed(() => Math.max(0, ...d.value.retention.map((c: any) => c.active.length)));
const cohortsDesc = computed(() => [...d.value.retention].reverse());
const share = (c: any, i: number) => (c.size ? c.active[i] / c.size : 0);

const churnWeeks = computed(() => d.value.churn.weeks.filter((w: any) => w.churned !== null));
const lastChurn = computed(() => churnWeeks.value.at(-1) ?? null);

const heardRows = computed(() => [
  ...d.value.heard.top.map((h: any) => ({ key: h.answer, label: h.answer, value: h.count })),
  ...(d.value.heard.other ? [{ key: '~other', label: 'Everything else', value: d.value.heard.other }] : []),
]);
const g = computed(() => d.value.games);

function csvDays() {
  downloadCsv(`cupid-growth-${d.value.range.from}-${d.value.range.to}.csv`, ['day', 'signups', 'people in total', 'games', 'devlogs', 'ships'],
    d.value.days.map((x: any) => [x.day, x.signups, x.users, x.games, x.devlogs, x.ships]));
}
function csvCohorts() {
  downloadCsv('cupid-cohorts.csv', ['signup week', 'signups', 'verified', 'coded', 'shipped', 'approved', 'approved hours', 'coins earned'],
    d.value.cohorts.map((c: any) => [c.week, c.signups, c.verified, c.coded, c.shipped, c.approved, c.approvedHours, c.coins]));
}
</script>

<template>
  <div class="an-view">
    <div class="an-stats">
      <AnalyticsStat label="People" :value="num(t.users)" :delta="change(t.signupsInRange, t.prev.signups)" :vs="`new: ${num(t.signupsInRange)}, ${vs}`" />
      <AnalyticsStat label="Verified for YSWS" :value="num(t.verified)" :sub="t.users ? `${pct(t.verified / t.users)} of people` : ''" />
      <AnalyticsStat label="Games" :value="num(t.games)" :delta="change(t.gamesInRange, t.prev.games)" :vs="`new: ${num(t.gamesInRange)}, ${vs}`" />
      <AnalyticsStat label="Devlogs" :value="num(t.devlogs)" :delta="change(t.devlogsInRange, t.prev.devlogs)" :vs="`new: ${num(t.devlogsInRange)}, ${vs}`" />
      <AnalyticsStat label="Ships" :value="num(t.ships)" :delta="change(t.shipsInRange, t.prev.ships)" :vs="`new: ${num(t.shipsInRange)}, ${vs}`" />
    </div>

    <AnalyticsPanel title="Growth" description="Everyone in total, and what was made each day. Banned accounts don't count.">
      <template #actions>
        <button type="button" class="c-btn small" :aria-pressed="String(!!show.days)" @click="show.days = !show.days">{{ show.days ? 'Hide numbers' : 'Show numbers' }}</button>
        <button type="button" class="c-btn small" @click="csvDays"><Icon name="download" :size="14" />CSV</button>
      </template>
      <div class="an-grid2">
        <div>
          <h3 class="an-h">People in total</h3>
          <AnalyticsLineChart :labels="labels" label="Line chart of people in total over time" :series="[{ key: 'users', label: 'People', data: col('users'), color: SERIES[0]!, area: true }]" />
        </div>
        <div>
          <h3 class="an-h">New each day</h3>
          <AnalyticsBarChart :labels="labels" :partial-last="partial" label="Bar chart of signups, devlogs and ships per day"
            :series="[{ key: 'signups', label: 'Signups', data: col('signups'), color: SERIES[0]! }, { key: 'devlogs', label: 'Devlogs', data: col('devlogs'), color: SERIES[1]! }, { key: 'ships', label: 'Ships', data: col('ships'), color: SERIES[2]! }]" />
        </div>
      </div>
      <div v-if="show.days" class="table-wrap mt-16">
        <table class="data an-table">
          <thead><tr><th>Day (UTC)</th><th class="n">Signups</th><th class="n">People in total</th><th class="n">Games</th><th class="n">Devlogs</th><th class="n">Ships</th></tr></thead>
          <tbody><tr v-for="x in [...d.days].reverse()" :key="x.day"><td class="mono">{{ x.day }}</td><td class="n"><b>{{ num(x.signups) }}</b></td><td class="n">{{ num(x.users) }}</td><td class="n">{{ num(x.games) }}</td><td class="n">{{ num(x.devlogs) }}</td><td class="n">{{ num(x.ships) }}</td></tr></tbody>
        </table>
      </div>
    </AnalyticsPanel>

    <AnalyticsPanel title="Signup funnel" :description="`The ${num(d.funnel.total)} people who signed up in the range, and how far they got. A step counts people who also did every step above it; “in any order” counts everyone who did it at all. Verified has no date, so it has no median.`">
      <div v-if="!d.funnel.total" class="empty"><h3>No signups in this range</h3></div>
      <AnalyticsMeters v-else :rows="funnelRows" :max="d.funnel.total" label="Signup funnel" />
    </AnalyticsPanel>

    <AnalyticsPanel title="Retention by signup week" description="Of the people who signed up each week, the share who were active (15+ minutes on a day) in that week and each week after. The last column of each row is this week, still going. Shows every week, whatever the range.">
      <div v-if="!d.retention.length" class="empty"><h3>No signups yet</h3></div>
      <div v-else class="table-wrap">
        <table class="data an-table an-heat">
          <thead><tr><th>Signed up</th><th class="n">People</th><th v-for="i in maxWeeks" :key="i" class="n">{{ i === 1 ? 'Same week' : `+${i - 1} wk` }}</th></tr></thead>
          <tbody>
            <tr v-for="c in cohortsDesc" :key="c.week">
              <td>{{ weekLabel(c.week) }}</td>
              <td class="n">{{ num(c.size) }}</td>
              <td v-for="i in maxWeeks" :key="i" class="n" :class="{ cell: i <= c.active.length && c.size, dark: i <= c.active.length && c.size && share(c, i - 1) >= 0.7 }" :style="i <= c.active.length && c.size ? { '--share': share(c, i - 1) } : {}" :title="i <= c.active.length ? `${num(c.active[i - 1])} of ${num(c.size)}` : ''">
                <template v-if="i <= c.active.length && c.size">{{ pct(share(c, i - 1)) }}</template>
              </td>
            </tr>
          </tbody>
        </table>
      </div>
    </AnalyticsPanel>

    <AnalyticsPanel title="Churn" description="Someone churns after two full weeks with no active day following an active week, as Terra counts it. Came back: active again after missing at least the week before. Only finished weeks count.">
      <div v-if="!lastChurn" class="empty"><h3>Not enough finished weeks yet</h3><p class="muted">Churn needs three finished weeks.</p></div>
      <template v-else>
        <div class="an-stats small">
          <AnalyticsStat :label="`Churned in the week of ${shortDay(lastChurn.week)}`" :value="num(lastChurn.churned)" :sub="`of ${num(lastChurn.base)} active two weeks before (${pct(lastChurn.base ? lastChurn.churned / lastChurn.base : null)})`" :up-is-good="false" />
          <AnalyticsStat label="Came back" :value="num(lastChurn.returned)" />
          <AnalyticsStat label="Active that week" :value="num(lastChurn.active)" />
          <AnalyticsStat label="Ever active" :value="num(d.churn.everActive)" />
        </div>
        <AnalyticsBarChart :labels="churnWeeks.map((w: any) => w.week)" :height="150" label="Bar chart of people who churned and people who came back, per week"
          :series="[{ key: 'churned', label: 'Churned', data: churnWeeks.map((w: any) => w.churned), color: SERIES[1]! }, { key: 'returned', label: 'Came back', data: churnWeeks.map((w: any) => w.returned), color: SERIES[0]! }]" />
      </template>
    </AnalyticsPanel>

    <AnalyticsPanel title="Signup cohorts" description="Everyone, by the week they signed up: how many did each thing so far. Shows every week, whatever the range.">
      <template #actions><button type="button" class="c-btn small" @click="csvCohorts"><Icon name="download" :size="14" />CSV</button></template>
      <div class="table-wrap">
        <table class="data an-table">
          <thead><tr><th>Signed up</th><th class="n">People</th><th class="n">Verified</th><th class="n">Coded</th><th class="n">Shipped</th><th class="n">Approved</th><th class="n">Approved hours</th><th class="n">Coins earned</th></tr></thead>
          <tbody>
            <tr v-for="c in d.cohorts" :key="c.week">
              <td>{{ weekLabel(c.week) }}</td><td class="n"><b>{{ num(c.signups) }}</b></td>
              <td class="n">{{ num(c.verified) }}</td><td class="n">{{ num(c.coded) }}</td><td class="n">{{ num(c.shipped) }}</td><td class="n">{{ num(c.approved) }}</td>
              <td class="n">{{ hrs(c.approvedHours) }}</td><td class="n">{{ num(c.coins) }}</td>
            </tr>
          </tbody>
        </table>
      </div>
    </AnalyticsPanel>

    <div class="an-grid2">
      <AnalyticsPanel title="Where people heard about Cupid" :description="`From the ship form, each person's first answer (${num(d.heard.answers)} so far). All time.`">
        <div v-if="!heardRows.length" class="empty"><h3>No answers yet</h3></div>
        <AnalyticsMeters v-else :rows="heardRows" label="Where people heard about Cupid" />
      </AnalyticsPanel>
      <AnalyticsPanel title="Most played" description="The games opened most in the range: plays, people, and the likes and comments they got in it.">
        <div class="an-stats small">
          <AnalyticsStat label="Plays" :value="num(g.totals.plays)" />
          <AnalyticsStat label="Players" :value="num(g.totals.players)" />
          <AnalyticsStat label="Likes" :value="num(g.totals.likes)" />
          <AnalyticsStat label="Comments" :value="num(g.totals.comments)" />
        </div>
        <div v-if="!g.top.length" class="empty"><h3>No plays in this range</h3></div>
        <AnalyticsMeters v-else :rows="g.top.map((x: any) => ({ key: x.id, label: x.title, href: `/play/${x.id}`, value: x.plays, display: `${num(x.plays)} plays`, sub: `@${x.username} · ${num(x.players)} people · ${num(x.likes)} likes · ${num(x.comments)} comments` }))" label="Most played games" />
      </AnalyticsPanel>
    </div>
  </div>
</template>
