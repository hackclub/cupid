// Formatting for the pages: counts, hours, sizes, times, and the shade a
// name gets when there's no picture.

export function formatCount(n: number): string {
  if (n < 1000) return String(n);
  if (n < 1e6) return `${(n / 1000).toFixed(n < 10000 ? 1 : 0).replace(/\.0$/, '')}k`;
  return `${(n / 1e6).toFixed(1).replace(/\.0$/, '')}M`;
}

export const plays = (n: number) => `${formatCount(n)} play${n === 1 ? '' : 's'}`;
export const likes = (n: number) => `${formatCount(n)} like${n === 1 ? '' : 's'}`;

/** The heading on the gallery's pages while it's closed (an admin opens it). */
export function galleryText(): string {
  return 'The gallery isn’t open yet.';
}

export function hoursText(h: number | null | undefined): string {
  if (h == null) return '–';
  if (h < 1) return `${Math.round(h * 60)} min`;
  return `${Math.round(h * 10) / 10} h`;
}

export const secondsToHours = (s: number | null | undefined) => Math.round(((s || 0) / 3600) * 10) / 10;

/**
 * About how many approved hours an item costs, from the best reviewer
 * multiplier to none: "2–3.5 hrs". Under 10 hours it rounds to half hours.
 */
export function hoursRange(price: number, coinsPerHour: number, maxMultiplier: number): string {
  if (!price || !coinsPerHour) return '';
  const round = (h: number) => (h < 10 ? Math.max(0.5, Math.round(h * 2) / 2) : Math.round(h));
  const low = round(price / (coinsPerHour * Math.max(1, maxMultiplier)));
  const high = round(price / coinsPerHour);
  return `${low === high ? low : `${low}–${high}`} hrs`;
}

export function formatBytes(n: number): string {
  if (n < 1024) return `${n} B`;
  if (n < 1024 * 1024) return `${Math.round(n / 1024)} KB`;
  return `${(n / 1024 / 1024).toFixed(1)} MB`;
}

export function timeAgo(t: number): string {
  const s = Math.round((Date.now() - t) / 1000);
  if (s < 60) return 'just now';
  const m = Math.round(s / 60);
  if (m < 60) return `${m} min ago`;
  const hr = Math.round(m / 60);
  if (hr < 24) return `${hr} h ago`;
  const d = Math.round(hr / 24);
  if (d < 30) return `${d} day${d === 1 ? '' : 's'} ago`;
  return new Date(t).toLocaleDateString(undefined, { year: 'numeric', month: 'short', day: 'numeric' });
}

/** One of six colors for a name or id, the same every time. */
export function shadeOf(text: string): number {
  let hash = 0;
  for (const c of String(text)) hash = (hash * 31 + c.charCodeAt(0)) >>> 0;
  return hash % 6;
}

/** The first letter or digit of a name, for a picture that isn't there. */
export function initialOf(name: string): string {
  return [...(String(name).match(/[\p{L}\p{N}]/u)?.[0] || '?')][0] ?? '?';
}

export const STATUS_CHIP: Record<string, [string, string]> = {
  pending: ['Waiting for review', 'yellow'],
  approved: ['Approved', 'green'],
  rejected: ['Needs changes', 'bad'],
  final: ['Rejected', 'bad'],
  fulfilled: ['Sent', 'green'],
};

/** A ship's key in STATUS_CHIP: 'final' when an admin rejected its game for good. */
export const shipStatus = (s: { status: string; final?: boolean }) => (s.final ? 'final' : s.status);

/** A shop order's status as you see it on your account (a rejected order is refunded). */
export const ORDER_STATUS: Record<string, [string, string]> = {
  pending: ['Pending', 'yellow'],
  fulfilled: ['Sent', 'green'],
  rejected: ['Refunded', 'bad'],
};
