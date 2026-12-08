<script setup lang="ts">
// Admin › Overview › This week: who's active (GET /api/admin/analytics/activity).
const props = defineProps<{ data: any }>();
const d = computed(() => props.data);
const show = reactive<Record<string, boolean>>({});
const range = computed(() => `the ${d.value.range.days} days before`);
const k = computed(() => d.value.kpis);
const labels = computed(() => d.value.days.map((x: any) => x.day));
const partial = computed(() => d.value.days.at(-1)?.day === d.value.range.today);
const col = (key: string) => d.value.days.map((x: any) => x[key]);

const lastStateRow = computed(() => {
  const finished = d.value.days.filter((x: any) => x.day < d.value.range.today);
  return finished.at(-1) ?? d.value.days.at(-1) ?? null;
});
const lastStates = computed(() => lastStateRow.value?.states ?? null);
const lastStateDay = computed(() => lastStateRow.value?.day ?? null);
const stateSeries = computed(() => [
  { key: 'new', label: 'New (first active day)', data: d.value.days.map((x: any) => x.states.new), color: SERIES[0]! },
  { key: 'current', label: 'Regular (active 1–6 days before)', data: d.value.days.map((x: any) => x.states.current), color: SERIES[1]! },
  { key: 'returned', label: 'Returned (7+ days gap)', data: d.value.days.map((x: any) => x.states.reactivated + x.states.resurrected), color: SERIES[2]! },
]);

const weeks = computed(() => d.value.weeks);
const loopMode = ref<'share' | 'change'>('share');
const loopWeeks = computed(() => [...weeks.value].reverse());
function stageChange(i: number, s: number) {
  const before = loopWeeks.value[i + 1]?.stages[s]?.count;
  const now = loopWeeks.value[i].stages[s].count;
  return before ? now / before - 1 : null;
}
const signed = (f: number | null) => (f == null ? '' : `${f > 0 ? '+' : ''}${pct(f)}`);

function csvDays() {
  downloadCsv(`cupid-activity-${d.value.range.from}-${d.value.range.to}.csv`,
    ['day', `active (${d.value.minMinutes}+ min)`, 'coded at all', 'coding hours'],
    d.value.days.map((x: any) => [x.day, x.active, x.coded, x.hours]));
}
function csvStates() {
  downloadCsv(`cupid-returning-${d.value.range.from}-${d.value.range.to}.csv`,
    ['day', 'new', 'regular (1-6 days before)', 'returned (7+ days gap)', 'at risk (weekly)', 'at risk (monthly)', 'dormant'],
    d.value.days.map((x: any) => [x.day, x.states.new, x.states.current, x.states.reactivated + x.states.resurrected, x.states.atRiskWau, x.states.atRiskMau, x.states.dormant]));
}
function csvPlays() {
  downloadCsv(`cupid-plays-${d.value.range.from}-${d.value.range.to}.csv`,
    ['day', 'players', 'plays'],
    d.value.days.map((x: any) => [x.day, x.players, x.plays]));
}
function csvWeeks() {
  if (!weeks.value.length) return;
  downloadCsv('cupid-weekly-loop.csv',
    ['week', `coded ${d.value.minMinutes}+ min`, 'average daily active', 'coding hours', 'did any step', ...weeks.value[0].stages.map((s: any) => s.name)],
    weeks.value.map((w: any) => [w.start, w.active, w.avgDau, w.hours, w.engaged, ...w.stages.map((s: any) => s.count)]));
}
</script>

