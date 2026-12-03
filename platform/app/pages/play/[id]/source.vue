<script setup lang="ts">
// A game's source, for anyone: its files, and text files shown with line
// numbers. This page is the YSWS "Code URL" for games without a repository.
// The file that's showing goes in the address's #, so a link can point at it.

const DESCRIPTION = 'The source of a game made with Cupid.';

const route = useRoute();
const router = useRouter();
const id = String(route.params.id);

const source = ref<any>(null);
const failed = ref('');
const current = ref<string | null>(null);
const view = shallowRef<{ state: 'idle' | 'loading' | 'error' | 'ready'; path?: string; text?: string; lines?: string[]; message?: string }>({ state: 'idle' });

useSeoMeta({
  title: computed(() => (source.value ? `${source.value.title} source` : 'Source')),
  description: DESCRIPTION,
  ogTitle: 'Source',
  ogDescription: DESCRIPTION,
});

const lead = computed(() => {
  const d = source.value;
  if (failed.value) return failed.value;
  if (!d) return 'These are the files of this game. Anyone can read them and learn from them.';
  return `This is version ${d.version}${d.owner ? ` by ${d.owner.displayName}` : ''}, with ${d.files.length} file${d.files.length === 1 ? '' : 's'}. It was made with Cupid and runs on LÖVE 12.`;
});

async function show(file: any) {
  current.value = file.path;
  view.value = { state: 'loading' };
  try {
    const res = await fetch(`/api/games/${id}/source/file?${new URLSearchParams({ path: file.path })}`);
    if (!res.ok) throw new Error((await res.json().catch(() => null))?.error || `Couldn't load this file (error ${res.status}).`);
    const text = await res.text();
    if (current.value !== file.path) return;
    view.value = { state: 'ready', path: file.path, text, lines: text.replace(/\n$/, '').split('\n') };
    router.replace({ hash: `#${file.path}` }).catch(() => {});
  } catch (e: any) {
    if (current.value === file.path) view.value = { state: 'error', message: e.message };
  }
}

onMounted(async () => {
  let data;
  try {
    data = await api(`/api/games/${id}/source`);
  } catch (e: any) {
    failed.value = e.message;
    return;
  }
  source.value = data;
  const wanted = route.hash.slice(1);
  let first: any = null;
  for (const f of data.files) {
    if (f.text && (!first || f.path === wanted)) first = f;
  }
  if (first) show(first);
});
</script>

<template>
  <div class="wrap page">
    <div class="band">
      <div id="source-head" class="section-title">
        <h1 v-if="failed">Not found</h1>
        <template v-else-if="source">
          <h1><NuxtLink :to="`/play/${id}`">{{ source.title }}</NuxtLink><span class="subtle"> / source</span></h1>
          <div class="row">
            <NuxtLink class="c-btn small" :to="`/play/${id}`"><Icon name="play" :size="14" />Play</NuxtLink>
            <a class="c-btn small primary" :href="`/api/games/${id}/game.love`" download><Icon name="download" :size="14" />Download .love</a>
          </div>
        </template>
        <h1 v-else>Source</h1>
      </div>
    </div>
    <p id="source-lead" class="lead">{{ lead }}</p>
    <div class="source-layout mt-24">
      <div id="files" class="file-list" aria-label="Files">
        <template v-if="source">
          <button v-for="f in source.files" :key="f.path" type="button" :disabled="!f.text" :title="f.text ? f.path : 'This isn’t a text file'" :aria-current="current === f.path ? 'true' : undefined" @click="show(f)"><span>{{ f.path }}</span><span class="size">{{ formatBytes(f.size) }}</span></button>
        </template>
      </div>
      <div id="viewer">
        <pre v-if="view.state === 'idle'" class="code" aria-live="polite">Pick a file.</pre>
        <pre v-else-if="view.state === 'loading'" class="code">Loading…</pre>
        <pre v-else-if="view.state === 'error'" class="code">{{ view.message }}</pre>
        <template v-else>
          <div class="row between mb-8"><b class="mono">{{ view.path }}</b><CopyButton :text="view.text || ''" /></div>
          <pre class="code"><span v-for="(line, i) in view.lines" :key="i" class="ln">{{ line + '\n' }}</span></pre>
        </template>
      </div>
    </div>
  </div>
</template>
