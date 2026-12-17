<script setup lang="ts">
// The landing page: what Cupid is, in the band; below it, how it works
// beside a few prizes from the shop, then questions. Signed in, the band
// shows your balance and next step, your games replace how it works, and
// the prizes box tracks your pinned goals or closest prizes.
useHead({
  title: 'Cupid · Make a LÖVE game, earn prizes',
  titleTemplate: null,
  meta: [
    { name: 'description', content: DESCRIPTION },
    { property: 'og:title', content: 'Cupid' },
    { property: 'og:description', content: DESCRIPTION },
  ],
});

const { data: config } = useSiteConfig();
const { account } = useAccount();
const editorUrl = useEditorUrl();
const minHours = computed(() => config.value?.ysws.shipMinHours ?? 1);
const minHoursText = computed(() => `${minHours.value}\u00A0${minHours.value === 1 ? 'hour' : 'hours'}`);

// A few prizes across the price range: these, or the next items in the
// shop if they're gone. The sticker pack isn't one of them.
const PRIZES = ['Balatro', 'Raspberry Pi 5', 'Flipper Zero', 'Bambu Lab A1 mini'];
const SHIP_LABEL: Record<string, [string, string]> = {
  pending: ['Waiting for review', 'yellow'],
  approved: ['Shipped', 'green'],
  rejected: ['Needs changes', 'bad'],
  final: ['Rejected', 'bad'],
};

const user = computed(() => account.value.user);
const allItems = ref<any[]>([]);
const shopMe = ref<any>(null);
const shopLoaded = ref(false);

import type { BrowserProjectEntry } from '~/utils/browserProjects';

const myGames = ref<any[] | null>(null);
const myShips = ref<any[] | null>(null);
const localProjects = ref<BrowserProjectEntry[]>([]);
const localLoading = ref(false);
const showAllGames = ref(false);
const manage = ref<any>(null);
let accountSeq = 0;
let localSeq = 0;

const projectHref = (id: string) => `${editorUrl.value}#project=${encodeURIComponent(id)}`;

async function loadLocalProjects(u: any, games: any[] | null) {
  if (!import.meta.client) return;
  const seq = ++localSeq;
  localLoading.value = true;
  try {
    const entries = await fetchUnpublishedProjects(u, games, { onlyWithTime: true });
    if (seq === localSeq) localProjects.value = entries;
  } finally {
    if (seq === localSeq) localLoading.value = false;
  }
}

function onRenamedLocal(id: string, name: string) {
  localProjects.value = localProjects.value.map((e) => (e.project.id === id ? { ...e, project: { ...e.project, name } } : e));
}

function onDeletedLocal(id: string) {
  localProjects.value = localProjects.value.filter((e) => e.project.id !== id);
}

function onDeletedGame(id: string) {
  myGames.value = (myGames.value || []).filter((g) => g.id !== id);
  myShips.value = (myShips.value || []).filter((s) => s.gameId !== id);
  if (user.value) loadLocalProjects(user.value, myGames.value);
}

async function loadShop() {
  try {
    const data = await api('/api/shop');
    allItems.value = data.items || [];
    shopMe.value = data.me || null;
  } catch {
    allItems.value = [];
    shopMe.value = null;
  } finally {
    shopLoaded.value = true;
  }
}

const route = useRoute();
const router = useRouter();
onMounted(() => {
  loadShop();
  const connected = Array.isArray(route.query.connected) ? route.query.connected[0] : route.query.connected;
  const err = Array.isArray(route.query.error) ? route.query.error[0] : route.query.error;
  if (connected === 'github') {
    toast('GitHub is connected. Cupid will create repositories for your games automatically.', 'good');
    router.replace({ query: {} });
  } else if (err) {
    toast(String(err), 'bad');
    router.replace({ query: {} });
  }
});

