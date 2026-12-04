<script setup lang="ts">
// The landing page: what Cupid is, in the white band; below it, how it
// works beside a few prizes from the shop, then questions.
useHead({
  title: 'Cupid · Make a game, get real things for it',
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

// A few prizes across the price range: the free sticker pack, then these
// (or the next items in the shop if they're gone).
const PRIZES = ['Balatro', 'Raspberry Pi 5', 'Playdate'];
const prizes = ref<any[]>([]);
onMounted(async () => {
  try {
    const { items } = await api('/api/shop');
    const named = (re: RegExp) => items.find((i: any) => re.test(i.name));
    const picks = [items.find((i: any) => i.firstFree), ...PRIZES.map((n) => named(new RegExp(`^${n}`)))].filter(Boolean);
    for (const i of items) if (picks.length < 4 && !picks.includes(i)) picks.push(i);
    prizes.value = picks.slice(0, 4);
  } catch {
    prizes.value = [];
  }
});
</script>

<script lang="ts">
const DESCRIPTION = 'Make a LÖVE game in your browser, ship it, and earn real prizes for your coding hours. A free Hack Club program for teenagers (13–18).';
</script>

<template>
  <div class="wrap page">
    <div class="band">
      <section class="spotlight" aria-labelledby="hero-title">
        <h1 id="hero-title">Balatro was made with LÖVE.<br> Your game can be too.</h1>
        <p class="lead">A free Hack Club program for teenagers (13–18). Make a LÖVE game in Lua in your browser, ship it, and earn coins for your coding hours to spend on real prizes.</p>
        <div class="hero-actions">
          <a class="c-btn big green cta" :href="editorUrl">Start making a game</a>
          <NuxtLink class="c-btn yellow" to="/shop">Visit the shop</NuxtLink>
          <NuxtLink v-if="account.user" class="text-link" to="/account">or go to your account</NuxtLink>
          <NuxtLink v-else class="text-link" to="/signin">or sign in with Hack Club</NuxtLink>
        </div>
      </section>
    </div>
    <div class="home-row">
      <section class="box open" aria-labelledby="how">
        <h2 id="how">How it works</h2>
        <ol class="how-list">
          <li><b>Make a game</b>Build a LÖVE game in Lua in the browser editor while Hackatime tracks your coding hours. New to coding? Follow <NuxtLink to="/guides/first-game">Make your first game</NuxtLink>.</li>
          <li><b>Ship it</b>Link a public code repository, publish with at least {{ minHours }}&nbsp;h of coding time, and press Ship. A reviewer plays your game and checks your hours.</li>
          <li><b>Spend coins</b>Each approved ship earns coins for the <NuxtLink to="/shop">shop</NuxtLink>. Your first approved ship also unlocks a free Hack Club sticker pack.</li>
        </ol>
      </section>
      <section class="box goldhead" aria-labelledby="prizes-title">
        <h2 id="prizes-title">Prizes</h2>
        <ul v-if="prizes.length" class="home-prizes">
          <li v-for="p in prizes" :key="p.id">
            <NuxtLink to="/shop">
              <span :class="['pic', p.image ? 'showcase' : 'plain', p.color]"><img v-if="p.image" :src="p.image" alt="" loading="lazy"></span>
              <span class="home-prize-name">{{ p.name }}</span>
              <span class="home-prize-price"><b v-if="p.firstFree" class="free-first">Free for first ship</b><CoinAmount v-else :n="p.price" /></span>
            </NuxtLink>
          </li>
        </ul>
        <div class="side-cta mt-8"><NuxtLink class="c-btn" to="/shop">See all prizes</NuxtLink></div>
      </section>
    </div>
    <div class="hatch-rule" aria-hidden="true" />
    <section id="faq" class="box open" aria-labelledby="faq-title">
      <h2 id="faq-title">Frequently Asked Questions</h2>
      <div class="faq">
      <details><summary>Who can join?</summary><div class="answer"><p>Teenagers from 13 to 18, anywhere in the world. You verify your age once through Hack Club, and the same check works for every Hack Club program. You don't need to know how to code yet.</p></div></details>
      <details><summary>Which time counts?</summary><div class="answer"><p>Only the time that you spend coding. Hackatime records it while you write code in the editor. Time in the sprite, sound and music editors doesn't count, and neither does idle time. AI coding tools count for at most a third of the time that they track.</p></div></details>
      <details><summary>Where does my code go?</summary><div class="answer"><p>In a public repository on GitHub, GitLab, Codeberg or Bitbucket with a README explaining the game and how to play it, plus regular commits as you build. Your playable game runs here in the browser.</p></div></details>
      <details><summary>What can't I ship?</summary><div class="answer"><p>Schoolwork, work that Hack Club paid you for, block-based games such as Scratch projects, and work that you already shipped to another program. For a project from a hackathon that Hack Club didn't run, only the time after the hackathon counts.</p></div></details>
      <details><summary>What is in the shop?</summary><div class="answer"><p>Real prizes you buy with coins: Hack Club stickers (your first pack is free after your first approved ship), Steam games and gift cards, Raspberry Pis, controllers, keyboards, a Playdate, an iPad and a Framework Laptop. Approved ships earn coins for your coding hours, with bonuses for quality; likes and plays don't. See the full <NuxtLink to="/shop">shop</NuxtLink>.</p></div></details>
      <details><summary>How long does Cupid run?</summary><div class="answer"><p>Two months. You can ship the same game more than once while it runs, as long as each ship adds new work.</p></div></details>
      </div>
    </section>
  </div>
</template>
