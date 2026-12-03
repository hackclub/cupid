<script setup lang="ts">
// The landing page: what Cupid is and the coins, in the white band; below
// it, how it works (with the rate from the site's settings) beside games
// that were made with LÖVE, then questions.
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
const templateUrl = computed(() => `${editorUrl.value}#template=starter`);
const rate = computed(() => config.value?.ysws.coinsPerHour ?? 10);
</script>

<script lang="ts">
const DESCRIPTION = 'Balatro was made with LÖVE. Make your own game with LÖVE in your browser, ship it, and get real things for the hours that you put in. Cupid is a Hack Club program for teenagers.';
</script>

<template>
  <div class="wrap page">
    <div class="band">
      <div class="home-top">
        <section class="spotlight" aria-labelledby="hero-title">
          <p v-if="config?.sponsor" class="hero-sponsor">
            Run by <a v-if="config.sponsor.url" :href="config.sponsor.url" rel="noopener">{{ config.sponsor.name }}</a><b v-else>{{ config.sponsor.name }}</b>
            at <a href="https://hackclub.com/" rel="noopener">Hack Club</a>
          </p>
          <h1 id="hero-title">Balatro was made with LÖVE.<br> Your game can be too.</h1>
          <p class="lead">Cupid is a free Hack Club program for teenagers from 13 to 18. You make a game with LÖVE and Lua in your browser, and you ship it. For every hour of coding that a reviewer approves, you get coins to spend in the shop.</p>
          <div class="hero-actions">
            <a class="c-btn big green cta" :href="editorUrl">Start making a game</a>
            <NuxtLink v-if="account.user" class="text-link" to="/account">or go to your account</NuxtLink>
            <NuxtLink v-else class="text-link" to="/signin">or sign in with Hack Club</NuxtLink>
          </div>
        </section>
        <section class="box goldhead" aria-labelledby="coins-title">
          <h2 id="coins-title">Coins</h2>
          <p>You get <b>{{ rate }}</b>&nbsp;coins for every hour of coding that a reviewer approves.</p>
          <div class="side-cta mt-16"><NuxtLink class="c-btn yellow" to="/shop">Visit the shop</NuxtLink></div>
        </section>
      </div>
    </div>
    <div class="home-row">
      <section class="box open" aria-labelledby="how">
        <h2 id="how">How it works</h2>
        <ol class="how-list">
          <li><b>Make a game</b>New to this? <NuxtLink to="/guides/first-game">Make your first game</NuxtLink> walks you through <a :href="templateUrl">Coin Chase</a> from a blank project. Draw sprites, make sounds and music, and write the game in Lua with LÖVE.</li>
          <li><b>Ship it</b>Put your code on GitHub and press Ship. A reviewer plays your game and checks your hours.</li>
          <li><b>Get coins</b>Each hour of coding that a reviewer approves earns {{ rate }}&nbsp;coins. You spend them in the shop.</li>
        </ol>
      </section>
      <section class="box open" aria-labelledby="love-title">
        <h2 id="love-title">Made with LÖVE</h2>
        <dl class="made-with">
          <dt>Balatro</dt><dd>A poker roguelike that one person made in Lua. It came out in 2024.</dd>
          <dt>Moonring</dt><dd>A retro RPG by Dene Carter, who co-created Fable.</dd>
        </dl>
        <p class="fine mt-8">LÖVE is free and open source. Cupid's editor runs LÖVE&nbsp;12 in your browser.</p>
      </section>
    </div>
    <div class="hatch-rule" aria-hidden="true" />
    <section id="faq" class="box open" aria-labelledby="faq-title">
      <h2 id="faq-title">Frequently Asked Questions</h2>
      <div class="faq">
      <details><summary>Who can join?</summary><div class="answer"><p>Teenagers from 13 to 18, anywhere in the world. You verify your age once through Hack Club, and the same check works for every Hack Club program. You don't need to know how to code yet.</p></div></details>
      <details><summary>Which time counts?</summary><div class="answer"><p>Only the time that you spend coding. Hackatime records it while you write code in the editor. Time in the sprite, sound and music editors doesn't count, and neither does idle time. AI coding tools count for at most a third of the time that they track.</p></div></details>
      <details><summary>Where does my code go?</summary><div class="answer"><p>In a public repository on GitHub. It needs a README that says what the game is and how to play it, and commits that show how the game grew, so commit as you go. Your game itself runs here, in the browser.</p></div></details>
      <details><summary>What can't I ship?</summary><div class="answer"><p>Schoolwork, work that Hack Club paid you for, block-based games such as Scratch projects, and work that you already shipped to another program. For a project from a hackathon that Hack Club didn't run, only the time after the hackathon counts.</p></div></details>
      <details><summary>What is in the shop?</summary><div class="answer"><p>Prizes that you buy with coins, like hardware, art supplies and stickers. Only approved hours earn coins. Likes and plays don't. Have a look in the <NuxtLink to="/shop">shop</NuxtLink>.</p></div></details>
      <details><summary>How long does Cupid run?</summary><div class="answer"><p>Two months. You can ship the same game more than once while it runs, as long as each ship adds new work.</p></div></details>
      </div>
    </section>
  </div>
</template>
