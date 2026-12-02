// The reference pages, in order: web/docs/index.json (#docs is that folder:
// nuxt.config.ts). Their text is in content.ts.

export interface DocInfo {
  slug: string;
  title: string;
  summary: string;
}

const found = import.meta.glob<DocInfo[]>('#docs/index.json', { eager: true, import: 'default' });
const list = Object.values(found)[0];

export const docs: DocInfo[] = Array.isArray(list)
  ? list.filter((d) => d && typeof d.slug === 'string' && /^[a-z0-9-]+$/.test(d.slug) && typeof d.title === 'string')
  : [];
