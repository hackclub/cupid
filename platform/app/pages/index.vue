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
const PRIZES = ['Balatro', 'Raspberry Pi 5', 'Flipper Zero', 'Playdate'];
const SHIP_LABEL: Record<string, [string, string]> = {
  pending: ['Waiting for review', 'yellow'],
  approved: ['Shipped', 'green'],
  rejected: ['Needs changes', 'bad'],
};

const user = computed(() => account.value.user);
const allItems = ref<any[]>([]);
const shopMe = ref<any>(null);
const shopLoaded = ref(false);

const myGames = ref<any[] | null>(null);
const myShips = ref<any[] | null>(null);
let accountSeq = 0;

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

onMounted(loadShop);

watch(user, async (u) => {
  const seq = ++accountSeq;
  if (!u) {
    myGames.value = null;
    myShips.value = null;
    if (shopLoaded.value && shopMe.value) loadShop();
    return;
  }
  if (shopLoaded.value && !shopMe.value) loadShop();
  const [gRes, sRes] = await Promise.allSettled([
    api('/api/account/games'),
    api('/api/account/ships'),
  ]);
  if (seq !== accountSeq) return;
  myGames.value = gRes.status === 'fulfilled'
    ? [...gRes.value.games].sort((a: any, b: any) => b.updatedAt - a.updatedAt)
    : [];
  myShips.value = sRes.status === 'fulfilled' ? sRes.value.ships : [];
}, { immediate: true });

const coins = computed(() => shopMe.value?.coins ?? user.value?.coins ?? 0);
const needsHackatime = computed(() => Boolean(config.value?.accounts.hackatime && user.value && !user.value.hackatime));

// Latest ship per game (/api/account/ships is newest first).
const latestShipByGame = computed(() => {
  const map = new Map<string, any>();
  for (const s of myShips.value || []) if (!map.has(s.gameId)) map.set(s.gameId, s);
  return map;
});

const gameRows = computed(() => (myGames.value || []).map((g) => {
  const ship = latestShipByGame.value.get(g.id);
  const meta: string[] = [];
  if (g.hackatime) meta.push(`${hoursText(g.hackatime.seconds / 3600)} tracked`);
  else if (user.value?.hackatime) meta.push('0 min tracked');
  if (g.approvedHours) meta.push(`${hoursText(g.approvedHours)} approved`);
  if (g.plays) meta.push(plays(g.plays));
  if (g.likes) meta.push(likes(g.likes));
  if (!meta.length && g.updatedAt) meta.push(`Updated ${timeAgo(g.updatedAt)}`);

  const chips: [string, string][] = [];
  if (ship) chips.push(SHIP_LABEL[ship.status] || [ship.status, '']);
  if (g.status !== 'public') chips.push(['Hidden', 'bad']);

  const feedback = ship?.status === 'rejected' && ship.feedback ? ship.feedback : '';
  const repoError = g.repo?.error ? 'GitHub sync failed. Retrying automatically.' : '';
  return { game: g, ship, meta: meta.join(' · '), chips, feedback, repoError };
}));

