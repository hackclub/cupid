// The guides, in the order to read them: web/guides/index.json (#guides is
// that folder: nuxt.config.ts). The list is small, so it comes with the
// pages; the guides themselves are in content.ts.

export interface GuideInfo {
  slug: string;
  title: string;
  summary: string;
  level: string;
  minutes: number;
  /** The editor example (web/examples/<id>) that the guide's last step is. */
  example?: string;
}

const found = import.meta.glob<GuideInfo[]>('#guides/index.json', { eager: true, import: 'default' });
const list = Object.values(found)[0];

export const guides: GuideInfo[] = Array.isArray(list)
  ? list.filter((g) => g && typeof g.slug === 'string' && /^[a-z0-9-]+$/.test(g.slug) && typeof g.title === 'string')
  : [];

/** How long a guide takes, in words: "40 minutes", "1 hour 30 minutes". */
export function duration(minutes: number): string {
  const m = Math.max(1, Math.round(Number(minutes) || 0));
  const hours = Math.floor(m / 60);
  const rest = m % 60;
  const words = (n: number, unit: string) => `${n} ${unit}${n === 1 ? '' : 's'}`;
  if (!hours) return words(m, 'minute');
  return rest ? `${words(hours, 'hour')} ${words(rest, 'minute')}` : words(hours, 'hour');
}
