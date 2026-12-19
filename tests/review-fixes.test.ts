// Fixes from the whole-app review (Dec 2026). Each test names the problem it guards against.
import 'fake-indexeddb/auto';
import { test } from 'node:test';
import assert from 'node:assert/strict';
import { DB } from '../src/lib/db.ts';
import { isCurrentIncome } from '../src/lib/money.ts';
import { setBudgetMonthStart } from '../src/lib/period.ts';
import { holdUpdates, newVersionReady, setReloader } from '../src/lib/updates.ts';
import { yearsWithData } from '../src/modules/import-budget/yearSummary.ts';
import { alreadyCurrent, ensureCategories, repoFromDb } from '../src/modules/import-budget/repo.ts';
import { DEFAULT_CATEGORIES } from '../src/modules/import-budget/categorize.ts';
import { findDates } from '../src/modules/import-budget/parseStatement.ts';
import { undoImport } from '../src/modules/import-budget/saveImport.ts';
import type { Category, ImportBatch, Transaction } from '../src/lib/types.ts';

const now = () => new Date().toISOString();
const tx = (date: string, p: Partial<Transaction> = {}): Transaction => ({ id: 't-' + Math.random(), accountId: 'A', date, description: 'STORE', amount: -500, source: 'pdf', createdAt: now(), updatedAt: now(), ...p });

test('Year view: with payday months named after the next month, late-December spending lists next year', () => {
  try {
    setBudgetMonthStart(20);
    // Dec 22, 2026 falls in the budget month Dec 20 – Jan 19, called January 2027.
    assert.deepEqual(yearsWithData([tx('2026-12-22'), tx('2026-06-01')]), ['2027', '2026']);
    setBudgetMonthStart(5);
    // Starting on the 5th, Jan 3, 2027 still belongs to December 2026.
    assert.deepEqual(yearsWithData([tx('2027-01-03')]), ['2026']);
  } finally {
    setBudgetMonthStart(1);
  }
  assert.deepEqual(yearsWithData([tx('2026-12-22')]), ['2026']);
});

test('Monthly take-home leaves out incomes that ended or have not started', () => {
  const today = '2026-12-18';
  assert.equal(isCurrentIncome({}, today), true);
  assert.equal(isCurrentIncome({ endDate: '2026-11-30' }, today), false, 'old job');
  assert.equal(isCurrentIncome({ endDate: today }, today), true, 'last payday is today');
  assert.equal(isCurrentIncome({ startDate: '2027-01-05' }, today), false, 'new job next month');
  assert.equal(isCurrentIncome({ startDate: '2026-01-01', endDate: '2027-06-30' }, today), true);
});

test('Statement dates that cannot exist (Feb 30, Apr 31) are not read as dates', () => {
  assert.deepEqual(findDates('Ref 02/30/2026 posted 02/28/2026', 'mdy'), ['2026-02-28']);
  assert.deepEqual(findDates('31/04/2026 30/04/2026', 'dmy'), ['2026-04-30']);
  assert.deepEqual(findDates('02/29/2028 02/29/2027', 'mdy'), ['2028-02-29'], 'Feb 29 only in leap years');
  assert.deepEqual(findDates('12/31/2026', 'mdy'), ['2026-12-31']);
});

test('Categories brought in by Sync on a new device are not moved to the new list a second time', async () => {
  const db = await DB.open(indexedDB, `t-${Math.random()}`);
  const repo = repoFromDb(db);
  // Current list from the other device, where the person brought Personal Care back on purpose.
  const cats: Category[] = [...DEFAULT_CATEGORIES.map((c) => ({ ...c, monthlyBudget: 0 })),
    { id: 'cat-personal', name: 'Personal Care', kind: 'variable', monthlyBudget: 4000 }];
  assert.equal(alreadyCurrent(cats), true);
  await db.putMany('categories', cats);
  await db.put('transactions', tx('2026-12-01', { categoryId: 'cat-personal', description: 'BARBER' }));
  // This device never opened the Budget tab, so it has no version mark of its own.
  const after = await ensureCategories(repo);
  const personal = after.find((c) => c.id === 'cat-personal')!;
  assert.equal(personal.archived, undefined, 'still shown');
  assert.equal(personal.monthlyBudget, 4000, 'budget kept');
  assert.equal((await db.all('transactions'))[0]!.categoryId, 'cat-personal', 'transaction stays');
  assert.equal(await repo.categoriesVersion(), 2);
  // An old (version 1) list without the new categories is still moved over.
  assert.equal(alreadyCurrent(cats.filter((c) => c.id !== 'cat-card-payment' && c.id !== 'cat-interest')), false);
});

test('Undo import removes all its transactions in one go and remembers the deletions for sync', async () => {
  const db = await DB.open(indexedDB, `t-${Math.random()}`);
  const repo = repoFromDb(db);
  const b: ImportBatch = { id: 'B', accountId: 'A', fileName: '', importedAt: now(), transactionCount: 150 };
  await db.put('accounts', { id: 'A', name: 'Checking', type: 'checking', currency: 'USD', balance: 0, balanceAsOf: '2026-12-01', createdAt: now(), updatedAt: now() });
  await db.put('importBatches', b);
  const rows = Array.from({ length: 150 }, (_, i) => tx(`2026-11-${String((i % 28) + 1).padStart(2, '0')}`, { importBatchId: 'B' }));
  await db.putMany('transactions', [...rows, tx('2026-11-02', { id: 'manual', source: 'manual' })]);
  const r = await undoImport(repo, b, now());
  assert.equal(r.removed, 150);
  assert.deepEqual((await db.all('transactions')).map((x) => x.id), ['manual']);
  const tombs = (await db.syncMeta()).filter((m) => m.store === 'transactions' && m.deleted);
  assert.equal(tombs.length, 150);
  await db.deleteMany('transactions', []); // nothing to do is fine
});

test('Backups and sync files still carry change times', async () => {
  const db = await DB.open(indexedDB, `t-${Math.random()}`);
  await db.put('transactions', tx('2026-11-02', { id: 'x' }));
  const file = await db.exportAll();
  assert.equal(file.data.transactions.length, 1);
  assert.ok(file.sync!.meta.some((m) => m.k === 'transactions/x'));
});

test('An app update waits until the statement review is finished', () => {
  let reloads = 0;
  setReloader(() => { reloads++; });
  const release = holdUpdates();
  newVersionReady();
  assert.equal(reloads, 0, 'not during the review');
  release();
  assert.equal(reloads, 1, 'right after it');
  release(); // a second call does nothing
  newVersionReady();
  assert.equal(reloads, 2, 'nothing open: reload at once');
});
