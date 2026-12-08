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
const usdWhole = (coins: number | null | undefined) => (coins == null ? '–' : dollars(coins / p.value.coinsPerDollar, false));
const perHourUsd = (cph: number | null | undefined) => (cph == null ? '–' : dollars(cph / p.value.coinsPerDollar, true));
const budgetUsd = computed(() => dollars(p.value.dollarsPerHour, true));
const usdAxis = (v: number) => (v % 1 === 0 ? `$${num(v, 0)}` : dollars(v, true));
const usdTip = (v: number) => dollars(v, true);
const labels = computed(() => d.value.days.map((x: any) => x.day));
const partial = computed(() => d.value.days.at(-1)?.day === d.value.range.today);
const col = (key: string) => d.value.days.map((x: any) => x[key]);
const weeks = computed(() => d.value.weeks);

function csvWeeks() {
  downloadCsv('cupid-coins-per-week.csv', ['week', 'coins earned', 'coins spent', 'approved hours', 'coins per approved hour', 'dollars per approved hour'],
    weeks.value.map((w: any) => [w.week, w.earned, w.spent, w.approvedHours, w.coinsPerHour, w.coinsPerHour == null ? '' : Math.round((w.coinsPerHour / p.value.coinsPerDollar) * 100) / 100]));
}
function csvOrders() {
  downloadCsv(`cupid-orders-${d.value.range.from}-${d.value.range.to}.csv`, ['day', 'orders placed', 'orders sent'],
    d.value.days.map((x: any) => [x.day, x.ordered, x.fulfilled]));
}
function csvItems() {
  downloadCsv(`cupid-shop-${d.value.range.from}-${d.value.range.to}.csv`, ['item', 'ordered', 'buyers', 'coins'], s.value.items.map((i: any) => [i.name, i.quantity, i.buyers, i.coins]));
}
</script>

