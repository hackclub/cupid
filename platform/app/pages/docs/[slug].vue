<script setup lang="ts">
// One reference page (web/docs/<slug>.md), which the server renders
// (DocArticle.server.vue). A page that isn't in web/docs/index.json is the
// site's 404 page.
import { docs } from '~/docs/list';

const route = useRoute();
const info = docs.find((d) => d.slug === String(route.params.slug));
if (!info) throw createError({ statusCode: 404, statusMessage: 'Not found', fatal: import.meta.client });

useSeoMeta({ title: info.title, description: info.summary, ogTitle: info.title, ogDescription: info.summary });
const editorUrl = useEditorUrl();
</script>

<template>
  <div v-if="info" class="wrap page">
    <div class="band">
      <p class="guide-crumbs"><NuxtLink to="/docs">← Docs</NuxtLink></p>
      <div class="section-title guide-head">
        <div>
          <h1 id="guide-title">{{ info.title }}</h1>
          <p class="guide-meta">For LÖVE's own functions, see the <a href="https://love2d.org/wiki/Main_Page" rel="noopener">LÖVE wiki</a>.</p>
        </div>
        <a class="c-btn green" :href="editorUrl" target="_blank" rel="noopener">Open the editor<span class="sr-only"> (in a new tab)</span></a>
      </div>
    </div>
    <DocArticle :slug="info.slug" />
  </div>
</template>
