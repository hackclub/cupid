<script setup lang="ts">
// The reference pages (web/docs/), for looking things up while you make a
// game. The guides teach; these say exactly what each function does.
import { docs } from '~/docs/list';

const DESCRIPTION = 'What each function in cupid.lua, Cupid’s helper library for LÖVE, does, with examples.';
useSeoMeta({ title: 'Docs', description: DESCRIPTION, ogTitle: 'Docs', ogDescription: DESCRIPTION });
</script>

<template>
  <div class="wrap page">
    <div class="band">
      <div class="section-title">
        <h1>Docs</h1>
      </div>
      <p class="lead">Look things up here while you make a game. To learn from the start, follow the <NuxtLink to="/guides">guides</NuxtLink>.</p>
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
          <h2><a href="https://love2d.org/wiki/Main_Page" rel="noopener">The LÖVE wiki</a></h2>
          <p class="guide-card-summary">Everything that LÖVE itself can do: drawing, sound, input, physics and more. Cupid runs LÖVE 12.</p>
        </div>
      </li>
    </ul>
  </div>
</template>
