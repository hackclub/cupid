// Everyone's devlogs, newest first, once the gallery is open.

import { $, h, api, timeAgo, hoursText, chip, lightbox, avatar, galleryText } from './site.js';

const feed = $('#feed');
const more = $('#more');
let cursor = null;

function item(d) {
  const head = h('div', { class: 'dl-head' },
    d.game?.thumbnail ? h('img', { src: d.game.thumbnail, alt: '' }) : avatar(d.author),
    h('div', {},
      h('a', { href: `/play/${d.gameId}` }, h('b', {}, d.game?.title || 'A game')),
      h('div', { class: 'fine' }, d.author ? h('a', { href: `/u/${d.author.username}` }, d.author.displayName) : '', ` · ${timeAgo(d.createdAt)} `,
        d.hours != null ? chip(`${hoursText(d.hours)}`, 'blue') : null)));
  const parts = [head, h('p', { class: 'dl-text' }, d.body)];
  if (d.image) {
    const img = h('img', { class: 'dl-shot', src: d.image, alt: 'Screenshot', loading: 'lazy' });
    img.addEventListener('click', () => lightbox(d.image));
    parts.push(img);
  }
  return h('article', { class: 'devlog-card' }, parts);
}

async function load() {
  const p = new URLSearchParams({ limit: '20' });
  if (cursor) p.set('cursor', cursor);
  try {
    const data = await api(`/api/devlogs?${p}`);
    feed.append(...data.devlogs.map(item));
    cursor = data.next;
    more.hidden = !cursor;
    if (!feed.children.length && data.gallery && !data.gallery.open) {
      feed.append(h('div', { class: 'empty' }, h('h3', {}, galleryText(data.gallery)), h('p', { class: 'muted' }, 'Then everyone’s devlogs show here. You can still post devlogs on your game’s page.')));
    } else if (!feed.children.length) {
      feed.append(h('div', { class: 'empty' }, h('h3', {}, 'No devlogs yet.'), h('p', { class: 'muted' }, 'Post one from your game’s page.')));
    }
  } catch (e) {
    feed.append(h('div', { class: 'notice bad' }, e.message));
  }
}

more.addEventListener('click', load);
load();
