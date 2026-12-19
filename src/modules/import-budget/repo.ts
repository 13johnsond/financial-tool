/**
 * The slice of on-device storage (IndexedDB via lib/db.ts) that the import and budget screens use.
 */
import type { DB } from '../../lib/db';
import type { Account, Category, CategoryRule, ID, ImportBatch, IncomeSource, StatementFile, Transaction } from '../../lib/types';
import { localDefaultCategories } from './categoryNames';
import { CATEGORIES_VERSION, migrateCategories } from './categoryMigration';
import type { BalanceUndo } from './accountBalance';

const MANUAL_KEY = 'importBudget.manualCategoryIds';
const UNDO_KEY = 'importBudget.balanceUndo.';
const INCOME_UNDO_KEY = 'importBudget.incomeUndo.';
const CAT_VERSION_KEY = 'importBudget.categoriesVersion';
const PRIVACY_VERSION_KEY = 'importBudget.privacyVersion';

export interface StatementsRepo {
  accounts(): Promise<Account[]>;
  putAccount(a: Account): Promise<void>;
  /** Removes the account with its transactions, imports and stored statement files. */
  deleteAccount(id: ID): Promise<void>;
  baseCurrency(): Promise<string>;
  /** Old balance kept per import, so "Undo" can put it back. */
  balanceUndo(batchId: ID): Promise<BalanceUndo | undefined>;
  setBalanceUndo(batchId: ID, u: BalanceUndo | null): Promise<void>;
  transactions(): Promise<Transaction[]>;
  putTransactions(t: Transaction[]): Promise<void>;
  deleteTransactions(ids: ID[]): Promise<void>;
  categories(): Promise<Category[]>;
  putCategories(c: Category[]): Promise<void>;
  rules(): Promise<CategoryRule[]>;
  putRule(r: CategoryRule): Promise<void>;
  batches(): Promise<ImportBatch[]>;
  putBatch(b: ImportBatch): Promise<void>;
  deleteBatch(id: ID): Promise<void>;
  /** Ids of transactions the user categorized by hand, so "apply to similar" leaves them alone. */
  manualIds(): Promise<Set<ID>>;
  setManualIds(ids: Set<ID>): Promise<void>;
  /**
   * Original statement files saved by older versions of the app (id = import batch id). The app
   * no longer saves them; these are only here so they can be looked at, saved elsewhere or deleted.
   */
  statementFiles(): Promise<StatementFile[]>;
  /** Ids of the imports whose original file is still stored (cheap: does not load the files). */
  statementFileIds(): Promise<Set<ID>>;
  statementFile(id: ID): Promise<StatementFile | undefined>;
  deleteStatementFile(id: ID): Promise<void>;
  /** Which privacy cleanup the saved data has had (0 = none). */
  privacyVersion(): Promise<number>;
  setPrivacyVersion(v: number): Promise<void>;
  /** Forget a setting an older version saved. */
  forgetSetting(key: string): Promise<void>;
  /** Which starter category list the saved categories follow (1 = the first one). */
  categoriesVersion(): Promise<number>;
  setCategoriesVersion(v: number): Promise<void>;
  incomes(): Promise<IncomeSource[]>;
  putIncome(i: IncomeSource): Promise<void>;
  deleteIncome(id: ID): Promise<void>;
  /** What a pay stub import changed on the Income screen, so "Undo" can put it back. */
  incomeUndo(batchId: ID): Promise<IncomeUndo | undefined>;
  setIncomeUndo(batchId: ID, u: IncomeUndo | null): Promise<void>;
}

/** previous = the income before the import (null: the import created it). applied = what the import saved. */
export interface IncomeUndo { incomeId: ID; previous: IncomeSource | null; applied: IncomeSource | null }

