import 'fake-indexeddb/auto';
import { test } from 'node:test';
import assert from 'node:assert/strict';
import { parseMoney, centsToInput, monthlyIncome, computeTotals, parsePercent } from '../src/lib/money.ts';
import { DB } from '../src/lib/db.ts';
import { encryptBackup, decryptBackup } from '../src/lib/backup.ts';
import type { Account } from '../src/lib/types.ts';

test('parseMoney', () => {
  assert.equal(parseMoney('1,234.56'), 123456);
  assert.equal(parseMoney('$12'), 1200);
  assert.equal(parseMoney('-0.5'), -50);
  assert.equal(parseMoney('.07'), 7);
  assert.equal(parseMoney('0.105'), 11);
  assert.equal(parseMoney('19.99'), 1999); // float trap: 19.99*100 = 1998.999...
  assert.equal(parseMoney('-0'), 0);
  assert.equal(parseMoney('abc'), null);
  assert.equal(parseMoney('1.2.3'), null);
  assert.equal(parseMoney(''), null);
});
test('centsToInput round-trips', () => {
  for (const c of [0, 1, 99, 100, 123456, -5, -123456]) assert.equal(parseMoney(centsToInput(c)), c);
});
test('parsePercent', () => {
  assert.equal(parsePercent('24.99%'), 24.99);
  assert.equal(parsePercent('-1'), null);
});
test('monthlyIncome', () => {
  assert.equal(monthlyIncome({ amount: 200000, frequency: 'biweekly' }), Math.round((200000 * 26) / 12));
  assert.equal(monthlyIncome({ amount: 120000_00, frequency: 'annual' }), 10000_00);
  assert.equal(monthlyIncome({ amount: 1000_00, frequency: 'semimonthly' }), 2000_00);
  assert.equal(monthlyIncome({ amount: 500_00, frequency: 'once' }), 0);
});
const acct = (p: Partial<Account>): Account => ({ id: Math.random().toString(), name: 'x', type: 'checking', currency: 'USD', balance: 0, balanceAsOf: '2026-12-01', createdAt: '', updatedAt: '', ...p });
test('computeTotals', () => {
  const t = computeTotals([
    acct({ type: 'checking', balance: 5000_00 }),
    acct({ type: 'investment', balance: 10000_00 }),
    acct({ type: 'credit_card', balance: 1200_00, apr: 24, creditLimit: 4000_00 }),
    acct({ type: 'credit_card', balance: 300_00 }), // no limit
    acct({ type: 'loan', balance: 2000_00, apr: 6 }),
    acct({ type: 'savings', balance: 999_00, currency: 'EUR' }),
    acct({ type: 'savings', balance: 1_00, archived: true }),
  ], 'USD');
  assert.equal(t.cash, 5000_00);
  assert.equal(t.investments, 10000_00);
  assert.equal(t.cardDebt, 1500_00);
  assert.equal(t.otherDebt, 2000_00);
  assert.equal(t.netWorth, 5000_00 + 10000_00 - 1500_00 - 2000_00);
  assert.equal(t.utilization, 0.3);
  assert.equal(t.monthlyInterest, 24_00 + 10_00); // 1200*24%/12 + 2000*6%/12
  assert.equal(t.skipped, 1);
});
test('DB CRUD, cascade delete, export/import', async () => {
  const db = await DB.open(indexedDB, 'test-' + Math.random());
  const a = acct({ id: 'a1' });
  await db.put('accounts', a);
  await db.put('incomes', { id: 'i1', name: 'Pay', amount: 100, frequency: 'monthly', basis: 'net', currency: 'USD', depositAccountId: 'a1', createdAt: '', updatedAt: '' });
  await db.putMany('transactions', [1, 2, 3].map((n) => ({ id: 't' + n, accountId: n === 3 ? 'other' : 'a1', date: '2026-12-0' + n, description: 'd', amount: -n, source: 'manual' as const, createdAt: '', updatedAt: '' })));
  assert.equal((await db.byIndex('transactions', 'accountId', 'a1')).length, 2);
  const backup = await db.exportAll();
  await db.deleteAccount('a1');
  assert.equal((await db.all('accounts')).length, 0);
  assert.deepEqual((await db.all('transactions')).map((t) => t.id), ['t3']);
  assert.equal((await db.get('incomes', 'i1'))?.depositAccountId, undefined);
  await db.importAll(JSON.parse(JSON.stringify(backup)));
  assert.equal((await db.all('transactions')).length, 3);
  assert.equal((await db.get('incomes', 'i1'))?.depositAccountId, 'a1');
  await assert.rejects(db.importAll({ app: 'nope' } as never), /not a Financial Tool backup/);
  // a bad import must not wipe data
  await assert.rejects(db.importAll({ ...backup, data: { ...backup.data, accounts: [{ nope: 1 }] } } as never));
  assert.equal((await db.all('accounts')).length, 1);
  assert.deepEqual(await db.settings(), { baseCurrency: 'USD', allowRateDownloads: false });
  await db.saveSettings({ baseCurrency: 'EUR' });
  assert.equal((await db.settings()).baseCurrency, 'EUR');
  await db.eraseAll();
  assert.equal((await db.all('transactions')).length, 0);
});
test('encrypted backup round-trip', async () => {
  const b = { app: 'financial-tool' as const, schemaVersion: 1, exportedAt: 'x', data: { accounts: [acct({ id: 'z', name: 'Secret bank' })] } as never };
  const e = await encryptBackup(b, 'correct horse');
  assert.ok(!JSON.stringify(e).includes('Secret bank'));
  assert.deepEqual(await decryptBackup(e, 'correct horse'), b);
  await assert.rejects(decryptBackup(e, 'wrong'), /Wrong passphrase/);
});
