<script setup lang="ts">
// A game's page: the game in the player (behind a cover until Play), its
// like button, its devlogs and ships as one timeline, its comments, and, for
// its owner, shipping, posting devlogs and the game's settings (Hackatime
// projects, repository).
//
// The player runs in a sandboxed iframe. Without PLAYER_URL it has no
// origin of its own (no allow-same-origin): the game can't use the site's
// cookies, so it can't act for whoever plays it. With PLAYER_URL it runs on
// that host instead. Either way, this page keeps the game's saves
// (utils/gameSaves.ts).
//
// The server renders the page's frame and, for a public game, the title,
// description and picture that link previews show. The game itself loads in
// the browser: what the page shows depends on who's looking.

const DESCRIPTION = 'A game made with Cupid. Play it in your browser.';

const route = useRoute();
const id = String(route.params.id);
const { data: siteConfig } = useSiteConfig();
const { account, ready } = useAccount();
const editorUrl = useEditorUrl();
const signInUrl = useSignInUrl();
const origin = useRequestURL().origin;
const me = computed(() => account.value.user);

// ---------------------------------------------------------------------------
// Link previews: the game's title, the start of its description and its
// thumbnail (an absolute URL on the site's public origin), for public games.

const { data: preview } = useFetch(`/api/games/${id}`, {
  key: `play-preview:${id}`,
  lazy: true,
  transform: (d: any) => {
    const g = d?.game;
    if (!g || g.status) return null;
    return {
      title: String(g.title),
      description: g.description ? String(g.description).slice(0, 200) : 'A game made with Cupid. Play it in your browser.',
      image: (g.thumbnail as string | null) || null,
      listed: Boolean(g.listed),
    };
  },
});

const game = ref<any>(null);
const config = ref<any>(null);
const missing = ref('');
const localProjectId = ref<string | null>(null);
const localChecked = ref(false); // whether this browser was checked for the game's project
const router = useRouter();

useSeoMeta({
  title: computed(() => game.value?.title || preview.value?.title || 'Play'),
  description: computed(() => preview.value?.description || DESCRIPTION),
  ogTitle: computed(() => preview.value?.title || 'Play'),
  ogDescription: computed(() => preview.value?.description || DESCRIPTION),
  ogImage: computed(() => preview.value?.image || undefined),
  // Unlisted games (not shipped yet) are for people with the link only.
  robots: computed(() => (preview.value && !preview.value.listed ? 'noindex' : undefined)),
});

function slug(title: string) {
  return (title || 'game').normalize('NFKD').replace(/[̀-ͯ]/g, '').replace(/[^\w-]+/g, '-').replace(/^-+|-+$/g, '').toLowerCase().slice(0, 60) || 'game';
}

onMounted(async () => {
  try {
    const [g, , cfg] = await Promise.all([api(`/api/games/${id}`), ready(), siteConfig.value ?? api('/api/config')]);
    config.value = cfg;
    game.value = g.game;
  } catch (e: any) {
    missing.value = e.status === 404 ? e.message : `This page couldn't load: ${e.message}`;
    return;
  }
  loadTimeline();
  if (game.value?.yours) {
    localProjectId.value = await localProjectIdForGame(game.value.id);
    localChecked.value = true;
  }
});

// ---------------------------------------------------------------------------
// The player

const stage = ref<HTMLElement | null>(null);
const frame = ref<HTMLIFrameElement | null>(null);
const playing = ref<{ src: string; sandbox: string } | null>(null);

async function startGame() {
  const g = game.value;
  if (!g || playing.value) return;
  const playerOrigin = config.value?.playerOrigin || '';
  playing.value = {
    src: `${playerOrigin}/player/player.html?${new URLSearchParams({ game: `/api/games/${g.id}/${slug(g.title)}.love`, ...SAVES_QUERY })}`,
    sandbox: `allow-scripts allow-pointer-lock allow-downloads${playerOrigin ? ' allow-same-origin' : ''}`,
  };
  await nextTick();
  if (frame.value) {
    keepSaves(frame.value, `game:${g.id}`);
    frame.value.focus();
  }
  send(`/api/games/${g.id}/play`).catch(() => {});
}

