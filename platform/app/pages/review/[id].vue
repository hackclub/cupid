<script setup lang="ts">
// One ship under review, filling the window: a bar with the queue (back,
// previous, next) and the ship's tabs, the tab, and on the right the rail
// with the decision. The tabs are the Overview (the game as shipped, the
// maker, the checks and the hours), the Code (the editor with the ship's
// files, in a frame: app/editor/review.js), the Devlogs and the History. The
// rail and what's typed in it stay put while the tabs change.
//
// Opening a pending ship claims it for a while, so two reviewers don't do
// the same one; a reviewer can take a ship that another has open. Deciding
// it opens the next waiting ship. A reviewer's decision waits for an admin
// (src/reviews.js): until then, other reviewers see whose review it is, and
// admins check it in the rail.
import '~/assets/css/site.css';

definePageMeta({ layout: false, key: (r) => r.fullPath });
const route = useRoute();
const id = Number(route.params.id);
const { account, ready } = useAccount();
const signInUrl = useSignInUrl();

const data = ref<any>(null);
useHead({ title: computed(() => (data.value ? `Review: ${data.value.ship.gameTitle}` : 'Review')), meta: [{ name: 'robots', content: 'noindex' }] });
const failure = ref('');
const denied = ref(false);
const queue = ref<any>(null);

const TABS = [['overview', 'Overview'], ['code', 'Code'], ['devlogs', 'Devlogs'], ['history', 'History']] as const;
type Tab = typeof TABS[number][0];
const tab = ref<Tab>('overview');
// The code editor loads the first time its tab opens, then stays.
const codeOpened = ref(false);
function select(t: Tab) {
  tab.value = t;
  if (t === 'code') codeOpened.value = true;
  try { localStorage.setItem('cupid.reviewTab', t); } catch { /* private mode */ }
}

const { lastApproved, earlier } = useShipView(data);
const tabCount = (t: Tab) => (t === 'devlogs' ? data.value?.devlogs.length : t === 'history' ? earlier.value.length : null);

// Where this ship is in the queue, for the previous and next buttons.
const place = computed(() => {
  const list = queue.value?.waiting || [];
  const i = list.findIndex((s: any) => s.id === id);
  if (i < 0) return null;
  return { n: i + 1, of: list.length, prev: list[i - 1]?.id, next: list[i + 1]?.id };
});

// first: the ship's data, when it was already asked for (alongside the
// sign-in check). Claiming changes only the claim, so the page keeps that
// answer instead of asking for the whole ship again.
async function load(first?: Promise<any>) {
  try {
    let shown = await (first ?? api(`/api/review/ships/${id}`));
    if (shown.ship.status === 'pending' && !(shown.claim && !shown.claim.byYou) && !(shown.review && !shown.admin)) {
      try {
        const r = await send(`/api/review/ships/${id}/claim`);
        shown = { ...shown, claim: { by: account.value.user?.displayName ?? '', byYou: true, until: r.until } };
      } catch (e: any) {
        toast(e.message, 'bad');
        shown = await api(`/api/review/ships/${id}`);
      }
    }
    data.value = shown;
  } catch (e: any) {
    if (e.status === 401) navigateTo(signInUrl.value, { replace: true });
    else failure.value = e.message;
  }
}

// While the page is open, the claim is renewed, so a long review keeps the
// ship to this reviewer; leaving the page lets it go at once.
const CLAIM_RENEW_MS = 4 * 60_000;
let renewTimer: ReturnType<typeof setInterval> | null = null;
const holdsClaim = () => data.value?.ship.status === 'pending' && !(data.value.claim && !data.value.claim.byYou) && !(data.value.review && !data.value.admin);
function keepClaim() {
  renewTimer = setInterval(async () => {
    if (!holdsClaim() || document.hidden) return;
    try {
      await send(`/api/review/ships/${id}/claim`);
    } catch (e: any) {
      // Someone else has it now (an admin's hold, a decision): show them why.
      toast(e.message, 'bad');
      if (renewTimer) clearInterval(renewTimer);
    }
  }, CLAIM_RENEW_MS);
}
function letGo() {
  if (renewTimer) clearInterval(renewTimer);
  renewTimer = null;
  if (holdsClaim()) fetch(`/api/review/ships/${id}/release`, { method: 'POST', keepalive: true }).catch(() => {});
}
onBeforeUnmount(() => {
  window.removeEventListener('pagehide', letGo);
  letGo();
});

