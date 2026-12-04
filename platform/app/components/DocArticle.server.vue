<script setup lang="ts">
// A reference page's sections and text. Like GuideArticle, it's a server
// component: the text and its renderer never reach the browser.
import { docPage } from '~/docs/content';

const props = defineProps<{ slug: string }>();
const page = docPage(props.slug);
</script>

<template>
  <div class="guide-layout">
    <template v-if="page">
      <nav id="guide-toc" class="box guide-toc" aria-labelledby="guide-toc-title">
        <h2 id="guide-toc-title">On this page</h2>
        <ol>
          <!-- A function's entry is just its name: cupid.save, not cupid.save(name, value). -->
          <li v-for="s in page.toc" :key="s.id" :class="{ sub: s.level === 3 }"><a :href="`#${s.id}`"><span>{{ s.level === 3 ? s.text.replace(/\([^)]*\)/g, '') : s.text }}</span></a></li>
        </ol>
      </nav>
      <div class="guide-main">
        <article class="box guide doc" aria-labelledby="guide-title" v-html="page.html" />
      </div>
    </template>
    <div v-else class="empty">
      <h3>This page isn’t ready yet.</h3>
    </div>
  </div>
</template>