watch([() => account.value.loaded, user], async ([loaded, u]) => {
  // The account can be known while the server renders the page, but these
  // lists are the browser's to ask for (the server's ask has no cookie).
  if (!loaded || !import.meta.client) return;
  const seq = ++accountSeq;
  showAllGames.value = false;
  if (!u) {
    myGames.value = null;
    myShips.value = null;
    if (shopLoaded.value && shopMe.value) loadShop();
    loadLocalProjects(null, []);
    return;
  }
  if (shopLoaded.value && !shopMe.value) loadShop();
  if (import.meta.client) localLoading.value = true;
  const [gRes, sRes] = await Promise.allSettled([
    api('/api/account/games'),
    api('/api/account/ships'),
  ]);
  if (seq !== accountSeq) return;
  myGames.value = gRes.status === 'fulfilled'
    ? [...gRes.value.games].sort((a: any, b: any) => b.updatedAt - a.updatedAt)
    : [];
  myShips.value = sRes.status === 'fulfilled' ? sRes.value.ships : [];
  loadLocalProjects(u, myGames.value);
}, { immediate: true });

const coins = computed(() => shopMe.value?.coins ?? user.value?.coins ?? 0);
const needsHackatime = computed(() => Boolean(config.value?.accounts.hackatime && user.value && !user.value.hackatime));
const needsGithub = computed(() => Boolean(config.value?.accounts.github && user.value && !user.value.github));
const setupMissing = computed(() => {
  const parts: string[] = [];
  if (user.value?.verification === 'unverified') parts.push('verify with Hack Club');
  if (needsHackatime.value) parts.push('connect Hackatime');
  if (needsGithub.value) parts.push('connect GitHub');
  return parts;
});
const joinList = (items: string[]) => (items.length <= 1 ? items[0] || '' : items.length === 2 ? `${items[0]} and ${items[1]}` : `${items.slice(0, -1).join(', ')}, and ${items.at(-1)}`);

// Latest ship per game (/api/account/ships is newest first), plus games with any approved ship.
const latestShipByGame = computed(() => {
  const map = new Map<string, any>();
  for (const s of myShips.value || []) if (!map.has(s.gameId)) map.set(s.gameId, s);
  return map;
});
const approvedGameIds = computed(() => new Set((myShips.value || []).filter((s) => s.status === 'approved').map((s) => s.gameId)));

const publishedRows = computed(() => (myGames.value || []).map((g) => {
  const ship = latestShipByGame.value.get(g.id);
  const meta: string[] = [];
  if (g.hackatime) meta.push(`${hoursText(g.hackatime.seconds / 3600)} tracked`);
  else if (user.value?.hackatime) meta.push('0 min tracked');
  if (g.approvedHours) meta.push(`${hoursText(g.approvedHours)} approved`);
  if (g.plays) meta.push(plays(g.plays));
  if (g.likes) meta.push(likes(g.likes));
  if (!meta.length && g.updatedAt) meta.push(`Updated ${timeAgo(g.updatedAt)}`);

  const chips: [string, string][] = [];
  if (ship) chips.push(SHIP_LABEL[shipStatus(ship)] || [ship.status, '']);
  if (g.status !== 'public') chips.push(['Hidden', 'bad']);
  else if (!g.listed && !ship) chips.push(['Unlisted', '']);

  const feedback = ship?.status === 'rejected' && ship.feedback ? ship.feedback : '';
  const repoError = g.repo?.error ? 'GitHub sync failed. Retrying automatically.' : '';
  const canDelete = !(g.approvedHours > 0) && !approvedGameIds.value.has(g.id);
  return {
    kind: 'published' as const,
    key: `game:${g.id}`,
    updatedAt: g.updatedAt || g.createdAt || 0,
    game: g,
    ship,
    canDelete,
    meta: meta.join(' · '),
    chips,
    feedback,
    repoError,
  };
}));

const localRows = computed(() => localProjects.value.map((entry) => {
  const { project, seconds } = entry;
  const meta = [`${trackedText(seconds)} tracked`];
  if (project.updated) meta.push(`Updated ${timeAgo(project.updated)}`);
  return {
    kind: 'local' as const,
    key: `local:${project.id}`,
    updatedAt: project.updated || project.created || 0,
    entry,
    project,
    href: projectHref(project.id),
    meta: meta.join(' · '),
    chips: [['No devlogs yet', '']] as [string, string][],
  };
}));

const gameRows = computed(() => [...publishedRows.value, ...localRows.value].sort((a, b) => b.updatedAt - a.updatedAt));
const visibleGameRows = computed(() => (showAllGames.value ? gameRows.value : gameRows.value.slice(0, 5)));
const gamesLoading = computed(() => myGames.value === null || (!myGames.value.length && localLoading.value));
const hasAnyGames = computed(() => gameRows.value.length > 0);

