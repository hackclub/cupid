// Helpers for Admin › Overview (components/analytics/): number formats,
// days and weeks, chart ticks and colors, and the CSV downloads.

/**
 * Chart colors, in this order (checked with the dataviz validator: every
 * adjacent pair stays apart under color blindness; orange is under 3:1 on
 * white, so every chart has its numbers as a table too).
 */
export const SERIES = ['#1f6fd1', '#d6286b', '#f08a1c', '#2a8019', '#6a45c2'];
/** For values that mean something (NPS): bad, neutral, good. */
export const POLES = { bad: '#c4271e', neutral: '#b9b2c6', good: '#1f6fd1' };

export const num = (n: number | null | undefined, digits = 0) =>
  n == null || Number.isNaN(n) ? '–' : n.toLocaleString('en-US', { maximumFractionDigits: digits });
export const fixed = (n: number | null | undefined, digits = 2) =>
  n == null || Number.isNaN(n) ? '–' : n.toLocaleString('en-US', { minimumFractionDigits: digits, maximumFractionDigits: digits });
export const pct = (f: number | null | undefined, digits = 0) => (f == null || Number.isNaN(f) ? '–' : `${(f * 100).toFixed(digits)}%`);
export const hrs = (h: number | null | undefined) => (h == null ? '–' : `${num(h, h < 100 ? 1 : 0)} h`);
export const days = (d: number | null | undefined) => (d == null ? '–' : `${num(d, d < 10 ? 1 : 0)} day${d === 1 ? '' : 's'}`);
export const countOf = (n: number, one: string, many = `${one}s`) => `${num(n)} ${n === 1 ? one : many}`;
/** Dollars formatted with exact cents (or whole dollars for large approximate totals). */
export const dollars = (n: number | null | undefined, alwaysCents = false) =>
  n == null || Number.isNaN(n) ? '–' : `$${alwaysCents || Math.abs(n) < 100 ? fixed(n, 2) : num(n, 0)}`;
/** Hours as "40 min", "5.2 h" or "3.1 days". */
export function waitText(h: number | null | undefined): string {
  if (h == null) return '–';
  if (h < 1) return `${Math.round(h * 60)} min`;
  if (h < 48) return `${num(h, 1)} h`;
  return `${num(h / 24, 1)} days`;
}

const MONTHS = ['Jan', 'Feb', 'Mar', 'Apr', 'May', 'Jun', 'Jul', 'Aug', 'Sep', 'Oct', 'Nov', 'Dec'];
/** "2026-12-07" → "Dec 7". */
export const shortDay = (day: string) => `${MONTHS[Number(day.slice(5, 7)) - 1]} ${Number(day.slice(8, 10))}`;
export const weekLabel = (start: string) => `Week of ${shortDay(start)}`;
export const todayUtc = () => new Date().toISOString().slice(0, 10);
export const addDays = (day: string, n: number) => new Date(Date.parse(`${day}T00:00:00Z`) + n * 86400_000).toISOString().slice(0, 10);

/** The change from then to now, as a fraction; null when there's nothing to compare with. */
export const change = (now: number | null | undefined, then: number | null | undefined) =>
  now == null || then == null || then === 0 ? null : (now - then) / then;

/** Round tick values from 0 to at least max: whole numbers for counts. */
export function niceTicks(max: number, count = 4, integer = false): number[] {
  if (!(max > 0)) return [0, 1];
  const raw = max / count;
  const mag = 10 ** Math.floor(Math.log10(raw));
  let step = [1, 2, 5, 10].map((m) => m * mag).find((s) => s >= raw) ?? 10 * mag;
  if (integer) step = Math.max(1, Math.round(step));
  const out: number[] = [];
  for (let v = 0; v < max + step * 0.999; v += step) out.push(Math.round(v * 1000) / 1000);
  return out.length > 1 ? out : [0, step];
}

/** A path for a bar whose top corners are rounded (the baseline stays square). */
export function roundedTop(x: number, y: number, w: number, h: number, r = 4): string {
  if (h <= 0 || w <= 0) return '';
  const k = Math.min(r, w / 2, h);
  return `M${x},${y + h}V${y + k}Q${x},${y} ${x + k},${y}H${x + w - k}Q${x + w},${y} ${x + w},${y + k}V${y + h}Z`;
}

/** Downloads rows as a CSV file. Cells that start like a formula get a ' first. */
export function downloadCsv(name: string, header: string[], rows: (string | number | null | undefined)[][]) {
  const cell = (v: string | number | null | undefined) => {
    let s = v == null ? '' : String(v);
    if (/^[=+\-@\t\r]/.test(s)) s = `'${s}`;
    return /[",\n]/.test(s) ? `"${s.replace(/"/g, '""')}"` : s;
  };
  const text = [header, ...rows].map((r) => r.map(cell).join(',')).join('\n');
  const url = URL.createObjectURL(new Blob([text], { type: 'text/csv' }));
  const a = document.createElement('a');
  a.href = url;
  a.download = name;
  a.click();
  setTimeout(() => URL.revokeObjectURL(url), 1000);
}
