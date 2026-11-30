// The gallery: newest, most played, most liked or shipped games, and
// search. People who aren't signed in see "Coming Soon!" instead. It opens
// once a few ships are approved; until then it says so.

import { $, $$, h, account, api, card, skeletons, editorUrl, galleryText } from './site.js';

const grid = $('#games');
const more = $('#more');
const form = $('#search');
const params = new URLSearchParams(location.search);
const SORTS = ['popular', 'liked', 'shipped'];
let sort = SORTS.includes(params.get('sort')) ? params.get('sort') : 'new';
let q = params.get('q') || '';
let cursor = null;
let token = 0;
form.q.value = q;

// "Most liked" goes after "Popular" when the page doesn't have it yet.
const tabs = $('.tabs[aria-label="Sort"]') || $('.tabs');
if (tabs && !$('[data-sort="liked"]')) {
  const liked = h('button', { type: 'button', 'data-sort': 'liked', 'aria-pressed': 'false' }, 'Most liked');
  const popular = $('[data-sort="popular"]', tabs);
  if (popular) popular.after(liked);
  else tabs.append(liked);
}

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
    if (!grid.children.length && data.gallery && !data.gallery.open) {
      grid.replaceChildren(h('div', { class: 'empty' }, h('h3', {}, galleryText(data.gallery)),
        h('p', { class: 'muted' }, 'Until then, you can share the link to your game.'),
        h('a', { class: 'c-btn primary', href: editorUrl() }, 'Open the editor')));
    } else if (!grid.children.length) {
      grid.replaceChildren(h('div', { class: 'empty' },
        h('h3', {}, q ? `No games match “${q}”.` : 'No games here yet.'),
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
account().then((user) => {
  if (!user) {
    $('#coming-soon').hidden = false;
    return;
  }
  $('#gallery').hidden = false;
  load(true);
});
