import { test } from 'node:test';
import assert from 'node:assert/strict';

// Settings live in localStorage in the app; a tiny stand-in for Node.
const store = new Map<string, string>();
(globalThis as { localStorage?: unknown }).localStorage = {
  getItem: (k: string) => store.get(k) ?? null, setItem: (k: string, v: string) => void store.set(k, String(v)),
  removeItem: (k: string) => void store.delete(k), clear: () => store.clear(),
};

const { formatMoney } = await import('../src/lib/money.ts');
const { setNumberStyle, setShowCents, formatWithStyle } = await import('../src/lib/format.ts');
const { compactMoney } = await import('../src/lib/chartMath.ts');
const period = await import('../src/lib/period.ts');
const home = await import('../src/lib/homeLayout.ts');
const { summarizeMonth } = await import('../src/modules/import-budget/budgetSummary.ts');
const { startMonth } = await import('../src/modules/import-budget/budgetChecks.ts');
const { filterTransactions } = await import('../src/modules/import-budget/transactionFilter.ts');
import type { Account, Category, Transaction } from '../src/lib/types.ts';

const nb = (s: string) => s.replace(/[\u00a0\u202f]/g, ' ');

test('number format: separators and cents follow the setting', () => {
  setNumberStyle('auto'); setShowCents(true);
  const auto = formatMoney(123456789, 'USD');
  assert.match(auto, /1,234,567\.89/); // test runner language is English
  setNumberStyle('dot-comma');
  assert.match(formatMoney(123456789, 'USD'), /1\.234\.567,89/);
  setNumberStyle('space-comma');
  assert.match(nb(formatMoney(123456789, 'EUR')), /1 234 567,89/);
  setNumberStyle('comma-dot');
  assert.match(formatMoney(-50, 'USD'), /0\.50/);
  setShowCents(false);
  assert.match(formatMoney(123456789, 'USD'), /1,234,568$/);
  assert.doesNotMatch(formatMoney(123456789, 'USD'), /\./);
  setNumberStyle('dot-comma');
  assert.match(formatMoney(123456789, 'USD'), /1\.234\.568$/);
  assert.match(compactMoney(250000000, 'USD'), /2,5M/);
  setNumberStyle('auto'); setShowCents(true);
  assert.equal(formatMoney(123456789, 'USD'), auto);
  assert.equal(formatWithStyle(new Intl.NumberFormat('es-ES', { minimumFractionDigits: 2, useGrouping: 'always' }), 1234.5, 'comma-dot'), '1,234.50');
});

test('budget months: start day, naming and ranges', () => {
  assert.equal(period.budgetMonthOf('2026-12-24', 1), '2026-12');
  // Starting on the 25th (payday): Dec 25 - Jan 24 is "January".
  assert.equal(period.budgetMonthOf('2026-12-24', 25), '2026-12');
  assert.equal(period.budgetMonthOf('2026-12-25', 25), '2027-01');
  assert.equal(period.budgetMonthOf('2027-01-24', 25), '2027-01');
  assert.deepEqual(period.budgetMonthRange('2027-01', 25), { start: '2026-12-25', end: '2027-01-24' });
  // Starting on the 5th: Dec 5 - Jan 4 is "December".
  assert.equal(period.budgetMonthOf('2027-01-04', 5), '2026-12');
  assert.equal(period.budgetMonthOf('2026-12-05', 5), '2026-12');
  assert.deepEqual(period.budgetMonthRange('2026-12', 5), { start: '2026-12-05', end: '2027-01-04' });
  assert.deepEqual(period.budgetMonthRange('2027-02', 1), { start: '2027-02-01', end: '2027-02-28' });
  assert.deepEqual(period.budgetMonthRange('2027-03', 28), { start: '2027-02-28', end: '2027-03-27' });
  // Every day belongs to exactly the period whose range holds it.
  for (const s of [1, 5, 15, 16, 25, 28]) {
    for (let d = new Date(2026, 0, 1); d < new Date(2027, 2, 1); d.setDate(d.getDate() + 1)) {
      const day = `${d.getFullYear()}-${String(d.getMonth() + 1).padStart(2, '0')}-${String(d.getDate()).padStart(2, '0')}`;
      const r = period.budgetMonthRange(period.budgetMonthOf(day, s), s);
      assert.ok(r.start <= day && day <= r.end, `${day} start ${s}`);
    }
  }
  assert.equal(period.monthElapsed('2027-01', '2026-12-25', 25), 1 / 31);
  assert.equal(period.monthElapsed('2027-01', '2027-01-24', 25), 1);
  assert.equal(period.monthElapsed('2027-01', '2027-01-25', 25), null);
  period.setBudgetMonthStart(40);
  assert.equal(period.budgetMonthStart(), 1);
});

