/**
 * Per-card minimum payment rules and per-income tax rates.
 * Expected numbers are worked by hand (interest from Python Decimal: 2000.00 at 24% APR,
 * daily compounding over 365/12 days = 40.389..., so 40.39).
 */
import { test } from 'node:test';
import assert from 'node:assert/strict';
import { forecast, planMultipleCards } from '../src/modules/calculators/engine/index.ts';
import { DEFAULT_MINIMUM_RULE, describeMinimumRule, estimateMinimum, ruleFor } from '../src/lib/minimumRule.ts';
import { DEFAULT_TAX_PERCENT, monthlyTakeHome } from '../src/lib/money.ts';
import { setLangForTests } from '../src/lib/i18n.ts';

const usd = (c: number) => `$${(c / 100).toFixed(0)}`;

test('cards without their own rule use 1% + interest, $35 floor', () => {
  assert.deepEqual(DEFAULT_MINIMUM_RULE, { percentOfBalance: 1, plusInterest: true, floor: 3500 });
  assert.deepEqual(ruleFor({}), DEFAULT_MINIMUM_RULE);
  const own = { percentOfBalance: 3, plusInterest: false, floor: 2500 };
  assert.deepEqual(ruleFor({ minimumRule: own }), own);
});

test('estimateMinimum: $2,000 at 24% APR, default rule = $20 + $40.39 interest', () => {
  assert.equal(estimateMinimum(200000, 24, DEFAULT_MINIMUM_RULE), 6039);
  // 3% of the balance after interest, no interest added: 3% of $2,040.39 = $61.21
  assert.equal(estimateMinimum(200000, 24, { percentOfBalance: 3, plusInterest: false, floor: 2500 }), 6121);
  // Floor wins on a small balance, but never more than what is owed.
  assert.equal(estimateMinimum(50000, 0, DEFAULT_MINIMUM_RULE), 3500);
  assert.equal(estimateMinimum(2000, 0, DEFAULT_MINIMUM_RULE), 2000);
  assert.equal(estimateMinimum(0, 24, DEFAULT_MINIMUM_RULE), 0);
});

test('each card in a plan uses its own minimum rule', () => {
  const card = { id: 'A', balance: 100000, apr: 0 };
  // Default: 1% of $1,000 = $10, floor $35.
  assert.equal(planMultipleCards([card], 0, 'avalanche').monthlyPayments[0], 3500);
  // 2% with a $25 floor: max($20, $25) = $25.
  const low = planMultipleCards([{ ...card, minimumRule: { percentOfBalance: 2, plusInterest: false, floor: 2500 } }], 0, 'avalanche');
  assert.equal(low.monthlyPayments[0], 2500);
  // 5%, no floor: $50.
  const high = planMultipleCards([{ ...card, minimumRule: { percentOfBalance: 5, plusInterest: false, floor: 0 } }], 0, 'avalanche');
  assert.equal(high.monthlyPayments[0], 5000);
});

test('describeMinimumRule reads like the card agreement', () => {
  setLangForTests('en');
  assert.equal(describeMinimumRule(DEFAULT_MINIMUM_RULE, usd), '1% of the balance + interest, at least $35');
  assert.equal(describeMinimumRule({ percentOfBalance: 3, plusInterest: false, floor: 0 }, usd), '3% of the balance');
  setLangForTests('es');
  assert.equal(describeMinimumRule(DEFAULT_MINIMUM_RULE, usd), '1% del saldo + intereses, como mínimo $35');
  setLangForTests('en');
});

test('take-home: net as entered, gross minus its own tax (default 25%)', () => {
  assert.equal(DEFAULT_TAX_PERCENT, 25);
  assert.equal(monthlyTakeHome({ amount: 400000, frequency: 'monthly', basis: 'net' }), 400000);
  assert.equal(monthlyTakeHome({ amount: 500000, frequency: 'monthly', basis: 'gross' }), 375000);
  assert.equal(monthlyTakeHome({ amount: 500000, frequency: 'monthly', basis: 'gross', taxPercent: 30 }), 350000);
  // $2,000 every 2 weeks = $4,333.33 a month; 20% tax leaves $3,466.67.
  assert.equal(monthlyTakeHome({ amount: 200000, frequency: 'biweekly', basis: 'gross', taxPercent: 20 }), 346667);
});

test('forecast uses the tax rate set on each income', () => {
  const r = forecast({
    startMonth: '2027-01', months: 2,
    accounts: [{ id: 'chk', type: 'checking', balance: 0 }],
    incomes: [
      { amount: 200000, frequency: 'biweekly', basis: 'gross', taxPercent: 20, startDate: '2027-01-01' }, // $1,600 per check
      { amount: 50000, frequency: 'monthly', basis: 'net', startDate: '2027-01-15' },
    ],
    expenses: [],
  });
  assert.deepEqual(r.rows.map((x) => x.income), [530000, 370000]); // 3 checks + $500, then 2 checks + $500
  assert.deepEqual(r.warnings, []);
});
