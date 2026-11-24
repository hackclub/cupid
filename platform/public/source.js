// A game's source, for anyone: its files, and text files shown with line
// numbers. This page is the YSWS "Code URL" for games without a repository.

import { $, h, api, formatBytes, copyButton, icon } from './site.js';

const id = location.pathname.split('/')[2];
const list = $('#files');
const viewer = $('#viewer');
let current = null;

async function show(file, button) {
  current = file.path;
  for (const b of list.querySelectorAll('button')) b.removeAttribute('aria-current');
  button.setAttribute('aria-current', 'true');
  const pre = h('pre', { class: 'code' }, 'Loading…');
  viewer.replaceChildren(pre);
  try {
    const res = await fetch(`/api/games/${id}/source/file?${new URLSearchParams({ path: file.path })}`);
    if (!res.ok) throw new Error((await res.json().catch(() => null))?.error || `Couldn't load this file (error ${res.status}).`);
    const text = await res.text();
    if (current !== file.path) return;
    const lines = text.replace(/\n$/, '').split('\n');
    pre.replaceChildren(...lines.map((l) => h('span', { class: 'ln' }, `${l}\n`)));
    viewer.replaceChildren(h('div', { class: 'row between mb-8' }, h('b', { class: 'mono' }, file.path), copyButton(text)), pre);
    history.replaceState(null, '', `#${encodeURIComponent(file.path)}`);
  } catch (e) {
    pre.textContent = e.message;
  }
}

async function main() {
  let data;
  try {
    data = await api(`/api/games/${id}/source`);
  } catch (e) {
    $('#source-head').replaceChildren(h('h1', {}, 'Not found'));
    $('#source-lead').textContent = e.message;
    return;
  }
  document.title = `${data.title} source · Cupid`;
  $('#source-head').replaceChildren(
    h('h1', {}, h('a', { href: `/play/${id}` }, data.title), h('span', { class: 'subtle' }, ' / source')),
    h('div', { class: 'row' }, h('a', { class: 'c-btn small', href: `/play/${id}` }, icon('play', 14), 'Play'),
      h('a', { class: 'c-btn small primary', href: `/api/games/${id}/game.love`, download: '' }, icon('download', 14), 'Download .love')));
  $('#source-lead').textContent = `This is version ${data.version}${data.owner ? ` by ${data.owner.displayName}` : ''}, with ${data.files.length} file${data.files.length === 1 ? '' : 's'}. It was made with Cupid and runs on LÖVE 12.`;
  const wanted = decodeURIComponent(location.hash.slice(1));
  let first = null;
  list.replaceChildren(...data.files.map((f) => {
    const b = h('button', { type: 'button', disabled: !f.text, title: f.text ? f.path : 'This isn’t a text file' }, h('span', {}, f.path), h('span', { class: 'size' }, formatBytes(f.size)));
    if (f.text) {
      b.addEventListener('click', () => show(f, b));
      if (!first || f.path === wanted) first = [f, b];
    }
    return b;
  }));
  if (first) show(...first);
}

main();
