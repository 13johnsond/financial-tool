/**
 * Translations. English text is the key: t('Add account') returns the Spanish text when Spanish is on,
 * and falls back to the English text when a translation is missing.
 *
 * Placeholders: t('Saved {n} transactions', { n: 3 }). Use the same {names} in the Spanish text.
 * Language is chosen once at start-up (Settings > Language, default = the phone's language).
 * Changing it reloads the app, so module-level t() calls are fine.
 *
 * tests/i18n.test.ts checks that every t('...') in src/ has a Spanish entry with matching {placeholders}.
 */
import { ES } from './i18n.es';

export type Lang = 'en' | 'es';
export type LangPref = 'auto' | Lang;
export const LANG_KEY = 'lang';

/** Language from the device's preferred languages: Spanish if Spanish comes first, else English. */
export function detectLang(langs?: readonly string[]): Lang {
  const list = langs ?? (typeof navigator !== 'undefined' ? (navigator.languages?.length ? navigator.languages : [navigator.language]) : []);
  for (const l of list) {
    const code = (l ?? '').toLowerCase().slice(0, 2);
    if (code === 'es') return 'es';
    if (code === 'en') return 'en';
  }
  return 'en';
}

export function langPref(): LangPref {
  try {
    const v = globalThis.localStorage?.getItem(LANG_KEY);
    return v === 'en' || v === 'es' ? v : 'auto';
  } catch {
    return 'auto';
  }
}

export function setLangPref(p: LangPref): void {
  try {
    if (p === 'auto') localStorage.removeItem(LANG_KEY); else localStorage.setItem(LANG_KEY, p);
  } catch { /* storage blocked: stays on the default */ }
}

let current: Lang | null = null;

export function lang(): Lang {
  if (!current) { const p = langPref(); current = p === 'auto' ? detectLang() : p; }
  return current;
}

/** For tests. */
export function setLangForTests(l: Lang | null): void { current = l; }

/**
 * Locale for numbers, money and dates: the device's own locale when it is in the chosen language
 * (es-MX shows $1,234.56, es-ES shows 1234,56 €), otherwise a sensible default for the language.
 */
export function locale(): string {
  const l = lang();
  const device = typeof navigator !== 'undefined' ? navigator.language : '';
  if (device && device.toLowerCase().startsWith(l)) return device;
  return l === 'es' ? 'es' : 'en-US';
}

export function t(en: string, params?: Record<string, string | number>): string {
  const s = lang() === 'es' ? (ES[en] ?? en) : en;
  return params ? s.replace(/\{(\w+)\}/g, (m, k: string) => (k in params ? String(params[k]) : m)) : s;
}

/** Singular/plural: tn(n, '{n} transaction', '{n} transactions'). Both forms need translations. */
export function tn(n: number, one: string, other: string, params?: Record<string, string | number>): string {
  return t(n === 1 ? one : other, { n, ...params });
}
