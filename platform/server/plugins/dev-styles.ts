// Dev only. Nuxt's dev server puts every stylesheet it has loaded so far on
// every page (collectDevCss in @nuxt/vite-builder): once you open the editor,
// its styles restyle the site, and once you open a site page, site.css
// restyles the editor. The production build splits styles by page, so it
// doesn't need this. Each page here keeps its own stylesheets and loses the
// other pages'.

const EDITOR_CSS = /\/editor\/(?:editor|portal|assets\/assets)\.css/;
const POPOUT_CSS = /\/pages\/editor\/popout\.vue\?vue&(?:amp;)?type=style/;
const SITE_CSS = /\/assets\/css\/site\.css/;
const ALL = [EDITOR_CSS, POPOUT_CSS, SITE_CSS];
const STYLESHEET = /<link\b[^>]*\brel="stylesheet"[^>]*>/g;

/** The stylesheets that belong to this path: the editor's, the popout's, or the site's. */
function own(path: string) {
  if (path === '/editor') return EDITOR_CSS;
  if (path === '/editor/popout') return POPOUT_CSS;
  return SITE_CSS;
}

export default defineNitroPlugin((nitroApp) => {
  if (!import.meta.dev) return;
  nitroApp.hooks.hook('render:html', (html, { event }) => {
    const keep = own(event.path.split('?')[0].replace(/\/+$/, ''));
    const drop = ALL.filter((re) => re !== keep);
    html.head = html.head.map((chunk) => chunk.replace(STYLESHEET, (tag) => (drop.some((re) => re.test(tag)) ? '' : tag)));
  });
});