const rejectedGame = computed(() => publishedRows.value.find((r) => r.ship?.status === 'rejected' && !r.ship.final) || null);
const pendingCount = computed(() => (myShips.value || []).filter((s) => s.status === 'pending').length);
const totalApprovedHours = computed(() => {
  const sum = (myGames.value || []).reduce((n, g) => n + (g.approvedHours || 0), 0);
  return Math.round(sum * 10) / 10;
});
const statsLine = computed(() => {
  if (myGames.value === null) return '';
  const parts: string[] = [];
  if (myGames.value.length || !localProjects.value.length) {
    parts.push(`${myGames.value.length} game${myGames.value.length === 1 ? '' : 's'}`);
  }
  if (localProjects.value.length) {
    parts.push(`${localProjects.value.length} unpublished`);
  }
  if (totalApprovedHours.value) parts.push(`${hoursText(totalApprovedHours.value)} approved`);
  if (pendingCount.value) parts.push(`${pendingCount.value} in review`);
  return parts.join(' · ');
});

// Shop helpers for the sidebar and spotlight.
const inStock = (item: any) => item.stock === null || item.stock > 0;
const atLimit = (item: any) => item.maxPerUser !== null && (shopMe.value?.ordered?.[item.id] || 0) >= item.maxPerUser;
const isFirstFree = (item: any) => Boolean(item.firstFree && !(shopMe.value?.ordered?.[item.id] || 0));
const isFreeNow = (item: any) => Boolean(shopMe.value?.free?.includes(item.id));
const needsShipFor = (item: any) => Boolean((item.needsShip || isFirstFree(item)) && shopMe.value && !shopMe.value.shipped);
const canOrder = (item: any) => inStock(item) && !atLimit(item) && !needsShipFor(item) && (isFreeNow(item) || coins.value >= item.price);

const showcasePrizes = computed(() => {
  const items = allItems.value;
  const named = (re: RegExp) => items.find((i: any) => re.test(i.name));
  const prizesOnly = items.filter((i: any) => !i.firstFree);
  const picks = PRIZES.map((n) => named(new RegExp(`^${n}`))).filter((i) => i && !i.firstFree);
  for (const i of prizesOnly) if (picks.length < 4 && !picks.includes(i)) picks.push(i);
  return picks.slice(0, 4).sort((a: any, b: any) => a.price - b.price);
});

const pinnedPrizes = computed(() => {
  const ids: number[] = shopMe.value?.pins || [];
  return ids.map((id) => allItems.value.find((i) => i.id === id)).filter(Boolean);
});

const freeClaimable = computed(() => allItems.value.find((i) => isFreeNow(i) && inStock(i)) || null);

const closestPrize = computed(() => {
  const eligible = allItems.value.filter((i) => i.price > coins.value && !isFirstFree(i) && inStock(i) && !atLimit(i) && !needsShipFor(i));
  return eligible.sort((a, b) => a.price - b.price)[0] || null;
});

const pinnedGoal = computed(() => pinnedPrizes.value.find((i) => inStock(i) && !atLimit(i)) || null);

const hasPins = computed(() => Boolean(user.value && pinnedPrizes.value.length));

const prizes = computed(() => {
  if (!user.value) return showcasePrizes.value;
  if (pinnedPrizes.value.length) return pinnedPrizes.value.slice(0, 4);
  const picks: any[] = [];
  const add = (item: any) => { if (item && picks.length < 4 && !picks.includes(item)) picks.push(item); };
  if (freeClaimable.value) add(freeClaimable.value);
  if (coins.value > 0 && closestPrize.value) add(closestPrize.value);
  for (const item of showcasePrizes.value) add(item);
  return picks;
});

function prizeProgress(item: any) {
  if (!user.value || isFreeNow(item)) return null;
  if (!inStock(item)) return { kind: 'muted', text: 'Sold out', ratio: null };
  if (isFirstFree(item) || !item.price) return null;
  if (atLimit(item)) return { kind: 'muted', text: 'Limit reached', ratio: null };
  if (needsShipFor(item)) return { kind: 'muted', text: 'After first approved ship', ratio: null };
  if (coins.value >= item.price) return { kind: 'ready', text: 'Enough coins', ratio: 1 };
  if (coins.value > 0 || hasPins.value) {
    return {
      kind: 'muted',
      text: `${formatCount(item.price - coins.value)} more`,
      ratio: Math.min(1, coins.value / item.price),
    };
  }
  return null;
}

