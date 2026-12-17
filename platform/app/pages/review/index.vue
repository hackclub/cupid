<script setup lang="ts">
// Review: the reviewer's home. Their numbers, the ship queue (oldest first)
// and the ships decided lately, their reviews with the admin's grade and
// feedback (src/reviews.js), and the guide. Each ship opens on its own page
// (review/[id].vue). A ship whose code is already in a YSWS database, or
// that a reviewer sent to the admins, is held: only admins see it, first,
// until they decide it or send it back. A ship whose review waits for an
// admin leaves the queue; admins see those first, to check.
useHead({
  title: 'Review',
  meta: [
    { name: 'description', content: DESCRIPTION },
    { property: 'og:title', content: 'Review' },
    { property: 'og:description', content: DESCRIPTION },
    { name: 'robots', content: 'noindex' },
  ],
});

const route = useRoute();
const { ready } = useAccount();
const signInUrl = useSignInUrl();

const queue = ref<any>(null);
const home = ref<any>(null);
const notice = ref<{ kind: 'bad' | 'warn'; text: string } | null>(null);
const denied = ref(false);
// Reviewing needs a signed Hack Club NDA (src/nda.js): the queue says so with code 'nda'.
const needsNda = ref('');

async function loadQueue() {
  try {
    [queue.value, home.value] = await Promise.all([api('/api/review/queue'), api('/api/review/home')]);
  } catch (e: any) {
    if (e.status === 401) navigateTo(signInUrl.value, { replace: true });
    else if (e.data?.code === 'nda') needsNda.value = e.message;
    else notice.value = { kind: 'bad', text: e.message };
    return;
  }
  if (!queue.value.airtable) {
    notice.value = { kind: 'warn', text: 'Sending ships to the YSWS database (Airtable) is turned off on this site. Approved ships wait in a queue until an admin sets it up.' };
  }
}

const DECIDED: Record<string, string> = { approved: 'approved', rejected: 'sent back', final: 'rejected' };
// A review's state (src/reviews.js), as a chip.
const REVIEW_STATES: Record<string, [string, string]> = {
  pending: ['Waiting for an admin', 'yellow'], accepted: ['Accepted', 'green'], declined: ['Not accepted', 'bad'], returned: ['Put back in the queue', 'orange'],
};
const choice = (d: string, h: number | null) => (d === 'approved' ? `Approve${h != null ? `, ${hoursText(h)}` : ''}` : d === 'final' ? 'Reject' : 'Needs changes');
// A review's choice: a decision, or sending the ship to an admin.
const reviewChoice = (r: any) => (r.decision === 'held' ? (r.yours.kind === 'fraud' ? 'Reported possible fraud' : 'Sent to an admin') : choice(r.decision, r.yours.hours));
const sentChoice = (d: string, h: number | null) => (d === 'approved' ? `Approved${h != null ? ` (${hoursText(h)})` : ''}` : d === 'final' ? 'Rejected' : 'Needs changes');
// What changed between the reviewer's decision and what went out.
function changed(r: any) {
  if (!r.sent) return '';
  if (r.decision === 'held') return r.sent.decision === 'released' ? 'sent back to the reviewers' : `then ${sentChoice(r.sent.decision, r.sent.hours)}`;
  const parts = [];
  if (r.sent.decision !== r.decision) parts.push(`sent as ${sentChoice(r.sent.decision, r.sent.hours)}`);
  else if (r.decision === 'approved' && r.sent.hours != null && r.yours.hours != null && Math.abs(r.sent.hours - r.yours.hours) > 0.05) parts.push(`hours changed to ${hoursText(r.sent.hours)}`);
  if ((r.yours.feedback || '') !== (r.sent.feedback || '')) parts.push('feedback edited');
  return parts.join(' · ');
}
function queueMeta(s: any, decided: boolean) {
  if (decided) {
    const state = s.flag === 'hackatime-banned' ? 'out of the queue (Hackatime ban)' : DECIDED[shipStatus(s)] || s.status;
    return [state, s.reviewer, s.reviewedAt ? timeAgo(s.reviewedAt) : ''].filter(Boolean).join(' · ');
  }
  return [hoursText(s.hours), s.owner.displayName, timeAgo(s.createdAt), s.claimedBy && !s.claimedByYou ? `opened by ${s.claimedBy}` : ''].filter(Boolean).join(' · ');
}
const toCheckIds = computed(() => new Set((home.value?.toCheck || []).map((r: any) => r.shipId)));
const waitingShips = computed(() => (queue.value?.waiting || []).filter((s: any) => !toCheckIds.value.has(s.id)));
const openCount = computed(() => (home.value?.queue ? home.value.queue.open : queue.value?.counts.pending ?? 0));

onMounted(async () => {
  // Links from before ships had their own page (Slack, the admin page): /review?ship=<id>.
  const wanted = Number(route.query.ship);
  if (wanted) {
    navigateTo(`/review/${wanted}`, { replace: true });
    return;
  }
  const { user } = await ready();
  if (!user) {
    navigateTo(signInUrl.value, { replace: true });
    return;
  }
  if (!hasRole(user, 'reviewer')) {
    denied.value = true;
    return;
  }
  await loadQueue();
});
</script>

