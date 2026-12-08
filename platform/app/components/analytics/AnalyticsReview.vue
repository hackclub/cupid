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
  sub: [s.ships != null ? `${num(s.ships)} ship${s.ships === 1 ? '' : 's'}` : `${num(s.games)} game${s.games === 1 ? '' : 's'}, as last checked`, stageTotal.value ? pct(s.hours / stageTotal.value) : ''].filter(Boolean).join(' · '),
})));

const tw = computed(() => d.value.timingWeeks);
const nps = computed(() => d.value.nps);
const npsShare = (n: number) => (nps.value.answers ? `${(n / nps.value.answers) * 100}%` : '0%');
const npsText = (s: number | null) => (s == null ? '–' : `${s > 0 ? '+' : ''}${s}`);
const npsColor = (i: number) => (i >= 9 ? POLES.good : i <= 6 ? POLES.bad : POLES.neutral);

function csvDays() {
  downloadCsv(`cupid-review-${d.value.range.from}-${d.value.range.to}.csv`, ['day', 'shipped', 'approved', 'sent back', 'waiting at the end of the day'],
    d.value.days.map((x: any) => [x.day, x.shipped, x.approved, x.rejected, x.depth]));
}
function csvReviewers() {
  downloadCsv(`cupid-reviewers-${d.value.range.from}-${d.value.range.to}.csv`, ['reviewer', 'decisions', 'approved', 'sent back', 'approval rate', 'approved hours', 'hours cut', 'bonus multiplier', 'median hours to decide', 'sent to admins'],
    d.value.reviewers.map((r: any) => [r.name, r.decided, r.approved, r.rejected, r.approvalRate == null ? '' : Math.round(r.approvalRate * 100) / 100, r.approvedHours, r.deflation == null ? '' : Math.round(r.deflation * 100) / 100, r.multiplier, r.medianHours, r.sent]));
}
</script>

