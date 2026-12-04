<script setup lang="ts">
// The guides, in the order to read them (web/guides/index.json): each one
// makes a game in the editor step by step. With more than one, they're
// numbered and the first is where to start.
import { duration, guides } from '~/guides/list';

const DESCRIPTION = 'Step-by-step guides to making a game with LÖVE and Lua in your browser. You don’t need to know how to code yet.';
useSeoMeta({ title: 'Guides', description: DESCRIPTION, ogTitle: 'Guides', ogDescription: DESCRIPTION });
const editorUrl = useEditorUrl();
// The level and how long a guide takes.
const meta = (level: string, minutes: number) => [level, duration(minutes)].filter(Boolean).join(' · ');
</script>

<template>
  <div class="wrap page">
    <div class="band">
      <div class="section-title">
        <h1>Guides</h1>
      </div>
      <p class="lead">Step-by-step guides to making LÖVE games in the editor. No coding experience needed.</p>
    </div>

    <div v-if="!guides.length" class="empty mt-24">
      <h3>The guides aren’t ready yet.</h3>
      <p class="muted">Until they are, open the editor and try one of its examples.</p>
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
    <p class="mt-24 muted">Looking up a function? See <NuxtLink to="/docs/cupid">cupid.lua</NuxtLink> or the <a href="https://love2d.org/wiki/Main_Page" rel="noopener">LÖVE wiki</a>.</p>
  </div>
</template>
