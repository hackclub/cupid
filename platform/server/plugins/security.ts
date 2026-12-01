// The security headers of the site's pages, as src/http.js gives them to
// everything else: a Content-Security-Policy that allows this site's own
// scripts and, by hash, the inline scripts Nuxt writes into each page. The
// sign-in pages keep their opener (the editor's sign-in window answers it),
// and the editor's pages get the editor's policy (it frames the player).
// In development, Vite's own scripts need more, so pages get none.

import { pageHeaders } from '~~/src/http.js';

const AUTH_PAGES = new Set(['/signin', '/signup', '/signed-in', '/editor-auth', '/hackatime-connected']);

export default defineNitroPlugin((nitroApp) => {
  if (import.meta.dev) return;
  nitroApp.hooks.hook('render:response', async (response, { event }) => {
    const { config } = await useCupidSite();
    const path = (event.path.split('?')[0] || '/').replace(/\/+$/, '') || '/';
    const html = typeof response.body === 'string' ? response.body : '';
    const kind = path === '/editor' || path.startsWith('/editor/') ? 'editor' : AUTH_PAGES.has(path) ? 'auth' : 'site';
    const headers = pageHeaders(kind, config, html);
    response.headers = { ...response.headers, ...headers, 'cache-control': 'no-cache' };
  });
});
