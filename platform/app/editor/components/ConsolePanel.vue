<script setup>
// The bottom-right panel: Guide, Docs and Console tabs. Defaults to Guide
// and persists the user's chosen tab in settings ('consoleTab'). console.js
// mounts it into #console-panel and forwards console calls (log, error, ...).
import { computed, nextTick, ref, shallowReactive, watch } from 'vue';
import { settings } from '../settings.js';
import { docs, guides, refPageUrl } from '../ref-content.js';
import EditorIcon from './EditorIcon.vue';
import ConsoleLines from './ConsoleLines.vue';
import EditorRefPane from './EditorRefPane.vue';

const MAX_LINES = 5000;
const RUN = 50; // lines per ConsoleLines: a new line re-renders only its run
const VALID_TABS = new Set(['guide', 'docs', 'console']);
const SLUG_STORAGE_KEY = 'cupid.editorRefSlugs';

const props = defineProps({
  /** text -> [{text}, {text, path, line}, ...]: the project's file locations as links. */
  linkify: { type: Function, default: (text) => [{ text }] },
});
const emit = defineEmits(['openLocation', 'copied']);

function loadSavedSlugs() {
  try {
    return JSON.parse(localStorage.getItem(SLUG_STORAGE_KEY) || '{}') || {};
  } catch {
    return {};
  }
}

function saveSlugs(guide, doc) {
  try {
    localStorage.setItem(SLUG_STORAGE_KEY, JSON.stringify({ guide, doc }));
  } catch { /* ignore */ }
}

const savedTab = settings.get('consoleTab');
const activeTab = ref(VALID_TABS.has(savedTab) ? savedTab : 'guide');

const savedSlugs = loadSavedSlugs();
const guideSlug = ref(guides.some((g) => g.slug === savedSlugs.guide) ? savedSlugs.guide : (guides[0]?.slug || ''));
const docSlug = ref(docs.some((d) => d.slug === savedSlugs.doc) ? savedSlugs.doc : (docs[0]?.slug || ''));

const guidePane = ref(null);
const docsPane = ref(null);
const guideToc = ref([]);
const docsToc = ref([]);

const output = ref(null);
const runs = shallowReactive([]); // [{id, lines: shallowReactive([line, ...])}]
const errors = ref(0);
const filterText = ref('');
const level = ref('all');
const autoscroll = ref(true);
const timestamps = ref(false);
const wrap = ref(true);
const filter = computed(() => filterText.value.toLowerCase());

let count = 0; // lines added since the last clear
let size = 0; // lines kept (the oldest runs go whole, past MAX_LINES)
let nextId = 0;
let inError = false; // swallowing log lines that belong to an error report
let programmaticScroll = false;
let scrollQueued = false;

const badgeText = computed(() => (errors.value > 99 ? '99+' : String(errors.value)));
const badgeTitle = computed(() => `${errors.value} error${errors.value === 1 ? '' : 's'}`);
const currentToc = computed(() => (activeTab.value === 'guide' ? guideToc.value : docsToc.value));
const externalRefUrl = computed(() => {
  if (activeTab.value === 'guide' && guideSlug.value) return refPageUrl('guide', guideSlug.value);
  if (activeTab.value === 'docs' && docSlug.value) return refPageUrl('doc', docSlug.value);
  return '';
});

function setTab(tab, { persist = true } = {}) {
  if (!VALID_TABS.has(tab)) return;
  if (activeTab.value !== tab) activeTab.value = tab;
  if (persist) settings.set('consoleTab', tab);
  if (tab === 'console' && autoscroll.value) queueScroll();
}

function onPickGuide(slug) {
  guideSlug.value = slug;
  saveSlugs(guideSlug.value, docSlug.value);
}

function onPickDoc(slug) {
  docSlug.value = slug;
  saveSlugs(guideSlug.value, docSlug.value);
}

function onJump(e) {
  const id = e.target.value;
  e.target.value = '';
  if (!id) return;
  const pane = activeTab.value === 'guide' ? guidePane.value : docsPane.value;
  pane?.scrollTo(id);
}

function onRefNavigate({ kind, slug, hash }) {
  const tab = kind === 'guide' ? 'guide' : 'docs';
  if (kind === 'guide' && slug) onPickGuide(slug);
  if (kind === 'doc' && slug) onPickDoc(slug);
  setTab(tab);
  if (hash) {
    nextTick(() => {
      const pane = kind === 'guide' ? guidePane.value : docsPane.value;
      pane?.scrollTo(hash);
    });
  }
}

