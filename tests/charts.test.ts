import { test } from 'node:test';
import assert from 'node:assert/strict';
import { compactMoney, nearestIndex, niceTicks, topParts } from '../src/lib/chartMath.ts';
import { setLangForTests } from '../src/lib/i18n.ts';

test('niceTicks covers the range with round steps and includes zero', () => {
  const tk = niceTicks(0, 123456, 4);
  assert.equal(tk[0], 0);
  assert.ok(tk[tk.length - 1]! >= 123456);
  const step = tk[1]! - tk[0]!;
  assert.ok([10000, 20000, 25000, 50000].includes(step), `step ${step}`);
  tk.forEach((v, i) => i && assert.equal(v - tk[i - 1]!, step));
});

test('niceTicks handles negative ranges, flat lines and bad input', () => {
  const neg = niceTicks(-5000, 20000);
  assert.ok(neg[0]! <= -5000 && neg.includes(0) && neg[neg.length - 1]! >= 20000);
  assert.deepEqual(niceTicks(0, 0), [0, 1]);
  const flat = niceTicks(5000, 5000);
  assert.ok(flat[0]! <= 5000 && flat[flat.length - 1]! >= 5000 && flat.length >= 2);
  assert.deepEqual(niceTicks(NaN, 3), [0]);
  assert.ok(niceTicks(10, -10).length >= 2);
  assert.ok(!niceTicks(-1, 1).some((v) => Object.is(v, -0)));
});

test('topParts keeps the biggest and folds the rest into Other', () => {
  const parts = [1, 9, 3, 7, 0, 5, 2, -4].map((v, i) => ({ key: `k${i}`, label: `L${i}`, value: v }));
  const out = topParts(parts, 3, 'Other');
  assert.deepEqual(out.map((p) => p.value), [9, 7, 5, 6]);
  assert.equal(out[3]!.label, 'Other');
  // No "Other" when folding would leave a single part on its own.
  assert.deepEqual(topParts(parts.slice(0, 4), 3, 'Other').map((p) => p.value), [9, 7, 3, 1]);
  assert.deepEqual(topParts([], 5, 'Other'), []);
});

test('nearestIndex snaps a finger position to the closest month', () => {
  assert.equal(nearestIndex(0, 300, 13), 0);
  assert.equal(nearestIndex(300, 300, 13), 12);
  assert.equal(nearestIndex(-50, 300, 13), 0);
  assert.equal(nearestIndex(999, 300, 13), 12);
  assert.equal(nearestIndex(150, 300, 13), 6);
  assert.equal(nearestIndex(10, 300, 1), 0);
});

test('compactMoney shortens axis labels', () => {
  setLangForTests('en');
  assert.match(compactMoney(1234500, 'USD'), /\$12\.3K/);
  assert.match(compactMoney(50000, 'USD'), /\$500/);
  assert.match(compactMoney(-200000, 'USD'), /-\$2K|−\$2K|\(\$2K\)/);
  setLangForTests(null);
});
