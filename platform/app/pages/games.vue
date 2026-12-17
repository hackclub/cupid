<script setup lang="ts">
// The gallery: newest, most played, most liked or shipped games, and
// search. People who aren't signed in are asked to sign in (or told it isn't
// open yet). It stays closed until an admin opens it; until then it says so.
useHead({
  title: 'Games',
  meta: [
    { name: 'description', content: DESCRIPTION },
    { property: 'og:title', content: 'Games' },
    { property: 'og:description', content: DESCRIPTION },
  ],
});

const route = useRoute();
const router = useRouter();
const { account, ready } = useAccount();
const editorUrl = useEditorUrl();
const { data: config } = useSiteConfig();

const first = (v: unknown) => String((Array.isArray(v) ? v[0] : v) ?? '');
const SORTS = ['popular', 'liked', 'shipped'];
const sort = ref(SORTS.includes(first(route.query.sort)) ? first(route.query.sort) : 'new');
const q = ref(first(route.query.q));
const text = ref(q.value);

// The list: skeletons while a fresh one loads, then the games, an error
// (it stays above any games loaded after it), or what to say when there are
// none.
const games = ref<any[]>([]);
// Signed in: skeletons from the first paint, as the list is asked for at once.
const loading = ref(Boolean(account.value.user));
const loaded = ref(false);
const error = ref('');
const gallery = ref<any>(null);
const emptyQ = ref('');
const hasMore = ref(false);
let cursor: string | null = null;
let token = 0;

const empty = computed(() => loaded.value && !loading.value && !error.value && !games.value.length);

async function load(reset: boolean) {
  const mine = ++token;
  if (reset) {
    cursor = null;
    loading.value = true;
  }
  const p = new URLSearchParams({ sort: sort.value, limit: '24' });
  if (q.value) p.set('q', q.value);
  if (cursor) p.set('cursor', cursor);
  try {
    const data = await api(`/api/games?${p}`);
    if (mine !== token) return;
    if (reset) {
      games.value = [];
      error.value = '';
    }
    games.value = [...games.value, ...data.games];
    cursor = data.next;
    hasMore.value = Boolean(cursor);
    gallery.value = data.gallery;
    emptyQ.value = q.value;
    loaded.value = true;
    loading.value = false;
  } catch (e: any) {
    if (mine !== token) return;
    games.value = [];
    error.value = e.message;
    loading.value = false;
  }
}

function pushUrl() {
  const query: Record<string, string> = {};
  if (sort.value !== 'new') query.sort = sort.value;
  if (q.value) query.q = q.value;
  router.replace({ path: '/games', query });
}

function pick(s: string) {
  sort.value = s;
  pushUrl();
  load(true);
}

let typing: ReturnType<typeof setTimeout> | undefined;
function search() {
  clearTimeout(typing);
  q.value = text.value.trim();
  pushUrl();
  load(true);
}
function typed() {
  clearTimeout(typing);
  typing = setTimeout(search, 250);
}
onBeforeUnmount(() => clearTimeout(typing));

// A link to /games (with other ?sort= or ?q=) while this page is open
// starts over from that address; the page's own replace() changes nothing.
watch(() => route.query, (query) => {
  const s = SORTS.includes(first(query.sort)) ? first(query.sort) : 'new';
  const words = first(query.q);
  if (route.path !== '/games' || (s === sort.value && words === q.value)) return;
  clearTimeout(typing);
  sort.value = s;
  q.value = words;
  text.value = words;
  if (account.value.user) load(true);
});

onMounted(async () => {
  if ((await ready()).user) load(true);
});
</script>

<script lang="ts">
const DESCRIPTION = 'Browse and play LÖVE games made by teenagers in Cupid.';
const TABS = [
  { sort: 'new', label: 'New' },
  { sort: 'popular', label: 'Most played' },
  { sort: 'liked', label: 'Most liked' },
  { sort: 'shipped', label: 'Shipped' },
];
</script>

<template>
  <div class="wrap page">
    <div class="band">
      <div class="section-title"><h1>Games</h1><a class="c-btn green" :href="editorUrl">Make a game</a></div>
    </div>
    <section id="coming-soon" class="empty coming-soon" :hidden="!(account.loaded && !account.user)">
      <template v-if="config?.gallery.open">
        <h2>Sign in to play</h2>
        <p class="muted">Sign in with Hack Club to browse games made in Cupid.</p>
        <div class="row center mt-16"><NuxtLink class="c-btn primary" to="/signin">Sign in with Hack Club</NuxtLink></div>
      </template>
      <template v-else>
        <h2>The gallery isn’t open yet</h2>
        <p class="muted">Make a game in the editor now, or sign in with Hack Club.</p>
        <div class="row center mt-16"><NuxtLink class="c-btn" to="/signin">Sign in with Hack Club</NuxtLink></div>
      </template>
    </section>
    <div id="gallery" :hidden="!account.user">
      <div v-if="!gallery || gallery.open || games.length" class="toolbar">
        <form id="search" class="search" role="search" @submit.prevent="search">
          <svg viewBox="0 0 24 24" fill="none" stroke="currentColor" stroke-width="2.4" aria-hidden="true"><circle cx="11" cy="11" r="7" /><path d="m20 20-3.5-3.5" /></svg>
          <input v-model="text" class="c-input" type="search" name="q" placeholder="Search games" aria-label="Search games" @input="typed">
        </form>
        <div class="tabs" role="group" aria-label="Sort">
          <button v-for="t in TABS" :key="t.sort" type="button" :data-sort="t.sort" :aria-pressed="String(t.sort === sort)" @click="pick(t.sort)">{{ t.label }}</button>
        </div>
      </div>
      <div id="games" class="grid stagger" aria-live="polite">
        <SkeletonCards v-if="loading" :count="8" />
        <template v-else>
          <div v-if="error" class="notice bad">{{ error }}</div>
          <GameCard v-for="(g, i) in games" :key="`${i}:${g.id}`" :game="g" />
          <div v-if="empty && gallery && !gallery.open" class="empty">
            <h3>{{ galleryText() }}</h3>
            <p class="muted">Until it opens, you can share the link to your game.</p>
          </div>
          <div v-else-if="empty" class="empty">
            <h3>{{ emptyQ ? `No games match “${emptyQ}”.` : 'No games here yet.' }}</h3>
            <p class="muted">{{ emptyQ ? 'Try different words.' : 'Ship a game to list it here.' }}</p>
          </div>
        </template>
      </div>
      <div class="row center mt-16"><button id="more" class="c-btn" type="button" :hidden="!hasMore" @click="load(false)">Load more</button></div>
    </div>
  </div>
</template>
