import { test } from 'node:test';
import assert from 'node:assert/strict';
import type { Account, Category, Transaction } from '../src/lib/types.ts';
import { estimateBalances, monthEnd, monthRange, netWorthHistory, sameSnapshot, statementValues, takeSnapshot, toBase, monthChange } from '../src/lib/netWorth.ts';
import { cardUtilization, cashFlow, categoryTrends, dayHeatmap, heatLevel, spendingByDate, utilizationLevel } from '../src/modules/trends/trendMath.ts';
import { setBudgetMonthStart } from '../src/lib/period.ts';
import type { RateTable } from '../src/modules/calculators/engine/currency.ts';

const acct = (id: string, type: Account['type'], balance: number, asOf: string, extra: Partial<Account> = {}): Account =>
  ({ id, name: id, type, currency: 'USD', balance, balanceAsOf: asOf, createdAt: '', updatedAt: '', ...extra });
let n = 0;
const tx = (accountId: string, date: string, amount: number, categoryId?: string): Transaction =>
  ({ id: `t${n++}`, accountId, date, description: 'x', amount, categoryId, source: 'pdf', createdAt: '', updatedAt: '' });

const cats: Category[] = [
  { id: 'rent', name: 'Rent', kind: 'fixed', monthlyBudget: 100000 },
  { id: 'food', name: 'Food & Drink', kind: 'variable', monthlyBudget: 30000 },
  { id: 'pay', name: 'Income', kind: 'income', monthlyBudget: 0 },
  { id: 'card', name: 'Credit Card Payments', kind: 'transfer', monthlyBudget: 0 },
];

test('month helpers', () => {
  assert.equal(monthEnd('2026-02'), '2026-02-28');
  assert.equal(monthEnd('2024-02'), '2024-02-29');
  assert.deepEqual(monthRange('2026-11', '2027-01'), ['2026-11', '2026-12', '2027-01']);
});

test('bank balance is worked back through its transactions', () => {
  const a = acct('chk', 'checking', 500000, '2026-12-15');
  const txs = [tx('chk', '2026-12-10', 300000), tx('chk', '2026-12-05', -100000), tx('chk', '2026-11-20', -50000), tx('chk', '2026-12-20', -999999)];
  const e = estimateBalances(a, ['2026-10', '2026-11', '2026-12'], txs);
  assert.equal(e.get('2026-12'), 500000); // month end is after the balance date: the balance as is
  assert.equal(e.get('2026-11'), 500000 - 300000 + 100000); // Dec 10 pay and Dec 5 spending undone
  assert.equal(e.get('2026-10'), 300000 + 50000); // Nov 20 spending undone too
});

test('card debt goes the other way: purchases since raised it, payments lowered it', () => {
  const c = acct('visa', 'credit_card', 80000, '2026-12-31');
  const txs = [tx('visa', '2026-12-03', -30000), tx('visa', '2026-12-15', 50000)];
  const e = estimateBalances(c, ['2026-11', '2026-12'], txs);
  // owed at end of Nov = 800 + (-300) + 500 = 1000
  assert.equal(e.get('2026-11'), 100000);
});

test('investment accounts use their statement values', () => {
  const inv = acct('inv', 'investment', 1200000, '2026-12-31');
  const vals = statementValues([
    { accountId: 'inv', docType: 'investment', periodEnd: '2026-10-31', summary: { value: 1000000 } },
    { accountId: 'inv', docType: 'investment', periodEnd: '2026-11-30', summary: { value: 1100000 } },
    { accountId: 'inv', docType: 'bank', periodEnd: '2026-11-30', summary: { value: 5 } },
  ]);
  const e = estimateBalances(inv, ['2026-09', '2026-10', '2026-11', '2026-12'], [], vals.get('inv'));
  assert.deepEqual([...['2026-09', '2026-10', '2026-11', '2026-12'].map((m) => e.get(m))], [1000000, 1000000, 1100000, 1200000]);
});