function fullscreen() {
  if (!playing.value) startGame();
  stage.value?.requestFullscreen?.().catch(() => {});
}

const remixUrl = computed(() => `${editorUrl.value}#remix=${game.value?.id}&site=${encodeURIComponent(origin)}`);
// Your project in this browser, or (when this browser doesn't have it) the game as it is on the site, linked to it.
const openInEditorUrl = computed(() => {
  if (localProjectId.value) return `${editorUrl.value}#project=${encodeURIComponent(localProjectId.value)}`;
  if (game.value?.yours && localChecked.value) return `${editorUrl.value}#edit=${encodeURIComponent(game.value.id)}`;
  return '';
});

// ---------------------------------------------------------------------------
// Likes: one per person, never on your own game. Likes don't earn coins.

const likeButton = ref<HTMLButtonElement | null>(null);
let liking = false;

function showLike(liked: boolean, n: number) {
  game.value.liked = liked;
  game.value.likes = Math.max(0, n);
}

async function toggleLike() {
  if (!me.value) {
    await navigateTo(signInUrl.value);
    return;
  }
  if (liking) return;
  liking = true;
  const was: [boolean, number] = [Boolean(game.value.liked), game.value.likes];
  const want = !was[0];
  showLike(want, was[1] + (want ? 1 : -1));
  likeButton.value?.classList.remove('pop');
  if (want) replay(likeButton.value, 'pop');
  try {
    const r = await send(`/api/games/${game.value.id}/like`, { liked: want });
    showLike(r.liked, r.likes);
  } catch (e: any) {
    showLike(...was);
    toast(e.message, 'bad');
  } finally {
    liking = false;
  }
}

// ---------------------------------------------------------------------------
// The side (the owner): shipping and the game's settings. After saving the
// settings, the game is asked for again and the side starts over.

const sideKey = ref(0);

function onSettingsSaved(g: any) {
  game.value.title = g.title;
  game.value.description = g.description;
  game.value.hackatimeProjects = g.hackatimeProjects;
  game.value.githubUrl = g.githubUrl;
  setTimeout(refreshOwner, 1200);
}

function onDeleted() {
  router.replace('/');
}

async function refreshOwner() {
  try {
    game.value = (await api(`/api/games/${id}`)).game;
    sideKey.value++;
  } catch { /* keep what's shown */ }
}

// ---------------------------------------------------------------------------
// Devlogs and ships: the timeline, newest first. Ships are for the owner;
// visitors see the devlogs and a Shipped chip in the header.

const timeline = reactive<{ loaded: boolean; error: string; devlogs: any[]; ships: any[] }>({ loaded: false, error: '', devlogs: [], ships: [] });
const entries = computed(() => [
  ...timeline.devlogs.map((d) => ({ key: `devlog-${d.id}`, t: d.createdAt, devlog: d, ship: null as any })),
  ...(game.value?.yours ? timeline.ships : []).map((s) => ({ key: `ship-${s.id}`, t: s.reviewedAt || s.createdAt, devlog: null as any, ship: s })),
].sort((a, b) => b.t - a.t));

async function loadTimeline() {
  try {
    const [{ devlogs }, { ships }] = await Promise.all([api(`/api/games/${id}/devlogs`), api(`/api/games/${id}/ships`)]);
    Object.assign(timeline, { devlogs, ships, error: '', loaded: true });
  } catch (e: any) {
    timeline.error = e.message;
  }
}

