<script setup lang="ts">
// Admin › Overview › Review pipeline (GET /api/admin/analytics/review).
const props = defineProps<{ data: any }>();
const d = computed(() => props.data);
const show = reactive<Record<string, boolean>>({});
const q = computed(() => d.value.now);
const o = computed(() => d.value.outcomes);
const vs = computed(() => `vs the ${d.value.range.days} days before`);
const labels = computed(() => d.value.days.map((x: any) => x.day));
const partial = computed(() => d.value.days.at(-1)?.day === d.value.range.today);
const col = (key: string) => d.value.days.map((x: any) => x[key]);
const held = computed(() => q.value.held.duplicate + q.value.held.fraud + q.value.held.admin);
const pointsDelta = (a: number | null, b: number | null) => (a == null || b == null ? null : a - b);

const stageColor: Record<string, string> = { approved: SERIES[0]!, waiting: SERIES[2]!, held: SERIES[2]!, unshipped: '#b9b2c6', cut: SERIES[1]!, rejected: SERIES[1]! };
const stageTotal = computed(() => d.value.stages.reduce((s: number, x: any) => s + x.hours, 0));
const stageRows = computed(() => d.value.stages.map((s: any) => ({
  key: s.key,
  label: s.name,
  value: s.hours,
  color: stageColor[s.key],
  display: hrs(s.hours),
  sub: [s.ships != null ? countOf(s.ships, 'ship') : `${countOf(s.games, 'game')}, last checked`, stageTotal.value ? pct(s.hours / stageTotal.value) : ''].filter(Boolean).join(' · '),
})));

const tw = computed(() => d.value.timingWeeks);
const nps = computed(() => d.value.nps);
const hasWeeklyNps = computed(() => nps.value.weeks.some((w: any) => w.answers > 0));
const npsShare = (n: number) => (nps.value.answers ? `${(n / nps.value.answers) * 100}%` : '0%');
const npsText = (s: number | null) => (s == null ? '–' : `${s > 0 ? '+' : ''}${s}`);
const npsColor = (i: number) => (i >= 9 ? POLES.good : i <= 6 ? POLES.bad : POLES.neutral);

function csvDays() {
  downloadCsv(`cupid-review-${d.value.range.from}-${d.value.range.to}.csv`, ['day', 'shipped', 'approved', 'sent back', 'waiting at end of day'],
    d.value.days.map((x: any) => [x.day, x.shipped, x.approved, x.rejected, x.depth]));
}
function csvTiming() {
  downloadCsv('cupid-review-timing.csv', ['week', 'decisions', 'median hours', '90th percentile hours'],
    tw.value.map((w: any) => [w.week, w.decided, w.medianHours, w.p90Hours]));
}
function csvReviewers() {
  downloadCsv(`cupid-reviewers-${d.value.range.from}-${d.value.range.to}.csv`, ['reviewer', 'decisions', 'approved', 'sent back', 'approval rate', 'approved hours', 'hours cut', 'bonus multiplier', 'median hours to decide', 'sent to admins'],
    d.value.reviewers.map((r: any) => [r.name, r.decided, r.approved, r.rejected, r.approvalRate == null ? '' : Math.round(r.approvalRate * 100) / 100, r.approvedHours, r.deflation == null ? '' : Math.round(r.deflation * 100) / 100, r.multiplier, r.medianHours, r.sent]));
}
function csvNps() {
  downloadCsv('cupid-nps-weekly.csv', ['week', 'answers', 'nps', 'average', 'promoters', 'passives', 'detractors'],
    nps.value.weeks.map((w: any) => [w.week, w.answers, w.score, w.average, w.promoters, w.passives, w.detractors]));
}
</script>