// Taking the ship from the reviewer who has it open (a tab left open keeps its claim).
const taking = ref(false);
async function take() {
  if (taking.value) return;
  taking.value = true;
  try {
    await send(`/api/review/ships/${id}/claim`, { take: true });
    data.value = await api(`/api/review/ships/${id}`);
    if (!renewTimer && holdsClaim()) {
      keepClaim();
      window.addEventListener('pagehide', letGo);
    }
  } catch (e: any) {
    toast(e.message, 'bad');
  } finally {
    taking.value = false;
  }
}

async function loadQueue() {
  queue.value = await api('/api/review/queue').catch(() => null);
}

/** After a decision: the next waiting ship nobody else has open, or the queue. */
async function next() {
  await loadQueue();
  const following = queue.value?.waiting.find((s: any) => s.id !== id && !s.claimedBy);
  if (following) navigateTo(`/review/${following.id}`);
  else {
    toast('No other ships are waiting.');
    navigateTo('/review');
  }
}

onMounted(async () => {
  // Asked for now, used once the sign-in check says this is a reviewer.
  const first = api(`/api/review/ships/${id}`);
  first.catch(() => {});
  const { user } = await ready();
  if (!user) {
    navigateTo(signInUrl.value, { replace: true });
    return;
  }
  if (!hasRole(user, 'reviewer')) {
    denied.value = true;
    return;
  }
  try {
    const saved = localStorage.getItem('cupid.reviewTab') as Tab | null;
    if (saved && TABS.some(([t]) => t === saved)) select(saved);
  } catch { /* private mode */ }
  // The queue (for "2 of 5") comes back first, so the bar doesn't change
  // under the ship once it shows.
  loadQueue();
  await load(first);
  if (holdsClaim()) {
    keepClaim();
    window.addEventListener('pagehide', letGo);
  }
});

// Sending a held ship back to the reviewers (admins only), with a note for
// them. When a reviewer held it, the admin grades that here: the grade goes
// with sending it back, or with the decision below.
const heldReview = computed(() => (data.value?.admin && data.value.review?.decision === 'held' ? data.value.review : null));
const holdCheck = reactive({ grade: '', feedback: '', note: '' });
const unholdNote = ref('');
const unholdError = ref('');
const unholding = ref(false);
async function unhold() {
  if (unholding.value) return;
  unholding.value = true;
  unholdError.value = '';
  try {
    await send(`/api/review/ships/${id}/unhold`, { note: unholdNote.value, ...(heldReview.value ? { check: { ...holdCheck } } : {}) });
    unholdNote.value = '';
    toast('Sent back to the reviewers.');
    next();
  } catch (e: any) {
    unholdError.value = e.message;
  } finally {
    unholding.value = false;
  }
}

// Merging this game into another of the maker's games (admins only), for
// one game shipped as two. A waiting review is graded first.
const mergeOpen = ref(false);
const mergeTo = ref('');
const mergeCheck = reactive({ grade: '', feedback: '', note: '' });
const mergeError = ref('');
const merging = ref(false);
watch(() => data.value?.mergeInto, (games) => { mergeTo.value = games?.[0]?.id || ''; });
async function merge() {
  if (merging.value) return;
  merging.value = true;
  mergeError.value = '';
  try {
    const r = await send(`/api/review/ships/${id}/merge`, { into: mergeTo.value, ...(data.value.review ? { check: { ...mergeCheck } } : {}) });
    mergeOpen.value = false;
    toast(r.hours != null ? `Merged. Ship ${r.ship} now counts ${hoursText(r.hours)}.` : 'Merged.');
    navigateTo(r.ship ? `/review/${r.ship}` : '/review');
  } catch (e: any) {
    mergeError.value = e.message;
  } finally {
    merging.value = false;
  }
}
</script>

