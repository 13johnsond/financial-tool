/** Pure number helpers for the charts (no DOM, no CSS), so they can be tested in Node. */
import { locale } from './i18n';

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

export interface Part { key: string; label: string; value: number }

/**
 * Biggest `keep` parts by value, then everything else folded into one "Other" part.
 * Parts with value <= 0 are dropped. Never more than keep + 1 colors on screen.
 */
export function topParts(parts: Part[], keep: number, otherLabel: string): Part[] {
  const pos = parts.filter((p) => p.value > 0).sort((a, b) => b.value - a.value);
  if (pos.length <= keep + 1) return pos;
  const rest = pos.slice(keep).reduce((sum, p) => sum + p.value, 0);
  return [...pos.slice(0, keep), { key: '__other', label: otherLabel, value: rest }];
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
    return new Intl.NumberFormat(locale(), { style: 'currency', currency, notation: 'compact', minimumFractionDigits: 0, maximumFractionDigits: Math.abs(v) < 1000 ? 0 : 1 }).format(v);
  } catch {
    return `${Math.round(v)} ${currency}`;
  }
}

