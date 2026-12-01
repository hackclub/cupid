<script setup lang="ts">
// The landing page: what Cupid is, how it works (with the rate from the
// site's settings), and for people who are signed in, a few new games.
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
const { account, ready } = useAccount();
const editorUrl = useEditorUrl();
const templateUrl = computed(() => `${editorUrl.value}#template=starter`);
const rate = computed(() => config.value?.ysws.coinsPerHour ?? 10);

// New games, for people who are signed in: the newest shipped ones (or the
// newest, while few have shipped). While the gallery is closed, a slot for
// each game it waits for.
const fresh = reactive<{ state: 'loading' | 'closed' | 'empty' | 'games' | 'none'; games: any[]; gallery: any; slots: number }>({
  state: 'loading', games: [], gallery: null, slots: 0,
});
onMounted(async () => {
  if (!(await ready()).user) return;
  try {
    let { games, gallery } = await api('/api/games?sort=shipped&limit=4');
    if (gallery && !gallery.open) {
      Object.assign(fresh, { state: 'closed', gallery, slots: Math.min(4, Math.max(1, gallery.opensAt - gallery.ships)) });
      return;
    }
    if (games.length < 4) games = (await api('/api/games?sort=new&limit=4')).games;
    Object.assign(fresh, games.length ? { state: 'games', games } : { state: 'empty' });
  } catch {
    fresh.state = 'none';
  }
});
</script>

<script lang="ts">
const DESCRIPTION = 'Make a game in your browser, ship it, and get real things for the hours that you put in. Cupid is a Hack Club program for teenagers.';
</script>