function stamp() {
  const d = new Date();
  return [d.getHours(), d.getMinutes(), d.getSeconds()].map((n) => String(n).padStart(2, '0')).join(':');
}

function append(line) {
  line.id = nextId++;
  let run = runs[runs.length - 1];
  if (!run || run.lines.length >= RUN) {
    run = { id: line.id, lines: shallowReactive([]) };
    runs.push(run);
  }
  run.lines.push(line);
  count++;
  size++;
  while (size > MAX_LINES) size -= runs.shift().lines.length;
  if (autoscroll.value && activeTab.value === 'console') queueScroll();
}

/** One line of game output. lvl: 'out' | 'err' */
function log(lvl, text) {
  // LÖVE's error handler prints the error and traceback; the player sends
  // the same text as one 'error' message, which we show as a block instead.
  if (text.startsWith('Error: ')) { inError = true; return; }
  if (inError && (text.startsWith('\t') || text.startsWith('stack traceback'))) return;
  inError = false;
  const ts = stamp();
  append({ kind: 'text', cls: `line ${lvl}`, level: lvl, ts, parts: props.linkify(text), search: (ts + text).toLowerCase() });
}

function error(text) {
  inError = false;
  errors.value++;
  const [first, ...rest] = text.split('\n');
  const trace = rest.length ? rest.join('\n') : null;
  const ts = stamp();
  append({
    kind: 'error', level: 'err', ts,
    parts: props.linkify(first),
    trace: trace === null ? null : props.linkify(trace),
    search: (ts + first + (trace ?? '')).toLowerCase(),
  });
}

function info(text, kind = 'info') {
  const ts = stamp();
  append({ kind: 'text', cls: `line meta ${kind}`, level: 'meta', ts, parts: props.linkify(text), search: (ts + text).toLowerCase() });
}

function separator(text) {
  append({ kind: 'separator', level: 'meta', text, search: text.toLowerCase() });
}

function clear() {
  count = 0;
  size = 0;
  errors.value = 0;
  inError = false;
  runs.splice(0);
}

/** Copies the visible lines (respecting the filter) to the clipboard. */
async function copyAll() {
  const el = output.value;
  const lines = el ? [...el.children].filter((c) => !c.hidden && c.classList.contains('line')).map((c) => c.innerText) : [];
  if (!lines.length) return;
  try {
    await navigator.clipboard.writeText(lines.join('\n'));
    emit('copied', lines.length);
  } catch { /* clipboard blocked */ }
}

function scrollToEnd() {
  const el = output.value;
  if (!el || activeTab.value !== 'console') return;
  programmaticScroll = true;
  el.scrollTop = el.scrollHeight;
  requestAnimationFrame(() => { programmaticScroll = false; });
}

/** Scroll to the end once the lines just added are on the page. */
function queueScroll() {
  if (scrollQueued) return;
  scrollQueued = true;
  nextTick(() => {
    scrollQueued = false;
    if (autoscroll.value && activeTab.value === 'console') scrollToEnd();
  });
}

function setAutoscroll(on) {
  autoscroll.value = on;
  if (on) scrollToEnd();
}

function onScroll() {
  if (activeTab.value !== 'console') return;
  const el = output.value;
  const atBottom = el.scrollHeight - el.scrollTop - el.clientHeight < 24;
  if (!atBottom && autoscroll.value && !programmaticScroll) setAutoscroll(false);
  else if (atBottom && !autoscroll.value) setAutoscroll(true);
}

function onClick(e) {
  const link = e.target.closest('.loc-link');
  if (!link) return;
  e.preventDefault();
  emit('openLocation', link.dataset.path, Number(link.dataset.line));
}

watch([level, filter], () => {
  if (count && autoscroll.value && activeTab.value === 'console') queueScroll();
});

defineExpose({
  log, error, info, separator, clear, copyAll, scrollToEnd, setAutoscroll, setTab,
  setTimestamps: (on) => { timestamps.value = on; },
  setWrap: (on) => { wrap.value = on; },
  errors, autoscroll, timestamps, level, filterText, activeTab,
  get count() { return count; },
});
</script>

