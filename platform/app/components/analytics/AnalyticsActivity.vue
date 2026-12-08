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

const lastStates = computed(() => {
  const days = d.value.days.filter((x: any) => x.day < d.value.range.today);
  return (days.at(-1) ?? d.value.days.at(-1))?.states ?? null;
});
const stateSeries = computed(() => [
  { key: 'new', label: 'New', data: d.value.days.map((x: any) => x.states.new), color: SERIES[0]! },
  { key: 'current', label: 'Back from the week before', data: d.value.days.map((x: any) => x.states.current), color: SERIES[1]! },
  { key: 'returned', label: 'Back after a week or more', data: d.value.days.map((x: any) => x.states.reactivated + x.states.resurrected), color: SERIES[2]! },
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
    ['day', `active (${d.value.minMinutes}+ min)`, 'coded at all', 'coding hours', 'players', 'plays', 'new', 'back from the week before', 'back after a week or more', 'at risk (WAU)', 'at risk (MAU)', 'dormant'],
    d.value.days.map((x: any) => [x.day, x.active, x.coded, x.hours, x.players, x.plays, x.states.new, x.states.current, x.states.reactivated + x.states.resurrected, x.states.atRiskWau, x.states.atRiskMau, x.states.dormant]));
}
function csvWeeks() {
  downloadCsv('cupid-weekly-loop.csv',
    ['week', 'active', 'average DAU', 'coding hours', 'did any step', ...weeks.value[0].stages.map((s: any) => s.name)],
    weeks.value.map((w: any) => [w.start, w.active, w.avgDau, w.hours, w.engaged, ...w.stages.map((s: any) => s.count)]));
}
</script>

