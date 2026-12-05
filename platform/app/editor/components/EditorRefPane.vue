<script setup>
// Embedded Guide / Docs reader for the bottom-right editor panel. Fetches the
// server-rendered HTML once per slug, keeps scroll position across tab switches,
// and routes cross-links between Guide and Docs right inside the panel.
import { nextTick, ref, watch } from 'vue';
import { docs, guides, loadRefPage, refPageUrl } from '../ref-content.js';
import { siteUrl } from '../store.js';

const props = defineProps({
  /** 'guide' | 'doc' */
  kind: { type: String, required: true },
  slug: { type: String, required: true },
  active: { type: Boolean, default: false },
});

const emit = defineEmits(['toc', 'navigate']);

const root = ref(null);
const loading = ref(false);
const error = ref('');
const html = ref('');
const loadedSlug = ref('');
let pendingHash = '';
let loadSeq = 0;

function scrollTo(id) {
  if (!id) return;
  if (loadedSlug.value !== props.slug || !html.value) {
    pendingHash = id;
    return;
  }
  nextTick(() => {
    const el = root.value;
    if (!el) return;
    const target = [...el.querySelectorAll('[id]')].find((n) => n.id === id);
    if (target) target.scrollIntoView({ block: 'start', behavior: 'smooth' });
  });
}

async function load() {
  if (!props.slug) {
    html.value = '';
    loadedSlug.value = '';
    emit('toc', []);
    return;
  }
  const seq = ++loadSeq;
  loading.value = true;
  error.value = '';
  try {
    const page = await loadRefPage(props.kind, props.slug);
    if (seq !== loadSeq) return;
    html.value = page.html;
    loadedSlug.value = props.slug;
    emit('toc', page.toc);
    await nextTick();
    if (pendingHash) {
      const h = pendingHash;
      pendingHash = '';
      scrollTo(h);
    } else if (root.value) {
      root.value.scrollTop = 0;
    }
  } catch (e) {
    if (seq !== loadSeq) return;
    error.value = e?.message || 'Could not load content.';
  } finally {
    if (seq === loadSeq) loading.value = false;
  }
}

watch(
  () => [props.active, props.slug],
  ([isActive, slug]) => {
    if (!isActive) return;
    if (slug && loadedSlug.value !== slug) load();
  },
  { immediate: true },
);

function onClick(e) {
  const link = e.target.closest('a[href]');
  if (!link) return;
  const raw = link.getAttribute('href') || '';
  if (!raw) return;

  e.preventDefault();

  if (raw.startsWith('#')) {
    scrollTo(raw.slice(1));
    return;
  }

  const hashAt = raw.indexOf('#');
  const path = (hashAt < 0 ? raw : raw.slice(0, hashAt)).split('?')[0];
  const hash = hashAt < 0 ? '' : raw.slice(hashAt + 1);

  if (path === '/editor' || path === '/editor/') return;

  if (path.startsWith('/guides/')) {
    const slug = path.slice('/guides/'.length).replace(/\/$/, '');
    if (guides.some((g) => g.slug === slug)) {
      emit('navigate', { kind: 'guide', slug, hash });
      return;
    }
  }

  if (path.startsWith('/docs/')) {
    const slug = path.slice('/docs/'.length).replace(/\/$/, '');
    if (docs.some((d) => d.slug === slug)) {
      emit('navigate', { kind: 'doc', slug, hash });
      return;
    }
  }

  const targetUrl = raw.startsWith('https://') ? raw : `${siteUrl()}${raw}`;
  window.open(targetUrl, '_blank', 'noopener');
}

defineExpose({ scrollTo });
</script>

<template>
  <div ref="root" :class="['ref-pane', { doc: kind === 'doc' }]" tabindex="0" @click="onClick">
    <div v-if="loading && !html" class="ref-state">
      <span class="spinner" aria-hidden="true" />
      <span>Loading {{ kind === 'guide' ? 'guide' : 'docs' }}…</span>
    </div>
    <div v-else-if="error && !html" class="ref-state ref-error">
      <p>Could not load this {{ kind === 'guide' ? 'guide' : 'page' }} ({{ error }}).</p>
      <div class="ref-state-actions">
        <button type="button" class="btn small" @click="load">Try again</button>
        <a class="btn small ghost" :href="refPageUrl(kind, slug)" target="_blank" rel="noopener">Open in new tab</a>
      </div>
    </div>
    <article v-else-if="html" class="ref-article" v-html="html" />
    <div v-else class="ref-state">
      <span>No {{ kind === 'guide' ? 'guides' : 'docs' }} available yet.</span>
    </div>
  </div>
</template>
