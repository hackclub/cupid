// The site (cupid.hackclub.com). Nuxt renders its pages (app/); Nuxt's
// server also runs the site's own code for the API, signing in, the editor
// and the player (server/ hands those requests to src/).

export default defineNuxtConfig({
  compatibilityDate: '2026-11-01',
  devtools: { enabled: false },
  telemetry: false,

  // The design tokens are shared with the editor (web/shared/); site.css is
  // the 2000s game-portal skin on top of them.
  css: ['~~/../web/shared/tokens.css', '~/assets/css/site.css'],
  // Styles go in files, not in <style> tags in each page.
  features: { inlineStyles: false },

  app: {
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

  nitro: { preset: 'node-server' },
});