const rejectedGame = computed(() => gameRows.value.find((r) => r.ship?.status === 'rejected') || null);
const pendingCount = computed(() => (myShips.value || []).filter((s) => s.status === 'pending').length);
const totalApprovedHours = computed(() => {
  const sum = (myGames.value || []).reduce((n, g) => n + (g.approvedHours || 0), 0);
  return Math.round(sum * 10) / 10;
});
const statsLine = computed(() => {
  if (myGames.value === null) return '';
  const parts = [`${myGames.value.length} game${myGames.value.length === 1 ? '' : 's'}`];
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
  return picks.slice(0, 4);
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
            <template v-else-if="user.verification === 'unverified' && needsHackatime">Finish setup on your <NuxtLink to="/account">account page</NuxtLink> (verify with Hack Club and connect Hackatime) to ship games and order prizes.</template>
            <template v-else-if="user.verification === 'unverified'"><NuxtLink to="/account">Verify with Hack Club</NuxtLink> to ship games and order prizes.</template>
            <template v-else-if="user.verification === 'pending'">Hack Club is checking your verification.<template v-if="needsHackatime"> <NuxtLink to="/account">Connect Hackatime</NuxtLink> in the meantime so your coding hours count.</template></template>
            <template v-else-if="user.verification === 'ineligible'">Your Hack Club account isn’t eligible for YSWS prizes (ages 13 to 18). You can still build and publish games.</template>
            <template v-else-if="needsHackatime"><NuxtLink to="/account">Connect Hackatime</NuxtLink> so your coding hours count toward ships.</template>
            <template v-else-if="pendingCount">{{ pendingCount === 1 ? 'One ship is' : `${pendingCount} ships are` }} waiting for review. You can keep working in the editor while you wait.</template>
            <template v-else-if="freeClaimable">Your first ship was approved. Claim <NuxtLink to="/shop">{{ freeClaimable.name }}</NuxtLink> for free in the shop.</template>
            <template v-else-if="pinnedGoal && canOrder(pinnedGoal)">You have enough coins for <NuxtLink to="/shop">{{ pinnedGoal.name }}</NuxtLink>.</template>
            <template v-else-if="pinnedGoal && pinnedGoal.price > coins">{{ formatCount(pinnedGoal.price - coins) }} more coin{{ pinnedGoal.price - coins === 1 ? '' : 's' }} until <NuxtLink to="/shop">{{ pinnedGoal.name }}</NuxtLink>.</template>
            <template v-else-if="myGames === null">Open the editor to keep building, or browse the shop to spend your coins.</template>
            <template v-else-if="!myGames.length">Start a game in the editor, or follow <NuxtLink to="/guides/first-game">the first guide</NuxtLink> to build Coin Chase.</template>
            <template v-else-if="coins > 0 && closestPrize">{{ formatCount(closestPrize.price - coins) }} more coin{{ closestPrize.price - coins === 1 ? '' : 's' }} until <NuxtLink to="/shop">{{ closestPrize.name }}</NuxtLink>.</template>
            <template v-else>Keep building in the editor, then open a game’s page to ship it once you have {{ minHoursText }} of coding time.</template>
          </p>
          <div class="hero-actions">
            <a class="c-btn big green cta" :href="editorUrl">Open the editor</a>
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
        <h1 id="hero-title">Make LÖVE games in your browser,<br>get free stuff!</h1>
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
          <NuxtLink v-if="myGames && myGames.length" to="/account">Account &amp; ships</NuxtLink>
        </div>
        <template v-if="myGames === null">
          <p class="muted">Loading your games…</p>
        </template>
        <template v-else-if="myGames.length">
          <div class="list home-games">
            <NuxtLink v-for="r in gameRows.slice(0, 5)" :key="r.game.id" class="list-row" :to="`/play/${r.game.id}`">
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
          </div>
          <p v-if="myGames.length > 5" class="mt-8"><NuxtLink class="text-link" to="/account">All {{ myGames.length }} games</NuxtLink></p>
          <p v-else-if="myShips && !myShips.length" class="fine mt-8">Open a game to check its hours and ship it for coins.</p>
        </template>
        <div v-else class="empty home-empty">
          <h3>No published games yet</h3>
          <p class="muted">Build a game in the browser editor, then click Publish to see it here and ship it for coins.</p>
          <div class="row center mt-16">
            <a class="c-btn primary" :href="editorUrl">Open the editor</a>
            <NuxtLink class="c-btn" to="/guides/first-game">Read the first guide</NuxtLink>
          </div>
        </div>
      </section>
      <section v-else class="box open" aria-labelledby="how">
        <h2 id="how">How it works</h2>
        <ol class="how-list">
          <li><b>Build your game</b>Write Lua code in the browser editor while Hackatime tracks your coding hours. Don't know how to code? No worries! <NuxtLink to="/guides/first-game">We have guides that help you out.</NuxtLink></li>
          <li><b>Publish and ship</b>Publish and ship your game to our platform, and get awarded coins based on the time and effort you put into it!</li>
          <li><b>Spend coins</b>Spend your hard-earned coins in <NuxtLink to="/shop">our shop</NuxtLink>, where we offer everything from Steam gift cards to keyboards and 3D printers!</li>
        </ol>
      </section>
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
        <details><summary>Who can join?</summary><div class="answer"><p>Teenagers aged 13 to 18, anywhere in the world. You verify your age once through Hack Club, which carries over to every Hack Club program. Outside that age range you can still use the editor, but only verified teens can ship games and order prizes.</p></div></details>
        <details><summary>What time counts?</summary><div class="answer"><p>Only time spent writing code. The browser editor tracks your code files through Hackatime as you type, even before you sign in. Idle time and playtesting don't count, and neither does time spent drawing sprites or making audio. Time tracked as AI coding counts for at most one third.</p></div></details>
        <details><summary>Where does my code go?</summary><div class="answer"><p>In a public repository on GitHub, GitLab, Codeberg, or Bitbucket with a README explaining the game and how to play it, plus regular commits as you build.<template v-if="config?.accounts.github"> Connect GitHub on your <NuxtLink to="/account">account page</NuxtLink> if you want Cupid to create and update one for each game automatically.</template> Your playable game runs here in the browser.</p></div></details>
        <details><summary>What can't I ship?</summary><div class="answer"><p>Schoolwork, work Hack Club paid you for, block-based projects like Scratch, and games already shipped to another program. If you started a game at a hackathon Hack Club didn't run, only the coding hours after it ended count.</p></div></details>
        <details><summary>How do coins and the shop work?</summary><div class="answer"><p>Approved ships earn coins for your coding hours, with optional quality bonuses from reviewers. Likes and plays don't earn coins. Spend them in the <NuxtLink to="/shop">shop</NuxtLink> on games, gift cards, and grants to buy hardware, from a Raspberry Pi up to a 3D printer. Grants cover shipping and tax, so you can buy from a store that ships to you. Sticker packs are mailed to the address on your Hack Club account.</p></div></details>
        <details><summary>How long does Cupid run?</summary><div class="answer"><p>Two months. You can ship the same game more than once while it runs; each ship needs at least {{ minHoursText }} of new coding time since your last approved ship.</p></div></details>
      </div>
    </section>
  </div>
</template>
