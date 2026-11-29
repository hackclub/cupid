// Someone's profile: their name, numbers and games.

import { $, h, api, avatar, card, skeletons, hoursText, timeAgo, chip, likes } from './site.js';

const username = decodeURIComponent(location.pathname.split('/')[2] || '');

async function main() {
  const grid = $('#games');
  grid.replaceChildren(...skeletons(4));
  let user;
  try {
    ({ user } = await api(`/api/users/${encodeURIComponent(username)}`));
  } catch (e) {
    $('#profile-head').replaceChildren(h('h1', {}, 'Nobody here'), h('p', { class: 'lead' }, e.message));
    grid.replaceChildren();
    return;
  }
  document.title = `${user.displayName} · Cupid`;
  $('#profile-head').replaceChildren(avatar(user, true),
    h('div', {}, h('h1', {}, user.displayName),
      h('p', { class: 'muted mt-8' }, `@${user.username} · joined ${timeAgo(user.createdAt)}`,
        user.likes ? h('span', { class: 'like-count' }, ` · ${likes(user.likes)}`) : null, ' ', user.role ? chip(user.role, 'violet') : null)));
  const stat = (v, l) => h('div', { class: 'stat' }, h('b', {}, v), h('span', {}, l));
  $('#profile-stats').replaceChildren(stat(String(user.games), 'games'), stat(String(user.ships), 'ships approved'), stat(hoursText(user.hours), 'shipped'));
  const { games } = await api(`/api/games?user=${encodeURIComponent(user.username)}&limit=48`);
  grid.replaceChildren(...games.map((g) => card(g, { showOwner: false })));
  if (!games.length) grid.replaceChildren(h('div', { class: 'empty' }, h('h3', {}, 'No games yet.')));
}

main();
