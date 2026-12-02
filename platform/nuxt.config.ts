import { randomUUID } from 'node:crypto';
import { fileURLToPath } from 'node:url';

// Each build's scripts and styles go in a folder of their own. Browsers keep
// them for a year, and a build can change what a file holds without changing
// its name: a script cached from an earlier build would load that build's
// styles, or ask for a stylesheet that no longer exists.
const BUILD = randomUUID().slice(0, 8);

// The site (cupid.hackclub.com). Nuxt renders its pages (app/); Nuxt's
// server also runs the site's own code for the API, signing in, the editor
// and the player (server/ hands those requests to src/).

export default defineNuxtConfig({
  compatibilityDate: '2026-11-01',
  devtools: { enabled: false },
  telemetry: false,

  // The design tokens and the scrollbars are shared by the site and the
  // editor (web/shared/). The site's skin (site.css) comes with its layouts,
  // and the editor's (app/editor/*.css) with its page, so neither restyles
  // the other.
  css: ['~~/../web/shared/tokens.css', '~~/../web/shared/scrollbars.css'],
  // Styles go in files, not in <style> tags in each page.
  features: { inlineStyles: false },

  buildId: BUILD,
  app: {
    buildAssetsDir: `/_nuxt/${BUILD}/`,
    head: {
      htmlAttrs: { lang: 'en' },
      meta: [
        { name: 'viewport', content: 'width=device-width, initial-scale=1' },
        { name: 'color-scheme', content: 'light' },
      ],
      link: [
        { rel: 'icon', href: '/favicon.svg', type: 'image/svg+xml' },
        { rel: 'icon', href: '/favicon-32.png', sizes: '32x32', type: 'image/png' },
        { rel: 'apple-touch-icon', href: '/apple-touch-icon.png' },
      ],
    },
  },

  // tokens.css is outside platform/.
  vite: { server: { fs: { allow: ['..'] } } },

  nitro: {
    preset: 'node-server',
    // The editor's examples (web/examples/), which the editor and the seed
    // script share.
    publicAssets: [{ dir: fileURLToPath(new URL('../web/examples', import.meta.url)), baseURL: '/editor/examples', maxAge: 0 }],
  },
});