<template>
  <div class="an-view">
    <h3 class="an-h">Right now</h3>
    <div class="an-stats">
      <AnalyticsStat label="Waiting for review" :value="num(q.waiting)" :sub="`${hrs(q.waitingHours)} to review${q.claimed ? `, ${num(q.claimed)} open now` : ''}`" to="/review" />
      <AnalyticsStat label="Held for admins" :value="num(held)" :sub="`${num(q.held.duplicate)} duplicates, ${num(q.held.fraud)} fraud reports, ${num(q.held.admin)} sent${q.flagged ? `; ${num(q.flagged)} taken out (Hackatime bans)` : ''}`" to="/review" />
      <AnalyticsStat label="Oldest wait" :value="waitText(q.oldestHours)" :sub="q.medianWaitHours == null ? '' : `median ${waitText(q.medianWaitHours)}`" />
      <AnalyticsStat label="Days to clear the queue" :value="q.daysToClear == null ? '–' : num(q.daysToClear, 1)" :sub="`last 7 days: ${num(q.arrived7)} in, ${num(q.decided7)} decided`" />
    </div>

    <h3 class="an-h">In the range</h3>
    <div class="an-stats">
      <AnalyticsStat label="Decisions" :value="num(o.decided)" :delta="change(o.decided, o.prev.decided)" :vs="vs" :sub="`${num(o.shipped)} ships came in`" />
      <AnalyticsStat label="Approved" :value="pct(o.approvalRate)" :delta="pointsDelta(o.approvalRate, o.prev.approvalRate)" points :vs="vs" :sub="`${num(o.approved)} approved, ${num(o.rejected)} sent back`" />
      <AnalyticsStat label="Time to a decision" :value="waitText(o.medianHours)" :delta="change(o.medianHours, o.prev.medianHours)" :vs="vs" :up-is-good="false" :sub="o.p90Hours == null ? 'median' : `median; 9 in 10 within ${waitText(o.p90Hours)}`" />
      <AnalyticsStat label="Hours approved" :value="hrs(o.approvedHours)" :delta="change(o.approvedHours, o.prev.approvedHours)" :vs="vs" :sub="`of ${hrs(o.shippedHours)} shipped`" />
      <AnalyticsStat label="Hours cut at review" :value="pct(o.deflation)" :sub="`${num(o.deflatedShips)} of ${num(o.approved)} approvals cut; ${num(o.bonusShips)} got a bonus`" />
    </div>

    <AnalyticsPanel title="Ships in and out" description="Ships made each day, and the decisions on them; and how many were waiting (held ones too) at the end of each day.">
      <template #actions>
        <button type="button" class="c-btn small" :aria-pressed="String(!!show.days)" @click="show.days = !show.days">{{ show.days ? 'Hide numbers' : 'Show numbers' }}</button>
        <button type="button" class="c-btn small" @click="csvDays"><Icon name="download" :size="14" />CSV</button>
      </template>
      <div class="an-grid2">
        <div>
          <h3 class="an-h">In and out</h3>
          <AnalyticsBarChart :labels="labels" :partial-last="partial" label="Bar chart of ships made, approved and sent back per day"
            :series="[{ key: 'shipped', label: 'Shipped', data: col('shipped'), color: SERIES[0]! }, { key: 'approved', label: 'Approved', data: col('approved'), color: SERIES[3]! }, { key: 'rejected', label: 'Sent back', data: col('rejected'), color: SERIES[1]! }]" />
        </div>
        <div>
          <h3 class="an-h">Waiting at the end of the day</h3>
          <AnalyticsLineChart :labels="labels" :partial-last="partial" label="Line chart of ships waiting at the end of each day"
            :series="[{ key: 'depth', label: 'Waiting', data: col('depth'), color: SERIES[2]!, area: true }]" />
        </div>
      </div>
      <div v-if="show.days" class="table-wrap mt-16">
        <table class="data an-table">
          <thead><tr><th>Day (UTC)</th><th class="n">Shipped</th><th class="n">Approved</th><th class="n">Sent back</th><th class="n">Waiting at the end</th></tr></thead>
          <tbody><tr v-for="x in [...d.days].reverse()" :key="x.day"><td class="mono">{{ x.day }}</td><td class="n">{{ num(x.shipped) }}</td><td class="n">{{ num(x.approved) }}</td><td class="n">{{ num(x.rejected) }}</td><td class="n"><b>{{ num(x.depth) }}</b></td></tr></tbody>
        </table>
      </div>
    </AnalyticsPanel>

    <div class="an-grid2">
      <AnalyticsPanel title="Hours by stage" description="Every hour shipped, by where it is now; and the time tracked on games since their last approved ship. Hours sent back can come back in a later ship. All time.">
        <AnalyticsMeters :rows="stageRows" label="Hours by stage" />
      </AnalyticsPanel>
      <AnalyticsPanel title="Time to a decision, per week" description="From shipping to the decision, for decisions made in each week: the median, and the time 9 in 10 were decided within. Shows every week.">
        <AnalyticsLineChart :labels="tw.map((w: any) => w.week)" :partial-last="tw.at(-1)?.current" :format="(v) => `${num(v, 0)} h`" :height="180" label="Line chart of the median and 90th percentile hours to a decision per week"
          :series="[{ key: 'median', label: 'Median', data: tw.map((w: any) => w.medianHours), color: SERIES[0]! }, { key: 'p90', label: '9 in 10 within', data: tw.map((w: any) => w.p90Hours), color: SERIES[1]! }]" />
      </AnalyticsPanel>
    </div>

    <AnalyticsPanel title="Reviewers" description="Decisions made in the range. Cut: the share of shipped hours a reviewer didn't approve. Bonus: their quality multiplier, weighted by coins. Time: median from shipping to their decision.">
      <template #actions><button type="button" class="c-btn small" @click="csvReviewers"><Icon name="download" :size="14" />CSV</button></template>
      <div v-if="!d.reviewers.length" class="empty"><h3>No decisions in this range</h3></div>
      <div v-else class="table-wrap">
        <table class="data an-table">
          <thead><tr><th>Reviewer</th><th class="n">Decisions</th><th class="n">Approved</th><th class="n">Sent back</th><th class="n">Approval rate</th><th class="n">Hours approved</th><th class="n">Cut</th><th class="n">Bonus</th><th class="n">Time</th><th class="n">Sent to admins</th><th>Last decision</th></tr></thead>
          <tbody>
            <tr v-for="r in d.reviewers" :key="r.id ?? r.name">
              <td><b>{{ r.name }}</b></td><td class="n">{{ num(r.decided) }}</td><td class="n">{{ num(r.approved) }}</td><td class="n">{{ num(r.rejected) }}</td>
              <td class="n">{{ pct(r.approvalRate) }}</td><td class="n">{{ hrs(r.approvedHours) }}</td><td class="n">{{ pct(r.deflation) }}</td>
              <td class="n">{{ r.multiplier == null ? '–' : `×${num(r.multiplier, 2)}` }}</td><td class="n">{{ waitText(r.medianHours) }}</td><td class="n">{{ num(r.sent) }}</td>
              <td>{{ r.lastAt ? timeAgo(r.lastAt) : '–' }}</td>
            </tr>
          </tbody>
        </table>
      </div>
    </AnalyticsPanel>

    <AnalyticsPanel title="NPS" description="“How likely are you to recommend Cupid to a friend?” on the ship form, for ships made in the range. Promoters answer 9 or 10, detractors 0 to 6; NPS is the share of promoters minus the share of detractors.">
      <div v-if="!nps.answers" class="empty"><h3>No answers in this range</h3></div>
      <template v-else>
        <div class="an-stats small">
          <AnalyticsStat label="NPS" :value="npsText(nps.score)" :sub="nps.prev.score == null ? '' : `${npsText(nps.prev.score)} in the ${d.range.days} days before`" />
          <AnalyticsStat label="Average answer" :value="num(nps.average, 1)" sub="out of 10" />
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
            <h3 class="an-h">Answers</h3>
            <AnalyticsMeters :rows="nps.ratings.map((n: number, i: number) => ({ key: String(i), label: String(i), value: n, color: npsColor(i) })).reverse()" label="How many gave each answer from 10 to 0" />
          </div>
          <div>
            <h3 class="an-h">Per week</h3>
            <div class="table-wrap">
              <table class="data an-table">
                <thead><tr><th>Week</th><th class="n">Answers</th><th class="n">NPS</th><th class="n">Average</th></tr></thead>
                <tbody><tr v-for="w in [...nps.weeks].reverse()" :key="w.week"><td>{{ weekLabel(w.week) }}</td><td class="n">{{ num(w.answers) }}</td><td class="n"><b>{{ npsText(w.score) }}</b></td><td class="n">{{ num(w.average, 1) }}</td></tr></tbody>
              </table>
            </div>
          </div>
        </div>
      </template>
    </AnalyticsPanel>

    <p class="an-foot">YSWS database: {{ num(d.sync.done) }} sent, {{ num(d.sync.waiting) }} waiting, {{ num(d.sync.failed) }} failed. <a href="#sync">See the sync</a></p>
  </div>
</template>