<template>
  <div class="an-view">
    <h2 class="an-h">In the selected range</h2>
    <div class="an-stats">
      <AnalyticsStat label="Coins earned" :value="num(r.earned)" :delta="change(r.earned, r.prev.earned)" :vs="vs" :sub="`about ${usdWhole(r.earned)} in prizes`" />
      <AnalyticsStat label="Coins spent" :value="num(r.spent)" :delta="change(r.spent, r.prev.spent)" :vs="vs" sub="orders minus refunds" />
      <AnalyticsStat label="Cost per approved hour" :value="perHourUsd(r.coinsPerHour)" :delta="change(r.coinsPerHour, r.prev.coinsPerHour)" :vs="vs" :up-is-good="false" :sub="r.coinsPerHour == null ? `budget is ${budgetUsd} per hour` : `${num(r.coinsPerHour, 1)} coins; budget is ${budgetUsd}/h`" />
    </div>

    <h2 class="an-h">Balances and all time</h2>
    <div class="an-stats">
      <AnalyticsStat label="Unspent coins" :value="num(t.outstanding)" :sub="`held by ${countOf(t.holders, 'person', 'people')}, about ${usdWhole(t.outstanding)}`" />
      <AnalyticsStat label="Total coins earned" :value="num(t.earned)" :sub="`${num(t.spent)} spent · ${hrs(t.approvedHours)} approved`" />
      <AnalyticsStat label="All-time cost per hour" :value="perHourUsd(t.coinsPerHour)" :sub="t.coinsPerHour == null ? `budget is ${budgetUsd} per hour` : `${num(t.coinsPerHour, 1)} coins across ${hrs(t.approvedHours)}; budget is ${budgetUsd}/h`" />
    </div>

    <AnalyticsPanel title="Coins per week" :description="`These charts cover every week since the first signup. Coins earned include approved ships, quality bonuses, and positive adjustments, while coins spent are orders minus refunds. Cost per hour divides coins from approved ships by approved hours (at ${num(p.coinsPerHour)} coins per hour, ${num(p.coinsPerDollar)} coins equal $1).`">
      <template #actions>
        <button type="button" class="c-btn small" :aria-pressed="String(!!show.weeks)" @click="show.weeks = !show.weeks">{{ show.weeks ? 'Hide numbers' : 'Show numbers' }}</button>
        <button type="button" class="c-btn small" @click="csvWeeks"><Icon name="download" :size="14" />CSV</button>
      </template>
      <div class="an-grid2">
        <div>
          <h3 class="an-h">Earned and spent</h3>
          <AnalyticsBarChart :labels="weeks.map((w: any) => w.week)" :tip-format="weekLabel" :partial-last="weeks.at(-1)?.current" label="Bar chart of coins earned and spent per week"
            :series="[{ key: 'earned', label: 'Earned', data: weeks.map((w: any) => w.earned), color: SERIES[0]! }, { key: 'spent', label: 'Spent', data: weeks.map((w: any) => w.spent), color: SERIES[1]! }]" />
        </div>
        <div>
          <h3 class="an-h">Dollars per approved hour</h3>
          <AnalyticsLineChart :labels="weeks.map((w: any) => w.week)" :tip-format="weekLabel" :partial-last="weeks.at(-1)?.current" :format="usdAxis" :value-format="usdTip" :reference="{ value: p.dollarsPerHour, label: 'Budget' }" label="Line chart of dollars paid per approved hour each week, against the budget"
            :series="[{ key: 'usd', label: 'Paid per hour', data: weeks.map((w: any) => (w.coinsPerHour == null ? null : Math.round((w.coinsPerHour / p.coinsPerDollar) * 100) / 100)), color: SERIES[0]! }]" />
        </div>
      </div>
      <div v-if="show.weeks" class="table-wrap mt-16">
        <table class="data an-table">
          <thead><tr><th>Week</th><th class="n">Earned</th><th class="n">Spent</th><th class="n">Approved hours</th><th class="n">Cost per hour</th></tr></thead>
          <tbody><tr v-for="w in [...weeks].reverse()" :key="w.week" :class="{ current: w.current }"><td>{{ weekLabel(w.week) }}<span v-if="w.current" class="c-chip pink">This week</span></td><td class="n">{{ num(w.earned) }}</td><td class="n">{{ num(w.spent) }}</td><td class="n">{{ hrs(w.approvedHours) }}</td><td class="n">{{ perHourUsd(w.coinsPerHour) }}</td></tr></tbody>
        </table>
      </div>
    </AnalyticsPanel>

    <AnalyticsPanel title="Orders" description="The summary tiles count non-rejected orders that people placed in the selected range, alongside the current pending queue. The chart counts the orders that people placed on each UTC day, excluding rejected ones, and the orders marked as sent.">
      <template #actions>
        <button type="button" class="c-btn small" :aria-pressed="String(!!show.orders)" @click="show.orders = !show.orders">{{ show.orders ? 'Hide numbers' : 'Show numbers' }}</button>
        <button type="button" class="c-btn small" @click="csvOrders"><Icon name="download" :size="14" />CSV</button>
      </template>
      <div class="an-stats small">
        <AnalyticsStat label="Orders" :value="num(s.orders)" :delta="change(s.orders, s.prev.orders)" :vs="vs" :sub="`${num(s.byStatus.rejected)} rejected excluded`" />
        <AnalyticsStat label="Buyers" :value="num(s.buyers)" :sub="s.buyers ? `average ${num(s.coins / s.buyers)} coins per buyer` : 'no buyers in this range'" />
        <AnalyticsStat label="Waiting to be sent" :value="num(s.pendingNow)" :sub="s.oldestPendingDays == null ? 'right now · queue is empty' : `right now · oldest ${days(s.oldestPendingDays)}`" to="#orders" />
        <AnalyticsStat label="Time to send" :value="s.medianFulfilDays == null ? '–' : s.medianFulfilDays < 0.05 ? '< 0.1 days' : days(s.medianFulfilDays)" sub="median for fulfilled orders in range" />
      </div>
      <AnalyticsBarChart :labels="labels" :partial-last="partial" :height="160" label="Bar chart of orders placed and sent per day"
        :series="[{ key: 'ordered', label: 'Placed', data: col('ordered'), color: SERIES[0]! }, { key: 'fulfilled', label: 'Sent', data: col('fulfilled'), color: SERIES[3]! }]" />
      <div v-if="show.orders" class="table-wrap mt-16">
        <table class="data an-table">
          <thead><tr><th>Day (UTC)</th><th class="n">Placed</th><th class="n">Sent</th></tr></thead>
          <tbody>
            <tr v-for="x in [...d.days].reverse()" :key="x.day">
              <td class="mono">{{ x.day }}{{ x.day === d.range.today ? ' (so far)' : '' }}</td>
              <td class="n"><b>{{ num(x.ordered) }}</b></td><td class="n">{{ num(x.fulfilled) }}</td>
            </tr>
          </tbody>
        </table>
      </div>
    </AnalyticsPanel>

    <div class="an-grid2">
      <AnalyticsPanel title="What people bought" description="This list ranks the top items that people ordered in the selected range by coins spent, excluding rejected orders.">
        <template v-if="s.items.length" #actions><button type="button" class="c-btn small" @click="csvItems"><Icon name="download" :size="14" />CSV</button></template>
        <div v-if="!s.items.length" class="empty"><h3>No orders in this range</h3></div>
        <AnalyticsMeters v-else :rows="s.items.map((i: any) => ({ key: i.name, label: i.name, value: i.coins, display: `${num(i.coins)} coins`, sub: `${num(i.quantity)} ordered by ${countOf(i.buyers, 'person', 'people')}` }))" label="Items by coins spent" />
      </AnalyticsPanel>
      <AnalyticsPanel title="What people want" description="These all-time lists show the shop items that people pinned to save for and the shop proposals that received the most votes.">
        <div v-if="!s.wanted.length && !s.votes.length" class="empty"><h3>No pins or votes yet</h3></div>
        <template v-else>
          <h3 v-if="s.wanted.length" class="an-h">Pinned items</h3>
          <AnalyticsMeters v-if="s.wanted.length" :rows="s.wanted.map((w: any) => ({ key: w.name, label: w.name, value: w.pins, display: countOf(w.pins, 'pin'), sub: `${num(w.price)} coins${w.active ? '' : ' · off sale'}` }))" label="Most pinned items" />
          <h3 v-if="s.votes.length" class="an-h mt-16">Shop proposals</h3>
          <AnalyticsMeters v-if="s.votes.length" :rows="s.votes.map((v: any) => ({ key: v.name, label: v.name, value: v.votes, display: countOf(v.votes, 'vote'), sub: v.open ? 'open' : 'closed' }))" label="Votes on shop proposals" />
        </template>
      </AnalyticsPanel>
    </div>
  </div>
</template>
