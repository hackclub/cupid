// The landing page: the rules from /api/config, the link to Heart Catcher,
// the sign-in link that turns into a link to the account, and a few games.

import { $, h, account, api, card, editorUrl, siteConfig, skeletons } from './site.js';

siteConfig().then((c) => {
  for (const el of document.querySelectorAll('[data-rate]')) el.textContent = String(c.ysws.heartsPerHour);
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
    let { games } = await api('/api/games?sort=shipped&limit=4');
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
