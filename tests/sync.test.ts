import 'fake-indexeddb/auto';
import { test } from 'node:test';
import assert from 'node:assert/strict';
import { DB } from '../src/lib/db.ts';
import { planIsEmpty } from '../src/lib/sync.ts';
import { makeSyncFile, planFromFile, readSyncFile } from '../src/lib/syncFile.ts';
import { DEFAULT_CATEGORIES } from '../src/modules/import-budget/categorize.ts';
import type { Account, Category, ImportBatch, Transaction } from '../src/lib/types.ts';

const open = () => DB.open(indexedDB, 'sync-' + Math.random());
const now = () => new Date().toISOString();
const acct = (p: Partial<Account>): Account => ({ id: 'a-' + Math.random(), name: 'Checking', type: 'checking', institution: 'Chase', last4: '1234', currency: 'USD', balance: 0, balanceAsOf: '2026-12-01', createdAt: now(), updatedAt: now(), ...p });
const tx = (accountId: string, n: number, p: Partial<Transaction> = {}): Transaction => ({ id: 't-' + Math.random(), accountId, date: `2026-11-${String(n).padStart(2, '0')}`, description: `STORE ${n}`, amount: -n * 100, source: 'pdf', createdAt: now(), updatedAt: now(), ...p });
const batch = (accountId: string, p: Partial<ImportBatch> = {}): ImportBatch => ({ id: 'b-' + Math.random(), accountId, fileName: '', importedAt: now(), periodStart: '2026-11-01', periodEnd: '2026-11-30', transactionCount: 3, ...p });
const cats = (): Category[] => DEFAULT_CATEGORIES.map((c) => ({ ...c, monthlyBudget: 0 }));

/** Import a statement the way the app does: account, batch, transactions. */
async function importStatement(db: DB, a: Account, days = [1, 2, 3]) {
  const b = batch(a.id);
  const txs = days.map((n) => tx(a.id, n, { importBatchId: b.id }));
  await db.put('accounts', a);
  await db.put('importBatches', b);
  await db.putMany('transactions', txs);
  return { b, txs };
}

/** Save a file on `from` and merge it into `to`, like the Sync screen does. */
async function sync(from: DB, to: DB) {
  const file = JSON.parse(JSON.stringify(await from.exportAll()));
  const plan = await planFromFile(to, file);
  await to.applyMerge(plan);
  return plan;
}

test('statements imported on desktop show up on the phone, and only once', async () => {
  const desk = await open(), phone = await open();
  await desk.putMany('categories', cats());
  await phone.putMany('categories', cats());
  const { txs } = await importStatement(desk, acct({ id: 'A' }));
  await phone.saveSettings({ baseCurrency: 'EUR' });

  const plan = await sync(desk, phone);
  assert.equal(plan.counts.accounts.added, 1);
  assert.equal(plan.counts.transactions.added, 3);
  assert.equal(plan.counts.importBatches.added, 1);
  assert.equal(plan.counts.categories.added, 0);
  assert.deepEqual((await phone.all('transactions')).map((x) => x.id).sort(), txs.map((x) => x.id).sort());

  // The same file again changes nothing.
  assert.ok(planIsEmpty(await planFromFile(phone, JSON.parse(JSON.stringify(await desk.exportAll())))));
  // And back the other way, nothing is duplicated; the desktop gets the phone's newer currency.
  const back = await sync(phone, desk);
  assert.equal(back.counts.transactions.added, 0);
  assert.equal((await desk.all('transactions')).length, 3);
  assert.equal((await desk.settings()).baseCurrency, 'EUR');
});

test('the same statement imported on both devices is matched, not doubled; later deletions still carry over', async () => {
  const desk = await open(), phone = await open();
  const d = await importStatement(desk, acct({}));
  const p = await importStatement(phone, acct({ name: 'My checking' }), [1, 2, 3, 4]);

  const plan = await sync(desk, phone);
  assert.equal(plan.counts.accounts.added, 0);
  assert.equal(plan.counts.transactions.added, 0);
  assert.equal(plan.counts.importBatches.added, 0);
  assert.equal((await phone.all('accounts')).length, 1);
  assert.equal((await phone.all('transactions')).length, 4);
  assert.equal((await phone.all('importBatches')).length, 1);

  // Undo the import on the desktop: the matching import and transactions go on the phone too.
  await desk.delete('importBatches', d.b.id);
  for (const x of d.txs) await desk.delete('transactions', x.id);
  const undo = await sync(desk, phone);
  assert.equal(undo.counts.importBatches.removed, 1);
  assert.equal(undo.counts.transactions.removed, 3);
  assert.deepEqual((await phone.all('transactions')).map((x) => x.id), [p.txs[3]!.id]);
});

test('newest edit wins, in both directions', async () => {
  const desk = await open(), phone = await open();
  await desk.putMany('categories', cats());
  await phone.putMany('categories', cats());
  const rent = (budget: number) => ({ ...cats().find((c) => c.id === 'cat-rent')!, monthlyBudget: budget });

  await desk.put('categories', rent(900_00));
  await phone.put('categories', rent(1000_00)); // later
  const p1 = await sync(desk, phone);
  assert.equal(p1.counts.categories.updated, 0);
  assert.equal((await phone.get('categories', 'cat-rent'))!.monthlyBudget, 1000_00);
  await sync(phone, desk);
  assert.equal((await desk.get('categories', 'cat-rent'))!.monthlyBudget, 1000_00);

  // Recategorize a transaction on the phone: it reaches the desktop.
  const { txs } = await importStatement(desk, acct({ id: 'A' }));
  await sync(desk, phone);
  await phone.put('transactions', { ...txs[0]!, categoryId: 'cat-groceries' });
  const p2 = await sync(phone, desk);
  assert.equal(p2.counts.transactions.updated, 1);
  assert.equal((await desk.get('transactions', txs[0]!.id))!.categoryId, 'cat-groceries');
});