<template>
  <div class="panel-header has-tabs">
    <div class="panel-tabs" role="tablist" aria-label="Bottom panel">
      <button
        type="button"
        class="panel-tab"
        role="tab"
        data-panel-tab="guide"
        :aria-selected="String(activeTab === 'guide')"
        @click="setTab('guide')"
      >
        <EditorIcon name="book" :size="13" />
        <span>Guide</span>
      </button>
      <button
        type="button"
        class="panel-tab"
        role="tab"
        data-panel-tab="docs"
        :aria-selected="String(activeTab === 'docs')"
        @click="setTab('docs')"
      >
        <EditorIcon name="code" :size="13" />
        <span>Docs</span>
      </button>
      <button
        type="button"
        class="panel-tab"
        role="tab"
        data-panel-tab="console"
        :aria-selected="String(activeTab === 'console')"
        @click="setTab('console')"
      >
        <EditorIcon name="terminal" :size="13" />
        <span>Console</span>
        <span id="console-badge" class="badge danger" :hidden="!errors" :title="errors ? badgeTitle : null">{{ errors ? badgeText : '' }}</span>
      </button>
    </div>

    <div v-if="activeTab === 'console'" class="panel-actions">
      <input id="console-filter" v-model="filterText" class="input small" type="search" placeholder="Filter" aria-label="Filter console output" spellcheck="false">
      <select id="console-level" v-model="level" class="select small" aria-label="Show">
        <option value="all">All</option>
        <option value="out">Output</option>
        <option value="err">Errors</option>
      </select>
      <button id="console-autoscroll" class="icon-btn small toggle" type="button" title="Auto-scroll" aria-label="Auto-scroll" :aria-pressed="String(autoscroll)" @click="setAutoscroll(!autoscroll)"><EditorIcon name="scrollDown" /></button>
      <button id="console-copy" class="icon-btn small" type="button" title="Copy console output" aria-label="Copy console output" @click="copyAll"><EditorIcon name="copy" /></button>
      <button id="console-clear" class="icon-btn small" type="button" title="Clear console" aria-label="Clear console" @click="clear"><EditorIcon name="clear" /></button>
    </div>

    <div v-else class="panel-actions">
      <select
        v-if="activeTab === 'guide' && guides.length > 1"
        class="select small ref-picker"
        aria-label="Choose a guide"
        :value="guideSlug"
        @change="onPickGuide($event.target.value)"
      >
        <option v-for="g in guides" :key="g.slug" :value="g.slug">{{ g.title }}</option>
      </select>
      <select
        v-if="activeTab === 'docs' && docs.length > 1"
        class="select small ref-picker"
        aria-label="Choose a reference page"
        :value="docSlug"
        @change="onPickDoc($event.target.value)"
      >
        <option v-for="d in docs" :key="d.slug" :value="d.slug">{{ d.title }}</option>
      </select>
      <select
        v-if="currentToc.length"
        class="select small ref-jump"
        :aria-label="activeTab === 'guide' ? 'Jump to step' : 'Jump to section'"
        @change="onJump"
      >
        <option value="">Jump to…</option>
        <option v-for="item in currentToc" :key="item.id" :value="item.id">{{ item.sub ? `  ${item.text}` : item.text }}</option>
      </select>
      <a
        v-if="externalRefUrl"
        class="icon-btn small"
        :href="externalRefUrl"
        target="_blank"
        rel="noopener"
        :title="activeTab === 'guide' ? 'Open guide in a new tab' : 'Open docs in a new tab'"
        :aria-label="activeTab === 'guide' ? 'Open guide in a new tab' : 'Open docs in a new tab'"
      >
        <EditorIcon name="popout" :size="14" />
      </a>
    </div>
  </div>

  <EditorRefPane
    ref="guidePane"
    kind="guide"
    :slug="guideSlug"
    :active="activeTab === 'guide'"
    :hidden="activeTab !== 'guide'"
    @toc="guideToc = $event"
    @navigate="onRefNavigate"
  />
  <EditorRefPane
    ref="docsPane"
    kind="doc"
    :slug="docSlug"
    :active="activeTab === 'docs'"
    :hidden="activeTab !== 'docs'"
    @toc="docsToc = $event"
    @navigate="onRefNavigate"
  />
  <div id="console-output" ref="output" :class="wrap ? null : 'nowrap'" :hidden="activeTab !== 'console'" role="log" aria-live="polite" tabindex="0" @scroll="onScroll" @click="onClick">
    <div v-if="!runs.length" class="console-empty"><EditorIcon name="terminal" :size="20" /><span>Output from print() and errors will appear here.</span></div>
    <ConsoleLines v-for="run in runs" :key="run.id" :lines="run.lines" :level="level" :filter="filter" :timestamps="timestamps" />
  </div>
</template>
