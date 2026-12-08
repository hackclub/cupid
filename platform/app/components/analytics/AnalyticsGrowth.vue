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
const isCurrentWeek = (week: string) => addDays(week, 6) >= d.value.range.today;

const funnelRows = computed(() => {
  const stages = d.value.funnel.stages;
  return stages.map((s: any, i: number) => {
    const prevCount = i > 0 ? stages[i - 1].count : 0;
    const medianText = s.medianDaysFromSignup == null
      ? ''
      : `median ${s.medianDaysFromSignup < 0.05 ? 'same day' : days(s.medianDaysFromSignup)}`;
    return {
      key: s.key,
      label: s.name,
      value: s.count,
      display: `${num(s.count)} · ${pct(s.ofTotal)}`,
      sub: i === 0 ? 'signed up in the selected range' : [
        prevCount > 0 ? `${pct(s.fromPrevious)} of prior step` : '',
        medianText,
        s.reachedAnyOrder > s.count ? `${num(s.reachedAnyOrder)} in any order` : '',
      ].filter(Boolean).join(' · '),
    };
  });
});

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
  downloadCsv(`cupid-growth-${d.value.range.from}-${d.value.range.to}.csv`, ['day', 'signups', 'active accounts in total', 'games', 'devlogs', 'ships'],
    d.value.days.map((x: any) => [x.day, x.signups, x.users, x.games, x.devlogs, x.ships]));
}
function csvFunnel() {
  downloadCsv(`cupid-funnel-${d.value.range.from}-${d.value.range.to}.csv`, ['step', 'people (strict)', 'share of signups', 'share of prior step', 'median days from signup', 'people (any order)'],
    d.value.funnel.stages.map((s: any) => [s.name, s.count, Math.round(s.ofTotal * 100) / 100, s.fromPrevious == null ? '' : Math.round(s.fromPrevious * 100) / 100, s.medianDaysFromSignup == null ? '' : Math.round(s.medianDaysFromSignup * 10) / 10, s.reachedAnyOrder]));
}
function csvRetention() {
  downloadCsv('cupid-retention.csv', ['signup week', 'signups', ...Array.from({ length: maxWeeks.value }, (_, i) => (i === 0 ? 'same week' : `+${i} wk`))],
    d.value.retention.map((c: any) => [c.week, c.size, ...Array.from({ length: maxWeeks.value }, (_, i) => (i < c.active.length && c.size ? Math.round((c.active[i] / c.size) * 100) / 100 : ''))]));
}
function csvChurn() {
  downloadCsv('cupid-churn.csv', ['week', 'active', 'active 2 weeks before', 'churned', 'churn rate', 'came back'],
    churnWeeks.value.map((w: any) => [w.week, w.active, w.base, w.churned, w.base ? Math.round((w.churned / w.base) * 100) / 100 : '', w.returned]));
}
function csvCohorts() {
  downloadCsv('cupid-cohorts.csv', ['signup week', 'signups', 'verified', 'coded', 'shipped', 'approved', 'approved hours', 'coins earned'],
    d.value.cohorts.map((c: any) => [c.week, c.signups, c.verified, c.coded, c.shipped, c.approved, c.approvedHours, c.coins]));
}
</script>

