<script setup lang="ts">
// A guide's sections, its text and a link to the next guide. It's a server
// component: the server renders it (app/guides/content.ts), with the page or,
// when someone comes from another of the site's pages, on its own for the
// browser to show. The guides and their renderer never reach the browser.
import { guidePage } from '~/guides/content';

const props = defineProps<{ slug: string }>();
const page = guidePage(props.slug);
</script>

<template>
  <div class="guide-layout">
    <template v-if="page">
      <nav id="guide-toc" class="box guide-toc" aria-labelledby="guide-toc-title">
        <h2 id="guide-toc-title">In this guide</h2>
        <ol>
          <li v-for="s in page.toc" :key="s.id">
            <a :href="`#${s.id}`"><template v-if="s.step"><span class="g-num" aria-hidden="true">{{ s.step }}</span><span class="sr-only">Step {{ s.step }}: </span></template><span>{{ s.title }}</span></a>
          </li>
        </ol>
      </nav>
      <div class="guide-main">
        <article class="box guide" aria-labelledby="guide-title" v-html="page.html" />
        <section v-if="page.next" id="guide-next" class="box guide-next" aria-labelledby="guide-next-title">
          <h2 id="guide-next-title">Next guide</h2>
          <p class="guide-next-link"><a :href="`/guides/${page.next.slug}`">{{ page.next.title }}</a></p>
          <p class="muted">{{ page.next.summary }}</p>
        </section>
      </div>
    </template>
    <div v-else class="empty">
      <h3>This guide isn’t ready yet.</h3>
    </div>
  </div>
</template>
