<script setup lang="ts">
// Everyone's devlogs, newest first, once the gallery is open.
useHead({
  title: 'Devlogs',
  meta: [
    { name: 'description', content: DESCRIPTION },
    { property: 'og:title', content: 'Devlogs' },
    { property: 'og:description', content: DESCRIPTION },
  ],
});

// What the feed shows, in order: devlogs, an error for each load that
// failed, and what to say when there are none.
type Entry =
  | { key: number; kind: 'devlog'; d: any }
  | { key: number; kind: 'closed'; gallery: any }
  | { key: number; kind: 'empty' }
  | { key: number; kind: 'error'; message: string };

const entries = ref<Entry[]>([]);
const hasMore = ref(false);
let cursor: string | null = null;
let n = 0;

async function load() {
  const p = new URLSearchParams({ limit: '20' });
  if (cursor) p.set('cursor', cursor);
  try {
    const data = await api(`/api/devlogs?${p}`);
    const added: Entry[] = data.devlogs.map((d: any) => ({ key: ++n, kind: 'devlog', d }));
    entries.value = [...entries.value, ...added];
    cursor = data.next;
    hasMore.value = Boolean(cursor);
    if (!entries.value.length && data.gallery && !data.gallery.open) entries.value = [{ key: ++n, kind: 'closed', gallery: data.gallery }];
    else if (!entries.value.length) entries.value = [{ key: ++n, kind: 'empty' }];
  } catch (e: any) {
    entries.value = [...entries.value, { key: ++n, kind: 'error', message: e.message }];
  }
}

onMounted(load);
</script>

<script lang="ts">
const DESCRIPTION = 'Make a game in your browser, ship it, and get real things for the hours that you put in. Cupid is a Hack Club program for teenagers.';
</script>

<template>
  <div class="wrap page">
    <div class="section-title"><h1>Devlogs</h1><span class="c-label">What people are making, with the newest first</span></div>
    <div id="feed" class="feed stagger">
      <template v-for="e in entries" :key="e.key">
        <article v-if="e.kind === 'devlog'" class="devlog-card">
          <div class="dl-head">
            <img v-if="e.d.game?.thumbnail" :src="e.d.game.thumbnail" alt="">
            <Avatar v-else :user="e.d.author" />
            <div>
              <NuxtLink :to="`/play/${e.d.gameId}`"><b>{{ e.d.game?.title || 'A game' }}</b></NuxtLink>
              <div class="fine"><NuxtLink v-if="e.d.author" :to="`/u/${e.d.author.username}`">{{ e.d.author.displayName }}</NuxtLink>{{ ` · ${timeAgo(e.d.createdAt)} ` }}<span v-if="e.d.hours != null" class="c-chip blue">{{ hoursText(e.d.hours) }}</span></div>
            </div>
          </div>
          <p class="dl-text">{{ e.d.body }}</p>
          <img v-if="e.d.image" class="dl-shot" :src="e.d.image" alt="Screenshot" loading="lazy" @click="lightbox(e.d.image)">
        </article>
        <div v-else-if="e.kind === 'closed'" class="empty">
          <h3>{{ galleryText(e.gallery) }}</h3>
          <p class="muted">Then everyone’s devlogs show here. You can still post devlogs on your game’s page.</p>
        </div>
        <div v-else-if="e.kind === 'empty'" class="empty">
          <h3>No devlogs yet.</h3>
          <p class="muted">Post one from your game’s page.</p>
        </div>
        <div v-else class="notice bad">{{ e.message }}</div>
      </template>
    </div>
    <div class="row mt-24"><button id="more" class="c-btn" type="button" :hidden="!hasMore" @click="load()">Load more</button></div>
  </div>
</template>
