import { randomUUID } from 'node:crypto';
import { existsSync, readFileSync } from 'node:fs';
import { resolve } from 'node:path';
import { fileURLToPath } from 'node:url';

// Each build's scripts and styles go in a folder of their own. Browsers keep
// them for a year, and a build can change what a file holds without changing
// its name: a script cached from an earlier build would load that build's
// styles, or ask for a stylesheet that no longer exists.
const BUILD = randomUUID().slice(0, 8);

// The guides (web/guides/, #guides in the code): the guides' pages bundle
// their text and code (app/guides/), and the folder is served at
// /guide-files for their pictures (/guide-files/<slug>/images/…). The page
// tests build the site with their own guides
// (tools/platform-tests/fixtures/guides) through CUPID_GUIDES_DIR.
const GUIDES = process.env.CUPID_GUIDES_DIR ? resolve(process.env.CUPID_GUIDES_DIR) : fileURLToPath(new URL('../web/guides', import.meta.url));
// The reference pages (web/docs/, #docs in the code), bundled the same way.
const DOCS = fileURLToPath(new URL('../web/docs', import.meta.url));

// import 'x.png?guide-image-size': the picture's {width, height}, read from
// its PNG header, so the guides' <img> tags hold their size.
const guideImageSize = {
  name: 'cupid-guide-image-size',
  enforce: 'pre' as const,
  load(id: string) {
    if (!id.endsWith('?guide-image-size')) return;
    const png = readFileSync(id.slice(0, -'?guide-image-size'.length));
    const ok = png.length >= 24 && png.toString('latin1', 1, 4) === 'PNG' && png.toString('latin1', 12, 16) === 'IHDR';
    return `export default ${JSON.stringify(ok ? { width: png.readUInt32BE(16), height: png.readUInt32BE(20) } : null)};`;
  },
};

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

  alias: { '#guides': GUIDES, '#docs': DOCS },

  // tokens.css, the guides and the docs are outside platform/.
  vite: { server: { fs: { allow: ['..'] } }, plugins: [guideImageSize] },

  nitro: {
    preset: 'node-server',
    // The editor's examples (web/examples/), which the editor and the seed
    // script share, and the guides, for their pictures.
    publicAssets: [
      { dir: fileURLToPath(new URL('../web/examples', import.meta.url)), baseURL: '/editor/examples', maxAge: 0 },
      ...(existsSync(GUIDES) ? [{ dir: GUIDES, baseURL: '/guide-files', maxAge: 0 }] : []),
      // cupid.lua itself, at /docs/cupid.lua, for people who want their own
      // copy. fallthrough: the docs' pages are under /docs too.
      { dir: fileURLToPath(new URL('./app/editor/lua', import.meta.url)), baseURL: '/docs', maxAge: 0, fallthrough: true },
    ],
  },
});