test('budget screen uses the budget month start', () => {
  const cats: Category[] = [{ id: 'food', name: 'Food', kind: 'variable', monthlyBudget: 10000 }];
  const tx = (date: string, amount: number): Transaction => ({ id: date, accountId: 'a', date, description: 'x', amount, categoryId: 'food', source: 'manual', createdAt: '', updatedAt: '' });
  const list = [tx('2026-12-20', -1000), tx('2026-12-26', -2000), tx('2027-01-10', -3000)];
  assert.equal(summarizeMonth({ month: '2026-12', transactions: list, categories: cats }).spending, 3000);
  period.setBudgetMonthStart(25);
  try {
    assert.equal(summarizeMonth({ month: '2026-12', transactions: list, categories: cats }).spending, 1000);
    const jan = summarizeMonth({ month: '2027-01', transactions: list, categories: cats, today: '2026-12-26' });
    assert.equal(jan.spending, 5000);
    assert.equal(jan.lines[0]!.projected, Math.round(5000 / (2 / 31)));
    assert.equal(startMonth(list, '2026-12-28'), '2027-01');
    assert.deepEqual(filterTransactions(list, { period: '2027-01' }, cats).map((t) => t.date), ['2027-01-10', '2026-12-26']);
    assert.equal(filterTransactions(list, { period: '2026' }, cats).length, 2);
  } finally { period.setBudgetMonthStart(1); }
});

test('week start', () => {
  assert.equal(period.weekStartOf('2026-12-18', 1), '2026-12-14'); // Friday -> Monday
  assert.equal(period.weekStartOf('2026-12-18', 0), '2026-12-13'); // -> Sunday
  assert.equal(period.weekStartOf('2026-12-18', 6), '2026-12-12'); // -> Saturday
  assert.equal(period.weekStartOf('2026-12-14', 1), '2026-12-14');
  assert.equal(period.resolveWeekStart(undefined, 'en-US'), 0);
  assert.equal(period.resolveWeekStart(undefined, 'es-ES'), 1);
  assert.equal(period.resolveWeekStart(6, 'en-US'), 6);
});

test('home layout: normalize, reorder, hide', () => {
  const l = home.normalizeLayout({ order: ['week', 'nope', 'totals', 'week'], hidden: ['tips', 'x'] });
  assert.deepEqual(l.order, ['week', 'totals', 'netWorth', 'budget', 'goals', 'cardPayments', 'bills', 'tips']);
  assert.deepEqual(l.hidden, ['tips']);
  assert.deepEqual(home.normalizeLayout(null), home.DEFAULT_HOME_LAYOUT);
  const up = home.moveCard(l, 'netWorth', -1);
  assert.deepEqual(up.order.slice(0, 3), ['week', 'netWorth', 'totals']);
  // A layout saved before the new cards existed keeps its order and gets them at the end.
  assert.deepEqual(home.normalizeLayout({ order: ['tips', 'week', 'cardPayments', 'budget', 'totals'], hidden: [] }).order,
    ['tips', 'week', 'cardPayments', 'budget', 'totals', 'netWorth', 'goals', 'bills']);
  assert.equal(home.moveCard(l, 'week', -1), l);
  const shown = home.setCardShown(home.setCardShown(l, 'week', false), 'tips', true);
  assert.deepEqual(home.visibleCards(shown), ['totals', 'netWorth', 'budget', 'goals', 'cardPayments', 'bills', 'tips']);
});

test('home cards: next card payment and this week', () => {
  assert.equal(home.nextDueDate(20, '2026-12-18'), '2026-12-20');
  assert.equal(home.nextDueDate(5, '2026-12-18'), '2027-01-05');
  assert.equal(home.nextDueDate(31, '2027-02-10'), '2027-02-28');
  assert.equal(home.nextDueDate(18, '2026-12-18'), '2026-12-18');
  const card = (id: string, extra: Partial<Account>): Account => ({ id, name: id, type: 'credit_card', currency: 'USD', balance: 100000, balanceAsOf: '2026-12-01', createdAt: '', updatedAt: '', ...extra });
  const list = home.upcomingCardPayments([
    card('later', { dueDay: 5 }), card('soon', { dueDay: 20, minPayment: 4000 }), card('nodate', {}), card('paid', { balance: 0, dueDay: 19 }),
  ], '2026-12-18');
  assert.deepEqual(list.map((p) => p.account.id), ['soon', 'later', 'nodate']);
  assert.equal(list[0]!.minimum, 4000);
  assert.ok(list[1]!.minimum >= 3500); // default rule: at least $35

  const cats: Category[] = [{ id: 'food', name: 'Food', kind: 'variable' }, { id: 'pay', name: 'Pay', kind: 'income' }, { id: 'tr', name: 'T', kind: 'transfer' }];
  const tx = (date: string, amount: number, categoryId = 'food', accountId = 'a'): Transaction => ({ id: date + amount, accountId, date, description: 'x', amount, categoryId, source: 'manual', createdAt: '', updatedAt: '' });
  const w = home.weekSpending([
    tx('2026-12-14', -1000), tx('2026-12-18', -500), tx('2026-12-18', 200), tx('2026-12-15', 99999, 'pay'), tx('2026-12-15', -5000, 'tr'),
    tx('2026-12-13', -700), tx('2026-12-07', -300), tx('2026-12-06', -9000), tx('2026-12-16', -4000, 'food', 'eur'),
  ], cats, '2026-12-18', 1, new Set(['a']));
  assert.deepEqual(w, { start: '2026-12-14', thisWeek: 1300, lastWeek: 1000 });
});
