import { test } from 'node:test';
import assert from 'node:assert/strict';
import {
  billCalendar, billFromFound, findRecurring, merchantKey, monthGrid, monthlyCost, nextDue, occurrences, prettyName, shiftMonth, type Bill,
} from '../src/modules/bills/engine.ts';
import type { Account, Transaction } from '../src/lib/types.ts';

const acct = (id: string, extra: Partial<Account> = {}): Account => ({
  id, name: id, type: 'checking', currency: 'USD', balance: 0, balanceAsOf: '2026-12-01', createdAt: '', updatedAt: '', ...extra,
});
let n = 0;
const tx = (date: string, description: string, amount: number, categoryId?: string, accountId = 'chk'): Transaction =>
  ({ id: `t${++n}`, accountId, date, description, amount, categoryId, source: 'pdf', createdAt: '', updatedAt: '' });
const cats = [
  { id: 'cat-subscriptions', kind: 'fixed' as const }, { id: 'cat-utilities', kind: 'fixed' as const },
  { id: 'cat-groceries', kind: 'variable' as const }, { id: 'cat-dining', kind: 'variable' as const },
  { id: 'cat-transfer', kind: 'transfer' as const }, { id: 'cat-income', kind: 'income' as const },
];
const accounts = [acct('chk'), acct('eur', { currency: 'EUR' })];

test('merchantKey drops reference numbers, dates and bank words', () => {
  assert.equal(merchantKey('NETFLIX.COM 866-579-7172 CA'), 'netflix');
  assert.equal(merchantKey('Netflix.com 12/03'), 'netflix');
  assert.equal(merchantKey('SPOTIFY P1A2B3C4D'), 'spotify');
  assert.equal(merchantKey('POS PURCHASE AMAZON PRIME*2K4L7'), 'amazon prime');
  assert.equal(merchantKey('COMPRA TARJ. 1234 Vodafone España'), 'vodafone espana');
  assert.equal(merchantKey('Pago recibo Iberdrola Clientes'), 'iberdrola clientes');
  assert.equal(prettyName('NETFLIX.COM 866-579-7172 CA'), 'Netflix');
  assert.equal(prettyName('PG&E WEB ONLINE 0920'), 'PG&E');
  assert.equal(prettyName('VERIZON WIRELESS PAYMENTS'), 'Verizon Wireless');
});

test('occurrences: monthly on the 31st falls on the last day of short months', () => {
  const b = { cadence: 'monthly' as const, anchor: '2026-01-31' };
  assert.deepEqual(occurrences(b, '2026-02-01', '2026-05-31'), ['2026-02-28', '2026-03-31', '2026-04-30', '2026-05-31']);
  // Works backwards from a future anchor too.
  assert.deepEqual(occurrences({ cadence: 'monthly', anchor: '2027-06-15' }, '2026-12-01', '2027-01-31'), ['2026-12-15', '2027-01-15']);
});

test('occurrences: weekly, biweekly, quarterly, yearly and end date', () => {
  assert.deepEqual(occurrences({ cadence: 'weekly', anchor: '2026-12-04' }, '2026-12-01', '2026-12-20'), ['2026-12-04', '2026-12-11', '2026-12-18']);
  assert.deepEqual(occurrences({ cadence: 'biweekly', anchor: '2027-01-01' }, '2026-12-01', '2026-12-31'), ['2026-12-04', '2026-12-18']);
  assert.deepEqual(occurrences({ cadence: 'quarterly', anchor: '2026-02-10' }, '2026-01-01', '2026-12-31'), ['2026-02-10', '2026-05-10', '2026-08-10', '2026-11-10']);
  assert.deepEqual(occurrences({ cadence: 'yearly', anchor: '2024-02-29' }, '2025-01-01', '2026-12-31'), ['2025-02-28', '2026-02-28']);
  assert.deepEqual(occurrences({ cadence: 'monthly', anchor: '2026-10-05', endDate: '2026-11-30' }, '2026-10-01', '2027-03-01'), ['2026-10-05', '2026-11-05']);
  assert.equal(nextDue({ cadence: 'monthly', anchor: '2026-10-05' }, '2026-12-06'), '2027-01-05');
  assert.equal(nextDue({ cadence: 'monthly', anchor: '2026-10-05' }, '2026-12-05'), '2026-12-05');
});

