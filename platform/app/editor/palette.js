// A filterable list in a dialog: "Go to file", the command palette, and
// "Go to symbol". The list is a Vue component (components/PalettePicker.vue)
// mounted in a ui.js dialog.

import { createApp } from 'vue';
import { openDialog } from './ui.js';
import PalettePicker from './components/PalettePicker.vue';

export function fuzzyScore(query, text) {
  if (!query) return { score: 0, marks: [] };
  const q = query.toLowerCase();
  const t = text.toLowerCase();
  const marks = [];
  let ti = 0;
  let score = 0;
  for (const ch of q) {
    const i = t.indexOf(ch, ti);
    if (i < 0) return null;
    score += i === ti ? 3 : 1;
    if (i === 0 || '/._- :'.includes(t[i - 1])) score += 2;
    marks.push(i);
    ti = i + 1;
  }
  return { score: score - t.length * 0.05, marks };
}

/** The items that match q, best first (in their own order when q is empty), at most 80. */
function rank(items, q) {
  return items
    .map((item, order) => ({ item, order, r: fuzzyScore(q, item.label) }))
    .filter((x) => x.r)
    .sort((a, b) => (q ? b.r.score - a.r.score : 0) || a.order - b.order)
    .slice(0, 80)
    .map(({ item, r }) => ({ item, marks: r.marks }));
}

/**
 * items: [{label, hint?, icon?, keys?: [[...combo], ...], run()}]
 * search: optional (query) => [{item, marks}], for lists that depend on the query
 * Items keep their order when the query is empty (put recent ones first).
 * Resolves with null when the dialog closes (an item runs just after).
 */
export function openPicker({ placeholder, items, emptyText = 'No matches', initialQuery = '', search = null }) {
  const body = document.createElement('div');
  let finish = null;
  const app = createApp(PalettePicker, {
    placeholder,
    items,
    emptyText,
    initialQuery,
    // search(query) → [{item, marks}] replaces the fuzzy match (Search all files).
    rank: search ? (_, q) => search(q) : rank,
    onChoose: (item) => {
      finish?.(null);
      // Let the dialog close (and give focus back) before running the action.
      setTimeout(() => item.run(), 0);
    },
  });
  const picker = app.mount(body);
  const focus = () => {
    if (body.isConnected) picker.focus();
    else requestAnimationFrame(() => picker.focus());
  };
  return openDialog({
    title: placeholder, body, className: 'quick-open',
    onOpen: (dlg, f) => { finish = f; focus(); },
  }).finally(() => app.unmount());
}
