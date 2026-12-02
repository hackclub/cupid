// The guides' text, code and pictures' sizes (web/guides/), bundled when
// the site is built, and guidePage(), which renders a guide for its page.
// Only the server uses this (components/GuideArticle.server.vue).

import { renderGuide, stepFolder } from './markdown.js';
import { guides, type GuideInfo } from './list';

export interface GuideSection {
  id: string;
  /** The heading's text ("Step 3: Draw Cupid"). */
  text: string;
  /** The step's number, or null for a section that isn't a step. */
  step: number | null;
  /** The heading's text without "Step 3: ". */
  title: string;
}

export interface GuidePage {
  html: string;
  toc: GuideSection[];
  next: GuideInfo | null;
}

type Size = { width: number; height: number } | null;

const texts = import.meta.glob<string>('#guides/*/guide.md', { eager: true, query: '?raw', import: 'default' });
const steps = import.meta.glob<string>('#guides/*/steps/*/*.lua', { eager: true, query: '?raw', import: 'default' });
// {width, height} from each PNG's header (the guide-image-size plugin in nuxt.config.ts).
const sizes = import.meta.glob<Size>('#guides/*/images/**/*.png', { eager: true, query: '?guide-image-size', import: 'default' });

/** Files by their path in the guides' folder: "first-game/steps/03/main.lua". */
function byPath<T>(found: Record<string, T>): Map<string, T> {
  const out = new Map<string, T>();
  for (const [key, value] of Object.entries(found)) {
    const m = /[^/]+\/(?:guide\.md|steps\/\d+\/[^/]+|images\/.+)$/.exec(key);
    if (m) out.set(m[0], value);
  }
  return out;
}

const files = { texts: byPath(texts), steps: byPath(steps), sizes: byPath(sizes) };
const rendered = new Map<string, GuidePage>();

/** A guide's HTML, its sections and the guide after it; null if there's no such guide. */
export function guidePage(slug: string): GuidePage | null {
  const i = guides.findIndex((g) => g.slug === slug);
  const source = files.texts.get(`${slug}/guide.md`);
  if (i < 0 || source === undefined) return null;
  let page = rendered.get(slug);
  if (!page) {
    const r = renderGuide(source, {
      slug,
      file: (step: number, name: string) => files.steps.get(`${slug}/steps/${stepFolder(step)}/${name}`),
      imageSize: (path: string) => files.sizes.get(`${slug}/${path}`) ?? undefined,
    });
    page = { html: r.html, toc: r.toc, next: guides[i + 1] ?? null };
    rendered.set(slug, page);
  }
  return page;
}