<template>
  <div class="wrap page">
    <div class="home-grid">
      <div class="home-main">
        <section class="spotlight" aria-labelledby="hero-title">
          <div>
            <p v-if="config?.sponsor" class="hero-sponsor">
              Run by <a v-if="config.sponsor.url" :href="config.sponsor.url" rel="noopener">{{ config.sponsor.name }}</a><b v-else>{{ config.sponsor.name }}</b>
              at <a href="https://hackclub.com/" rel="noopener">Hack Club</a>
            </p>
            <h1 id="hero-title">Make a game in your browser, and get real things for it.</h1>
            <p class="lead">Cupid is a Hack Club program for teenagers. You make a game with LÖVE and Lua, ship it, and get coins for the hours that you spend coding. Then you spend the coins in the shop.</p>
            <div class="hero-actions">
              <a class="c-btn big green cta" :href="editorUrl">Start making a game</a>
              <NuxtLink v-if="account.user" class="text-link" to="/account">or go to your account</NuxtLink>
              <NuxtLink v-else class="text-link" to="/signin">or sign in with Hack Club</NuxtLink>
            </div>
            <p class="hero-who">For teenagers from 13 to 18. It's free.</p>
          </div>
          <a class="screen" :href="templateUrl" aria-label="Open Heart Catcher, an example game, in the editor">
            <svg viewBox="0 0 160 120" shape-rendering="crispEdges" aria-hidden="true">
                        <rect width="160" height="120" fill="#1a0f33"/>
                        <g fill="#ffffff" opacity=".7"><rect x="12" y="10" width="1" height="1"/><rect x="40" y="22" width="1" height="1"/><rect x="74" y="8" width="1" height="1"/><rect x="104" y="30" width="1" height="1"/><rect x="146" y="40" width="1" height="1"/><rect x="22" y="48" width="1" height="1"/></g>
                        <g fill="#ffe9a8"><rect x="128" y="10" width="8" height="10"/><rect x="126" y="12" width="2" height="6"/><rect x="136" y="12" width="2" height="6"/></g>
                        <g fill="#e6c977"><rect x="129" y="13" width="2" height="2"/><rect x="133" y="16" width="2" height="2"/></g>
                        <g fill="#c97a3a"><rect x="18" y="72" width="26" height="6"/><rect x="108" y="62" width="30" height="6"/></g>
                        <g fill="#ffcc66"><rect x="18" y="72" width="26" height="2"/><rect x="108" y="62" width="30" height="2"/></g>
                        <rect y="100" width="160" height="20" fill="#7a4b25"/>
                        <rect y="100" width="160" height="4" fill="#45b92b"/>
                        <g fill="#5e3618"><rect x="10" y="108" width="2" height="2"/><rect x="38" y="113" width="2" height="2"/><rect x="70" y="109" width="2" height="2"/><rect x="98" y="114" width="2" height="2"/><rect x="132" y="110" width="2" height="2"/></g>
                        <g class="fall"><path transform="translate(52 0)" fill="#ef3a7d" d="M1 0h2v1H1zM4 0h2v1H4zM0 1h7v2H0zM1 3h5v1H1zM2 4h3v1H2zM3 5h1v1H3z"/></g>
                        <g class="fall b"><path transform="translate(92 0)" fill="#ff7fb2" d="M1 0h2v1H1zM4 0h2v1H4zM0 1h7v2H0zM1 3h5v1H1zM2 4h3v1H2zM3 5h1v1H3z"/></g>
                        <g class="fall c"><path transform="translate(124 0)" fill="#ef3a7d" d="M1 0h2v1H1zM4 0h2v1H4zM0 1h7v2H0zM1 3h5v1H1zM2 4h3v1H2zM3 5h1v1H3z"/></g>
                        <g class="walk">
                          <rect x="26" y="78" width="14" height="4" fill="#c97a3a"/><rect x="26" y="78" width="14" height="1" fill="#ffcc66"/>
                          <rect x="29" y="82" width="8" height="7" fill="#ffd2a8"/><rect x="31" y="84" width="1" height="2" fill="#1a0f33"/><rect x="34" y="84" width="1" height="2" fill="#1a0f33"/>
                          <rect x="28" y="89" width="10" height="7" fill="#2f84e0"/><rect x="29" y="96" width="3" height="4" fill="#33205e"/><rect x="34" y="96" width="3" height="4" fill="#33205e"/>
                        </g>
                      </svg>
            <span class="play-big" aria-hidden="true"><svg viewBox="0 0 24 24"><path d="M7 4.5v15l13-7.5z"/></svg></span>
          </a>
        </section>

        <section class="box" aria-labelledby="how">
          <h2 id="how">How it works</h2>
          <ol class="how-list">
            <li><b>Make a game</b>Open the editor and start from a template, like <a :href="templateUrl">Heart Catcher</a>. Draw sprites, make sounds and music, and write the game in Lua with LÖVE.</li>
            <li><b>Ship it</b>Put your code on GitHub and press Ship. A reviewer plays your game and checks your hours.</li>
            <li><b>Get coins</b>Each hour of coding that a reviewer approves earns {{ rate }}&nbsp;coins. You spend them in the shop.</li>
          </ol>
        </section>

        <section v-if="account.user" id="fresh-box" class="box" aria-labelledby="fresh">
          <div class="box-head"><h2 id="fresh">New games</h2><NuxtLink to="/games">See all games</NuxtLink></div>
          <div v-if="fresh.state === 'loading'" class="grid"><SkeletonCards :count="4" /></div>
          <div v-else-if="fresh.state === 'closed'">
            <p>{{ galleryText(fresh.gallery) }} Yours could be one of them.</p>
            <div class="slots" aria-hidden="true"><div v-for="i in fresh.slots" :key="i" class="slot">?</div></div>
          </div>
          <p v-else-if="fresh.state === 'empty'" class="muted">There are no games here yet. Yours could be the first one.</p>
          <div v-else-if="fresh.state === 'games'" class="grid"><GameCard v-for="g in fresh.games" :key="g.id" :game="g" /></div>
        </section>

        <section id="faq" class="box" aria-labelledby="faq-title">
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

      <aside class="home-side">
        <section class="box goldhead" aria-labelledby="coins-title">
          <h2 id="coins-title">Coins</h2>
          <p>You get <b>{{ rate }}</b>&nbsp;coins for every hour of coding that a reviewer approves.</p>
          <div class="side-cta mt-16"><NuxtLink class="c-btn yellow" to="/shop">Visit the shop</NuxtLink></div>
        </section>
        <section class="box" aria-labelledby="short-title">
          <h2 id="short-title">The short version</h2>
          <dl class="facts">
            <dt>Who</dt><dd>Teenagers from 13 to 18</dd>
            <dt>How long</dt><dd>Two months</dd>
            <dt>You make</dt><dd>Games in LÖVE and Lua</dd>
            <dt>What counts</dt><dd>Time that you spend coding</dd>
            <dt>Your code</dt><dd>On GitHub</dd>
          </dl>
        </section>
      </aside>
    </div>
  </div>
</template>