<template>
  <div class="an-view">
    <h2 class="an-h">Right now</h2>
    <div class="an-stats">
      <AnalyticsStat label="Waiting for review" :value="num(q.waiting)" :sub="q.waiting ? `${hrs(q.waitingHours)} to review${q.claimed ? `, ${num(q.claimed)} claimed now` : ''}` : 'queue is empty'" to="/review" />
      <AnalyticsStat label="Held for admins" :value="num(held)" :sub="`${countOf(q.held.duplicate, 'duplicate')}, ${countOf(q.held.fraud, 'fraud report')}, ${num(q.held.admin)} escalated${q.flagged ? `; ${num(q.flagged)} removed (Hackatime bans)` : ''}`" to="/review" />
      <AnalyticsStat label="Oldest wait" :value="waitText(q.oldestHours)" :sub="q.medianWaitHours == null ? (q.waiting ? '' : 'no ships waiting') : `median ${waitText(q.medianWaitHours)}`" />
      <AnalyticsStat label="Time to clear the queue" :value="days(q.daysToClear)" :sub="`at the 7-day pace (${num(q.arrived7)} in, ${num(q.decided7)} decided)`" />
    </div>

    <h2 class="an-h">In the selected range</h2>
    <div class="an-stats">
      <AnalyticsStat label="Decisions" :value="num(o.decided)" :delta="change(o.decided, o.prev.decided)" :vs="vs" :sub="`${countOf(o.shipped, 'ship')} submitted`" />
      <AnalyticsStat label="Approval rate" :value="pct(o.approvalRate)" :delta="pointsDelta(o.approvalRate, o.prev.approvalRate)" points :vs="vs" :sub="`${num(o.approved)} approved, ${num(o.rejected)} sent back`" />
      <AnalyticsStat label="Time to decide" :value="waitText(o.medianHours)" :delta="change(o.medianHours, o.prev.medianHours)" :vs="vs" :up-is-good="false" :sub="o.p90Hours == null ? 'median turnaround' : `median; 9 in 10 within ${waitText(o.p90Hours)}`" />
      <AnalyticsStat label="Hours approved" :value="hrs(o.approvedHours)" :delta="change(o.approvedHours, o.prev.approvedHours)" :vs="vs" :sub="`of ${hrs(o.shippedHours)} on approved ships`" />
      <AnalyticsStat label="Hours cut at review" :value="pct(o.deflation)" :sub="`${num(o.deflatedShips)} of ${num(o.approved)} approved ships cut; ${num(o.bonusShips)} got a bonus`" />
    </div>

    <AnalyticsPanel title="Ships in and out" description="These charts count the ships that makers submitted each day, the ships that reviewers approved or sent back each day, and the total queue (including held ships) at the end of each UTC day.">
      <template #actions>
        <button type="button" class="c-btn small" :aria-pressed="String(!!show.days)" @click="show.days = !show.days">{{ show.days ? 'Hide numbers' : 'Show numbers' }}</button>
        <button type="button" class="c-btn small" @click="csvDays"><Icon name="download" :size="14" />CSV</button>
      </template>
      <div class="an-grid2">
        <div>
          <h3 class="an-h">Submitted and decided</h3>
          <AnalyticsBarChart :labels="labels" :partial-last="partial" label="Bar chart of ships submitted, approved and sent back per day"
            :series="[{ key: 'shipped', label: 'Shipped', data: col('shipped'), color: SERIES[0]! }, { key: 'approved', label: 'Approved', data: col('approved'), color: SERIES[3]! }, { key: 'rejected', label: 'Sent back', data: col('rejected'), color: SERIES[1]! }]" />
        </div>
        <div>
          <h3 class="an-h">Queue at the end of the day</h3>
          <AnalyticsLineChart :labels="labels" :partial-last="partial" label="Line chart of ships waiting at the end of each day"
            :series="[{ key: 'depth', label: 'Waiting', data: col('depth'), color: SERIES[2]!, area: true }]" />
        </div>
      </div>
      <div v-if="show.days" class="table-wrap mt-16">
        <table class="data an-table">
          <thead><tr><th>Day (UTC)</th><th class="n">Shipped</th><th class="n">Approved</th><th class="n">Sent back</th><th class="n">Waiting at end</th></tr></thead>
          <tbody><tr v-for="x in [...d.days].reverse()" :key="x.day"><td class="mono">{{ x.day }}{{ x.day === d.range.today ? ' (so far)' : '' }}</td><td class="n">{{ num(x.shipped) }}</td><td class="n">{{ num(x.approved) }}</td><td class="n">{{ num(x.rejected) }}</td><td class="n"><b>{{ num(x.depth) }}</b></td></tr></tbody>
        </table>
      </div>
    </AnalyticsPanel>

    <div class="an-grid2">
      <AnalyticsPanel title="Hours by stage" description="These all-time totals group every shipped hour by its current status, alongside unshipped Hackatime hours recorded on games since their last approved ship. Hours from sent-back ships can appear again if the maker ships them later.">
        <AnalyticsMeters :rows="stageRows" label="Hours by stage" />
      </AnalyticsPanel>
      <AnalyticsPanel title="Time to decide, per week" description="For ships that reviewers decided in each week since the first signup, these lines plot the median turnaround and the time within which 9 in 10 ships were decided.">
        <template #actions>
          <button type="button" class="c-btn small" :aria-pressed="String(!!show.timing)" @click="show.timing = !show.timing">{{ show.timing ? 'Hide numbers' : 'Show numbers' }}</button>
          <button type="button" class="c-btn small" @click="csvTiming"><Icon name="download" :size="14" />CSV</button>
        </template>
        <AnalyticsLineChart :labels="tw.map((w: any) => w.week)" :tip-format="weekLabel" :partial-last="tw.at(-1)?.current" :format="(v) => `${num(v, v < 10 ? 1 : 0)} h`" :value-format="waitText" :height="180" label="Line chart of the median and 90th percentile hours to decide per week"
          :series="[{ key: 'median', label: 'Median', data: tw.map((w: any) => w.medianHours), color: SERIES[0]! }, { key: 'p90', label: '9 in 10 within', data: tw.map((w: any) => w.p90Hours), color: SERIES[1]! }]" />
        <div v-if="show.timing" class="table-wrap mt-16">
          <table class="data an-table">
            <thead><tr><th>Week</th><th class="n">Decisions</th><th class="n">Median</th><th class="n">9 in 10 within</th></tr></thead>
            <tbody>
              <tr v-for="w in [...tw].reverse()" :key="w.week" :class="{ current: w.current }">
                <td>{{ weekLabel(w.week) }}<span v-if="w.current" class="c-chip pink">This week</span></td>
                <td class="n">{{ num(w.decided) }}</td>
                <td class="n"><b>{{ waitText(w.medianHours) }}</b></td>
                <td class="n">{{ waitText(w.p90Hours) }}</td>
              </tr>
            </tbody>
          </table>
        </div>
      </AnalyticsPanel>
    </div>

    <AnalyticsPanel title="Reviewers" description="These rows cover decisions and admin escalations in the selected range. Cut is the share of shipped hours on approved ships that a reviewer did not approve, bonus is the coin-weighted average multiplier, and median time runs from submission to review.">
      <template v-if="d.reviewers.length" #actions><button type="button" class="c-btn small" @click="csvReviewers"><Icon name="download" :size="14" />CSV</button></template>
      <div v-if="!d.reviewers.length" class="empty"><h3>No decisions in this range</h3></div>
      <div v-else class="table-wrap">
        <table class="data an-table">
          <thead><tr><th>Reviewer</th><th class="n">Decisions</th><th class="n">Approved</th><th class="n">Sent back</th><th class="n">Approval rate</th><th class="n">Hours approved</th><th class="n">Cut</th><th class="n">Bonus</th><th class="n">Median time</th><th class="n">Sent to admins</th><th>Last decision</th></tr></thead>
          <tbody>
            <tr v-for="r in d.reviewers" :key="r.id ?? r.name">
              <td><b>{{ r.name }}</b></td><td class="n">{{ num(r.decided) }}</td><td class="n">{{ num(r.approved) }}</td><td class="n">{{ num(r.rejected) }}</td>
              <td class="n">{{ pct(r.approvalRate) }}</td><td class="n">{{ hrs(r.approvedHours) }}</td><td class="n">{{ pct(r.deflation) }}</td>
              <td class="n">{{ r.multiplier == null ? '–' : `×${fixed(r.multiplier, 2)}` }}</td><td class="n">{{ waitText(r.medianHours) }}</td><td class="n">{{ num(r.sent) }}</td>
              <td>{{ r.lastAt ? timeAgo(r.lastAt) : '–' }}</td>
            </tr>
          </tbody>
        </table>
      </div>
    </AnalyticsPanel>

    <AnalyticsPanel title="NPS" description="Makers can answer “How likely are you to recommend Cupid to a friend?” on the ship form. Summary counts and ratings cover ships submitted in the selected range, while the weekly table covers every week. Promoters give 9 or 10, passives give 7 or 8, and detractors give 0 to 6; NPS is the share of promoters minus the share of detractors.">
      <template v-if="hasWeeklyNps" #actions><button type="button" class="c-btn small" @click="csvNps"><Icon name="download" :size="14" />CSV</button></template>
      <template v-if="!nps.answers">
        <div class="empty"><h3>No answers in this range</h3><p class="muted">No ships submitted during these dates included an NPS answer.</p></div>
        <div v-if="hasWeeklyNps" class="mt-16">
          <h3 class="an-h">Every week (all time)</h3>
          <div class="table-wrap">
            <table class="data an-table">
              <thead><tr><th>Week</th><th class="n">Answers</th><th class="n">NPS</th><th class="n">Average</th></tr></thead>
              <tbody><tr v-for="w in [...nps.weeks].reverse()" :key="w.week" :class="{ current: w.current }"><td>{{ weekLabel(w.week) }}<span v-if="w.current" class="c-chip pink">This week</span></td><td class="n">{{ num(w.answers) }}</td><td class="n"><b>{{ npsText(w.score) }}</b></td><td class="n">{{ fixed(w.average, 1) }}</td></tr></tbody>
            </table>
          </div>
        </div>
      </template>
      <template v-else>
        <div class="an-stats small">
          <AnalyticsStat label="NPS" :value="npsText(nps.score)" :sub="nps.prev.score == null ? '' : `${npsText(nps.prev.score)} in the ${d.range.days} days before`" />
          <AnalyticsStat label="Average rating" :value="fixed(nps.average, 1)" sub="out of 10" />
          <AnalyticsStat label="Answers" :value="num(nps.answers)" :delta="change(nps.answers, nps.prev.answers)" :vs="vs" />
        </div>
        <div class="an-seg" role="img" :aria-label="`${nps.promoters} promoters, ${nps.passives} passives, ${nps.detractors} detractors`">
          <span v-if="nps.detractors" class="bad" :style="{ width: npsShare(nps.detractors) }" />
          <span v-if="nps.passives" class="neutral" :style="{ width: npsShare(nps.passives) }" />
          <span v-if="nps.promoters" class="good" :style="{ width: npsShare(nps.promoters) }" />
        </div>
        <ul class="an-legend">
          <li><svg width="10" height="10" aria-hidden="true"><rect width="10" height="10" rx="2" :fill="POLES.bad" /></svg>Detractors <b>{{ num(nps.detractors) }}</b></li>
          <li><svg width="10" height="10" aria-hidden="true"><rect width="10" height="10" rx="2" :fill="POLES.neutral" /></svg>Passives <b>{{ num(nps.passives) }}</b></li>
          <li><svg width="10" height="10" aria-hidden="true"><rect width="10" height="10" rx="2" :fill="POLES.good" /></svg>Promoters <b>{{ num(nps.promoters) }}</b></li>
        </ul>
        <div class="an-grid2 mt-16">
          <div>
            <h3 class="an-h">Ratings in the range</h3>
            <AnalyticsMeters compact :rows="nps.ratings.map((n: number, i: number) => ({ key: String(i), label: String(i), value: n, color: npsColor(i) })).reverse()" label="How many gave each rating from 10 to 0" />
          </div>
          <div>
            <h3 class="an-h">Every week (all time)</h3>
            <div class="table-wrap">
              <table class="data an-table">
                <thead><tr><th>Week</th><th class="n">Answers</th><th class="n">NPS</th><th class="n">Average</th></tr></thead>
                <tbody><tr v-for="w in [...nps.weeks].reverse()" :key="w.week" :class="{ current: w.current }"><td>{{ weekLabel(w.week) }}<span v-if="w.current" class="c-chip pink">This week</span></td><td class="n">{{ num(w.answers) }}</td><td class="n"><b>{{ npsText(w.score) }}</b></td><td class="n">{{ fixed(w.average, 1) }}</td></tr></tbody>
              </table>
            </div>
          </div>
        </div>
      </template>
    </AnalyticsPanel>

    <p class="an-foot">Sync to the YSWS database: {{ num(d.sync.done) }} sent, {{ num(d.sync.waiting) }} waiting, {{ num(d.sync.failed) }} failed. <a href="#sync">Open sync tab</a></p>
  </div>
</template>
