<script setup lang="ts">
// Review: the ship queue (oldest first) and the ships decided lately. Each
// ship opens on its own page (review/[id].vue). A ship whose code is already
// in a YSWS database, or that a reviewer sent to the admins, is held: only
// admins see it, first, until they decide it or send it back.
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
const notice = ref<{ kind: 'bad' | 'warn'; text: string } | null>(null);
const denied = ref(false);
// Reviewing needs a signed Hack Club NDA (src/nda.js): the queue says so with code 'nda'.
const needsNda = ref('');

async function loadQueue() {
  try {
    queue.value = await api('/api/review/queue');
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
function queueMeta(s: any, decided: boolean) {
  return decided
    ? `${s.flag === 'hackatime-banned' ? 'out of the queue (Hackatime ban)' : DECIDED[shipStatus(s)] || s.status} · ${s.reviewer || ''} · ${timeAgo(s.reviewedAt)}`
    : `${hoursText(s.hours)} · ${s.owner.displayName} · ${timeAgo(s.createdAt)}${s.claimedBy && !s.claimedByYou ? ` · opened by ${s.claimedBy}` : ''}`;
}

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
            <span class="c-chip yellow">{{ queue.counts.pending }} waiting</span>
            <span v-if="queue.counts.held" class="c-chip bad">{{ queue.counts.held }} held for admins</span>
            <span class="c-chip blue">{{ queue.counts.today }} today</span>
            <span class="c-chip green">{{ queue.counts.approved }} approved</span>
          </template>
        </div>
      </div>
    </div>
    <div id="review-notice"><div v-if="notice" :class="['notice', notice.kind]">{{ notice.text }}</div></div>
    <div v-if="denied" class="empty mt-16"><h3>Only reviewers can see this page</h3><p class="muted">Ask an admin if you’d like to help review.</p></div>
    <div v-else-if="needsNda" class="empty mt-16">
      <h3>Sign the Hack Club NDA to review</h3>
      <p class="muted">{{ needsNda }}</p>
      <p class="mt-16"><a class="c-btn primary" href="https://nda.hackclub.com" rel="noopener" target="_blank">Sign it at nda.hackclub.com</a></p>
      <p class="fine mt-16">Signed already? It can take a minute to show up. <a href="/review">Reload this page</a>.</p>
    </div>
    <div v-else class="review-queues mt-16">
      <div>
        <div class="c-label mb-8">Waiting, oldest first</div>
        <div id="queue" class="queue">
          <template v-if="queue">
            <NuxtLink v-for="s in queue.waiting" :key="s.id" :to="`/review/${s.id}`" class="queue-item">
              <img v-if="s.thumbnail" :src="s.thumbnail" alt=""><span v-else class="ph" />
              <span><div class="t"><span v-if="s.hold" :class="['c-chip', SHIP_HOLDS[s.hold.kind]?.[1]]">{{ SHIP_HOLDS[s.hold.kind]?.[0] }}</span> {{ s.gameTitle }}</div><div class="m">{{ queueMeta(s, false) }}</div></span>
            </NuxtLink>
            <div v-if="!queue.waiting.length" class="empty"><h3>All clear</h3><p class="muted">No ships are waiting.</p></div>
          </template>
        </div>
      </div>
      <div>
        <div class="c-label mb-8">Decided lately</div>
        <div id="decided" class="queue">
          <template v-if="queue">
            <NuxtLink v-for="s in queue.decided" :key="s.id" :to="`/review/${s.id}`" class="queue-item">
              <img v-if="s.thumbnail" :src="s.thumbnail" alt=""><span v-else class="ph" />
              <span><div class="t">{{ s.gameTitle }}</div><div class="m">{{ queueMeta(s, true) }}</div></span>
            </NuxtLink>
          </template>
        </div>
      </div>
    </div>
  </div>
</template>
