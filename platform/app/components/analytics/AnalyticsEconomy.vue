<script setup lang="ts">
// Admin › Overview › Economy (GET /api/admin/analytics/economy).
const props = defineProps<{ data: any }>();
const d = computed(() => props.data);
const show = reactive<Record<string, boolean>>({});
const t = computed(() => d.value.totals);
const r = computed(() => d.value.inRange);
const s = computed(() => d.value.shop);
const p = computed(() => d.value.pricing);
const vs = computed(() => `vs the ${d.value.range.days} days before`);
const usd = (coins: number | null | undefined) => (coins == null ? '–' : `$${num(coins / p.value.coinsPerDollar, coins / p.value.coinsPerDollar < 100 ? 2 : 0)}`);
const perHourUsd = (cph: number | null | undefined) => (cph == null ? '–' : `$${num(cph / p.value.coinsPerDollar, 2)}`);
const labels = computed(() => d.value.days.map((x: any) => x.day));
const partial = computed(() => d.value.days.at(-1)?.day === d.value.range.today);
const col = (key: string) => d.value.days.map((x: any) => x[key]);
const weeks = computed(() => d.value.weeks);

function csvWeeks() {
  downloadCsv('cupid-coins-per-week.csv', ['week', 'coins earned', 'coins spent', 'approved hours', 'coins per approved hour', 'dollars per approved hour'],
    weeks.value.map((w: any) => [w.week, w.earned, w.spent, w.approvedHours, w.coinsPerHour, w.coinsPerHour == null ? '' : Math.round((w.coinsPerHour / p.value.coinsPerDollar) * 100) / 100]));
}
function csvItems() {
  downloadCsv(`cupid-shop-${d.value.range.from}-${d.value.range.to}.csv`, ['item', 'bought', 'buyers', 'coins'], s.value.items.map((i: any) => [i.name, i.quantity, i.buyers, i.coins]));
}
</script>

