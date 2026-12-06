<script setup lang="ts">
// The reference pages (web/docs/), for looking things up while you make a
// game. The guides teach; these say exactly what each function does.
import { docs } from '~/docs/list';

const DESCRIPTION = 'Function reference for cupid.lua and LÖVE 12.';
useSeoMeta({ title: 'Docs', description: DESCRIPTION, ogTitle: 'Docs', ogDescription: DESCRIPTION });
</script>

<template>
  <div class="wrap page">
    <div class="band">
      <div class="section-title">
        <h1>Docs</h1>
      </div>
      <p class="lead">Function reference for cupid.lua and <a href="https://love2d.org/" target="_blank" rel="noopener">LÖVE 12</a>. For a step-by-step walkthrough, see the <NuxtLink to="/guides">guides</NuxtLink>.</p>
    </div>
    <ul class="guide-list mt-24">
      <li v-for="d in docs" :key="d.slug" class="guide-card plain">
        <div class="guide-card-body">
          <h2><NuxtLink :to="`/docs/${d.slug}`">{{ d.title }}</NuxtLink></h2>
          <p class="guide-card-summary">{{ d.summary }}</p>
        </div>
      </li>
      <li class="guide-card plain">
        <div class="guide-card-body">
          <h2><a href="https://love2d.org/wiki/Main_Page" target="_blank" rel="noopener">LÖVE wiki<span class="ext-mark" aria-hidden="true" /></a></h2>
          <p class="guide-card-summary">Official LÖVE 12 reference for graphics, audio, input, and physics.</p>
        </div>
      </li>
    </ul>
  </div>
</template>
