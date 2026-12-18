/**
 * Expense splitting. Expected numbers are worked out by hand in the comments, never by running the engine.
 */
import { test } from 'node:test';
import assert from 'node:assert/strict';
import { allocate, splitBill, roundUpShares, expenseShares, balances, settleUp, spentPerMember } from '../src/modules/calculators/engine/index.ts';

const sum = (xs: number[]) => xs.reduce((a, b) => a + b, 0);

test('allocate: $100 three ways = 33.34 + 33.33 + 33.33', () => {
  assert.deepEqual(allocate(10000, [1, 1, 1]), [3334, 3333, 3333]);
});

test('allocate: weights 2:1 of $10.00 = 6.67 + 3.33', () => {
  // 1000 x 2/3 = 666.67 -> 666 + leftover 1 (remainder .67 beats .33) = 667; 333
  assert.deepEqual(allocate(1000, [2, 1]), [667, 333]);
});

test('allocate: refunds split the same way, negative', () => {
  assert.deepEqual(allocate(-1000, [1, 1, 1]), [-334, -333, -333]);
});

test('allocate: zero weights get nothing, all zero splits evenly', () => {
  assert.deepEqual(allocate(101, [0, 1, 1]), [0, 51, 50]);
  assert.deepEqual(allocate(101, [0, 0]), [51, 50]);
  assert.throws(() => allocate(100, []));
  assert.throws(() => allocate(100, [-1, 2]));
  assert.throws(() => allocate(10.5, [1]));
});

test('allocate always adds up exactly', () => {
  for (let total = -500; total <= 5000; total += 37) {
    for (const w of [[1, 1, 1, 1, 1, 1, 1], [3, 0.5, 1.25], [0.1, 0.2, 0.3, 0.4], [7]]) {
      assert.equal(sum(allocate(total, w)), total);
    }
  }
});

test('even bill: $84.00, 8.25% tax, 18% tip on pre-tax, 4 people', () => {
  // tax = 84 x 0.0825 = 6.93; tip = 84 x 0.18 = 15.12; total 106.05
  // per person: subtotal 21.00, tax 6.93/4 = 1.7325 -> 1.74,1.73,1.73,1.73; tip 15.12/4 = 3.78
  const r = splitBill({ people: 4, subtotal: 8400, tax: { kind: 'percent', percent: 8.25 }, tip: { kind: 'percent', percent: 18 }, split: { kind: 'even' } });
  assert.equal(r.tax, 693);
  assert.equal(r.tip, 1512);
  assert.equal(r.total, 10605);
  assert.deepEqual(r.people.map((p) => p.total), [2652, 2651, 2651, 2651]);
  assert.equal(sum(r.people.map((p) => p.total)), r.total);
});

test('tip on the total with tax', () => {
  // 100 + 10 tax = 110; 20% of 110 = 22
  const r = splitBill({ people: 2, subtotal: 10000, tax: { kind: 'amount', amount: 1000 }, tip: { kind: 'percent', percent: 20, onTotalWithTax: true }, split: { kind: 'even' } });
  assert.equal(r.tip, 2200);
  assert.equal(r.total, 13200);
  assert.deepEqual(r.people.map((p) => p.total), [6600, 6600]);
});

test('exact amounts: tax and tip follow what each person ordered', () => {
  // A 30.00, B 10.00 -> subtotal 40. Tax $3.20 fixed: A 2.40, B 0.80. Tip $8.00: A 6.00, B 2.00.
  const r = splitBill({ people: 2, subtotal: 0, tax: { kind: 'amount', amount: 320 }, tip: { kind: 'amount', amount: 800 }, split: { kind: 'amounts', amounts: [3000, 1000] } });
  assert.equal(r.subtotal, 4000);
  assert.deepEqual(r.people, [
    { subtotal: 3000, tax: 240, tip: 600, total: 3840 },
    { subtotal: 1000, tax: 80, tip: 200, total: 1280 },
  ]);
});

test('by item: shared items split between the people on them', () => {
  // Pizza 18.00 for A,B,C (6 each). Wine 24.00 for A,B (12 each). Salad 9.00 for C. Bread 3.00 for nobody = everyone (1 each).
  // A 19, B 19, C 16 = 54. 10% tax = 5.40: A 1.90, B 1.90, C 1.60. No tip.
  const r = splitBill({ people: 3, subtotal: 0, tax: { kind: 'percent', percent: 10 }, split: { kind: 'items', items: [
    { price: 1800, people: [0, 1, 2] }, { price: 2400, people: [0, 1] }, { price: 900, people: [2] }, { price: 300, people: [] },
  ] } });
  assert.deepEqual(r.people.map((p) => p.subtotal), [1900, 1900, 1600]);
  assert.deepEqual(r.people.map((p) => p.tax), [190, 190, 160]);
  assert.equal(r.total, 5940);
});

test('shares and percent', () => {
  // $90 by shares 2:1 -> 60 / 30
  assert.deepEqual(splitBill({ people: 2, subtotal: 9000, split: { kind: 'shares', shares: [2, 1] } }).people.map((p) => p.total), [6000, 3000]);
  // $50 at 70/30 -> 35 / 15
  assert.deepEqual(splitBill({ people: 2, subtotal: 5000, split: { kind: 'percent', percents: [70, 30] } }).people.map((p) => p.total), [3500, 1500]);
  assert.throws(() => splitBill({ people: 2, subtotal: 5000, split: { kind: 'percent', percents: [70, 20] } }), /add up to 100/);
  assert.throws(() => splitBill({ people: 2, subtotal: 5000, split: { kind: 'shares', shares: [0, 0] } }));
  assert.throws(() => splitBill({ people: 0, subtotal: 5000, split: { kind: 'even' } }));
});

