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
  const light = p === 'light' || (p === 'auto' && globalThis.matchMedia?.('(prefers-color-scheme: light)').matches);
  document.querySelector('meta[name="theme-color"]')?.setAttribute('content', light ? BAR_COLORS.light : BAR_COLORS.dark);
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
