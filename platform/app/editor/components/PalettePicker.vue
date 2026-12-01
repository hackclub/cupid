<script setup>
// The filterable list inside a picker dialog (palette.js): a search field
// and the items that match it. palette.js ranks the items (rank) and runs
// the chosen one ('choose').
import { ref, computed, watch, nextTick } from 'vue';
import { icon } from '../ui.js';

const props = defineProps({
  placeholder: { type: String, default: '' },
  items: { type: Array, required: true },
  emptyText: { type: String, default: 'No matches' },
  initialQuery: { type: String, default: '' },
  /** (items, query) => [{item, marks}], best first */
  rank: { type: Function, required: true },
});
const emit = defineEmits(['choose']);

const query = ref(props.initialQuery);
const sel = ref(0);
const input = ref(null);
const list = ref(null);

const results = computed(() => props.rank(props.items, query.value.trim()));

const svg = (name) => icon(name, 15).innerHTML;

/** The label split into plain runs and matched characters. */
function segments(text, marks) {
  if (!marks.length) return [{ text, mark: false }];
  const out = [];
  [...text].forEach((ch, i) => {
    const mark = marks.includes(i);
    const last = out[out.length - 1];
    if (!mark && last && !last.mark) last.text += ch;
    else out.push({ text: ch, mark });
  });
  return out;
}

const move = (to) => { sel.value = Math.max(0, Math.min(results.value.length - 1, to)); };

function choose(i) {
  const r = results.value[i];
  if (r) emit('choose', r.item);
}

function onInput(e) {
  query.value = e.target.value;
  sel.value = 0;
}

function onKeydown(e) {
  if (e.key === 'ArrowDown') { e.preventDefault(); move(sel.value + 1); }
  else if (e.key === 'ArrowUp') { e.preventDefault(); move(sel.value - 1); }
  else if (e.key === 'PageDown') { e.preventDefault(); move(sel.value + 8); }
  else if (e.key === 'PageUp') { e.preventDefault(); move(sel.value - 8); }
  else if (e.key === 'Enter') { e.preventDefault(); choose(sel.value); }
}

// Keep the selected item in view.
watch([sel, results], () => {
  nextTick(() => list.value?.children[sel.value]?.scrollIntoView?.({ block: 'nearest' }));
});

defineExpose({
  focus() {
    input.value?.focus();
    input.value?.select();
  },
});
</script>

<template>
  <input
    ref="input"
    class="input"
    type="text"
    :value="query"
    :placeholder="placeholder"
    :aria-label="placeholder"
    spellcheck="false"
    autocomplete="off"
    role="combobox"
    aria-expanded="true"
    aria-controls="picker-list"
    @input="onInput"
    @keydown="onKeydown"
  >
  <div id="picker-list" ref="list" class="quick-list" role="listbox">
    <div
      v-for="({ item, marks }, i) in results"
      :key="i"
      class="quick-item"
      role="option"
      :aria-selected="String(i === sel)"
      @click="choose(i)"
      @mousemove="sel = i"
    >
      <span v-if="item.icon" class="icon" aria-hidden="true" v-html="svg(item.icon)" />
      <span class="label"><template v-for="(s, j) in segments(item.label, marks)" :key="j"><mark v-if="s.mark">{{ s.text }}</mark><template v-else>{{ s.text }}</template></template></span>
      <span v-if="item.hint" class="hint">{{ item.hint }}</span>
      <span v-if="item.keys?.length" class="hint"><kbd v-for="(k, j) in item.keys[0]" :key="j">{{ k }}</kbd></span>
    </div>
    <div v-if="!results.length" class="quick-empty">{{ emptyText }}</div>
  </div>
</template>
