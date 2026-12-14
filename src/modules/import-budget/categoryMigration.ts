/**
 * Moving existing users to the current starter categories (version 2, Dec 2026):
 *  - renamed: Rent / Mortgage -> Rent, Dining & Coffee -> Food & Drink, Health -> Health/Fitness,
 *    Fees & Interest -> Fees, Transfers & Card Payments -> Transfers (only if the user never renamed them);
 *  - added: Credit Card Payments (transfer), Interest Payments (variable);
 *  - Personal Care is part of Health/Fitness (Dylan): its transactions, rules and budget go there and it is archived
 *    (kept, hidden), unless the user renamed it, which makes it theirs;
 *  - card payments move out of Transfers and interest out of Fees, except transactions the user
 *    categorized by hand.
 * Custom categories, budgets and the user's own rules are kept. Pure function; the caller saves.
 */
import type { Category, CategoryRule, ID, Transaction } from '../../lib/types';
import { categorize, DEFAULT_CATEGORIES } from './categorize';

export const CATEGORIES_VERSION = 2;

/** Old starter names, English and Spanish, as saved by earlier versions. */
const OLD_NAMES: Record<string, [string, string]> = {
  'cat-rent': ['Rent / Mortgage', 'Alquiler / Hipoteca'],
  'cat-dining': ['Dining & Coffee', 'Restaurantes y café'],
  'cat-health': ['Health', 'Salud'],
  'cat-fees': ['Fees & Interest', 'Comisiones e intereses'],
  'cat-transfer': ['Transfers & Card Payments', 'Transferencias y pagos de tarjeta'],
  'cat-personal': ['Personal Care', 'Cuidado personal'],
};

export interface CategoryMigration {
  categories: Category[];
  transactions: Transaction[];
  rules: CategoryRule[];
}

export function migrateCategories(args: { categories: Category[]; transactions: Transaction[]; rules: CategoryRule[]; manualIds: Set<ID>; now: string }): CategoryMigration {
  const cats = new Map(args.categories.map((c) => [c.id, { ...c }]));
  const changedCats = new Set<ID>();
  const untouched = (c: Category) => OLD_NAMES[c.id]?.includes(c.name) ?? false;
  const defaults = new Map(DEFAULT_CATEGORIES.map((c) => [c.id, c]));

  for (const c of cats.values()) {
    if (c.id === 'cat-personal' || !untouched(c)) continue;
    c.name = defaults.get(c.id)!.name; // shown in the app language by categoryName()
    changedCats.add(c.id);
  }
  for (const d of DEFAULT_CATEGORIES) {
    if (!cats.has(d.id)) { cats.set(d.id, { ...d, monthlyBudget: 0 }); changedCats.add(d.id); }
  }

  const moveTx = new Map<ID, ID>(); // transaction id -> new category
  const personal = cats.get('cat-personal');
  const retirePersonal = !!personal && !personal.archived && untouched(personal);
  if (retirePersonal) {
    const health = cats.get('cat-health')!;
    health.monthlyBudget += personal!.monthlyBudget;
    personal!.monthlyBudget = 0;
    personal!.archived = true;
    changedCats.add('cat-health').add('cat-personal');
  }

  for (const t of args.transactions) {
    if (retirePersonal && t.categoryId === 'cat-personal') { moveTx.set(t.id, 'cat-health'); continue; }
    if (args.manualIds.has(t.id)) continue;
    if (t.categoryId === 'cat-transfer' || t.categoryId === 'cat-fees') {
      const guess = categorize(t.description, t.amount, []).categoryId;
      if (t.categoryId === 'cat-transfer' && guess === 'cat-card-payment') moveTx.set(t.id, guess);
      if (t.categoryId === 'cat-fees' && guess === 'cat-interest') moveTx.set(t.id, guess);
    }
  }

  return {
    categories: [...cats.values()].filter((c) => changedCats.has(c.id)),
    transactions: args.transactions.filter((t) => moveTx.has(t.id)).map((t) => ({ ...t, categoryId: moveTx.get(t.id)!, updatedAt: args.now })),
    rules: retirePersonal ? args.rules.filter((r) => r.categoryId === 'cat-personal').map((r) => ({ ...r, categoryId: 'cat-health' })) : [],
  };
}
