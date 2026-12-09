/**
 * How feature modules (budget, import, forecasting, calculators...) plug into the app shell.
 * A module exports a FeatureModule and is listed in src/modules/index.ts.
 */
import type { DB } from './db';

export interface AppContext {
  db: DB;
  /** Show a short message at the bottom of the screen. */
  toast(message: string): void;
  /** Navigate to another view by id, e.g. ctx.go('accounts'). */
  go(viewId: string): void;
  /** Format integer cents as money, e.g. 123456 -> "$1,234.56". */
  money(cents: number, currency?: string): string;
}

export interface FeatureModule {
  /** URL hash id, e.g. 'budget' => #/budget */
  id: string;
  title: string;
  /** A single emoji or short glyph for the tab bar / menu. */
  icon: string;
  /** 'tab' shows in the bottom tab bar (max 5 total), 'more' lists it under the More screen. */
  placement: 'tab' | 'more';
  /** Render into root. May return a cleanup function. */
  render(root: HTMLElement, ctx: AppContext): void | (() => void) | Promise<void | (() => void)>;
}
