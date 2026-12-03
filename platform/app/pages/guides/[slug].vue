<script setup lang="ts">
// One guide (web/guides/<slug>/): its title and how long it takes, from the
// list of guides, then the guide itself, which the server renders
// (GuideArticle.server.vue). A guide that isn't in the list is the site's
// 404 page.
import { duration, guides } from '~/guides/list';

const route = useRoute();
const info = guides.find((g) => g.slug === String(route.params.slug));
// fatal: in the browser too, the whole page becomes the 404 page.
if (!info) throw createError({ statusCode: 404, statusMessage: 'Not found', fatal: import.meta.client });

useSeoMeta({ title: info.title, description: info.summary, ogTitle: info.title, ogDescription: info.summary });
const editorUrl = useEditorUrl();
</script>

<template>
  <div v-if="info" class="wrap page">
    <div class="band">
      <p class="guide-crumbs"><NuxtLink to="/guides">Guides</NuxtLink> <span aria-hidden="true">›</span></p>
      <div class="section-title guide-head">
        <div>
          <h1 id="guide-title">{{ info.title }}</h1>
          <p class="guide-meta">{{ info.level }} · {{ duration(info.minutes) }}</p>
        </div>
        <a class="c-btn green" :href="editorUrl" target="_blank" rel="noopener">Open the editor<span class="sr-only"> (in a new tab)</span></a>
      </div>
    </div>
    <GuideArticle :slug="info.slug" />
  </div>
</template>