function shipText(s: any) {
  if (s.status === 'approved') return `Shipped and approved for ${hoursText(s.approvedHours)}.${s.coins != null && game.value?.yours ? ` You got ${s.coins} coins.` : ''}`;
  if (s.status === 'pending') return `Shipped with ${hoursText(s.hours)}, waiting for review.`;
  return 'Shipped, and it needs changes.';
}

const deleting = ref<any>(null);
const deleteOpen = ref(false);

function askDeleteDevlog(d: any) {
  deleting.value = d;
  deleteOpen.value = true;
}

async function deleteDevlog() {
  const d = deleting.value;
  if (!d) return;
  try {
    await send(`/api/devlogs/${d.id}`, undefined, 'DELETE');
    timeline.devlogs = timeline.devlogs.filter((x) => x.id !== d.id);
  } catch (e: any) {
    toast(e.message, 'bad');
  }
}

// ---------------------------------------------------------------------------
// Change cover (the owner): any picture, or a screenshot of the game as it
// runs here. A ship has its own screenshot for the YSWS database (PlayShipBox).

const cover = reactive<{ open: boolean; shot: { blob: Blob; url: string } | null; saving: boolean }>({ open: false, shot: null, saving: false });

/** A screenshot of the game as it runs here, or null when it isn't running. */
function screenshotOfGame(): Promise<Blob | null> {
  const win = playing.value ? frame.value?.contentWindow : null;
  if (!win) return Promise.resolve(null);
  const shotId = Math.random().toString(36).slice(2);
  return new Promise((resolve) => {
    const done = (png: Blob | null) => {
      window.removeEventListener('message', onMessage);
      clearTimeout(timer);
      resolve(png);
    };
    const onMessage = (e: MessageEvent) => {
      if (e.source === win && e.data?.source === 'love-player' && e.data.type === 'screenshot' && e.data.id === shotId) done(e.data.png || null);
    };
    window.addEventListener('message', onMessage);
    const timer = setTimeout(() => done(null), 2000);
    win.postMessage({ type: 'screenshot', id: shotId, maxWidth: 640 }, '*');
  });
}

/** A dialog wants a screenshot but the game isn't running: start it, and say what to do. */
async function playForScreenshot(again: string) {
  cover.open = false;
  if (!playing.value) await startGame();
  toast(`Play to the moment you want, then click ${again} again.`);
}

async function askCover() {
  if (cover.shot) URL.revokeObjectURL(cover.shot.url);
  const png = await screenshotOfGame();
  cover.shot = png ? { blob: png, url: URL.createObjectURL(png) } : null;
  cover.open = true;
}

async function saveCover() {
  if (!cover.shot || cover.saving) return;
  cover.saving = true;
  try {
    const r = await api(`/api/games/${id}/thumbnail`, { method: 'PUT', headers: { 'Content-Type': 'image/png' }, body: cover.shot.blob });
    game.value.thumbnail = r.game.thumbnail;
    cover.open = false;
    toast('Changed the cover.', 'good');
  } catch (e: any) {
    toast(e.message, 'bad');
  } finally {
    cover.saving = false;
  }
}

// ---------------------------------------------------------------------------
// Reporting the game

const reportOpen = ref(false);
</script>

