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
const KEEP_FILES_KEY = 'importBudget.keepFiles';
const CAT_VERSION_KEY = 'importBudget.categoriesVersion';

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
  /** Original statement files kept on the device (id = import batch id). */
  statementFiles(): Promise<StatementFile[]>;
  /** Ids of the imports whose original file is stored (cheap: does not load the files). */
  statementFileIds(): Promise<Set<ID>>;
  statementFile(id: ID): Promise<StatementFile | undefined>;
  putStatementFile(f: StatementFile): Promise<void>;
  deleteStatementFile(id: ID): Promise<void>;
  /** Keep a copy of each imported statement on the device (default on). */
  keepFiles(): Promise<boolean>;
  /** Which starter category list the saved categories follow (1 = the first one). */
  categoriesVersion(): Promise<number>;
  setCategoriesVersion(v: number): Promise<void>;
  setKeepFiles(on: boolean): Promise<void>;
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
    deleteTransactions: async (ids) => { for (const id of ids) await db.delete('transactions', id); },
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
    putStatementFile: (f) => db.put('statementFiles', f),
    deleteStatementFile: (id) => db.delete('statementFiles', id),
    keepFiles: () => db.getSetting<boolean>(KEEP_FILES_KEY, true),
    categoriesVersion: () => db.getSetting<number>(CAT_VERSION_KEY, 1),
    setCategoriesVersion: (v) => db.setSetting(CAT_VERSION_KEY, v),
    setKeepFiles: (on) => db.setSetting(KEEP_FILES_KEY, on),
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
  const [transactions, rules, manualIds] = await Promise.all([repo.transactions(), repo.rules(), repo.manualIds()]);
  const m = migrateCategories({ categories: existing, transactions, rules, manualIds, now: new Date().toISOString() });
  if (m.categories.length) await repo.putCategories(m.categories);
  await repo.putTransactions(m.transactions);
  for (const r of m.rules) await repo.putRule(r);
  await repo.setCategoriesVersion(CATEGORIES_VERSION);
  return repo.categories();
}
