// Fetches rendered guide and doc pages from the site so the editor can show
// them inline without bundling the server-only markdown renderer.

import { guides } from '../guides/list.ts';
import { docs } from '../docs/list.ts';
import { siteUrl } from './store.js';

export { guides, docs };

const cache = new Map();

export function refPageUrl(kind, slug) {
  const base = siteUrl();
  const dir = kind === 'guide' ? 'guides' : 'docs';
  return `${base}/${dir}/${encodeURIComponent(slug)}`;
}

/**
 * Loads { title, html, toc: [{ id, text, sub }] } for a guide or doc slug.
 * Results are cached per session; failed requests are not cached so retries work.
 */
export function loadRefPage(kind, slug) {
  const key = `${kind}:${slug}`;
  if (cache.has(key)) return cache.get(key);

  const list = kind === 'guide' ? guides : docs;
  const meta = list.find((item) => item.slug === slug);
  const url = refPageUrl(kind, slug);

  const promise = fetch(url, { headers: { Accept: 'text/html' } })
    .then(async (res) => {
      if (!res.ok) throw new Error(`HTTP ${res.status}`);
      const raw = await res.text();
      const parsed = new DOMParser().parseFromString(raw, 'text/html');
      const article = parsed.querySelector('article.guide');
      if (!article) throw new Error('Could not read page content');

      // When the editor runs on another origin, prefix site-relative image paths.
      const base = siteUrl();
      if (base) {
        for (const img of article.querySelectorAll('img[src^="/"]')) {
          img.setAttribute('src', `${base}${img.getAttribute('src')}`);
        }
      }

      const toc = [...parsed.querySelectorAll('#guide-toc ol li')].map((li) => {
        const a = li.querySelector('a[href^="#"]');
        if (!a) return null;
        const id = a.getAttribute('href').slice(1);
        const text = (a.textContent || '').replace(/\s+/g, ' ').trim();
        return id && text ? { id, text, sub: li.classList.contains('sub') } : null;
      }).filter(Boolean);

      const title = parsed.querySelector('#guide-title')?.textContent?.trim() || meta?.title || slug;
      return { title, html: article.innerHTML, toc };
    })
    .catch((err) => {
      cache.delete(key);
      throw err;
    });

  cache.set(key, promise);
  return promise;
}
