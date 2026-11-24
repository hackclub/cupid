// The gallery: newest, most played or shipped games, and search.

import { $, $$, h, api, card, skeletons, editorUrl } from './site.js';

const grid = $('#games');
const more = $('#more');
const form = $('#search');
const params = new URLSearchParams(location.search);
let sort = ['popular', 'shipped'].includes(params.get('sort')) ? params.get('sort') : 'new';
let q = params.get('q') || '';
let cursor = null;
let token = 0;
form.q.value = q;

function syncTabs() {
  for (const b of $$('[data-sort]')) b.setAttribute('aria-pressed', String(b.dataset.sort === sort));
}

async function load(reset) {
  const mine = ++token;
  if (reset) {
    cursor = null;
    grid.replaceChildren(...skeletons(8));
  }
  const p = new URLSearchParams({ sort, limit: '24' });
  if (q) p.set('q', q);
  if (cursor) p.set('cursor', cursor);
  try {
    const data = await api(`/api/games?${p}`);
    if (mine !== token) return;
    if (reset) grid.replaceChildren();
    grid.append(...data.games.map((g) => card(g)));
    cursor = data.next;
    more.hidden = !cursor;
    if (!grid.children.length) {
      grid.replaceChildren(h('div', { class: 'empty' },
        h('h3', {}, q ? `Nothing matches “${q}”.` : 'No games here yet.'),
        h('p', { class: 'muted' }, q ? 'Try other words.' : 'Make the first one!'),
        q ? null : h('a', { class: 'c-btn primary', href: editorUrl() }, 'Open the editor')));
    }
  } catch (e) {
    if (mine === token) grid.replaceChildren(h('div', { class: 'notice bad' }, e.message));
  }
}

function pushUrl() {
  const p = new URLSearchParams();
  if (sort !== 'new') p.set('sort', sort);
  if (q) p.set('q', q);
  history.replaceState(null, '', `/games${p.size ? `?${p}` : ''}`);
}

for (const b of $$('[data-sort]')) {
  b.addEventListener('click', () => {
    sort = b.dataset.sort;
    syncTabs();
    pushUrl();
    load(true);
  });
}
let typing = 0;
form.q.addEventListener('input', () => {
  clearTimeout(typing);
  typing = setTimeout(() => { q = form.q.value.trim(); pushUrl(); load(true); }, 250);
});
form.addEventListener('submit', (e) => { e.preventDefault(); q = form.q.value.trim(); pushUrl(); load(true); });
more.addEventListener('click', () => load(false));
syncTabs();
load(true);
