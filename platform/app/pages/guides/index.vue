<script setup lang="ts">
// The guides, in the order to read them (web/guides/index.json): each one
// makes a game in the editor step by step. With more than one, they're
// numbered and the first is where to start.
import { duration, guides } from '~/guides/list';

const DESCRIPTION = 'Walkthroughs for making LÖVE games in the browser editor.';
useSeoMeta({ title: 'Guides', description: DESCRIPTION, ogTitle: 'Guides', ogDescription: DESCRIPTION });
const editorUrl = useEditorUrl();
// Guides on other sites. They use plain LÖVE, not cupid.lua.
const ELSEWHERE = [
  ['How to LÖVE', 'https://sheepolution.com/learn/book/contents', 'A free book that teaches Lua and LÖVE from the start.'],
  ['Simple Game Tutorials', 'https://berbasoft.com/simplegametutorials/love/', 'Each one makes a small game, like Asteroids or Blackjack.'],
  ['CS50’s Introduction to Game Development', 'https://cs50.harvard.edu/games/', 'Harvard’s free course. Its lectures on Pong, Flappy Bird, Breakout and Mario use LÖVE.'],
  ['LÖVE wiki tutorials', 'https://love2d.org/wiki/Category:Tutorials', 'Short tutorials on single topics.'],
  ['awesome-love2d', 'https://github.com/love2d-community/awesome-love2d', 'A list of LÖVE libraries, tools and more tutorials.'],
] as const;

// The level and how long a guide takes.
const meta = (level: string, minutes: number) => [level, duration(minutes)].filter(Boolean).join(' · ');
</script>

<template>
  <div class="wrap page">
    <div class="band">
      <div class="section-title">
        <h1>Guides</h1>
      </div>
      <p class="lead">Walkthroughs for building <a href="https://love2d.org/" target="_blank" rel="noopener">LÖVE</a> games in the browser editor. Assumes basic familiarity with coding; if you’re brand new to programming, start with one of the external Lua/LÖVE resources below.</p>
    </div>

    <div v-if="!guides.length" class="empty mt-24">
      <h3>The guides aren’t ready yet.</h3>
      <p class="muted">Try an example in the editor in the meantime.</p>
      <a class="c-btn primary" :href="editorUrl">Open the editor</a>
    </div>
    <ol v-else class="guide-list mt-24">
      <li v-for="(g, i) in guides" :key="g.slug" :class="['guide-card', guides.length > 1 ? { first: i === 0 } : 'plain']">
        <span v-if="guides.length > 1" class="guide-card-num" aria-hidden="true">{{ i + 1 }}</span>
        <div class="guide-card-body">
          <h2><NuxtLink :to="`/guides/${g.slug}`">{{ g.title }}</NuxtLink></h2>
          <p class="guide-card-meta">{{ meta(String(g.level ?? ''), g.minutes) }}</p>
          <p class="guide-card-summary">{{ g.summary }}</p>
        </div>
      </li>
    </ol>
    <section class="box open mt-24" aria-labelledby="elsewhere-title">
      <h2 id="elsewhere-title">More LÖVE guides</h2>
      <p class="muted">These are on other sites and use plain LÖVE, without cupid.lua. Most of their code runs in the editor as it is.</p>
      <ul class="guide-links">
        <li v-for="[name, url, note] in ELSEWHERE" :key="url"><a :href="url" rel="noopener">{{ name }}</a> <span class="muted">{{ note }}</span></li>
      </ul>
    </section>
    <p class="mt-24 muted">Reference: <NuxtLink to="/docs/cupid">cupid.lua</NuxtLink> and the <a href="https://love2d.org/wiki/Main_Page" rel="noopener">LÖVE wiki</a>.</p>
  </div>
</template>
