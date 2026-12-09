/**
 * Starter category names in the app language. Categories are saved with a name on first run, so a
 * starter category whose name was never changed is shown in the current language (English or
 * Spanish). Names the user typed are left alone.
 */
import type { Category } from '../../lib/types';
import { t } from '../../lib/i18n';
import { ES } from '../../lib/i18n.es';
import { DEFAULT_CATEGORIES } from './categorize';

/** Starter category id -> name in the current language. */
function localNames(): Record<string, string> {
  return {
    'cat-rent': t('Rent / Mortgage'),
    'cat-utilities': t('Utilities'),
    'cat-phone-internet': t('Phone & Internet'),
    'cat-insurance': t('Insurance'),
    'cat-subscriptions': t('Subscriptions'),
    'cat-loans': t('Loan Payments'),
    'cat-groceries': t('Groceries'),
    'cat-dining': t('Dining & Coffee'),
    'cat-transport': t('Gas & Transport'),
    'cat-shopping': t('Shopping'),
    'cat-entertainment': t('Entertainment'),
    'cat-health': t('Health'),
    'cat-travel': t('Travel'),
    'cat-personal': t('Personal Care'),
    'cat-gifts': t('Gifts & Donations'),
    'cat-fees': t('Fees & Interest'),
    'cat-other': t('Other'),
    'cat-income': t('Income'),
    'cat-transfer': t('Transfers & Card Payments'),
  };
}

const english = new Map(DEFAULT_CATEGORIES.map((c) => [c.id, c.name]));

/** The name to show for a category: the current-language starter name if the user never renamed it. */
export function categoryName(c: Pick<Category, 'id' | 'name'>, names = localNames()): string {
  const local = names[c.id];
  const en = english.get(c.id);
  if (!local || !en) return c.name;
  // An untouched starter name is the English or the Spanish default (whichever language was on at first run).
  return c.name === en || c.name === ES[en] ? local : c.name;
}

export function localizeCategories<C extends Category>(list: C[]): C[] {
  const names = localNames();
  return list.map((c) => ({ ...c, name: categoryName(c, names) }));
}

/** Starter categories to save on first run, named in the current language. */
export function localDefaultCategories(): Omit<Category, 'monthlyBudget'>[] {
  const names = localNames();
  return DEFAULT_CATEGORIES.map((c) => ({ ...c, name: names[c.id] ?? c.name }));
}