<template>
  <div id="play-page" class="wrap page">
    <div v-if="missing" class="notfound">
      <h1>404</h1>
      <p class="lead mt-16">{{ missing }}</p>
      <div class="row mt-24"><NuxtLink class="c-btn primary" to="/games">All games</NuxtLink></div>
    </div>
    <template v-else>
      <div class="band">
        <div id="game-head" class="game-head">
          <div v-if="!game" class="card skeleton narrow"><div class="line wide" /><div class="line" /></div>
          <template v-else>
            <div v-if="game.status === 'hidden' || game.approvedHours > 0 || !game.listed" class="row mb-8"><span v-if="game.status === 'hidden'" class="c-chip bad">Hidden</span><span v-if="game.approvedHours > 0" class="c-chip green">Shipped</span><span v-else-if="!game.listed" class="c-chip" :title="game.yours ? 'Only people with the link can see this game. Shipping lists it in the gallery and on your profile.' : 'Only people with the link can see this game.'">Unlisted</span></div>
            <h1>{{ game.title }}</h1>
            <p class="by"><Avatar v-if="game.owner" :user="game.owner" />by <NuxtLink v-if="game.owner" :to="`/u/${game.owner.username}`">{{ game.owner.displayName }}</NuxtLink><template v-else>someone</template><template v-if="game.plays > 0"> · {{ plays(game.plays) }}</template> · updated {{ timeAgo(game.updatedAt) }}</p>
          </template>
        </div>
      </div>

      <div :class="['play-layout', 'mt-16', { solo: game && !game.yours }]">
        <div>
          <div id="stage" ref="stage" class="stage">
            <iframe v-if="playing" ref="frame" :src="playing.src" :title="game.title" allow="fullscreen; autoplay; gamepad; clipboard-write" allowfullscreen :sandbox="playing.sandbox" />
            <button v-else-if="game" type="button" class="cover" :aria-label="`Play ${game.title}`" @click="startGame">
              <img v-if="game.thumbnail" :src="game.thumbnail" alt="">
              <span class="play-big"><svg viewBox="0 0 24 24" aria-hidden="true"><polygon points="6 3 21 12 6 21" /></svg></span>
            </button>
          </div>
          <div id="stage-bar" class="stage-bar">
            <template v-if="game">
              <div class="row">
                <span v-if="game.yours" class="like-count"><Icon name="heart" :size="14" /> {{ likes(game.likes) }}</span>
                <button v-else ref="likeButton" type="button" class="c-btn small like-btn" :aria-pressed="String(Boolean(game.liked))" @click="toggleLike"><Icon name="heart" :size="14" /><span>Like</span><span class="count">{{ formatCount(game.likes) }}</span></button>
                <a class="c-btn small" href="#comments-title"><Icon name="comment" :size="14" />Comments<span v-if="game.comments" class="count">{{ formatCount(game.comments) }}</span></a>
                <button type="button" class="c-btn small" @click="fullscreen"><Icon name="expand" :size="14" />Fullscreen</button>
                <button v-if="game.yours" type="button" class="c-btn small" @click="askCover"><Icon name="image" :size="14" />Change cover</button>
                <a v-if="openInEditorUrl" class="c-btn small" :href="openInEditorUrl"><Icon name="edit" :size="14" />Open in editor</a>
                <a class="c-btn small" :href="remixUrl"><Icon name="remix" :size="14" />Remix</a>
                <NuxtLink class="c-btn small" :to="`/play/${game.id}/source`"><Icon name="code" :size="14" />Source</NuxtLink>
              </div>
              <button v-if="!game.yours" type="button" class="c-btn small ghost" @click="reportOpen = true">Report</button>
            </template>
          </div>
          <div id="about" class="panel" :hidden="!game || (!game.description && !game.remixOf && !game.githubUrl && !game.remixes)">
            <template v-if="game">
              <p v-if="game.description" class="prose">{{ game.description }}</p>
              <p v-if="game.remixOf || game.githubUrl || game.remixes" class="row fine mt-16">
                <span v-if="game.remixOf">Remix of <NuxtLink :to="`/play/${game.remixOf.id}`">{{ game.remixOf.title }}</NuxtLink></span>
                <a v-if="game.githubUrl" :href="game.githubUrl" rel="noopener">Code repository</a>
                <span v-if="game.remixes">{{ game.remixes }} remix{{ game.remixes === 1 ? '' : 'es' }}</span>
              </p>
            </template>
          </div>
          <PlayComments v-if="game" :game="game" :me="me" :reasons="config?.reportReasons || []" @count="(d) => (game.comments = Math.max(0, (game.comments || 0) + d))" />
          <section class="box mt-16" aria-labelledby="log-title" :hidden="timeline.loaded && !timeline.error && !entries.length && !game?.yours">
            <h2 id="log-title">{{ game?.yours && timeline.ships.length ? 'Devlogs & ships' : 'Devlogs' }}</h2>
            <p v-if="game?.yours" class="fine mb-8">To create a devlog, open the <a :href="openInEditorUrl || editorUrl">editor</a> and click “Post devlog”. Uploading a devlog will also update your game.</p>
            <div id="timeline" class="timeline">
              <div v-if="timeline.error" class="notice bad">{{ timeline.error }}</div>
              <template v-else>
                <template v-for="e in entries" :key="e.key">
                  <article v-if="e.devlog" class="entry c-in">
                    <div class="entry-head">
                      <span>{{ timeAgo(e.devlog.createdAt) }}</span>
                      <span v-if="game?.yours && e.devlog.hours != null" class="c-chip blue">{{ hoursText(e.devlog.hours) }} tracked</span>
                      <button v-if="game?.yours" type="button" class="c-btn small ghost" @click="askDeleteDevlog(e.devlog)">Delete</button>
                    </div>
                    <div class="entry-body">
                      <p class="prose">{{ e.devlog.body }}</p>
                      <img v-if="e.devlog.image" :src="e.devlog.image" alt="Screenshot" loading="lazy" @click="lightbox(e.devlog.image)">
                    </div>
                  </article>
                  <article v-else :class="['entry', 'ship', e.ship.status]">
                    <div class="entry-head"><span>{{ timeAgo(e.ship.reviewedAt || e.ship.createdAt) }}</span><StatusChip :status="shipStatus(e.ship)" /></div>
                    <div class="entry-body">
                      <p><b>{{ shipText(e.ship) }}</b></p>
                      <p v-if="e.ship.feedback && game?.yours" class="prose mt-8 muted">“{{ e.ship.feedback }}” — {{ e.ship.reviewer || 'a reviewer' }}</p>
                    </div>
                  </article>
                </template>
                <p v-if="timeline.loaded && !entries.length && game?.yours" class="muted">No devlogs yet. Reviewers read them, and you need one to ship.</p>
              </template>
            </div>
          </section>
        </div>
        <aside id="side" class="side" :hidden="Boolean(game && !game.yours)">
          <template v-if="game?.yours">
            <PlayShipBox :key="`ship-${sideKey}`" :game="game" :config="config" :screenshot="screenshotOfGame" @shipped="loadTimeline" @withdrawn="loadTimeline" @need-game="playForScreenshot('Ship this version')" @cover="(url) => (game.thumbnail = url)" />
            <PlaySettings
              :key="`settings-${sideKey}`"
              :game="game"
              :me="me"
              :has-pending-ship="timeline.ships.some((s) => s.status === 'pending')"
              :has-approved-ship="timeline.ships.some((s) => s.status === 'approved')"
              @saved="onSettingsSaved"
              @deleted="onDeleted"
            />
          </template>
        </aside>
      </div>

      <PlayReportDialog v-if="game" v-model:open="reportOpen" title="Report this game" :path="`/api/games/${game.id}/report`" :reasons="config?.reportReasons || []" />
      <PlayDeleteDialog v-model:open="deleteOpen" title="Delete this devlog?" @confirm="deleteDevlog" />
      <AppDialog v-model:open="cover.open" title="Change cover" @submit="saveCover">
        <ShotPicker v-model="cover.shot" :screenshot="screenshotOfGame" name="cover" @need-game="playForScreenshot('Change cover')" />
        <p class="fine mt-8">You can change this at any time.</p>
        <template #foot>
          <button type="button" class="c-btn ghost" @click="cover.open = false">Cancel</button>
          <button type="submit" class="c-btn primary" :disabled="cover.saving || !cover.shot">Use as cover</button>
        </template>
      </AppDialog>
    </template>
  </div>
</template>