export function repoFromDb(db: DB): StatementsRepo {
  return {
    accounts: () => db.all('accounts'),
    putAccount: (a) => db.put('accounts', a),
    deleteAccount: (id) => db.deleteAccount(id),
    baseCurrency: async () => (await db.settings()).baseCurrency,
    balanceUndo: async (id) => (await db.getSetting<BalanceUndo | null>(`${UNDO_KEY}${id}`, null)) ?? undefined,
    setBalanceUndo: async (id, u) => { if (u) await db.setSetting(`${UNDO_KEY}${id}`, u); else await db.delete('settings', `${UNDO_KEY}${id}`); },
    transactions: () => db.all('transactions'),
    // putMany is one atomic IndexedDB transaction: a statement is saved all or nothing.
    putTransactions: (t) => (t.length ? db.putMany('transactions', t) : Promise.resolve()),
    // One atomic IndexedDB transaction: an undo removes all of an import's rows or none.
    deleteTransactions: (ids) => db.deleteMany('transactions', ids),
    categories: () => db.all('categories'),
    putCategories: (c) => db.putMany('categories', c),
    rules: () => db.all('categoryRules'),
    putRule: (r) => db.put('categoryRules', r),
    batches: () => db.all('importBatches'),
    putBatch: (b) => db.put('importBatches', b),
    deleteBatch: (id) => db.delete('importBatches', id),
    manualIds: async () => new Set(await db.getSetting<string[]>(MANUAL_KEY, [])),
    setManualIds: (ids) => db.setSetting(MANUAL_KEY, [...ids]),
    statementFiles: () => db.all('statementFiles'),
    statementFileIds: async () => new Set(await db.keys('statementFiles')),
    statementFile: (id) => db.get('statementFiles', id),
    deleteStatementFile: (id) => db.delete('statementFiles', id),
    privacyVersion: () => db.getSetting<number>(PRIVACY_VERSION_KEY, 0),
    setPrivacyVersion: (v) => db.setSetting(PRIVACY_VERSION_KEY, v),
    forgetSetting: (key) => db.delete('settings', key),
    categoriesVersion: () => db.getSetting<number>(CAT_VERSION_KEY, 1),
    setCategoriesVersion: (v) => db.setSetting(CAT_VERSION_KEY, v),
    incomes: () => db.all('incomes'),
    putIncome: (i) => db.put('incomes', i),
    deleteIncome: (id) => db.delete('incomes', id),
    incomeUndo: async (id) => (await db.getSetting<IncomeUndo | null>(`${INCOME_UNDO_KEY}${id}`, null)) ?? undefined,
    setIncomeUndo: async (id, u) => { if (u) await db.setSetting(`${INCOME_UNDO_KEY}${id}`, u); else await db.delete('settings', `${INCOME_UNDO_KEY}${id}`); },
  };
}

/** First run: add the starter categories (with no budgets). Later: move saved categories to the current starter list once. */
export async function ensureCategories(repo: StatementsRepo): Promise<Category[]> {
  const existing = await repo.categories();
  if (!existing.length) {
    const fresh = localDefaultCategories().map((c) => ({ ...c, monthlyBudget: 0 }));
    await repo.putCategories(fresh);
    await repo.setCategoriesVersion(CATEGORIES_VERSION);
    return fresh;
  }
  if ((await repo.categoriesVersion()) >= CATEGORIES_VERSION) return existing;
  // Categories that already follow the current list (brought in by Sync devices from a device that
  // was moved over before; the version mark itself is per device): just record that. Moving them
  // again would undo choices made since, such as bringing back Personal Care.
  if (alreadyCurrent(existing)) { await repo.setCategoriesVersion(CATEGORIES_VERSION); return existing; }
  const [transactions, rules, manualIds] = await Promise.all([repo.transactions(), repo.rules(), repo.manualIds()]);
  const m = migrateCategories({ categories: existing, transactions, rules, manualIds, now: new Date().toISOString() });
  if (m.categories.length) await repo.putCategories(m.categories);
  await repo.putTransactions(m.transactions);
  for (const r of m.rules) await repo.putRule(r);
  await repo.setCategoriesVersion(CATEGORIES_VERSION);
  return repo.categories();
}

/** Version 2 added Credit Card Payments and Interest Payments; older lists never had them. */
export function alreadyCurrent(categories: Category[]): boolean {
  const ids = new Set(categories.map((c) => c.id));
  return ids.has('cat-card-payment') && ids.has('cat-interest');
}
