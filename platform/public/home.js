// The landing page: the rules from /api/config, the link to Heart Catcher,
// the sign-in link that turns into a link to the account, and a few games.

import { $, h, account, api, card, editorUrl, galleryText, siteConfig, skeletons } from './site.js';

siteConfig().then((c) => {
  for (const el of document.querySelectorAll('[data-rate]')) el.textContent = String(c.ysws.coinsPerHour);
}).catch(() => {});

// Links that open one of the editor's examples.
for (const a of document.querySelectorAll('[data-template-link]')) a.href = `${editorUrl()}#template=${a.dataset.templateLink}`;

account().then((user) => {
  const link = $('#hero-signin');
  if (user && link) {
    link.textContent = 'or go to your account';
    link.href = '/account';
  }
});

const grid = $('#fresh-games');
grid.replaceChildren(...skeletons(4));
(async () => {
  try {
    let { games, gallery } = await api('/api/games?sort=shipped&limit=4');
    if (gallery && !gallery.open) {
      // Empty slots, one for each game that the gallery waits for (up to 4).
      const slots = Array.from({ length: Math.min(4, Math.max(1, gallery.opensAt - gallery.ships)) }, () => h('div', { class: 'slot' }, '?'));
      grid.replaceWith(h('div', {}, h('p', {}, galleryText(gallery), ' Yours could be one of them.'),
        h('div', { class: 'slots', 'aria-hidden': 'true' }, slots)));
      return;
    }
    if (games.length < 4) games = (await api('/api/games?sort=new&limit=4')).games;
    if (!games.length) {
      grid.replaceWith(h('p', { class: 'muted' }, 'There are no games here yet. Yours could be the first one.'));
      return;
    }
    grid.replaceChildren(...games.map((g) => card(g)));
  } catch {
    grid.replaceChildren();
  }
})();
