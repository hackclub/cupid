// The API, signing in (/auth/), the editor and the player are the site's own
// server code (src/server.js), with its own security headers, CORS, limits
// and errors. Everything else is a page, which Nuxt renders (app/).

import { handleWeb, isSitePath } from '~~/src/server.js';

export default defineEventHandler(async (event) => {
  const path = event.path.split('?')[0] || '/';
  if (!isSitePath(path)) return;
  const { config } = await useCupidSite();
  const response = await handleWeb(config, toWebRequest(event), {
    peer: event.node.req.socket?.remoteAddress,
    forwardedFor: getRequestHeader(event, 'x-forwarded-for'),
    host: getRequestHeader(event, 'x-forwarded-host') || getRequestHeader(event, 'host'),
  });
  if (response) return response;
});
