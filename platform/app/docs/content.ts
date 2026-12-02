// The reference pages' text (web/docs/<slug>.md), bundled when the site is
// built, and docPage(), which renders one. They're written in the same
// small Markdown as the guides (app/guides/markdown.js), without steps.
// Only the server uses this (components/DocArticle.server.vue).

import { renderGuide } from '../guides/markdown.js';
import { docs } from './list';
export interface DocPage {
  html: string;
  /** Every ## and ### heading, for the contents: a reference is for jumping to one function. */
  toc: { id: string; text: string; level: number }[];
}

const texts = import.meta.glob<string>('#docs/*.md', { eager: true, query: '?raw', import: 'default' });
const bySlug = new Map(Object.entries(texts).map(([path, text]) => [path.split('/').pop()!.replace(/\.md$/, ''), text]));
const rendered = new Map<string, DocPage>();

/** A reference page's HTML and its sections; null if there's no such page. */
export function docPage(slug: string): DocPage | null {
  const source = bySlug.get(slug);
  if (!docs.some((d) => d.slug === slug) || source === undefined) return null;
  let page = rendered.get(slug);
  if (!page) {
    const r = renderGuide(source, { slug });
    page = { html: r.html, toc: r.headings.map((h: { id: string; text: string; level: number }) => ({ id: h.id, text: h.text, level: h.level })) };
    rendered.set(slug, page);
  }
  return page;
}