<script lang="ts">
const DESCRIPTION = 'Make a game in your browser, ship it, and get real things for the hours that you put in. Cupid is a Hack Club program for teenagers.';
</script>

<template>
  <div class="wrap page">
    <div class="band">
      <div class="section-title">
        <h1>Review</h1>
        <div id="review-counts" class="row">
          <template v-if="queue">
            <span class="c-chip yellow">{{ openCount }} waiting</span>
            <span v-if="home?.admin && queue.counts.checking" class="c-chip orange">{{ queue.counts.checking }} to check</span>
            <span v-if="queue.counts.held" class="c-chip bad">{{ queue.counts.held }} held for admins</span>
            <span class="c-chip blue">{{ queue.counts.today }} decided today</span>
            <span class="c-chip green">{{ queue.counts.approved }} approved</span>
          </template>
        </div>
      </div>
    </div>
    <div id="review-notice"><div v-if="notice" :class="['notice', notice.kind, 'mb-16']">{{ notice.text }}</div></div>
    <div v-if="denied" class="empty"><h3>Only reviewers can see this page</h3><p class="muted">Ask an admin if you’d like to help review.</p></div>
    <div v-else-if="needsNda" class="empty">
      <h3>Sign the Hack Club NDA to review</h3>
      <p class="muted">{{ needsNda }}</p>
      <p><a class="c-btn primary" href="https://nda.hackclub.com" rel="noopener" target="_blank">Sign the NDA at nda.hackclub.com</a></p>
      <p class="fine mt-16">If you have already signed the NDA, it can take a minute to show up. <a href="/review">Reload this page</a>.</p>
    </div>
    <div v-else-if="!queue && !notice" class="hold-screen"><div class="panel"><span class="spinner" /> Loading…</div></div>
    <div v-else-if="queue" class="review-stack">
      <div v-if="home?.stats.total" id="review-stats" class="panel review-stats row">
        <b>Your reviews so far</b>
        <span>{{ home.stats.total }} in all</span>
        <span>{{ home.stats.accepted }} accepted</span>
        <span v-if="home.stats.highQuality">{{ home.stats.highQuality }} high quality</span>
        <span v-if="home.stats.declined">{{ home.stats.declined }} not accepted</span>
        <span v-if="home.stats.returned">{{ home.stats.returned }} put back</span>
        <span v-if="home.stats.waiting">{{ home.stats.waiting }} waiting for an admin</span>
        <span class="grow" />
        <b class="stats-coins"><CoinAmount :n="home.stats.coins" /> earned</b>
      </div>
      <section v-if="home?.admin && home.toCheck?.length" aria-labelledby="to-check-head">
        <div class="review-head">
          <h2 id="to-check-head">Reviews to check</h2>
          <span class="fine">Oldest first</span>
        </div>
        <div id="to-check" class="queue">
          <NuxtLink v-for="r in home.toCheck" :key="r.id" :to="`/review/${r.shipId}`" class="queue-item">
            <img v-if="r.thumbnail" :src="r.thumbnail" alt=""><span v-else class="ph" aria-hidden="true" />
            <div class="queue-body">
              <div class="t">{{ r.gameTitle }}</div>
              <div class="m">{{ reviewChoice(r) }} · {{ r.reviewer }} · {{ timeAgo(r.createdAt) }}</div>
            </div>
          </NuxtLink>
        </div>
      </section>
      <div class="review-queues">
        <section aria-labelledby="waiting-head">
          <div class="review-head">
            <h2 id="waiting-head">Waiting for review</h2>
            <span class="fine">Oldest first</span>
          </div>
          <div id="queue" :class="{ queue: waitingShips.length }">
            <NuxtLink v-for="s in waitingShips" :key="s.id" :to="`/review/${s.id}`" class="queue-item">
              <img v-if="s.thumbnail" :src="s.thumbnail" alt=""><span v-else class="ph" aria-hidden="true" />
              <div class="queue-body">
                <div class="t"><span v-if="s.hold" :class="['c-chip', 'hold-chip', SHIP_HOLDS[s.hold.kind]?.[1]]">{{ SHIP_HOLDS[s.hold.kind]?.[0] }}</span>{{ s.gameTitle }}</div>
                <div class="m">{{ queueMeta(s, false) }}</div>
              </div>
            </NuxtLink>
            <div v-if="!waitingShips.length" class="empty">
              <h3>{{ home?.admin && home.toCheck?.length ? 'No unreviewed ships are waiting' : 'No ships are waiting' }}</h3>
              <p class="muted">{{ home?.admin && home.toCheck?.length ? 'Every pending ship already has a review to check above.' : 'New ships will appear here when makers send them in.' }}</p>
            </div>
          </div>
        </section>
        <section aria-labelledby="decided-head">
          <div class="review-head">
            <h2 id="decided-head">Decided lately</h2>
            <span class="fine">Newest first</span>
          </div>
          <div id="decided" :class="{ queue: queue.decided.length }">
            <NuxtLink v-for="s in queue.decided" :key="s.id" :to="`/review/${s.id}`" class="queue-item">
              <img v-if="s.thumbnail" :src="s.thumbnail" alt=""><span v-else class="ph" aria-hidden="true" />
              <div class="queue-body">
                <div class="t">{{ s.gameTitle }}</div>
                <div class="m">{{ queueMeta(s, true) }}</div>
              </div>
            </NuxtLink>
            <div v-if="!queue.decided.length" class="empty">
              <h3>No ships have been decided yet</h3>
              <p class="muted">Once an admin decides a ship, it will appear here.</p>
            </div>
          </div>
        </section>
      </div>
      <section v-if="home && !(home.admin && !home.reviews.length)" aria-labelledby="my-reviews-head">
        <div class="review-head">
          <h2 id="my-reviews-head">Your reviews</h2>
          <span v-if="home.reviews.length" class="fine">Newest first</span>
        </div>
        <div id="my-reviews" :class="{ queue: home.reviews.length }">
          <NuxtLink v-for="r in home.reviews" :key="r.id" :to="`/review/${r.shipId}`" class="queue-item my-review">
            <img v-if="r.thumbnail" :src="r.thumbnail" alt=""><span v-else class="ph" aria-hidden="true" />
            <div class="queue-body">
              <div class="t my-review-head">
                <span>{{ r.gameTitle }}</span>
                <span :class="['c-chip', REVIEW_STATES[r.status]?.[1]]">{{ REVIEW_STATES[r.status]?.[0] || r.status }}</span>
                <span v-if="r.highQuality" class="c-chip blue">High quality</span>
                <span v-if="r.coins" class="c-chip green">+{{ r.coins }} {{ r.coins === 1 ? 'coin' : 'coins' }}</span>
              </div>
              <div class="m">{{ reviewChoice(r) }} · {{ timeAgo(r.createdAt) }}<template v-if="changed(r)"> · {{ changed(r) }}</template></div>
              <p v-if="r.feedback" class="prose review-feedback">“{{ r.feedback }}”<span v-if="r.checkedBy" class="fine"> · {{ r.checkedBy }}</span></p>
            </div>
          </NuxtLink>
          <div v-if="!home.reviews.length" class="empty">
            <h3>You haven’t reviewed a ship yet</h3>
            <p class="muted">Open a ship from the queue to start, or read “How to review” below.</p>
          </div>
        </div>
      </section>
      <section v-if="home?.admin && home.reviewers?.length" aria-labelledby="reviewers-head">
        <div class="review-head">
          <h2 id="reviewers-head">Reviewers</h2>
        </div>
        <div class="table-wrap">
          <table id="reviewers" class="data">
            <thead>
              <tr>
                <th>Reviewer</th>
                <th class="num">Reviews</th>
                <th class="num">Accepted</th>
                <th class="num">High quality</th>
                <th class="num">Not accepted</th>
                <th class="num">Put back</th>
                <th class="num">Waiting</th>
                <th class="num">Coins</th>
              </tr>
            </thead>
            <tbody>
              <tr v-for="r in home.reviewers" :key="r.username || r.name">
                <td>{{ r.name }}</td>
                <td class="num">{{ r.total }}</td>
                <td class="num">{{ r.accepted }}</td>
                <td class="num">{{ r.highQuality }}</td>
                <td class="num">{{ r.declined }}</td>
                <td class="num">{{ r.returned }}</td>
                <td class="num">{{ r.waiting }}</td>
                <td class="num">{{ r.coins }}</td>
              </tr>
            </tbody>
          </table>
        </div>
      </section>
      <ReviewGuide v-if="home" id="guide" :pay="home.pay" />
    </div>
  </div>
</template>

<style scoped>
.review-stack {
  display: grid;
  grid-template-columns: minmax(0, 1fr);
  gap: 24px;
}
.review-head {
  display: flex;
  align-items: baseline;
  justify-content: space-between;
  gap: 8px;
  flex-wrap: wrap;
  margin-bottom: 8px;
}
.review-head h2 {
  font-size: 16px;
}
.review-stats {
  font-variant-numeric: tabular-nums;
}
.stats-coins {
  white-space: nowrap;
}
.queue-body {
  min-width: 0;
}
.hold-chip {
  margin-right: 6px;
  vertical-align: 1px;
}
.my-review .my-review-head {
  display: flex;
  flex-wrap: wrap;
  align-items: center;
  gap: 4px 6px;
  overflow: visible;
}
.my-review .my-review-head .c-chip {
  margin-left: 0;
  vertical-align: 0;
}
.review-feedback {
  padding-left: 8px;
  border-left: 2px solid var(--dash-strong);
}
table.data th.num,
table.data td.num {
  text-align: right;
  font-variant-numeric: tabular-nums;
  white-space: nowrap;
}
</style>