test('something deleted here is not brought back by an older file', async () => {
  const desk = await open(), phone = await open();
  await importStatement(desk, acct({ id: 'A' }));
  const old = JSON.parse(JSON.stringify(await desk.exportAll()));
  await phone.applyMerge(await planFromFile(phone, old));
  await phone.deleteAccount('A');
  const again = await planFromFile(phone, old);
  assert.ok(planIsEmpty(again), JSON.stringify(again.counts));
  // ...but deleting the account on the phone does reach the desktop, with everything in it.
  const back = await sync(phone, desk);
  assert.equal(back.counts.accounts.removed, 1);
  assert.equal(back.counts.transactions.removed, 3);
  assert.equal((await desk.all('transactions')).length, 0);
});

test('an account deleted on one device takes transactions only the other device had', async () => {
  const desk = await open(), phone = await open();
  await importStatement(desk, acct({ id: 'A' }));
  await sync(desk, phone);
  await phone.put('transactions', tx('A', 20, { source: 'manual', description: 'Cash' }));
  await desk.deleteAccount('A');
  const plan = await sync(desk, phone);
  assert.equal(plan.counts.accounts.removed, 1);
  assert.equal((await phone.all('transactions')).length, 0);
});

test('settings: device-only ones stay, ids inside settings follow matched records, hand-categorized lists combine', async () => {
  const desk = await open(), phone = await open();
  const dA = acct({ id: 'deskA' }), pA = acct({ id: 'phoneA' });
  await desk.put('accounts', dA);
  await phone.put('accounts', pA);
  await desk.setSetting('lastBackupAt', '2026-01-01T00:00:00.000Z');
  await desk.setSetting('backupReminder', false);
  await desk.setSetting('calc.goals', [{ id: 'g', name: 'Trip', target: 100, targetDate: '2027-01-01', accountId: 'deskA' }]);
  const dt = tx('deskA', 5), pt = tx('phoneA', 6);
  await desk.put('transactions', dt);
  await phone.put('transactions', pt);
  await desk.setSetting('importBudget.manualCategoryIds', [dt.id]);
  await phone.setSetting('importBudget.manualCategoryIds', [pt.id]);

  await sync(desk, phone);
  assert.equal(await phone.getSetting('lastBackupAt', null), null);
  assert.equal(await phone.getSetting('backupReminder', true), true);
  assert.deepEqual((await phone.getSetting<{ accountId: string }[]>('calc.goals', []))[0]!.accountId, 'phoneA');
  assert.deepEqual((await phone.getSetting<string[]>('importBudget.manualCategoryIds', [])).sort(), [dt.id, pt.id].sort());
});

test('privacy rules hold for incoming data', async () => {
  const desk = await open(), phone = await open();
  await desk.put('accounts', acct({ id: 'A', last4: '000012345678' }));
  await desk.put('importBatches', batch('A', { fileName: 'Statement John Smith.pdf' }));
  await sync(desk, phone);
  assert.equal((await phone.get('accounts', 'A'))!.last4, '5678');
  assert.equal((await phone.all('importBatches'))[0]!.fileName, '');
});

test('data saved before sync existed: the file being opened wins ties', async () => {
  const desk = await open(), phone = await open();
  await desk.putMany('categories', cats());
  await phone.putMany('categories', cats());
  // Pretend both were saved by the previous version (no change times).
  const file = JSON.parse(JSON.stringify(await desk.exportAll()));
  file.sync = undefined;
  file.data.categories = file.data.categories.map((c: Category) => (c.id === 'cat-groceries' ? { ...c, monthlyBudget: 400_00 } : c));
  const legacyPhone = JSON.parse(JSON.stringify(await phone.exportAll()));
  legacyPhone.sync = undefined;
  await phone.importAll(legacyPhone);
  const plan = await planFromFile(phone, file);
  assert.equal(plan.counts.categories.updated, 1);
  await phone.applyMerge(plan);
  assert.equal((await phone.get('categories', 'cat-groceries'))!.monthlyBudget, 400_00);
});

test('sync files are encrypted and need the passphrase', async () => {
  const desk = await open();
  await desk.put('accounts', acct({ id: 'A', name: 'Secret savings' }));
  await assert.rejects(makeSyncFile(desk, '123'), /at least 6/);
  const text = JSON.stringify(await makeSyncFile(desk, 'correct horse'));
  assert.ok(!text.includes('Secret savings'));
  const tries: boolean[] = [];
  const file = await readSyncFile(text, (wrong) => { tries.push(wrong); return tries.length === 1 ? 'nope' : 'correct horse'; });
  assert.deepEqual(tries, [false, true]);
  assert.equal(file!.data.accounts[0]!.name, 'Secret savings');
  assert.equal(await readSyncFile(text, () => null), null);
  await assert.rejects(readSyncFile('not json', () => null), /not a sync file/);
});

test('restoring a backup keeps change times, so later syncs still merge correctly', async () => {
  const a = await open(), b = await open();
  await importStatement(a, acct({ id: 'A' }));
  await a.delete('transactions', (await a.all('transactions'))[0]!.id);
  await b.importAll(JSON.parse(JSON.stringify(await a.exportAll())));
  assert.equal((await b.syncMeta()).filter((m) => m.deleted).length, 1);
  assert.ok(planIsEmpty(await planFromFile(b, JSON.parse(JSON.stringify(await a.exportAll())))));
});
