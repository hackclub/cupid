// The landing page: floating hearts, the rules from /api/config, fresh
// games, and the sign-in button turning into "Your account".

import { $, h, account, api, card, siteConfig, skeletons } from './site.js';

const host = $('#hero-hearts');
if (host && !matchMedia('(prefers-reduced-motion: reduce)').matches) {
  const colors = ['#fff', '#ffd43b', '#111014', '#fff', '#8b5cf6'];
  for (let i = 0; i < 16; i++) {
    const s = h('span', {}, '♥');
    s.style.left = `${Math.random() * 100}%`;
    s.style.setProperty('--s', `${16 + Math.random() * 46}px`);
    s.style.setProperty('--d', `${8 + Math.random() * 10}s`);
    s.style.setProperty('--delay', `${-Math.random() * 18}s`);
    s.style.setProperty('--r', `${(Math.random() - 0.5) * 120}deg`);
    s.style.setProperty('--c', colors[i % colors.length]);
    host.append(s);
  }
}

siteConfig().then((c) => {
  for (const el of document.querySelectorAll('[data-rate]')) el.textContent = String(c.ysws.heartsPerHour);
  for (const el of document.querySelectorAll('[data-min]')) el.textContent = String(c.ysws.shipMinHours);
}).catch(() => {});

account().then((user) => {
  const b = $('#hero-signin');
  if (user && b) {
    b.textContent = 'Your account';
    b.href = '/account';
  }
});

const grid = $('#fresh-games');
grid.replaceChildren(...skeletons(8));
(async () => {
  try {
    let { games } = await api('/api/games?sort=shipped&limit=8');
    if (games.length < 4) games = (await api('/api/games?sort=new&limit=8')).games;
    if (!games.length) {
      grid.replaceWith(h('div', { class: 'empty' }, h('h3', {}, 'No games yet.'), h('p', { class: 'muted' }, 'Yours could be the first one here.')));
      return;
    }
    grid.replaceChildren(...games.map((g) => card(g)));
  } catch {
    grid.replaceChildren();
  }
})();
