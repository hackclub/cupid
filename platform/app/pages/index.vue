<script setup lang="ts">
// The landing page: what Cupid is, in the band; below it, how it works
// beside a few prizes from the shop, then questions. Signed in, the band
// greets you with your coins instead, and your games take how it works's place.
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
const prizes = ref<any[]>([]);
const user = computed(() => account.value.user);

// Signed in: your latest games, newest first, and the prize you're closest to.
const myGames = ref<any[] | null>(null);
watch(user, async (u) => {
  if (!u) { myGames.value = null; return; }
  try {
    const { games } = await api('/api/account/games');
    myGames.value = [...games].sort((a: any, b: any) => b.updatedAt - a.updatedAt);
  } catch {
    myGames.value = [];
  }
}, { immediate: true });
const gameMeta = (g: any) => [
  g.hackatime ? `${hoursText(g.hackatime.seconds / 3600)} tracked` : '',
  g.approvedHours ? `${hoursText(g.approvedHours)} approved` : '',
  g.status !== 'public' ? 'Hidden' : '',
].filter(Boolean).join(' · ');
onMounted(async () => {
  try {
    const { items } = await api('/api/shop');
    const named = (re: RegExp) => items.find((i: any) => re.test(i.name));
    const prizesOnly = items.filter((i: any) => !i.firstFree);
    const picks = PRIZES.map((n) => named(new RegExp(`^${n}`))).filter((i) => i && !i.firstFree);
    for (const i of prizesOnly) if (picks.length < 4 && !picks.includes(i)) picks.push(i);
    prizes.value = picks.slice(0, 4);
  } catch {
    prizes.value = [];
  }
});
</script>

<script lang="ts">
const DESCRIPTION = 'A free Hack Club program for ages 13–18. Build a LÖVE game in your browser and earn coins from your coding hours to spend on real prizes.';
</script>

<template>
  <div class="wrap page">
    <div class="band">
      <section v-if="user" class="spotlight" aria-labelledby="hero-title">
        <h1 id="hero-title">Welcome back, {{ user.displayName || user.username }}</h1>
        <p class="lead">You have <CoinAmount :n="user.coins" />.<template v-if="!user.verified"> <NuxtLink to="/account">Verify your account</NuxtLink> to ship games and order prizes.</template></p>
        <div class="hero-actions">
          <a class="c-btn big green cta" :href="editorUrl">Open the editor</a>
          <NuxtLink class="c-btn yellow" to="/shop">Browse the shop</NuxtLink>
          <NuxtLink class="text-link" to="/account">Your account</NuxtLink>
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
        <h2 id="mine">Your games</h2>
        <div v-if="myGames && myGames.length" class="home-games">
          <NuxtLink v-for="g in myGames.slice(0, 5)" :key="g.id" class="list-row" :to="`/play/${g.id}`">
            <span :class="['home-game-thumb', { plain: !g.thumbnail }]"><img v-if="g.thumbnail" :src="g.thumbnail" alt="" loading="lazy"></span>
            <div>
              <div class="title">{{ g.title }}</div>
              <div class="meta">{{ gameMeta(g) || 'Not published yet' }}</div>
            </div>
          </NuxtLink>
          <p v-if="myGames.length > 5" class="mt-8"><NuxtLink to="/account">All {{ myGames.length }} games</NuxtLink></p>
        </div>
        <p v-else-if="myGames">No games yet. <a :href="editorUrl">Start one in the editor</a>, or follow <NuxtLink to="/guides/first-game">the first guide</NuxtLink>.</p>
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
        <h2 id="prizes-title">Prizes</h2>
        <ul v-if="prizes.length" class="home-prizes">
          <li v-for="p in prizes" :key="p.id">
            <NuxtLink to="/shop">
              <span :class="['pic', p.image ? 'showcase' : 'plain', p.color]"><img v-if="p.image" :src="p.image" alt="" loading="lazy"></span>
              <span class="home-prize-name">{{ p.name }}</span>
              <span class="home-prize-price"><CoinAmount :n="p.price" /><small class="price-hours">{{ hoursRange(p.price, config?.ysws.coinsPerHour ?? 10, config?.ysws.maxMultiplier ?? 1.5) }}</small></span>
            </NuxtLink>
          </li>
        </ul>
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
        <details><summary>How do coins and the shop work?</summary><div class="answer"><p>Approved ships earn coins for your coding hours, with optional quality bonuses from reviewers. Likes and plays don't earn coins. Spend them in the <NuxtLink to="/shop">shop</NuxtLink> on digital prizes like Steam games and grants, or physical hardware from Raspberry Pis up to a 3D printer. Physical orders ship to the address on your Hack Club account.</p></div></details>
        <details><summary>How long does Cupid run?</summary><div class="answer"><p>Two months. You can ship the same game more than once while it runs; each ship needs at least {{ minHoursText }} of new coding time since your last approved ship.</p></div></details>
      </div>
    </section>
  </div>
</template>
