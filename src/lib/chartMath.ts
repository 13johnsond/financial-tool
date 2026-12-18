/** Pure number helpers for the charts (no DOM, no CSS), so they can be tested in Node. */
import { locale } from './i18n';
import { formatWithStyle } from './format';

/** Round axis ticks that cover [min, max], always including 0 when the range crosses it. */
export function niceTicks(min: number, max: number, count = 4): number[] {
  if (!Number.isFinite(min) || !Number.isFinite(max)) return [0];
  if (min > max) [min, max] = [max, min];
  if (min === max) {
    if (min === 0) return [0, 1];
    const pad = Math.abs(min) * 0.1;
    min -= pad; max += pad;
  }
  const raw = (max - min) / Math.max(1, count);
  const mag = Math.pow(10, Math.floor(Math.log10(raw)));
  const step = [1, 2, 2.5, 5, 10].map((m) => m * mag).find((st) => st >= raw) ?? 10 * mag;
  const lo = Math.floor(min / step) * step;
  const hi = Math.ceil(max / step) * step;
  const out: number[] = [];
  for (let v = lo; v <= hi + step / 2; v += step) out.push(Math.round(v / step) * step);
  return out.map((v) => (Object.is(v, -0) ? 0 : v));
}

export interface Part {
  key: string;
  label: string;
  value: number;
  /** A color the user picked for this part (#rrggbb); none = colored by position. */
  color?: string;
  /** For the folded "smaller categories" part: what it is made of, biggest first. */
  members?: Part[];
}

/** Key of the part that topParts folds the small parts into. */
export const OTHER_KEY = '__other';

/**
 * Biggest `keep` parts by value, then everything else folded into one "Other" part.
 * Parts with value <= 0 are dropped. Never more than keep + 1 colors on screen.
 */
export function topParts(parts: Part[], keep: number, otherLabel: string): Part[] {
  const pos = parts.filter((p) => p.value > 0).sort((a, b) => b.value - a.value);
  if (pos.length <= keep + 1) return pos;
  const members = pos.slice(keep);
  const rest = members.reduce((sum, p) => sum + p.value, 0);
  return [...pos.slice(0, keep), { key: OTHER_KEY, label: otherLabel, value: rest, members }];
}

/** Index of the data point nearest to x (in plot pixels) for `n` evenly spaced points across `width`. */
export function nearestIndex(x: number, width: number, n: number): number {
  if (n <= 1 || width <= 0) return 0;
  return Math.max(0, Math.min(n - 1, Math.round((x / width) * (n - 1))));
}

/** Short money for axis labels: "$12K", "1,2 M €". Values in cents. */
export function compactMoney(cents: number, currency: string): string {
  const v = cents / 100;
  try {
    return formatWithStyle(new Intl.NumberFormat(locale(), { style: 'currency', currency, notation: 'compact', minimumFractionDigits: 0, maximumFractionDigits: Math.abs(v) < 1000 ? 0 : 1 }), v);
  } catch {
    return `${Math.round(v)} ${currency}`;
  }
}


export interface Arc { start: number; end: number }

/**
 * Start and end angles (radians, 0 = 12 o'clock, clockwise) for each part of a donut.
 * Each slice gets at least `minAngle` so a tiny category can still be seen and tapped; the space
 * comes out of the big slices. `gap` is left empty after every slice when there is more than one.
 */
export function donutArcs(values: number[], gap = 0.03, minAngle = 0.07): Arc[] {
  const vals = values.map((v) => (Number.isFinite(v) && v > 0 ? v : 0));
  const total = vals.reduce((a, b) => a + b, 0);
  if (total <= 0 || !vals.length) return vals.map(() => ({ start: 0, end: 0 }));
  const nonZero = vals.filter((v) => v > 0).length;
  const g = nonZero > 1 ? gap : 0;
  const free = Math.PI * 2 - g * nonZero;
  // Raise tiny slices to minAngle, then share what is left among the others by value.
  let sizes = vals.map((v) => (v / total) * free);
  const small = sizes.map((a, i) => vals[i]! > 0 && a < minAngle);
  const smallCount = small.filter(Boolean).length;
  if (smallCount && smallCount < nonZero && smallCount * minAngle < free / 2) {
    const bigTotal = vals.reduce((a, v, i) => a + (small[i] ? 0 : v), 0);
    const bigFree = free - smallCount * minAngle;
    sizes = vals.map((v, i) => (v <= 0 ? 0 : small[i] ? minAngle : (v / bigTotal) * bigFree));
  }
  const out: Arc[] = [];
  let a = 0;
  for (const size of sizes) {
    if (size <= 0) { out.push({ start: a, end: a }); continue; }
    out.push({ start: a, end: a + size });
    a += size + g;
  }
  return out;
}

/** Share of the total as a whole percent for display: "<1" for tiny but non-zero shares. */
export function percentLabel(value: number, total: number): string {
  if (total <= 0 || value <= 0) return '0';
  const pct = (value / total) * 100;
  return pct < 1 ? '<1' : String(Math.round(pct));
}