<template>
  <div class="an-view">
    <h2 class="an-h">Program totals</h2>
    <div class="an-stats">
      <AnalyticsStat label="People" :value="num(t.users)" :delta="change(t.signupsInRange, t.prev.signups)" :vs="vs" :sub="`${num(t.signupsInRange)} signed up in the range`" />
      <AnalyticsStat label="Verified for YSWS" :value="num(t.verified)" :sub="t.users ? `${pct(t.verified / t.users)} of active accounts` : ''" />
      <AnalyticsStat label="Games" :value="num(t.games)" :delta="change(t.gamesInRange, t.prev.games)" :vs="vs" :sub="`${num(t.gamesInRange)} created in the range`" />
      <AnalyticsStat label="Devlogs" :value="num(t.devlogs)" :delta="change(t.devlogsInRange, t.prev.devlogs)" :vs="vs" :sub="`${num(t.devlogsInRange)} posted in the range`" />
      <AnalyticsStat label="Ships" :value="num(t.ships)" :delta="change(t.shipsInRange, t.prev.ships)" :vs="vs" :sub="`${num(t.shipsInRange)} submitted in the range`" />
    </div>

    <AnalyticsPanel title="Growth over time" description="These charts track cumulative active accounts alongside daily signups, devlogs, and ships in the selected range. Account totals exclude banned accounts, and the table and CSV also list the games that people created each day.">
      <template #actions>
        <button type="button" class="c-btn small" :aria-pressed="String(!!show.days)" @click="show.days = !show.days">{{ show.days ? 'Hide numbers' : 'Show numbers' }}</button>
        <button type="button" class="c-btn small" @click="csvDays"><Icon name="download" :size="14" />CSV</button>
      </template>
      <div class="an-grid2">
        <div>
          <h3 class="an-h">Active accounts in total</h3>
          <AnalyticsLineChart :labels="labels" :partial-last="partial" label="Line chart of active accounts in total over time" :series="[{ key: 'users', label: 'People', data: col('users'), color: SERIES[0]!, area: true }]" />
        </div>
        <div>
          <h3 class="an-h">New each day</h3>
          <AnalyticsBarChart :labels="labels" :partial-last="partial" label="Bar chart of signups, devlogs and ships per day"
            :series="[{ key: 'signups', label: 'Signups', data: col('signups'), color: SERIES[0]! }, { key: 'devlogs', label: 'Devlogs', data: col('devlogs'), color: SERIES[1]! }, { key: 'ships', label: 'Ships', data: col('ships'), color: SERIES[2]! }]" />
        </div>
      </div>
      <div v-if="show.days" class="table-wrap mt-16">
        <table class="data an-table">
          <thead><tr><th>Day (UTC)</th><th class="n">Signups</th><th class="n">Active accounts</th><th class="n">Games</th><th class="n">Devlogs</th><th class="n">Ships</th></tr></thead>
          <tbody><tr v-for="x in [...d.days].reverse()" :key="x.day"><td class="mono">{{ x.day }}{{ x.day === d.range.today ? ' (so far)' : '' }}</td><td class="n"><b>{{ num(x.signups) }}</b></td><td class="n">{{ num(x.users) }}</td><td class="n">{{ num(x.games) }}</td><td class="n">{{ num(x.devlogs) }}</td><td class="n">{{ num(x.ships) }}</td></tr></tbody>
        </table>
      </div>
    </AnalyticsPanel>

    <AnalyticsPanel title="Signup funnel" :description="`This funnel counts the ${countOf(d.funnel.total, 'person', 'people')} who signed up in the selected range and how far they progressed. Each step includes only people who also completed every step above it; “in any order” includes everyone in this group who reached that step regardless of earlier steps. Medians measure time from signup, and verification has no timestamp.`">
      <template v-if="d.funnel.total" #actions><button type="button" class="c-btn small" @click="csvFunnel"><Icon name="download" :size="14" />CSV</button></template>
      <div v-if="!d.funnel.total" class="empty"><h3>No signups in this range</h3><p class="muted">Pick a wider date range to see how new accounts progress.</p></div>
      <AnalyticsMeters v-else :rows="funnelRows" :max="d.funnel.total" label="Signup funnel" />
    </AnalyticsPanel>

    <AnalyticsPanel title="Retention by signup week" description="Each row lists the people who signed up in a week and the share who were active (15+ minutes on a UTC day) in that week and each later week. The rightmost filled cell in each row is this week, which is still in progress. This table covers every week since the first signup.">
      <template v-if="d.retention.length" #actions><button type="button" class="c-btn small" @click="csvRetention"><Icon name="download" :size="14" />CSV</button></template>
      <div v-if="!d.retention.length" class="empty"><h3>No signups yet</h3></div>
      <div v-else class="table-wrap">
        <table class="data an-table an-heat">
          <thead><tr><th>Signup week</th><th class="n">Signups</th><th v-for="i in maxWeeks" :key="i" class="n">{{ i === 1 ? 'Same week' : `+${i - 1} wk` }}</th></tr></thead>
          <tbody>
            <tr v-for="c in cohortsDesc" :key="c.week" :class="{ current: isCurrentWeek(c.week) }">
              <td>{{ weekLabel(c.week) }}<span v-if="isCurrentWeek(c.week)" class="c-chip pink">This week</span></td>
              <td class="n">{{ num(c.size) }}</td>
              <td v-for="i in maxWeeks" :key="i" class="n" :class="{ cell: i <= c.active.length && c.size, dark: i <= c.active.length && c.size && share(c, i - 1) >= 0.7, 'current-col': i === c.active.length && c.size }" :style="i <= c.active.length && c.size ? { '--share': share(c, i - 1) } : {}" :title="i <= c.active.length ? `${num(c.active[i - 1])} of ${num(c.size)} active${i === c.active.length ? ' (this week, in progress)' : ''}` : ''">
                <template v-if="i <= c.active.length && c.size">{{ pct(share(c, i - 1)) }}</template>
              </td>
            </tr>
          </tbody>
        </table>
      </div>
    </AnalyticsPanel>

    <AnalyticsPanel title="Churn" description="A person churns in a finished week when they were active two weeks earlier and had no active day in either of the two weeks after that. People who came back were active after missing at least the prior week. Only finished weeks are counted, regardless of the selected range.">
      <template v-if="lastChurn" #actions>
        <button type="button" class="c-btn small" :aria-pressed="String(!!show.churn)" @click="show.churn = !show.churn">{{ show.churn ? 'Hide numbers' : 'Show numbers' }}</button>
        <button type="button" class="c-btn small" @click="csvChurn"><Icon name="download" :size="14" />CSV</button>
      </template>
      <div v-if="!lastChurn" class="empty"><h3>Not enough finished weeks yet</h3><p class="muted">Measuring churn requires at least three finished weeks.</p></div>
      <template v-else>
        <div class="an-stats small">
          <AnalyticsStat :label="`Churned (${shortDay(lastChurn.week)} week)`" :value="num(lastChurn.churned)" :sub="`of ${num(lastChurn.base)} active two weeks before (${pct(lastChurn.base ? lastChurn.churned / lastChurn.base : null)})`" :up-is-good="false" />
          <AnalyticsStat label="Came back" :value="num(lastChurn.returned)" :sub="`week of ${shortDay(lastChurn.week)}`" />
          <AnalyticsStat label="Active that week" :value="num(lastChurn.active)" :sub="`week of ${shortDay(lastChurn.week)}`" />
          <AnalyticsStat label="Ever active" :value="num(d.churn.everActive)" sub="all time (15+ min on any day)" />
        </div>
        <AnalyticsBarChart :labels="churnWeeks.map((w: any) => w.week)" :tip-format="weekLabel" :height="150" label="Bar chart of people who churned and people who came back, per week"
          :series="[{ key: 'churned', label: 'Churned', data: churnWeeks.map((w: any) => w.churned), color: SERIES[1]! }, { key: 'returned', label: 'Came back', data: churnWeeks.map((w: any) => w.returned), color: SERIES[0]! }]" />
        <div v-if="show.churn" class="table-wrap mt-16">
          <table class="data an-table">
            <thead><tr><th>Week</th><th class="n">Active</th><th class="n">Active 2 weeks before</th><th class="n">Churned</th><th class="n">Churn rate</th><th class="n">Came back</th></tr></thead>
            <tbody>
              <tr v-for="w in [...churnWeeks].reverse()" :key="w.week">
                <td>{{ weekLabel(w.week) }}</td>
                <td class="n">{{ num(w.active) }}</td>
                <td class="n">{{ num(w.base) }}</td>
                <td class="n"><b>{{ num(w.churned) }}</b></td>
                <td class="n">{{ pct(w.base ? w.churned / w.base : null) }}</td>
                <td class="n">{{ num(w.returned) }}</td>
              </tr>
            </tbody>
          </table>
        </div>
      </template>
    </AnalyticsPanel>

    <AnalyticsPanel title="Signup cohorts" description="This table groups active accounts by the week in which each person signed up and counts what they have completed so far. Coded includes anyone who logged any coding time. Every week since the first signup appears here.">
      <template #actions><button type="button" class="c-btn small" @click="csvCohorts"><Icon name="download" :size="14" />CSV</button></template>
      <div class="table-wrap">
        <table class="data an-table">
          <thead><tr><th>Signup week</th><th class="n">Signups</th><th class="n">Verified</th><th class="n">Coded</th><th class="n">Shipped</th><th class="n">Approved</th><th class="n">Approved hours</th><th class="n">Coins earned</th></tr></thead>
          <tbody>
            <tr v-for="c in d.cohorts" :key="c.week" :class="{ current: isCurrentWeek(c.week) }">
              <td>{{ weekLabel(c.week) }}<span v-if="isCurrentWeek(c.week)" class="c-chip pink">This week</span></td><td class="n"><b>{{ num(c.signups) }}</b></td>
              <td class="n">{{ num(c.verified) }}</td><td class="n">{{ num(c.coded) }}</td><td class="n">{{ num(c.shipped) }}</td><td class="n">{{ num(c.approved) }}</td>
              <td class="n">{{ hrs(c.approvedHours) }}</td><td class="n">{{ num(c.coins) }}</td>
            </tr>
          </tbody>
        </table>
      </div>
    </AnalyticsPanel>

    <div class="an-grid2">
      <AnalyticsPanel title="Where people heard about Cupid" :description="`These all-time counts use each person’s first answer on the ship form (${countOf(d.heard.answers, 'answer')} so far).`">
        <div v-if="!heardRows.length" class="empty"><h3>No answers yet</h3></div>
        <AnalyticsMeters v-else :rows="heardRows" label="Where people heard about Cupid" />
      </AnalyticsPanel>
      <AnalyticsPanel title="Most played games" description="The summary tiles count plays, players, likes, and comments across all games in the selected range, and the list ranks the ten public games that people opened most.">
        <div class="an-stats small">
          <AnalyticsStat label="Plays" :value="num(g.totals.plays)" />
          <AnalyticsStat label="Players" :value="num(g.totals.players)" />
          <AnalyticsStat label="Likes" :value="num(g.totals.likes)" />
          <AnalyticsStat label="Comments" :value="num(g.totals.comments)" />
        </div>
        <div v-if="!g.top.length" class="empty"><h3>No plays in this range</h3></div>
        <AnalyticsMeters v-else :rows="g.top.map((x: any) => ({ key: x.id, label: x.title, href: `/play/${x.id}`, value: x.plays, display: countOf(x.plays, 'play'), sub: `@${x.username} · ${countOf(x.players, 'person', 'people')} · ${countOf(x.likes, 'like')} · ${countOf(x.comments, 'comment')}` }))" label="Most played games" />
      </AnalyticsPanel>
    </div>
  </div>
</template>