<template>
  <div class="review-screen">
    <header class="review-bar">
      <NuxtLink class="c-btn small" to="/review"><Icon name="back" :size="14" />Queue</NuxtLink>
      <div v-if="place" class="row review-place">
        <NuxtLink v-if="place.prev" class="c-btn small" :to="`/review/${place.prev}`" aria-label="Previous ship" title="Previous ship">‹</NuxtLink>
        <span class="fine">{{ place.n }} of {{ place.of }}</span>
        <NuxtLink v-if="place.next" class="c-btn small" :to="`/review/${place.next}`" aria-label="Next ship" title="Next ship">›</NuxtLink>
      </div>
      <template v-if="data">
        <h1 class="review-title">
          <NuxtLink v-if="data.game" :to="`/play/${data.game.id}`" target="_blank">{{ data.ship.gameTitle }}</NuxtLink><template v-else>{{ data.ship.gameTitle }}</template>
        </h1>
        <div class="row review-chips">
          <StatusChip :status="shipStatus(data.ship)" />
          <span class="c-chip blue">v{{ data.ship.gameVersion }}</span>
          <span class="c-chip blue">{{ lastApproved ? 'Update · ' : '' }}{{ hoursText(data.ship.hours) }}</span>
          <span v-if="data.claim && !data.claim.byYou" class="c-chip orange">Opened by {{ data.claim.by }}</span>
          <span v-if="data.review && data.review.decision !== 'held'" class="c-chip blue">Reviewed by {{ data.review.by }}</span>
          <span v-if="data.ship.flag === 'hackatime-banned'" class="c-chip bad">Out of the queue: Hackatime ban</span>
          <span v-if="data.ship.hold" :class="['c-chip', SHIP_HOLDS[data.ship.hold.kind]?.[1]]">Held: {{ SHIP_HOLDS[data.ship.hold.kind]?.[0] }}</span>
        </div>
        <div class="tabs" role="tablist" aria-label="Ship">
          <button v-for="[t, label] in TABS" :key="t" type="button" role="tab" :aria-selected="String(t === tab)" @click="select(t)">
            {{ label }}<template v-if="tabCount(t)"> ({{ tabCount(t) }})</template>
          </button>
        </div>
        <a class="c-btn small" :href="data.ship.fileUrl" download title="The .love file as it was shipped"><Icon name="download" :size="14" />.love</a>
      </template>
    </header>

    <div v-if="denied" class="review-message empty"><h3>Only reviewers can see this page</h3><p class="muted">Ask an admin if you’d like to help review.</p></div>
    <div v-else-if="failure" class="review-message notice bad">{{ failure }}</div>
    <div v-else-if="!data" class="review-message panel"><span class="spinner" /> Loading…</div>
    <div v-else class="review-body">
      <main :class="['review-main', { code: tab === 'code' }]">
        <ReviewOverview v-if="tab === 'overview'" :data="data" />
        <ReviewDevlogs v-else-if="tab === 'devlogs'" :data="data" />
        <ReviewHistory v-else-if="tab === 'history'" :data="data" />
        <!-- The editor, in review mode: the ship's files in memory, never saved (app/editor/review.js). -->
        <iframe v-if="codeOpened" v-show="tab === 'code'" class="review-editor" :src="`/editor?review=${id}`" title="The ship’s code" allow="autoplay; fullscreen; gamepad; clipboard-read; clipboard-write" />
      </main>

      <aside class="review-rail" aria-label="Decision">
        <div v-if="data.ship.status === 'pending' && data.ship.hold" class="panel tint-orange">
          <h3>Held for an admin: {{ SHIP_HOLDS[data.ship.hold.kind]?.[0] }}</h3>
          <p class="prose mt-8">{{ data.ship.hold.note }}</p>
          <p class="fine mt-8">{{ data.ship.hold.by || 'Someone' }}, {{ timeAgo(data.ship.hold.at) }}. Reviewers don’t see this ship until an admin sends it back.</p>
          <form v-if="data.admin" class="mt-16" novalidate @submit.prevent="unhold">
            <ReviewGrade v-if="heldReview" class="mb-16" :check="holdCheck" :by="heldReview.by" :pay="data.reviewPay" :hours="data.ship.hours" />
            <div class="field">
              <label for="unhold-note">{{ data.ship.hold.kind === 'duplicate' ? 'Why it isn’t a duplicate' : 'A note for the reviewers' }}</label>
              <span class="hint">{{ data.ship.hold.kind === 'duplicate'
                ? 'What’s new since then, in 40 characters or more. It goes to the YSWS database as the duplicate justification.'
                : 'What you checked. Reviewers see it at the top of the ship.' }}</span>
              <textarea id="unhold-note" v-model="unholdNote" class="c-input area wide" name="note" maxlength="2000" />
              <span class="error">{{ unholdError }}</span>
            </div>
            <div class="row mt-8">
              <button type="submit" :class="['c-btn', { busy: unholding }]" :disabled="unholding"><span v-if="unholding" class="spinner" aria-hidden="true" />Send it back to the reviewers</button>
              <span class="fine">Or decide it below.</span>
            </div>
          </form>
        </div>
        <div v-else-if="data.ship.status === 'pending' && data.ship.release" class="panel tint-blue">
          <h3>From {{ data.ship.release.by || 'an admin' }}</h3>
          <p class="prose mt-8">{{ data.ship.release.note }}</p>
          <p v-if="data.ship.release.heldFor" class="fine mt-8">It was held because: {{ data.ship.release.heldFor }}</p>
        </div>

        <div v-if="data.ship.status === 'pending' && data.claim && !data.claim.byYou && !(data.review && !data.admin) && (!data.ship.hold || data.admin)" id="taken" class="panel tint-orange">
          <h3>{{ data.claim.by }} has this ship open</h3>
          <p class="fine mt-8">Only one person reviews a ship at a time. If {{ data.claim.by }} isn’t reviewing it now, you can take it.</p>
          <button type="button" :class="['c-btn', 'mt-8', { busy: taking }]" :disabled="taking" @click="take"><span v-if="taking" class="spinner" aria-hidden="true" />Review this ship</button>
        </div>
        <div v-if="data.ship.status === 'pending' && data.review && !data.admin && data.review.decision !== 'held'" class="panel tint-blue">
          <h3>{{ data.review.yours ? 'Your review is waiting for an admin' : `${data.review.by} reviewed this ship` }}</h3>
          <p class="fine mt-8">{{ data.review.yours ? 'You' : data.review.by }} chose {{ data.review.decision === 'approved' ? 'Approve' : 'Needs changes' }} {{ timeAgo(data.review.createdAt) }}. An admin checks each review before the decision goes to the maker. <NuxtLink to="/review">{{ data.review.yours ? 'See your reviews' : 'Back to the queue' }}</NuxtLink></p>
        </div>
        <ReviewDecision v-else-if="data.ship.status === 'pending' && (!data.ship.hold || data.admin)" :data="data" :check="heldReview ? holdCheck : undefined" @done="next" />
        <div v-else-if="data.ship.status !== 'pending'" class="panel">
          <h3>{{ data.ship.status === 'approved' ? `Approved by ${data.ship.reviewer} for ${hoursText(data.ship.approvedHours)} (${data.ship.coins} coins)` : `Sent back by ${data.ship.reviewer}` }}</h3>
          <p v-if="data.ship.feedback" class="prose mt-8">{{ data.ship.feedback }}</p>
          <p v-if="data.ship.features" class="fine mt-8">Specific technical features: {{ data.ship.features }}</p>
          <p v-if="data.ship.justification" class="fine mt-8">Justification: {{ data.ship.justification }}</p>
          <p v-if="data.ship.auditNote" class="fine mt-8">Justification notes: {{ data.ship.auditNote }}</p>
          <p v-if="data.ship.duplicates?.justification" class="fine mt-8">Duplicate justification: {{ data.ship.duplicates.justification }}</p>
          <p v-if="data.sync" class="fine mt-8">Sync to the YSWS database: {{ data.sync.status }}{{ data.sync.error ? ` (${data.sync.error})` : '' }}</p>
          <template v-if="data.ship.screenshot || data.game?.thumbnail">
            <p class="fine mt-8">Screenshot:</p>
            <a class="check-cover mt-8" :href="data.ship.screenshot || data.game.thumbnail" target="_blank" rel="noopener" title="Open the screenshot"><img :src="data.ship.screenshot || data.game.thumbnail" alt="The ship’s screenshot"></a>
          </template>
        </div>
        <div v-if="data.admin && data.ship.status === 'pending' && data.mergeInto?.length" class="panel">
          <h3>Same game as another?</h3>
          <p class="fine mt-8">If the maker shipped one game as two, merge this one into the other.</p>
          <button type="button" class="c-btn small ghost mt-8" @click="mergeOpen = true">Merge into another game</button>
        </div>
      </aside>
      <AppDialog v-if="data?.admin" v-model:open="mergeOpen" title="Merge this game into another?" @submit="merge">
        <div class="field">
          <label for="merge-into">Merge into</label>
          <select id="merge-into" v-model="mergeTo" class="c-input wide" name="into">
            <option v-for="g in data.mergeInto" :key="g.id" :value="g.id">{{ g.title }} ({{ g.id }})</option>
          </select>
        </div>
        <p class="fine">That game gets this one’s code as a new version, with its Hackatime projects, devlogs and comments. This game and its ships are deleted. If that game has a ship waiting, its hours are counted again for both games.</p>
        <ReviewGrade v-if="data.review" class="mt-16" :check="mergeCheck" :by="data.review.by" :pay="data.reviewPay" :hours="data.ship.hours" />
        <p class="error">{{ mergeError }}</p>
        <template #foot>
          <button type="button" class="c-btn ghost" @click="mergeOpen = false">Cancel</button>
          <button type="submit" :class="['c-btn', 'danger', { busy: merging }]" :disabled="merging"><span v-if="merging" class="spinner" aria-hidden="true" />Merge games</button>
        </template>
      </AppDialog>
    </div>
  </div>