test('monthlyCost turns any schedule into a monthly amount', () => {
  assert.equal(monthlyCost({ amount: 1000, cadence: 'weekly' }), 4333);
  assert.equal(monthlyCost({ amount: 12000, cadence: 'yearly' }), 1000);
  assert.equal(monthlyCost({ amount: 3000, cadence: 'quarterly' }), 1000);
});

test('findRecurring spots a monthly subscription, a varying utility bill and a yearly charge', () => {
  const txs = [
    tx('2026-09-03', 'NETFLIX.COM 866-579-7172 CA', -1599, 'cat-subscriptions'),
    tx('2026-10-03', 'NETFLIX.COM 866-579-7172 CA', -1599, 'cat-subscriptions'),
    tx('2026-11-03', 'NETFLIX.COM 866-579-7172 CA', -1599, 'cat-subscriptions'),
    tx('2026-12-03', 'NETFLIX.COM 866-579-7172 CA', -1799, 'cat-subscriptions'), // price went up
    tx('2026-09-20', 'PG&E WEB ONLINE 0920', -8420, 'cat-utilities'),
    tx('2026-10-21', 'PG&E WEB ONLINE 1021', -6110, 'cat-utilities'),
    tx('2026-11-19', 'PG&E WEB ONLINE 1119', -11203, 'cat-utilities'),
    tx('2025-12-10', 'AMAZON PRIME*2K4L7', -13900),
    tx('2026-12-09', 'AMAZON PRIME*9Z8Y1', -13900),
  ];
  const found = findRecurring(txs, accounts, cats);
  const byKey = Object.fromEntries(found.map((f) => [f.key, f]));
  assert.deepEqual(Object.keys(byKey).sort(), ['amazon prime', 'netflix', 'pg'].sort());
  assert.equal(byKey.netflix!.cadence, 'monthly');
  assert.equal(byKey.netflix!.amount, 1599);
  assert.equal(byKey.netflix!.nextDate, '2027-01-03');
  assert.equal(byKey.netflix!.categoryId, 'cat-subscriptions');
  assert.equal(byKey.pg!.varies, true);
  assert.equal(byKey.pg!.nextDate, '2026-12-19');
  assert.equal(byKey['amazon prime']!.cadence, 'yearly');
  assert.equal(byKey['amazon prime']!.nextDate, '2027-12-09');
});

test('findRecurring ignores everyday spending, income, transfers, refunds and stopped charges', () => {
  const txs = [
    // Groceries every week, different amounts.
    ...['2026-11-01', '2026-11-08', '2026-11-15', '2026-11-22', '2026-11-29'].map((d, i) => tx(d, 'TRADER JOES #123', -(5000 + i * 1300), 'cat-groceries')),
    // Pay and rent transfers.
    ...['2026-10-01', '2026-11-01', '2026-12-01'].map((d) => tx(d, 'ACME PAYROLL', 250000, 'cat-income')),
    ...['2026-10-01', '2026-11-01', '2026-12-01'].map((d) => tx(d, 'ZELLE TO LANDLORD', -150000, 'cat-transfer')),
    // A gym that was cancelled in the summer.
    ...['2026-04-05', '2026-05-05', '2026-06-05'].map((d) => tx(d, 'PLANET FITNESS', -2500)),
    // Two dinners a month apart at different prices.
    tx('2026-11-02', 'OLIVE GARDEN 552', -4200, 'cat-dining'), tx('2026-12-02', 'OLIVE GARDEN 552', -6100, 'cat-dining'),
    tx('2026-12-15', 'TODAY', -100),
  ];
  assert.deepEqual(findRecurring(txs, accounts, cats).map((f) => f.key), []);
});

