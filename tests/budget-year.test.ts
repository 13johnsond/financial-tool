import { test } from 'node:test';
import assert from 'node:assert/strict';
import type { Category, Transaction } from '../src/lib/types.ts';
import { compareWithAverage, last12Months, summarizePeriod, yearMonths, yearsWithData } from '../src/modules/import-budget/yearSummary.ts';
import { donutArcs, OTHER_KEY, percentLabel, topParts } from '../src/lib/chartMath.ts';

const cats: Category[] = [
  { id: 'rent', name: 'Rent', kind: 'fixed', monthlyBudget: 100000 },
  { id: 'food', name: 'Food & Drink', kind: 'variable', monthlyBudget: 30000 },
  { id: 'shop', name: 'Shopping', kind: 'variable', monthlyBudget: 0 },
  { id: 'pay', name: 'Income', kind: 'income', monthlyBudget: 0 },
  { id: 'card', name: 'Credit Card Payments', kind: 'transfer', monthlyBudget: 0 },
];
let n = 0;
const tx = (date: string, amount: number, categoryId: string): Transaction =>
  ({ id: `t${n++}`, accountId: 'a', date, description: 'x', amount, categoryId, source: 'pdf', createdAt: '', updatedAt: '' });

const data: Transaction[] = [
  // Oct: rent 1000, food 200, card payment (not spending), pay 3000
  tx('2026-10-01', -100000, 'rent'), tx('2026-10-05', -20000, 'food'), tx('2026-10-20', -50000, 'card'), tx('2026-10-25', 300000, 'pay'),
  // Nov: rent 1000, food 400 less a 100 refund, shopping 150
  tx('2026-11-01', -100000, 'rent'), tx('2026-11-03', -40000, 'food'), tx('2026-11-04', 10000, 'food'), tx('2026-11-10', -15000, 'shop'),
  tx('2026-11-25', 300000, 'pay'),
  // Dec (month on screen): food 500
  tx('2026-12-02', -50000, 'food'),
  // An older year
  tx('2025-03-02', -7000, 'shop'),
];

test('month lists for the last 12 months and a calendar year', () => {
  const l = last12Months('2026-02');
  assert.equal(l.length, 12);
  assert.equal(l[0], '2025-03');
  assert.equal(l[11], '2026-02');
  assert.deepEqual(yearMonths('2025').slice(0, 2), ['2025-01', '2025-02']);
  assert.equal(yearMonths('2025')[11], '2025-12');
  assert.deepEqual(yearsWithData(data), ['2026', '2025']);
});

test('period totals leave out transfers and average over months that have data', () => {
  const p = summarizePeriod({ months: yearMonths('2026'), transactions: data, categories: cats });
  assert.deepEqual(p.monthsWithData, ['2026-10', '2026-11', '2026-12']);
  // 1000+200 + 1000+300+150 + 500 = 3150, card payment not counted
  assert.equal(p.spending, 315000);
  assert.equal(p.income, 600000);
  assert.equal(p.averageSpending, 105000);
  assert.equal(p.averageIncome, 200000);
  assert.equal(p.averageNet, 95000);
  assert.equal(p.fixedSpent + p.variableSpent, p.spending);
  assert.deepEqual(p.categories.map((c) => [c.categoryId, c.total, c.average]), [
    ['rent', 200000, 66667], ['food', 100000, 33333], ['shop', 15000, 5000],
  ]);
  assert.deepEqual(p.biggestMonth, { month: '2026-11', spending: 145000 });
});

test('a period with no data has zero averages, not NaN', () => {
  const p = summarizePeriod({ months: yearMonths('2020'), transactions: data, categories: cats });
  assert.equal(p.monthsWithData.length, 0);
  assert.equal(p.averageSpending, 0);
  assert.equal(p.categories.length, 0);
  assert.equal(p.biggestMonth, undefined);
});

test('this month is compared with the 12 months before it, not including itself', () => {
  const c = compareWithAverage({ month: '2026-12', transactions: data, categories: cats });
  // Dec 2025 to Nov 2026: only Oct and Nov have data (Mar 2025 is too old)
  assert.equal(c.basis, 2);
  const food = c.rows.find((r) => r.categoryId === 'food')!;
  assert.equal(food.thisMonth, 50000);
  assert.equal(food.average, 25000); // (200 + 300) / 2
  assert.equal(food.diff, 25000);
  const rent = c.rows.find((r) => r.categoryId === 'rent')!;
  assert.equal(rent.thisMonth, 0);
  assert.ok(rent.diff < 0);
  // Biggest difference first
  assert.equal(c.rows[0]!.categoryId, 'rent');
  assert.equal(c.total.thisMonth, 50000);
  assert.ok(!c.rows.some((r) => r.categoryId === 'card' || r.categoryId === 'pay'));
});

test('nothing to compare with when there is no earlier data', () => {
  const c = compareWithAverage({ month: '2025-03', transactions: data, categories: cats });
  assert.equal(c.basis, 0);
  assert.deepEqual(c.rows, []);
});

test('topParts keeps what the folded slice is made of', () => {
  const parts = [9, 7, 3, 2, 1].map((v, i) => ({ key: `k${i}`, label: `L${i}`, value: v }));
  const out = topParts(parts, 2, 'Smaller categories');
  assert.equal(out[2]!.key, OTHER_KEY);
  assert.deepEqual(out[2]!.members!.map((m) => m.key), ['k2', 'k3', 'k4']);
  assert.equal(out[2]!.value, 6);
});

test('donut arcs cover the circle in order, with gaps, and tiny slices stay tappable', () => {
  const arcs = donutArcs([1000, 500, 1]);
  const gap = 0.03;
  assert.ok(Math.abs(arcs[0]!.start) < 1e-9);
  for (let i = 1; i < arcs.length; i++) assert.ok(Math.abs(arcs[i]!.start - (arcs[i - 1]!.end + gap)) < 1e-9);
  assert.ok(Math.abs(arcs[2]!.end + gap - Math.PI * 2) < 1e-9);
  assert.ok(arcs[2]!.end - arcs[2]!.start >= 0.07 - 1e-9);
  assert.ok(arcs[0]!.end - arcs[0]!.start > arcs[1]!.end - arcs[1]!.start);
  // One slice: the full circle, no gap
  const one = donutArcs([5]);
  assert.ok(Math.abs(one[0]!.end - Math.PI * 2) < 1e-9);
  // Nothing to draw
  assert.deepEqual(donutArcs([0, 0]), [{ start: 0, end: 0 }, { start: 0, end: 0 }]);
});

test('percent labels', () => {
  assert.equal(percentLabel(1, 1000), '<1');
  assert.equal(percentLabel(250, 1000), '25');
  assert.equal(percentLabel(0, 1000), '0');
  assert.equal(percentLabel(5, 0), '0');
});