<template>
  <div class="an-view">
    <h2 class="an-h">Recent activity</h2>
    <div class="an-stats">
      <AnalyticsStat :label="`Active on ${shortDay(k.lastDay.day)}`" :value="num(k.lastDay.active)" :delta="change(k.lastDay.active, k.weekAgo.active)" :vs="`vs ${shortDay(k.weekAgo.day)}`" :sub="`${num(k.today.active)} active so far today`" />
      <AnalyticsStat label="Active in the last 7 days" :value="num(k.wau)" :delta="change(k.wau, k.wauPrev)" vs="vs the 7 days before" sub="including today" />
      <AnalyticsStat label="Active in the last 28 days" :value="num(k.mau)" :sub="k.stickiness == null ? 'including today' : `${pct(k.stickiness)} active per day (last 7 finished days)`" />
    </div>

    <h2 class="an-h">In the selected range</h2>
    <div class="an-stats">
      <AnalyticsStat label="Average daily active" :value="num(k.avgDau, 1)" :delta="change(k.avgDau, k.avgDauPrev)" :vs="`vs ${range}`" :sub="partial ? 'finished UTC days only' : 'per UTC day'" />
      <AnalyticsStat label="Coding hours" :value="hrs(k.hours)" :delta="change(k.hours, k.hoursPrev)" :vs="`vs ${range}`" sub="all coding time in the editor" />
      <AnalyticsStat label="People who coded" :value="num(k.coders)" :delta="change(k.coders, k.codersPrev)" :vs="`vs ${range}`" sub="logged any coding time" />
    </div>

    <AnalyticsPanel title="Daily coding activity" :description="`Active people logged ${d.minMinutes} minutes or more in the editor on a UTC day, and “coded at all” includes everyone who logged any time. Banned accounts are excluded. Today appears dashed or paler until the UTC day ends.`">
      <template #actions>
        <button type="button" class="c-btn small" :aria-pressed="String(!!show.days)" @click="show.days = !show.days">{{ show.days ? 'Hide numbers' : 'Show numbers' }}</button>
        <button type="button" class="c-btn small" @click="csvDays"><Icon name="download" :size="14" />CSV</button>
      </template>
      <div class="an-grid2">
        <div>
          <h3 class="an-h">People</h3>
          <AnalyticsLineChart :labels="labels" :partial-last="partial" label="Line chart of daily active users, and everyone who coded, per day"
            :series="[{ key: 'active', label: `Active (${d.minMinutes}+ min)`, data: col('active'), color: SERIES[0]!, area: true }, { key: 'coded', label: 'Coded at all', data: col('coded'), color: SERIES[1]! }]" />
        </div>
        <div>
          <h3 class="an-h">Coding hours</h3>
          <AnalyticsBarChart :labels="labels" :partial-last="partial" :format="(v) => `${num(v, v < 10 ? 1 : 0)} h`" :value-format="hrs" label="Bar chart of coding hours per day"
            :series="[{ key: 'hours', label: 'Coding hours', data: col('hours'), color: SERIES[0]! }]" />
        </div>
      </div>
      <div v-if="show.days" class="table-wrap mt-16">
        <table class="data an-table">
          <thead><tr><th>Day (UTC)</th><th class="n">Active ({{ d.minMinutes }}+ min)</th><th class="n">Coded at all</th><th class="n">Coding hours</th></tr></thead>
          <tbody>
            <tr v-for="x in [...d.days].reverse()" :key="x.day">
              <td class="mono">{{ x.day }}{{ x.day === d.range.today ? ' (so far)' : '' }}</td>
              <td class="n"><b>{{ num(x.active) }}</b></td><td class="n">{{ num(x.coded) }}</td><td class="n">{{ hrs(x.hours) }}</td>
            </tr>
          </tbody>
        </table>
      </div>
    </AnalyticsPanel>

    <AnalyticsPanel title="Who comes back" :description="`This panel groups each day’s active people (${d.minMinutes}+ minutes in a UTC day) by when they were last active. New people had their first active day ever. The tiles show the new people on ${lastStateDay ? shortDay(lastStateDay) : 'the last finished day'} and everyone who was not active that day, by when they were last active.`">
      <template #actions>
        <button type="button" class="c-btn small" :aria-pressed="String(!!show.states)" @click="show.states = !show.states">{{ show.states ? 'Hide numbers' : 'Show numbers' }}</button>
        <button type="button" class="c-btn small" @click="csvStates"><Icon name="download" :size="14" />CSV</button>
      </template>
      <div v-if="lastStates && lastStateDay" class="an-stats small">
        <AnalyticsStat label="New" :value="num(lastStates.new)" :sub="`first active day on ${shortDay(lastStateDay)}`" />
        <AnalyticsStat label="At risk (weekly)" :value="num(lastStates.atRiskWau)" sub="active 1–6 days before, not that day" />
        <AnalyticsStat label="At risk (monthly)" :value="num(lastStates.atRiskMau)" sub="last active 7–29 days before" />
        <AnalyticsStat label="Dormant" :value="num(lastStates.dormant)" sub="not active for 30+ days" />
      </div>
      <AnalyticsBarChart :labels="labels" :series="stateSeries" stacked total-label="Total active" :partial-last="partial" label="Stacked bar chart of daily active users: new, regular, and returned" />
      <div v-if="show.states" class="table-wrap mt-16">
        <table class="data an-table">
          <thead><tr><th>Day (UTC)</th><th class="n">New</th><th class="n">Regular (1–6 d)</th><th class="n">Returned (7+ d)</th><th class="n">At risk (weekly)</th><th class="n">At risk (monthly)</th><th class="n">Dormant</th></tr></thead>
          <tbody>
            <tr v-for="x in [...d.days].reverse()" :key="x.day">
              <td class="mono">{{ x.day }}{{ x.day === d.range.today ? ' (so far)' : '' }}</td><td class="n">{{ num(x.states.new) }}</td><td class="n">{{ num(x.states.current) }}</td><td class="n">{{ num(x.states.reactivated + x.states.resurrected) }}</td>
              <td class="n">{{ num(x.states.atRiskWau) }}</td><td class="n">{{ num(x.states.atRiskMau) }}</td><td class="n">{{ num(x.states.dormant) }}</td>
            </tr>
          </tbody>
        </table>
      </div>
    </AnalyticsPanel>

    <AnalyticsPanel title="Weekly loop" description="This panel covers every week since the first signup, from Monday to Sunday (UTC), regardless of the selected range. Each cell counts the people who completed that step during the week, and each percentage is their share of everyone who completed at least one step that week. Switch to Week over week to compare each count with the week before it.">
      <template #actions>
        <div class="tabs" role="group" aria-label="Cell percentage mode">
          <button type="button" :aria-pressed="String(loopMode === 'share')" @click="loopMode = 'share'">Share of week</button>
          <button type="button" :aria-pressed="String(loopMode === 'change')" @click="loopMode = 'change'">Week over week</button>
        </div>
        <button v-if="weeks.length" type="button" class="c-btn small" @click="csvWeeks"><Icon name="download" :size="14" />CSV</button>
      </template>
      <div v-if="!weeks.length" class="empty"><h3>No weekly activity yet</h3></div>
      <template v-else>
        <h3 class="an-h">People who coded {{ d.minMinutes }}+ minutes per week</h3>
        <AnalyticsBarChart class="mb-16" :labels="weeks.map((w: any) => w.start)" :x-format="shortDay" :tip-format="weekLabel" :partial-last="weeks.at(-1)?.current" :height="150" label="Bar chart of active people per week"
          :series="[{ key: 'active', label: `Coded ${d.minMinutes}+ min`, data: weeks.map((w: any) => w.active), color: SERIES[0]! }]" />
        <div class="table-wrap">
          <table class="data an-table an-loop">
            <thead><tr><th>Week</th><th v-for="s in weeks[0]?.stages || []" :key="s.key" class="n">{{ s.name }}</th></tr></thead>
            <tbody>
              <tr v-for="(w, i) in loopWeeks" :key="w.start" :class="{ current: w.current }">
                <td>{{ weekLabel(w.start) }}<span v-if="w.current" class="c-chip pink">This week</span><div class="fine">{{ countOf(w.engaged, 'person', 'people') }} did a step<template v-if="w.avgDau != null"> · {{ num(w.avgDau, 1) }} active per day</template></div></td>
                <td v-for="(s, j) in w.stages" :key="s.key" class="n an-cell" :style="loopMode === 'share' ? { '--share': w.engaged ? s.count / w.engaged : 0 } : { '--drop': Math.max(0, -(stageChange(i, j) ?? 0)) }" :class="[loopMode === 'share' ? 'share' : 'drop', { dark: loopMode === 'share' && w.engaged && s.count / w.engaged >= 0.7 }]">
                  <b>{{ num(s.count) }}</b>
                  <div class="fine">{{ loopMode === 'share' ? (w.engaged ? pct(s.count / w.engaged) : '') : signed(stageChange(i, j)) }}</div>
                </td>
              </tr>
            </tbody>
          </table>
        </div>
      </template>
    </AnalyticsPanel>

    <AnalyticsPanel title="Game plays" description="Players are the signed-in users and visitors who opened a game on the site on each UTC day. Plays count each game that a person opened, up to once per game per day.">
      <template #actions>
        <button type="button" class="c-btn small" :aria-pressed="String(!!show.plays)" @click="show.plays = !show.plays">{{ show.plays ? 'Hide numbers' : 'Show numbers' }}</button>
        <button type="button" class="c-btn small" @click="csvPlays"><Icon name="download" :size="14" />CSV</button>
      </template>
      <AnalyticsLineChart :labels="labels" :partial-last="partial" label="Line chart of players and plays per day"
        :series="[{ key: 'players', label: 'Players', data: col('players'), color: SERIES[0]!, area: true }, { key: 'plays', label: 'Plays', data: col('plays'), color: SERIES[1]! }]" />
      <div v-if="show.plays" class="table-wrap mt-16">
        <table class="data an-table">
          <thead><tr><th>Day (UTC)</th><th class="n">Players</th><th class="n">Plays</th></tr></thead>
          <tbody>
            <tr v-for="x in [...d.days].reverse()" :key="x.day">
              <td class="mono">{{ x.day }}{{ x.day === d.range.today ? ' (so far)' : '' }}</td>
              <td class="n"><b>{{ num(x.players) }}</b></td><td class="n">{{ num(x.plays) }}</td>
            </tr>
          </tbody>
        </table>
      </div>
    </AnalyticsPanel>
  </div>
</template>