<template>
  <div class="an-view">
    <div class="an-stats">
      <AnalyticsStat label="Coins earned" :value="num(r.earned)" :delta="change(r.earned, r.prev.earned)" :vs="vs" :sub="`about ${usd(r.earned)} of prizes`" />
      <AnalyticsStat label="Coins spent" :value="num(r.spent)" :delta="change(r.spent, r.prev.spent)" :vs="vs" :sub="`refunds taken off`" />
      <AnalyticsStat label="Paid per approved hour" :value="perHourUsd(r.coinsPerHour)" :sub="`${num(r.coinsPerHour, 1)} coins; the budget is $${num(p.dollarsPerHour)} an hour`" :delta="change(r.coinsPerHour, r.prev.coinsPerHour)" :vs="vs" :up-is-good="false" />
      <AnalyticsStat label="Coins not spent yet" :value="num(t.outstanding)" :sub="`${num(t.holders)} people hold them, about ${usd(t.outstanding)}`" />
      <AnalyticsStat label="All time" :value="`${num(t.earned)} earned`" :sub="`${num(t.spent)} spent · ${hrs(t.approvedHours)} approved`" />
    </div>

    <AnalyticsPanel title="Coins per week" :description="`Coins earned (approved hours, quality bonuses and positive adjustments) and spent (orders, less refunds), and what the coins earned for approved hours cost per hour: at ${num(p.coinsPerHour)} coins an hour, ${num(p.coinsPerDollar)} coins are a dollar. Shows every week.`">
      <template #actions>
        <button type="button" class="c-btn small" :aria-pressed="String(!!show.weeks)" @click="show.weeks = !show.weeks">{{ show.weeks ? 'Hide numbers' : 'Show numbers' }}</button>
        <button type="button" class="c-btn small" @click="csvWeeks"><Icon name="download" :size="14" />CSV</button>
      </template>
      <div class="an-grid2">
        <div>
          <h3 class="an-h">Earned and spent</h3>
          <AnalyticsBarChart :labels="weeks.map((w: any) => w.week)" :partial-last="weeks.at(-1)?.current" label="Bar chart of coins earned and spent per week"
            :series="[{ key: 'earned', label: 'Earned', data: weeks.map((w: any) => w.earned), color: SERIES[0]! }, { key: 'spent', label: 'Spent', data: weeks.map((w: any) => w.spent), color: SERIES[1]! }]" />
        </div>
        <div>
          <h3 class="an-h">Dollars per approved hour</h3>
          <AnalyticsLineChart :labels="weeks.map((w: any) => w.week)" :partial-last="weeks.at(-1)?.current" :format="(v) => `$${num(v, 2)}`" :reference="{ value: p.dollarsPerHour, label: 'Budget' }" label="Line chart of dollars paid per approved hour each week, against the budget"
            :series="[{ key: 'usd', label: 'Paid per hour', data: weeks.map((w: any) => (w.coinsPerHour == null ? null : Math.round((w.coinsPerHour / p.coinsPerDollar) * 100) / 100)), color: SERIES[0]! }]" />
        </div>
      </div>
      <div v-if="show.weeks" class="table-wrap mt-16">
        <table class="data an-table">
          <thead><tr><th>Week</th><th class="n">Earned</th><th class="n">Spent</th><th class="n">Approved hours</th><th class="n">Per hour</th></tr></thead>
          <tbody><tr v-for="w in [...weeks].reverse()" :key="w.week"><td>{{ weekLabel(w.week) }}</td><td class="n">{{ num(w.earned) }}</td><td class="n">{{ num(w.spent) }}</td><td class="n">{{ hrs(w.approvedHours) }}</td><td class="n">{{ perHourUsd(w.coinsPerHour) }}</td></tr></tbody>
        </table>
      </div>
    </AnalyticsPanel>

    <AnalyticsPanel title="Orders" description="Orders placed each day, and orders marked as sent.">
      <div class="an-stats small">
        <AnalyticsStat label="Orders" :value="num(s.orders)" :delta="change(s.orders, s.prev.orders)" :vs="vs" :sub="`${num(s.byStatus.rejected)} rejected, not counted`" />
        <AnalyticsStat label="Buyers" :value="num(s.buyers)" :sub="s.buyers ? `spent ${num(s.coins / s.buyers)} coins on average` : ''" />
        <AnalyticsStat label="Waiting to be sent" :value="num(s.pendingNow)" :sub="s.oldestPendingDays == null ? 'none' : `oldest ${days(s.oldestPendingDays)}`" to="#orders" />
        <AnalyticsStat label="Time to send" :value="days(s.medianFulfilDays)" sub="median, for orders in the range" />
      </div>
      <AnalyticsBarChart :labels="labels" :partial-last="partial" :height="160" label="Bar chart of orders placed and sent per day"
        :series="[{ key: 'ordered', label: 'Placed', data: col('ordered'), color: SERIES[0]! }, { key: 'fulfilled', label: 'Sent', data: col('fulfilled'), color: SERIES[3]! }]" />
    </AnalyticsPanel>

    <div class="an-grid2">
      <AnalyticsPanel title="What people bought" description="Items ordered in the range, by coins (rejected orders left out).">
        <template #actions><button type="button" class="c-btn small" @click="csvItems"><Icon name="download" :size="14" />CSV</button></template>
        <div v-if="!s.items.length" class="empty"><h3>No orders in this range</h3></div>
        <AnalyticsMeters v-else :rows="s.items.map((i: any) => ({ key: i.name, label: i.name, value: i.coins, display: `${num(i.coins)} coins`, sub: `${num(i.quantity)} ordered by ${num(i.buyers)} ${i.buyers === 1 ? 'person' : 'people'}` }))" label="Items by coins spent" />
      </AnalyticsPanel>
      <AnalyticsPanel title="What people want" description="Items people pinned to save up for, and the votes on ideas for the shop. All time.">
        <div v-if="!s.wanted.length && !s.votes.length" class="empty"><h3>No pins or votes yet</h3></div>
        <template v-else>
          <h3 v-if="s.wanted.length" class="an-h">Pinned</h3>
          <AnalyticsMeters v-if="s.wanted.length" :rows="s.wanted.map((w: any) => ({ key: w.name, label: w.name, value: w.pins, display: `${num(w.pins)} pins`, sub: `${num(w.price)} coins${w.active ? '' : ' · off sale'}` }))" label="Most pinned items" />
          <h3 v-if="s.votes.length" class="an-h mt-16">Votes on ideas</h3>
          <AnalyticsMeters v-if="s.votes.length" :rows="s.votes.map((v: any) => ({ key: v.name, label: v.name, value: v.votes, display: `${num(v.votes)} votes`, sub: v.open ? 'open' : 'closed' }))" label="Votes on shop ideas" />
        </template>
      </AnalyticsPanel>
    </div>
  </div>
</template>