test('findRecurring: a missed statement does not hide a monthly bill, and saved or dismissed ones are skipped', () => {
  const txs = ['2026-07-14', '2026-08-14', '2026-10-14', '2026-11-14', '2026-12-14'].map((d) => tx(d, 'Vodafone España', -3500, undefined, 'eur'));
  const [f] = findRecurring(txs, accounts, cats);
  assert.equal(f?.cadence, 'monthly');
  assert.equal(f?.currency, 'EUR');
  assert.equal(findRecurring(txs, accounts, cats, { skip: new Set(['vodafone espana']) }).length, 0);
  // Two identical charges are enough for a subscription.
  const two = findRecurring([tx('2026-11-08', 'SPOTIFY P1A2', -1099), tx('2026-12-08', 'SPOTIFY Q9Z8', -1099)], accounts, cats);
  assert.equal(two[0]?.key, 'spotify');
  const bill = billFromFound(two[0]!, 'b1', 'now');
  assert.equal(bill.anchor, '2027-01-08');
  assert.equal(bill.match, 'spotify');
});

test('billCalendar lists bills and card minimums and marks what was paid', () => {
  const bills: Bill[] = [
    { id: 'b1', name: 'Netflix', amount: 1599, currency: 'USD', cadence: 'monthly', anchor: '2026-10-03', match: 'netflix', createdAt: '', updatedAt: '' },
    { id: 'b2', name: 'Rent', amount: 150000, currency: 'USD', cadence: 'monthly', anchor: '2026-01-01', createdAt: '', updatedAt: '' },
  ];
  const card = acct('card', { type: 'credit_card', name: 'Chase', last4: '1234', balance: 100000, apr: 24, dueDay: 31, minPayment: 4000 });
  const paidOff = acct('card2', { type: 'credit_card', balance: 0, dueDay: 10 });
  const txs = [tx('2026-12-04', 'NETFLIX.COM 866', -1599), tx('2026-12-20', 'PAYMENT THANK YOU', 50000, 'cat-card-payment', 'card')];
  const items = billCalendar(bills, [card, paidOff], txs, '2026-12-01', '2027-01-31');
  assert.deepEqual(items.map((i) => `${i.date} ${i.name} ${i.amount} ${i.paid ? 'paid' : ''}`.trim()), [
    '2026-12-01 Rent 150000',
    '2026-12-03 Netflix 1599 paid',
    '2026-12-31 Chase ·1234 4000 paid',
    '2027-01-01 Rent 150000',
    '2027-01-03 Netflix 1599',
    '2027-01-31 Chase ·1234 4000',
  ]);
});

test('monthGrid lays out weeks from the chosen first day', () => {
  const sun = monthGrid('2026-12', 0); // Dec 1 2026 is a Tuesday
  assert.deepEqual(sun[0], ['', '', '2026-12-01', '2026-12-02', '2026-12-03', '2026-12-04', '2026-12-05']);
  assert.equal(sun.length, 5);
  const mon = monthGrid('2026-12', 1);
  assert.equal(mon[0]![1], '2026-12-01');
  assert.equal(shiftMonth('2026-12', 1), '2027-01');
  assert.equal(shiftMonth('2027-01', -1), '2026-12');
});

test('findRecurring keeps a split charge whole and files it under its biggest part', () => {
  const split = (date: string) => ({ ...tx(date, 'COMCAST CABLE', -12000), splits: [{ amount: -9000, categoryId: 'cat-utilities' }, { amount: -3000, categoryId: 'cat-transfer' }] });
  const [f] = findRecurring([split('2026-10-05'), split('2026-11-05'), split('2026-12-05')] as Transaction[], accounts, cats);
  assert.equal(f?.amount, 12000);
  assert.equal(f?.categoryId, 'cat-utilities');
  // Mostly a transfer: left out.
  const xfer = (date: string) => ({ ...tx(date, 'VENMO JOHN', -5000), splits: [{ amount: -1000, categoryId: 'cat-utilities' }, { amount: -4000, categoryId: 'cat-transfer' }] });
  assert.equal(findRecurring([xfer('2026-10-05'), xfer('2026-11-05'), xfer('2026-12-05')] as Transaction[], accounts, cats).length, 0);
});
