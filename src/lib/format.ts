/**
 * How amounts look: which thousands and decimal separators, and whether cents are shown.
 * Stored in localStorage (like the theme) because money is formatted synchronously everywhere
 * and these are per-device display choices. Symbol position and spacing still follow the language.
 */
export type NumberStyle = 'auto' | 'comma-dot' | 'dot-comma' | 'space-comma';
export const NUMBER_STYLE_KEY = 'numberFormat';
export const SHOW_CENTS_KEY = 'showCents';

const STYLES: NumberStyle[] = ['auto', 'comma-dot', 'dot-comma', 'space-comma'];

/** Group and decimal separators for each style ('auto' keeps what the language uses). */
export const SEPARATORS: Record<Exclude<NumberStyle, 'auto'>, { group: string; decimal: string }> = {
  'comma-dot': { group: ',', decimal: '.' },
  'dot-comma': { group: '.', decimal: ',' },
  'space-comma': { group: '\u00a0', decimal: ',' },
};

let cache: { style: NumberStyle; cents: boolean } | null = null;
let version = 0;

function read(): { style: NumberStyle; cents: boolean } {
  if (cache) return cache;
  let style: NumberStyle = 'auto', cents = true;
  try {
    const s = globalThis.localStorage?.getItem(NUMBER_STYLE_KEY) as NumberStyle | null;
    if (s && STYLES.includes(s)) style = s;
    cents = globalThis.localStorage?.getItem(SHOW_CENTS_KEY) !== 'no';
  } catch { /* storage blocked: defaults */ }
  return (cache = { style, cents });
}

export const numberStyle = (): NumberStyle => read().style;
export const showCents = (): boolean => read().cents;
/** Changes every time a format setting changes, so formatter caches know to rebuild. */
export const formatVersion = (): number => version;

export function setNumberStyle(s: NumberStyle): void {
  try { if (s === 'auto') localStorage.removeItem(NUMBER_STYLE_KEY); else localStorage.setItem(NUMBER_STYLE_KEY, s); } catch { /* ignore */ }
  cache = null; version++;
}
export function setShowCents(on: boolean): void {
  try { if (on) localStorage.removeItem(SHOW_CENTS_KEY); else localStorage.setItem(SHOW_CENTS_KEY, 'no'); } catch { /* ignore */ }
  cache = null; version++;
}

/** Formats with `f`, then swaps in the chosen separators. */
export function formatWithStyle(f: Intl.NumberFormat, value: number, style: NumberStyle = numberStyle()): string {
  if (style === 'auto') return f.format(value);
  const sep = SEPARATORS[style];
  return f.formatToParts(value).map((p) => (p.type === 'group' ? sep.group : p.type === 'decimal' ? sep.decimal : p.value)).join('');
}