test('round up each share for cash', () => {
  // 26.52 -> 27, 26.51 -> 27 ... extra = 4 x 27 - 106.05 = 1.95
  assert.deepEqual(roundUpShares([2652, 2651, 2651, 2651]), { totals: [2700, 2700, 2700, 2700], extra: 195 });
  assert.deepEqual(roundUpShares([500, 0]).totals, [500, 0]);
});

test('group ledger: a weekend trip', () => {
  // Ana pays hotel 300 (split 3 ways: 100 each). Ben pays dinner 90 (Ana, Ben, Cy: 30 each).
  // Cy pays gas 60 split Ana/Cy only (30 each).
  // Ana: paid 300, owes 100+30+30 = 160 -> +140. Ben: paid 90, owes 100+30 = 130 -> -40. Cy: paid 60, owes 100+30+30 = 160 -> -100.
  const ids = ['ana', 'ben', 'cy'];
  const ex = [
    { paidBy: 'ana', amount: 30000, shares: expenseShares(30000, ids, { kind: 'even' }) },
    { paidBy: 'ben', amount: 9000, shares: expenseShares(9000, ids, { kind: 'even' }) },
    { paidBy: 'cy', amount: 6000, shares: expenseShares(6000, ['ana', 'cy'], { kind: 'even' }) },
  ];
  const b = balances(ids, ex, []);
  assert.deepEqual(b, { ana: 14000, ben: -4000, cy: -10000 });
  assert.equal(sum(Object.values(b)), 0);
  assert.deepEqual(settleUp(b, ids), [{ from: 'cy', to: 'ana', amount: 10000 }, { from: 'ben', to: 'ana', amount: 4000 }]);
  assert.deepEqual(spentPerMember(ids, ex), { ana: 16000, ben: 13000, cy: 16000 });

  // Ben pays Ana back $40: Ben is square, Ana is owed 100 by Cy.
  const b2 = balances(ids, ex, [{ from: 'ben', to: 'ana', amount: 4000 }]);
  assert.deepEqual(b2, { ana: 10000, ben: 0, cy: -10000 });
  assert.deepEqual(settleUp(b2, ids), [{ from: 'cy', to: 'ana', amount: 10000 }]);
});

test('settle up uses at most people - 1 payments and clears every balance', () => {
  const bal = { a: 5000, b: 2500, c: -1000, d: -3000, e: -3500 };
  const tr = settleUp(bal);
  assert.ok(tr.length <= 4);
  const left: Record<string, number> = { ...bal };
  for (const t of tr) { left[t.from] += t.amount; left[t.to] -= t.amount; assert.ok(t.amount > 0); }
  assert.ok(Object.values(left).every((v) => v === 0));
  assert.deepEqual(settleUp({ a: 0, b: 0 }), []);
});

test('expense shares: exact amounts must add up; shares by weight', () => {
  assert.deepEqual(expenseShares(1000, ['a', 'b'], { kind: 'amounts', amounts: [700, 300] }), { a: 700, b: 300 });
  assert.throws(() => expenseShares(1000, ['a', 'b'], { kind: 'amounts', amounts: [700, 200] }), /add up/);
  assert.deepEqual(expenseShares(1000, ['a', 'b', 'c'], { kind: 'shares', shares: [2, 1, 1] }), { a: 500, b: 250, c: 250 });
  assert.throws(() => expenseShares(1000, [], { kind: 'even' }));
});

// ---- Send feedback ----
import { feedbackMailto, validEmail } from '../src/lib/feedback.ts';
import { setLangForTests } from '../src/lib/i18n.ts';

test('feedback email carries only version, device and language', () => {
  setLangForTests('en');
  const url = feedbackMailto(' help@example.com ', { version: '0.1.0', build: '2026-12-18 · abc1234', device: 'iPhone', installed: true, lang: 'en' });
  assert.ok(url.startsWith('mailto:help@example.com?subject='));
  const q = new URLSearchParams(url.slice(url.indexOf('?') + 1));
  assert.deepEqual([...q.keys()], ['subject', 'body']);
  assert.equal(q.get('subject'), 'M&D Financing feedback');
  const body = q.get('body')!;
  assert.match(body, /M&D Financing v0\.1\.0 \(2026-12-18 · abc1234\)/);
  assert.match(body, /Device: iPhone · installed/);
  assert.match(body, /No financial data/);
  setLangForTests(null);
});

test('feedback address must be a plain email, so it cannot add cc/bcc or a body', () => {
  assert.ok(validEmail('me@example.com'));
  assert.ok(validEmail(' first.last+app@mail.co.uk '));
  for (const bad of ['', 'me', 'me@', '@example.com', 'me@example', 'a@b.com?cc=x@y.com', 'a@b.com&bcc=x@y.com', 'a b@c.com', 'a@b.com,c@d.com']) assert.equal(validEmail(bad), false, bad);
});