test('net worth history: snapshots win over estimates, debts subtract, estimated months are flagged', () => {
  const accounts = [acct('chk', 'checking', 300000, '2026-12-10'), acct('visa', 'credit_card', 50000, '2026-12-10')];
  const txs = [tx('chk', '2026-11-15', 100000), tx('chk', '2026-12-01', -20000)];
  const snapNov = { month: '2026-11', at: '2026-11-28', balances: { chk: { b: 999900, c: 'USD', t: 'checking' as const } } };
  const h = netWorthHistory({ accounts, transactions: txs, snapshots: [snapNov], base: 'USD', rates: null, today: '2026-12-18' });
  assert.deepEqual(h.points.map((p) => p.month), ['2026-11', '2026-12']);
  const [nov, dec] = h.points;
  // Nov: checking from the snapshot; the card was not in it, so it is estimated (no transactions: its balance).
  assert.equal(nov!.assets, 999900);
  assert.equal(nov!.debts, 50000);
  assert.equal(nov!.estimated, true);
  assert.equal(dec!.net, 300000 - 50000);
  assert.equal(dec!.estimated, false);
  assert.equal(h.firstSnapshot, '2026-11');
  assert.deepEqual(monthChange(h.points), { from: '2026-11', change: 250000 - 949900 });
});

test('net worth never adds currencies as they are: converted with saved rates or left out', () => {
  const accounts = [acct('usd', 'checking', 100000, '2026-12-01'), acct('eur', 'savings', 100000, '2026-12-01', { currency: 'EUR' })];
  const none = netWorthHistory({ accounts, transactions: [], snapshots: [], base: 'USD', rates: null, today: '2026-12-18' });
  assert.equal(none.points.at(-1)!.net, 100000);
  assert.equal(none.skipped, 1);
  const rates: RateTable = { base: 'USD', rates: { USD: 1, EUR: 0.8 }, date: '2026-12-17', fetchedAt: '', source: 'manual' };
  const conv = netWorthHistory({ accounts, transactions: [], snapshots: [], base: 'USD', rates, today: '2026-12-18' });
  assert.equal(conv.points.at(-1)!.net, 100000 + 125000);
  assert.equal(conv.skipped, 0);
  assert.equal(toBase(1000, 'JPY', 'USD', rates), null);
});

test('deleted accounts drop out of old months; archived ones leave the current month', () => {
  const accounts = [acct('chk', 'checking', 1000, '2026-12-01'), acct('old', 'savings', 5000, '2026-12-01', { archived: true })];
  const snap = { month: '2026-10', at: '2026-10-30', balances: { chk: { b: 1000, c: 'USD', t: 'checking' as const }, gone: { b: 777, c: 'USD', t: 'savings' as const }, old: { b: 5000, c: 'USD', t: 'savings' as const } } };
  const h = netWorthHistory({ accounts, transactions: [], snapshots: [snap], base: 'USD', rates: null, today: '2026-12-18' });
  assert.equal(h.points[0]!.net, 6000); // 'gone' was deleted, 'old' still counted back then
  assert.equal(h.points.at(-1)!.net, 1000);
});

test('snapshots skip archived accounts and only change when a balance changes', () => {
  const accounts = [acct('chk', 'checking', 1000, '2026-12-01'), acct('x', 'savings', 5, '2026-12-01', { archived: true })];
  const s = takeSnapshot(accounts, '2026-12-18');
  assert.equal(s.month, '2026-12');
  assert.deepEqual(Object.keys(s.balances), ['chk']);
  assert.ok(sameSnapshot(s, takeSnapshot(accounts, '2026-12-19')));
  assert.ok(!sameSnapshot(s, takeSnapshot([{ ...accounts[0]!, balance: 1001 }], '2026-12-19')));
  assert.ok(!sameSnapshot(null, s));
});

test('cash flow: money in and spending per month, transfers left out', () => {
  setBudgetMonthStart(1);
  const txs = [tx('a', '2026-11-01', -100000, 'rent'), tx('a', '2026-11-03', 300000, 'pay'), tx('a', '2026-11-10', -50000, 'card'), tx('a', '2026-12-02', -20000, 'food')];
  const cf = cashFlow(['2026-11', '2026-12'], txs, cats);
  assert.deepEqual(cf, [
    { month: '2026-11', income: 300000, spending: 100000, net: 200000 },
    { month: '2026-12', income: 0, spending: 20000, net: -20000 },
  ]);
});