<template>
  <div class="an-view">
    <div class="an-stats">
      <AnalyticsStat :label="`Active on ${shortDay(k.lastDay.day)}`" :value="num(k.lastDay.active)" :delta="change(k.lastDay.active, k.weekAgo.active)" :vs="`vs ${shortDay(k.weekAgo.day)}`" :sub="`${num(k.today.active)} so far today`" />
      <AnalyticsStat label="Active in the last 7 days" :value="num(k.wau)" :delta="change(k.wau, k.wauPrev)" vs="vs the 7 days before" />
      <AnalyticsStat label="Active in the last 28 days" :value="num(k.mau)" :sub="k.stickiness == null ? '' : `on an average day, ${pct(k.stickiness)} of them are active`" />
      <AnalyticsStat label="Average daily active" :value="num(k.avgDau, 1)" :delta="change(k.avgDau, k.avgDauPrev)" :vs="`vs ${range}`" />
      <AnalyticsStat label="Coding hours" :value="hrs(k.hours)" :delta="change(k.hours, k.hoursPrev)" :vs="`vs ${range}`" />
      <AnalyticsStat label="Coded at all" :value="num(k.coders)" :delta="change(k.coders, k.codersPrev)" :vs="`vs ${range}`" />
    </div>

    <AnalyticsPanel title="Daily active users" :description="`Active means ${d.minMinutes} minutes or more of coding time in the editor on a UTC day; coded at all means any time. Banned accounts don't count. Today is dashed until it ends.`">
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
          <AnalyticsBarChart :labels="labels" :partial-last="partial" :format="(v) => `${num(v, 1)} h`" label="Bar chart of coding hours per day"
            :series="[{ key: 'hours', label: 'Coding hours', data: col('hours'), color: SERIES[0]! }]" />
        </div>
      </div>
      <div v-if="show.days" class="table-wrap mt-16">
        <table class="data an-table">
          <thead><tr><th>Day (UTC)</th><th class="n">Active</th><th class="n">Coded at all</th><th class="n">Coding hours</th><th class="n">Players</th><th class="n">Plays</th></tr></thead>
          <tbody>
            <tr v-for="x in [...d.days].reverse()" :key="x.day">
              <td class="mono">{{ x.day }}{{ x.day === d.range.today ? ' (so far)' : '' }}</td>
              <td class="n"><b>{{ num(x.active) }}</b></td><td class="n">{{ num(x.coded) }}</td><td class="n">{{ hrs(x.hours) }}</td><td class="n">{{ num(x.players) }}</td><td class="n">{{ num(x.plays) }}</td>
            </tr>
          </tbody>
        </table>
      </div>
    </AnalyticsPanel>

    <AnalyticsPanel title="Who comes back" description="Each day's active users by when they were last active, as Stardance counts them. New: their first active day ever. At risk: not active today, but within the last 7 days (still in the weekly count) or the last 28 (still in the monthly count).">
      <template #actions>
        <button type="button" class="c-btn small" :aria-pressed="String(!!show.states)" @click="show.states = !show.states">{{ show.states ? 'Hide numbers' : 'Show numbers' }}</button>
      </template>
      <div v-if="lastStates" class="an-stats small">
        <AnalyticsStat label="New" :value="num(lastStates.new)" :sub="`on ${shortDay(k.lastDay.day)}`" />
        <AnalyticsStat label="At risk, weekly" :value="num(lastStates.atRiskWau)" sub="active in the last 7 days, not that day" />
        <AnalyticsStat label="At risk, monthly" :value="num(lastStates.atRiskMau)" sub="last active 7 to 29 days before" />
        <AnalyticsStat label="Dormant" :value="num(lastStates.dormant)" sub="nothing for 30 days or more" />
      </div>
      <AnalyticsBarChart :labels="labels" :series="stateSeries" stacked total-label="Active" :partial-last="partial" label="Stacked bar chart of daily active users: new, back from the week before, back after a week or more" />
      <div v-if="show.states" class="table-wrap mt-16">
        <table class="data an-table">
          <thead><tr><th>Day (UTC)</th><th class="n">New</th><th class="n">Back from the week before</th><th class="n">Back after a week or more</th><th class="n">At risk, weekly</th><th class="n">At risk, monthly</th><th class="n">Dormant</th></tr></thead>
          <tbody>
            <tr v-for="x in [...d.days].reverse()" :key="x.day">
              <td class="mono">{{ x.day }}</td><td class="n">{{ num(x.states.new) }}</td><td class="n">{{ num(x.states.current) }}</td><td class="n">{{ num(x.states.reactivated + x.states.resurrected) }}</td>
              <td class="n">{{ num(x.states.atRiskWau) }}</td><td class="n">{{ num(x.states.atRiskMau) }}</td><td class="n">{{ num(x.states.dormant) }}</td>
            </tr>
          </tbody>
        </table>
      </div>
    </AnalyticsPanel>

    <AnalyticsPanel title="Players" description="People who opened a game on the site each day: accounts and visitors, once per game per day. Plays counts each game they opened.">
      <AnalyticsLineChart :labels="labels" :partial-last="partial" label="Line chart of players and plays per day"
        :series="[{ key: 'players', label: 'Players', data: col('players'), color: SERIES[0]!, area: true }, { key: 'plays', label: 'Plays', data: col('plays'), color: SERIES[1]! }]" />
    </AnalyticsPanel>

    <AnalyticsPanel title="Weekly loop" description="People who did each step in each week, Monday to Sunday (UTC). The percentages are of those who did any step that week; week over week shows the change from the week before. This week is still going. Shows every week, whatever the range.">
      <template #actions>
        <div class="tabs" role="group" aria-label="Show">
          <button type="button" :aria-pressed="String(loopMode === 'share')" @click="loopMode = 'share'">Share of active</button>
          <button type="button" :aria-pressed="String(loopMode === 'change')" @click="loopMode = 'change'">Week over week</button>
        </div>
        <button type="button" class="c-btn small" @click="csvWeeks"><Icon name="download" :size="14" />CSV</button>
      </template>
      <AnalyticsBarChart class="mb-16" :labels="weeks.map((w: any) => w.start)" :x-format="shortDay" :partial-last="weeks.at(-1)?.current" :height="150" label="Bar chart of active people per week"
        :series="[{ key: 'active', label: 'Active', data: weeks.map((w: any) => w.active), color: SERIES[0]! }]" />
      <div class="table-wrap">
        <table class="data an-table an-loop">
          <thead><tr><th>Week</th><th v-for="s in weeks[0]?.stages || []" :key="s.key" class="n">{{ s.name }}</th></tr></thead>
          <tbody>
            <tr v-for="(w, i) in loopWeeks" :key="w.start" :class="{ current: w.current }">
              <td>{{ weekLabel(w.start) }}<span v-if="w.current" class="c-chip pink">This week</span><div class="fine">{{ num(w.engaged) }} did a step · {{ num(w.avgDau, 1) }} active a day</div></td>
              <td v-for="(s, j) in w.stages" :key="s.key" class="n an-cell" :style="loopMode === 'share' ? { '--share': w.engaged ? s.count / w.engaged : 0 } : { '--drop': Math.max(0, -(stageChange(i, j) ?? 0)) }" :class="[loopMode === 'share' ? 'share' : 'drop', { dark: loopMode === 'share' && w.engaged && s.count / w.engaged >= 0.7 }]">
                <b>{{ num(s.count) }}</b>
                <div class="fine">{{ loopMode === 'share' ? (w.engaged ? pct(s.count / w.engaged) : '') : signed(stageChange(i, j)) }}</div>
              </td>
            </tr>
          </tbody>
        </table>
      </div>
    </AnalyticsPanel>
  </div>
</template>