</template>

<style scoped>
.review-screen { display: grid; grid-template-rows: auto minmax(0, 1fr); height: 100vh; height: 100dvh; }
.review-bar {
  display: flex; flex-wrap: wrap; align-items: center; gap: 8px 12px; padding: 8px 14px;
  background: var(--fill); border-bottom: 1px solid var(--box-line);
}
.review-place { gap: 6px; }
.review-title { margin: 0; font-size: 16px; min-width: 0; overflow: hidden; text-overflow: ellipsis; white-space: nowrap; }
.review-chips { gap: 6px; }
.review-bar .tabs { margin-left: auto; }
.review-message { margin: 24px auto; max-width: 640px; }
.review-body { display: grid; grid-template-columns: minmax(0, 1fr) 380px; min-height: 0; }
.review-main { min-width: 0; min-height: 0; overflow: auto; padding: 16px; }
.review-main.code { padding: 0; overflow: hidden; }
.review-editor { display: block; width: 100%; height: 100%; border: 0; }
.review-rail { min-height: 0; overflow: auto; padding: 16px; border-left: 1px solid var(--box-line); background: var(--bg-2); }
.review-rail > .panel + .panel, .review-rail > .panel + form { margin-top: 14px; }
/* Approve and send back stay in sight while the form scrolls. */
.review-rail :deep(.decide-actions) {
  position: sticky; bottom: -16px; z-index: 1; margin: 0 -18px -16px; padding: 12px 18px 16px;
  background: var(--fill); border-top: 1px dashed var(--dash);
}
@media (max-width: 900px) {
  .review-screen { height: auto; min-height: 100dvh; }
  .review-body { grid-template-columns: minmax(0, 1fr); }
  .review-main, .review-rail { overflow: visible; }
  .review-main.code { height: 85dvh; }
  .review-rail { border-left: 0; border-top: 1px solid var(--box-line); }
  .review-bar .tabs { margin-left: 0; }
}
</style>
