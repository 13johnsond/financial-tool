/**
 * Look of the app: the futuristic dark theme by default, or light, or matching the phone.
 * Stored in localStorage (not IndexedDB) so it applies before the first screen draws.
 */
export type ThemePref = 'dark' | 'light' | 'auto';
export const THEME_KEY = 'theme';

export function themePref(): ThemePref {
  try {
    const v = globalThis.localStorage?.getItem(THEME_KEY);
    return v === 'light' || v === 'auto' ? v : 'dark';
  } catch {
    return 'dark';
  }
}

const BAR_COLORS = { dark: '#060912', light: '#f2f5fa' };

/** Sets data-theme on <html> and the iPhone status bar color. */
export function applyTheme(p: ThemePref = themePref()): void {
  if (typeof document === 'undefined') return;
  document.documentElement.dataset.theme = p;
  document.querySelector('meta[name="theme-color"]')?.setAttribute('content', isLightNow(p) ? BAR_COLORS.light : BAR_COLORS.dark);
  applyAppearance();
}

export function setThemePref(p: ThemePref): void {
  try {
    if (p === 'dark') localStorage.removeItem(THEME_KEY); else localStorage.setItem(THEME_KEY, p);
  } catch { /* storage blocked: stays dark */ }
  applyTheme(p);
}

let watching = false;
/** Follow the phone switching between light and dark while the app is open (only matters for "auto"). */
export function watchSystemTheme(): void {
  if (watching || typeof matchMedia === 'undefined') return;
  watching = true;
  matchMedia('(prefers-color-scheme: light)').addEventListener?.('change', () => applyTheme());
}

// ---------- Accent color, text size and compact view (Settings > Appearance) ----------
// Kept on this device only, in localStorage like the theme, so they apply before the first screen draws.

export type AccentPref = 'cyan' | 'violet' | 'blue' | 'green' | 'pink' | 'orange';
export type TextSizePref = 'small' | 'default' | 'large' | 'xlarge';
export const ACCENT_KEY = 'accent';
export const TEXT_SIZE_KEY = 'textSize';
export const COMPACT_KEY = 'compact';

interface AccentColors { accent: string; accent2: string; text: string }
/**
 * Each accent has a dark-theme and a light-theme version. Dark: bright enough for 4.5:1 on the dark
 * cards, with dark text on accent buttons. Light: deep enough for 4.5:1 on white, with white text.
 * Cyan is the original look, so choosing it removes every override.
 */
export const ACCENTS: Record<AccentPref, { dark: AccentColors; light: AccentColors }> = {
  cyan: { dark: { accent: '#22d3ee', accent2: '#a78bfa', text: '#02141a' }, light: { accent: '#0e7c99', accent2: '#6d4fd8', text: '#ffffff' } },
  violet: { dark: { accent: '#a78bfa', accent2: '#f472b6', text: '#140a2e' }, light: { accent: '#6d4fd8', accent2: '#c0307a', text: '#ffffff' } },
  blue: { dark: { accent: '#60a5fa', accent2: '#a78bfa', text: '#04122a' }, light: { accent: '#2563eb', accent2: '#6d4fd8', text: '#ffffff' } },
  green: { dark: { accent: '#34e0a1', accent2: '#22d3ee', text: '#03190f' }, light: { accent: '#0f7a54', accent2: '#0e7c99', text: '#ffffff' } },
  pink: { dark: { accent: '#f472b6', accent2: '#a78bfa', text: '#2a0716' }, light: { accent: '#c0307a', accent2: '#6d4fd8', text: '#ffffff' } },
  orange: { dark: { accent: '#fb923c', accent2: '#f472b6', text: '#2a1100' }, light: { accent: '#b2500e', accent2: '#c0307a', text: '#ffffff' } },
};
export const TEXT_SIZES: Record<TextSizePref, number> = { small: 0.9, default: 1, large: 1.15, xlarge: 1.3 };

function readKey(key: string): string | null {
  try { return globalThis.localStorage?.getItem(key) ?? null; } catch { return null; }
}
function writeKey(key: string, value: string | null): void {
  try { if (value === null) localStorage.removeItem(key); else localStorage.setItem(key, value); } catch { /* storage blocked: default look */ }
}

export function accentPref(): AccentPref {
  const v = readKey(ACCENT_KEY);
  return v && v in ACCENTS ? v as AccentPref : 'cyan';
}
export function textSizePref(): TextSizePref {
  const v = readKey(TEXT_SIZE_KEY);
  return v && v in TEXT_SIZES ? v as TextSizePref : 'default';
}
export function compactPref(): boolean {
  return readKey(COMPACT_KEY) === '1';
}

/** True when the light colors are showing (Light, or Match phone with the phone in light mode). */
export function isLightNow(p: ThemePref = themePref()): boolean {
  return p === 'light' || (p === 'auto' && !!globalThis.matchMedia?.('(prefers-color-scheme: light)').matches);
}

/** Puts the accent, text size and compact choices on <html>. Called by applyTheme too, since the accent depends on light/dark. */
export function applyAppearance(): void {
  if (typeof document === 'undefined') return;
  const root = document.documentElement;
  const accent = accentPref();
  for (const [prop, key] of [['--accent', 'accent'], ['--accent2', 'accent2'], ['--accent-text', 'text']] as const) {
    if (accent === 'cyan') root.style.removeProperty(prop);
    else root.style.setProperty(prop, ACCENTS[accent][isLightNow() ? 'light' : 'dark'][key]);
  }
  const size = textSizePref();
  if (size === 'default') root.style.removeProperty('--ui-zoom'); else root.style.setProperty('--ui-zoom', String(TEXT_SIZES[size]));
  if (compactPref()) root.dataset.density = 'compact'; else delete root.dataset.density;
}

export function setAccentPref(p: AccentPref): void { writeKey(ACCENT_KEY, p === 'cyan' ? null : p); applyAppearance(); }
export function setTextSizePref(p: TextSizePref): void { writeKey(TEXT_SIZE_KEY, p === 'default' ? null : p); applyAppearance(); }
export function setCompactPref(on: boolean): void { writeKey(COMPACT_KEY, on ? '1' : null); applyAppearance(); }