test('spending by date and the day-of-week heatmap', () => {
  const txs = [
    tx('a', '2026-12-05', -3000, 'food'), tx('a', '2026-12-05', 1000, 'food'), // Sat: 30 less a 10 refund
    tx('a', '2026-12-06', -50000, 'card'), // transfer: not spending
    tx('a', '2026-12-12', -6000), // Sat, no category: variable
    tx('a', '2026-12-14', -9000, 'food'), // Mon
  ];
  const by = spendingByDate(txs, cats, '2026-12-01', '2026-12-31');
  assert.equal(by.get('2026-12-05'), 2000);
  assert.equal(by.get('2026-12-06') ?? 0, 0);
  // Fixed bills fall on set dates: the heatmap leaves them out.
  const withRent = [...txs, tx('a', '2026-12-01', -160000, 'rent')];
  assert.equal(spendingByDate(withRent, cats, '2026-12-01', '2026-12-31').get('2026-12-01'), 160000);
  assert.equal(spendingByDate(withRent, cats, '2026-12-01', '2026-12-31', true).get('2026-12-01') ?? 0, 0);
  assert.equal(dayHeatmap(withRent, cats, '2026-12-14', 1, 3).max, 9000);
  // Weeks start on Monday; end on Mon Dec 14.
  const hm = dayHeatmap(txs, cats, '2026-12-14', 1, 3);
  assert.equal(hm.weeks.length, 3);
  assert.equal(hm.weeks[0]!.start, '2026-11-30');
  assert.deepEqual(hm.weekdays, [1, 2, 3, 4, 5, 6, 0]);
  assert.equal(hm.weeks[2]!.days[0]!.spent, 9000);
  assert.equal(hm.weeks[2]!.days[1]!.spent, null); // after the end date
  assert.equal(hm.max, 9000);
  // Saturdays: 20 + 60 over 2 Saturdays = 40 average; Mondays: 90 over 3 = 30.
  assert.equal(hm.weekdayAverage[5], 4000);
  assert.equal(hm.weekdayAverage[0], 3000);
  assert.equal(hm.busiest, 5);
  assert.deepEqual([0, 1, 2250, 4500, 9000, 20000].map((v) => heatLevel(v, 9000)), [0, 1, 1, 2, 4, 4]);
});

test('card utilization per card and overall, with levels', () => {
  const accounts = [
    acct('a', 'credit_card', 25000, '', { creditLimit: 100000 }),
    acct('b', 'credit_card', 95000, '', { creditLimit: 100000 }),
    acct('c', 'credit_card', 1000, ''), // no limit: left out
    acct('d', 'credit_card', 50000, '', { creditLimit: 100000, currency: 'EUR' }),
  ];
  const u = cardUtilization(accounts, 'USD', null);
  assert.deepEqual(u.cards.map((c) => c.account.id), ['b', 'd', 'a']);
  assert.equal(u.overall, 120000 / 200000);
  assert.equal(u.skipped, 1);
  assert.equal(utilizationLevel(0.29), 'good');
  assert.equal(utilizationLevel(0.3), 'high');
  assert.equal(utilizationLevel(0.9), 'near');
  assert.equal(utilizationLevel(0.8, 0.75), 'near');
});

test('category trends: monthly values, latest month and the usual month before it', () => {
  setBudgetMonthStart(1);
  const txs = [
    tx('a', '2026-10-05', -20000, 'food'), tx('a', '2026-11-05', -40000, 'food'), tx('a', '2026-12-05', -90000, 'food'),
    tx('a', '2026-11-01', -100000, 'rent'),
    tx('a', '2026-10-25', 300000, 'pay'),
  ];
  const tr = categoryTrends(['2026-10', '2026-11', '2026-12'], txs, cats);
  const food = tr.find((x) => x.categoryId === 'food')!;
  assert.deepEqual(food.values, [20000, 40000, 90000]);
  assert.equal(food.last, 90000);
  assert.equal(food.averageBefore, 30000);
  assert.equal(tr[0]!.categoryId, 'food'); // biggest total first
  assert.ok(!tr.some((x) => x.categoryId === 'pay'));
});
