<script setup lang="ts">
// The guides, in the order to read them (web/guides/index.json): each one
// makes a game in the editor step by step. The first is where to start.
import { duration, guides } from '~/guides/list';

const DESCRIPTION = 'Step-by-step guides to making a game with LÖVE and Lua in your browser. You don’t need to know how to code yet.';
useSeoMeta({ title: 'Guides', description: DESCRIPTION, ogTitle: 'Guides', ogDescription: DESCRIPTION });
const editorUrl = useEditorUrl();
// The level and how long a guide takes. The first guide is marked "Start
// here", so its level doesn't say it again.
const meta = (level: string, minutes: number, first: boolean) => [first && /^start here$/i.test(level.trim()) ? '' : level, duration(minutes)].filter(Boolean).join(' · ');
</script>

<template>
  <div class="wrap page">
    <div class="band">
      <div class="section-title">
        <h1>Guides</h1>
      </div>
      <p class="lead">Each guide makes a game one step at a time. You type the code into the editor yourself, run it, and see what it does. You don’t need to know how to code yet. Start with the first guide, and keep it open next to the editor.</p>
    </div>

    <div v-if="!guides.length" class="empty mt-24">
      <h3>The guides aren’t ready yet.</h3>
      <p class="muted">Until they are, open the editor and try one of its examples.</p>
      <a class="c-btn primary" :href="editorUrl">Open the editor</a>
    </div>
    <ol v-else class="guide-list mt-24">
      <li v-for="(g, i) in guides" :key="g.slug" :class="['guide-card', { first: i === 0 }]">
        <span class="guide-card-num" aria-hidden="true">{{ i + 1 }}</span>
        <div class="guide-card-body">
          <p v-if="i === 0" class="guide-card-start"><span class="c-chip pink">Start here</span></p>
          <h2><NuxtLink :to="`/guides/${g.slug}`">{{ g.title }}</NuxtLink></h2>
          <p class="guide-card-meta">{{ meta(String(g.level ?? ''), g.minutes, i === 0) }}</p>
          <p class="guide-card-summary">{{ g.summary }}</p>
        </div>
      </li>
    </ol>
    <p class="mt-24 muted">Looking up a function? The <NuxtLink to="/docs/cupid">cupid.lua reference</NuxtLink> says what each part of Cupid’s helper library does, and the <a href="https://love2d.org/wiki/Main_Page" rel="noopener">LÖVE wiki</a> covers LÖVE itself.</p>
  </div>
</template>
