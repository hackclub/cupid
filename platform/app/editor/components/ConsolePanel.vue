<script setup>
// The console panel: its header (error count, filter, level, auto-scroll,
// copy, clear) and the output of the game and the editor. console.js mounts
// it into #console-panel and passes its calls on (log, error, info, ...).
import { computed, nextTick, ref, shallowReactive, watch } from 'vue';
import ConsoleIcon from './ConsoleIcon.vue';
import ConsoleLines from './ConsoleLines.vue';

const MAX_LINES = 5000;
const RUN = 50; // lines per ConsoleLines: a new line re-renders only its run

const props = defineProps({
  /** text -> [{text}, {text, path, line}, ...]: the project's file locations as links. */
  linkify: { type: Function, default: (text) => [{ text }] },
});
const emit = defineEmits(['openLocation', 'copied']);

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
  if (autoscroll.value) queueScroll();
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
  if (!el) return;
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
    if (autoscroll.value) scrollToEnd();
  });
}

function setAutoscroll(on) {
  autoscroll.value = on;
  if (on) scrollToEnd();
}

function onScroll() {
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
  if (count && autoscroll.value) queueScroll();
});

defineExpose({
  log, error, info, separator, clear, copyAll, scrollToEnd, setAutoscroll,
  setTimestamps: (on) => { timestamps.value = on; },
  setWrap: (on) => { wrap.value = on; },
  errors, autoscroll, timestamps, level, filterText,
  get count() { return count; },
});
</script>

<template>
  <div class="panel-header">
    <span class="panel-title">Console</span>
    <span id="console-badge" class="badge danger" :hidden="!errors" :title="errors ? badgeTitle : null">{{ errors ? badgeText : '' }}</span>
    <div class="panel-actions">
      <input id="console-filter" v-model="filterText" class="input small" type="search" placeholder="Filter" aria-label="Filter console output" spellcheck="false">
      <select id="console-level" v-model="level" class="select small" aria-label="Show">
        <option value="all">All</option>
        <option value="out">Output</option>
        <option value="err">Errors</option>
      </select>
      <button id="console-autoscroll" class="icon-btn small toggle" type="button" title="Auto-scroll" aria-label="Auto-scroll" :aria-pressed="String(autoscroll)" @click="setAutoscroll(!autoscroll)"><ConsoleIcon name="scrollDown" /></button>
      <button id="console-copy" class="icon-btn small" type="button" title="Copy console output" aria-label="Copy console output" @click="copyAll"><ConsoleIcon name="copy" /></button>
      <button id="console-clear" class="icon-btn small" type="button" title="Clear console" aria-label="Clear console" @click="clear"><ConsoleIcon name="clear" /></button>
    </div>
  </div>
  <div id="console-output" ref="output" :class="wrap ? null : 'nowrap'" role="log" aria-live="polite" tabindex="0" @scroll="onScroll" @click="onClick">
    <div v-if="!runs.length" class="console-empty"><ConsoleIcon name="terminal" :size="20" /><span>Output from print() and errors will appear here.</span></div>
    <ConsoleLines v-for="run in runs" :key="run.id" :lines="run.lines" :level="level" :filter="filter" :timestamps="timestamps" />
  </div>
</template>