const prizeRows = computed(() => prizes.value.map((item) => ({ item, progress: prizeProgress(item) })));

const hoursFor = (price: number) => hoursRange(price, config.value?.ysws.coinsPerHour ?? 10, config.value?.ysws.maxMultiplier ?? 1.5);
</script>

<script lang="ts">
const DESCRIPTION = 'A free Hack Club program for ages 13–18. Build a LÖVE game in your browser and earn coins from your coding hours to spend on real prizes.';
</script>

<template>
  <div class="wrap page">
    <div class="band">
      <section v-if="user" class="spotlight spotlight-home" aria-labelledby="hero-title">
        <div class="spotlight-main">
          <h1 id="hero-title">Welcome back, {{ user.displayName || user.username }}</h1>
          <p class="lead">
            <template v-if="user.hackatimeBanned">Hackatime has banned your account, so shipping and shop orders are disabled. <NuxtLink to="/account">See your account</NuxtLink>.</template>
            <template v-else-if="rejectedGame">A reviewer asked for changes on <NuxtLink :to="`/play/${rejectedGame.game.id}`">{{ rejectedGame.game.title }}</NuxtLink>.</template>
            <template v-else-if="user.verification === 'unverified' && (needsHackatime || needsGithub)">Finish setup on your <NuxtLink to="/account">account page</NuxtLink> ({{ joinList(setupMissing) }}) to post devlogs, ship games, and order prizes.</template>
            <template v-else-if="user.verification === 'unverified'"><NuxtLink to="/account">Verify with Hack Club</NuxtLink> to ship games and order prizes.</template>
            <template v-else-if="user.verification === 'pending'">Hack Club is checking your verification.<template v-if="needsHackatime && needsGithub"> <NuxtLink to="/account">Connect Hackatime and GitHub</NuxtLink> in the meantime so your coding hours count and repositories are created automatically.</template><template v-else-if="needsHackatime"> <NuxtLink to="/account">Connect Hackatime</NuxtLink> in the meantime so your coding hours count.</template><template v-else-if="needsGithub"> <a href="/auth/github?next=/">Connect GitHub</a> in the meantime to create repositories automatically.</template></template>
            <template v-else-if="user.verification === 'ineligible' && needsGithub"><a href="/auth/github?next=/">Connect GitHub</a> to create repositories automatically when you post devlogs.</template>
            <template v-else-if="user.verification === 'ineligible'">Your Hack Club account isn’t eligible for YSWS prizes (ages 13 to 18). You can still build games and post devlogs.</template>
            <template v-else-if="needsHackatime && needsGithub"><NuxtLink to="/account">Connect Hackatime and GitHub</NuxtLink> so your coding hours count and repositories are created automatically.</template>
            <template v-else-if="needsHackatime"><NuxtLink to="/account">Connect Hackatime</NuxtLink> so your coding hours count toward ships.</template>
            <template v-else-if="needsGithub"><a href="/auth/github?next=/">Connect GitHub</a> to create repositories automatically.</template>
            <template v-else-if="pendingCount">{{ pendingCount === 1 ? 'One ship is' : `${pendingCount} ships are` }} waiting for review. You can keep working in the editor while you wait.</template>
            <template v-else-if="freeClaimable">Your first ship was approved. Claim <NuxtLink to="/shop">{{ freeClaimable.name }}</NuxtLink> for free in the shop.</template>
            <template v-else-if="pinnedGoal && canOrder(pinnedGoal)">You have enough coins for <NuxtLink to="/shop">{{ pinnedGoal.name }}</NuxtLink>.</template>
            <template v-else-if="pinnedGoal && pinnedGoal.price > coins">{{ formatCount(pinnedGoal.price - coins) }} more coin{{ pinnedGoal.price - coins === 1 ? '' : 's' }} until <NuxtLink to="/shop">{{ pinnedGoal.name }}</NuxtLink>.</template>
            <template v-else-if="gamesLoading">Open the editor to keep building, or browse the shop to spend your coins.</template>
            <template v-else-if="!myGames?.length && localRows.length">Keep building, and post a devlog from the editor when you have something to show. You can ship once you have {{ minHoursText }} of coding time.</template>
            <template v-else-if="!myGames?.length">Start a game in the editor, or follow <NuxtLink to="/guides/first-game">the first guide</NuxtLink> to build Coin Chase.</template>
            <template v-else-if="coins > 0 && closestPrize">{{ formatCount(closestPrize.price - coins) }} more coin{{ closestPrize.price - coins === 1 ? '' : 's' }} until <NuxtLink to="/shop">{{ closestPrize.name }}</NuxtLink>.</template>
            <template v-else>Keep building in the editor, then open a game’s page to ship it once you have {{ minHoursText }} of coding time.</template>
          </p>
          <div class="hero-actions">
            <a class="c-btn big green cta" :href="editorUrl">Open the editor</a>
            <a v-if="needsGithub && !user.hackatimeBanned" class="c-btn primary" href="/auth/github?next=/">Connect GitHub</a>
            <NuxtLink class="c-btn yellow" to="/shop">Browse the shop</NuxtLink>
            <NuxtLink class="text-link" to="/account">Your account</NuxtLink>
          </div>
        </div>
        <div class="spotlight-stats">
          <NuxtLink to="/shop" class="spotlight-coins" title="Spend coins in the shop">
            <span class="coin" aria-hidden="true" />
            <span class="spotlight-coins-num">{{ formatCount(coins) }}</span>
            <span class="spotlight-coins-unit">coin{{ coins === 1 ? '' : 's' }}</span>
          </NuxtLink>
          <div v-if="statsLine" class="spotlight-meta">{{ statsLine }}</div>
        </div>
      </section>
      <section v-else class="spotlight" aria-labelledby="hero-title">
        <h1 id="hero-title">Make <a href="https://love2d.org/" target="_blank" rel="noopener">LÖVE</a> games in your browser,<br>get free stuff!</h1>
        <p class="lead">A free Hack Club program for ages 13 to 18. Code games in Lua to get coins, and exchange them for real prizes!</p>
        <div class="hero-actions">
          <a class="c-btn big green cta" :href="editorUrl">Open the editor</a>
          <NuxtLink class="c-btn yellow" to="/shop">Browse the shop</NuxtLink>
          <NuxtLink class="text-link" to="/signin">Sign in with Hack Club</NuxtLink>
        </div>
      </section>
    </div>
    <div class="home-row">
      <section v-if="user" class="box open" aria-labelledby="mine">
        <div class="home-head">
          <h2 id="mine">Your games</h2>
          <NuxtLink v-if="hasAnyGames" to="/account">Account &amp; ships</NuxtLink>
        </div>
        <template v-if="gamesLoading">
          <p class="muted">Loading your games…</p>
        </template>
        <template v-else-if="hasAnyGames">
          <div class="list home-games">
            <template v-for="r in visibleGameRows" :key="r.key">
              <div v-if="r.kind === 'published'" class="list-row managed">
                <NuxtLink class="list-row-main" :to="`/play/${r.game.id}`">
                  <span :class="['home-game-thumb', r.game.thumbnail ? '' : `placeholder shade-${shadeOf(r.game.id)}`]">
                    <img v-if="r.game.thumbnail" :src="r.game.thumbnail" alt="" loading="lazy">
                    <span v-else aria-hidden="true">{{ initialOf(r.game.title).toUpperCase() }}</span>
                  </span>
                  <div class="home-game-info">
                    <div class="title">{{ r.game.title }}</div>
                    <div class="meta">{{ r.meta }}</div>
                    <div v-if="r.feedback" class="meta home-feedback">Reviewer note: “{{ r.feedback }}”</div>
                    <div v-if="r.repoError" class="meta">{{ r.repoError }}</div>
                  </div>
                  <div v-if="r.chips.length" class="row home-game-chips">
                    <span v-for="([text, color], i) in r.chips" :key="i" :class="['c-chip', color]">{{ text }}</span>
                  </div>
                </NuxtLink>
                <div v-if="r.canDelete" class="list-row-actions">
                  <button type="button" class="icon-action danger" title="Delete game" :aria-label="`Delete ${r.game.title}`" @click="manage?.openDeleteGame(r.game)"><Icon name="trash" :size="14" /></button>
                </div>
              </div>
              <div v-else class="list-row managed">
                <a class="list-row-main" :href="r.href">
                  <span :class="['home-game-thumb', `placeholder shade-${shadeOf(r.project.id)}`]">
                    <span aria-hidden="true">{{ initialOf(r.project.name).toUpperCase() }}</span>
                  </span>
                  <div class="home-game-info">
                    <div class="title">{{ r.project.name }}</div>
                    <div class="meta">{{ r.meta }}</div>
                  </div>
                  <div class="row home-game-chips">
                    <span v-for="([text, color], i) in r.chips" :key="i" :class="['c-chip', color]">{{ text }}</span>
                  </div>
                </a>
                <div class="list-row-actions">
                  <button type="button" class="icon-action" title="Rename project" :aria-label="`Rename ${r.project.name}`" @click="manage?.openRenameLocal(r.entry)"><Icon name="edit" :size="14" /></button>
                  <button type="button" class="icon-action danger" title="Delete from this browser" :aria-label="`Delete ${r.project.name}`" @click="manage?.openDeleteLocal(r.entry)"><Icon name="trash" :size="14" /></button>
                </div>
              </div>
            </template>
          </div>
          <p v-if="!showAllGames && gameRows.length > 5" class="mt-8">
            <NuxtLink v-if="!localRows.length" class="text-link" to="/account">All {{ myGames?.length }} games</NuxtLink>
            <button v-else type="button" class="text-link" @click="showAllGames = true">Show all {{ gameRows.length }}</button>
          </p>
          <p v-if="localRows.length" class="fine mt-8">Projects with no devlogs yet are saved in this browser. Open one in the editor to keep building or post your first devlog.</p>
          <p v-else-if="myShips && !myShips.length" class="fine mt-8">Open a game to check its hours and ship it for coins.</p>
        </template>
        <div v-else class="empty home-empty">
          <h3>No games yet</h3>
          <p class="muted">Start a game in the browser editor, and it will show up here once it has tracked time. Post devlogs as you go, then ship your game for coins.</p>
          <div class="row center mt-16">
            <a class="c-btn primary" :href="editorUrl">Open the editor</a>
            <NuxtLink class="c-btn" to="/guides/first-game">Read the first guide</NuxtLink>
          </div>
        </div>
      </section>
      <div v-else class="home-main">
        <section v-if="localRows.length" class="box open" aria-labelledby="browser-projects">
          <div class="home-head">
            <h2 id="browser-projects">Your browser projects</h2>
            <a :href="editorUrl">Open editor</a>
          </div>
          <div class="list home-games">
            <div v-for="r in localRows.slice(0, 5)" :key="r.key" class="list-row managed">
              <a class="list-row-main" :href="r.href">
                <span :class="['home-game-thumb', `placeholder shade-${shadeOf(r.project.id)}`]">
                  <span aria-hidden="true">{{ initialOf(r.project.name).toUpperCase() }}</span>
                </span>
                <div class="home-game-info">
                  <div class="title">{{ r.project.name }}</div>
                  <div class="meta">{{ r.meta }}</div>
                </div>
                <div class="row home-game-chips">
                  <span v-for="([text, color], i) in r.chips" :key="i" :class="['c-chip', color]">{{ text }}</span>
                </div>
              </a>
              <div class="list-row-actions">
                <button type="button" class="icon-action" title="Rename project" :aria-label="`Rename ${r.project.name}`" @click="manage?.openRenameLocal(r.entry)"><Icon name="edit" :size="14" /></button>
                <button type="button" class="icon-action danger" title="Delete from this browser" :aria-label="`Delete ${r.project.name}`" @click="manage?.openDeleteLocal(r.entry)"><Icon name="trash" :size="14" /></button>
              </div>
            </div>
          </div>
          <p class="fine mt-8">Saved in this browser. <NuxtLink to="/signin">Sign in with Hack Club</NuxtLink> and post a devlog from the editor to put your game on Cupid.</p>
        </section>
        <section class="box open" aria-labelledby="how">
          <h2 id="how">How it works</h2>
          <ol class="how-list">
            <li><b>Build your game</b>Write Lua code in the browser editor while Hackatime tracks your coding hours. New to <a href="https://love2d.org/" target="_blank" rel="noopener">LÖVE</a> or Lua? <NuxtLink to="/guides/first-game">Our guide will get you started.</NuxtLink></li>
            <li><b>Devlog and ship</b>Post devlogs as you build, then ship your game to our platform, and get awarded coins based on the time and effort you put into it!</li>
            <li><b>Spend coins</b>Spend your hard-earned coins in <NuxtLink to="/shop">our shop</NuxtLink>, where we offer everything from Steam gift cards to keyboards and 3D printers!</li>
          </ol>
        </section>
      </div>
      <section class="box goldhead" aria-labelledby="prizes-title">
        <h2 id="prizes-title">{{ hasPins ? 'Pinned prizes' : 'Prizes' }}</h2>
        <ul v-if="prizeRows.length" class="home-prizes">
          <li v-for="{ item: p, progress } in prizeRows" :key="p.id">
            <NuxtLink to="/shop">
              <span :class="['pic', p.image ? 'showcase' : 'plain', p.color]">
                <img v-if="p.image" :src="p.image" alt="" loading="lazy">
                <span v-else class="glyph" aria-hidden="true">{{ initialOf(p.name).toUpperCase() }}</span>
              </span>
              <span class="home-prize-info">
                <span class="home-prize-name">{{ p.name }}</span>
                <span class="home-prize-price">
                  <b v-if="user && isFreeNow(p)" class="free-first">Free now</b>
                  <b v-else-if="isFirstFree(p)" class="free-first">Free for first ship</b>
                  <template v-else-if="p.price"><CoinAmount :n="p.price" /><small class="price-hours">{{ hoursFor(p.price) }}</small></template>
                  <b v-else>Free</b>
                </span>
                <template v-if="progress">
                  <span v-if="progress.ratio !== null && progress.ratio < 1" class="home-prize-bar" aria-hidden="true"><span :style="{ width: `${progress.ratio * 100}%` }" /></span>
                  <span :class="['home-prize-status', progress.kind]">{{ progress.text }}</span>
                </template>
              </span>
            </NuxtLink>
          </li>
        </ul>
        <p v-if="user && !hasPins && prizes.length" class="fine mt-8">Pin prizes in the shop to track them here.</p>
        <div class="side-cta mt-8"><NuxtLink class="c-btn" to="/shop">All prizes</NuxtLink></div>
      </section>
    </div>
    <div class="hatch-rule" aria-hidden="true" />
    <section id="faq" class="box open" aria-labelledby="faq-title">
      <h2 id="faq-title">FAQ</h2>
      <div class="faq">
        <details><summary>Who can join?</summary><div class="answer"><p>Teenagers aged 13 to 18, anywhere in the world. Outside that age range you can still use the editor, but only verified teens can ship games and win prizes.</p></div></details>
        <details><summary>What time counts?</summary><div class="answer"><p>Only time spent writing your code, which is tracked automatically on the editor through <a href="https://hackatime.hackclub.com" target="_blank" rel="noopener">Hackatime</a>.</p></div></details>
        <details><summary>Can I use AI?</summary><div class="answer"><p>No. The goal is that you learn something, and that is best done by hand!</p></div></details>
        <details><summary>Where does my code go?</summary><div class="answer"><p>Your code goes to a GitHub repo automatically built for you!<template v-if="config?.accounts.github"> Connect GitHub on your <NuxtLink to="/account">account page</NuxtLink> (or when you publish) so Cupid creates and updates a repository for each game automatically.</template> Your playable game runs here in the browser.</p></div></details>
        <details><summary>What can't I ship?</summary><div class="answer"><p>Schoolwork, work Hack Club paid you for, and games already shipped to another program, even if they were made in Cupid.</p></div></details>
        <details><summary>How do coins and the shop work?</summary><div class="answer"><p>Shipping projects earn coins for your coding hours, with optional quality bonuses from reviewers. Spend coins in the <NuxtLink to="/shop">shop</NuxtLink> on games, gift cards, and hardware from a Raspberry Pi up to a 3D printer.</p></div></details>      </div>
    </section>

    <ProjectManageDialogs
      ref="manage"
      @renamed-local="onRenamedLocal"
      @deleted-local="onDeletedLocal"
      @deleted-game="onDeletedGame"
    />
  </div>
</template>
