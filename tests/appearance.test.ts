import { test } from 'node:test';
import assert from 'node:assert/strict';
import { ACCENTS, TEXT_SIZES } from '../src/lib/theme.ts';
import { CATEGORY_COLORS, DEFAULT_ICONS, categoryColors, categoryIcon, categoryLabel, cleanIcon, withIcons } from '../src/modules/import-budget/categoryLook.ts';
import { DEFAULT_CATEGORIES } from '../src/modules/import-budget/categorize.ts';

// WCAG contrast ratio between two #rrggbb colors.
function lum(hex: string): number {
  const [r, g, b] = [1, 3, 5].map((i) => parseInt(hex.slice(i, i + 2), 16) / 255).map((c) => (c <= 0.03928 ? c / 12.92 : ((c + 0.055) / 1.055) ** 2.4));
  return 0.2126 * r! + 0.7152 * g! + 0.0722 * b!;
}
const contrast = (a: string, b: string) => { const [x, y] = [lum(a), lum(b)].sort((p, q) => q - p); return (x! + 0.05) / (y! + 0.05); };
const DARK_CARD = '#0c1322', LIGHT_CARD = '#ffffff', LIGHT_BG = '#f2f5fa';

test('every accent color is readable as text and on buttons, in both themes', () => {
  for (const [name, a] of Object.entries(ACCENTS)) {
    assert.ok(contrast(a.dark.accent, DARK_CARD) >= 4.5, `${name} dark accent on card`);
    assert.ok(contrast(a.dark.text, a.dark.accent) >= 4.5, `${name} dark button text`);
    assert.ok(contrast(a.light.accent, LIGHT_CARD) >= 4.5, `${name} light accent on card`);
    // Cyan is the app's original light accent (4.4:1 on the page background, 4.8:1 on cards); the new ones clear 4.5 on both.
    if (name !== 'cyan') assert.ok(contrast(a.light.accent, LIGHT_BG) >= 4.5, `${name} light accent on background`);
    assert.ok(contrast(a.light.text, a.light.accent) >= 4.5, `${name} light button text`);
  }
});

test('cyan is the original look', () => {
  assert.deepEqual(ACCENTS.cyan.dark, { accent: '#22d3ee', accent2: '#a78bfa', text: '#02141a' });
  assert.deepEqual(ACCENTS.cyan.light, { accent: '#0e7c99', accent2: '#6d4fd8', text: '#ffffff' });
  assert.equal(TEXT_SIZES.default, 1);
});

test('category colors show up against the card in both themes', () => {
  for (const c of CATEGORY_COLORS) {
    assert.ok(contrast(c, DARK_CARD) >= 3, `${c} on dark`);
    assert.ok(contrast(c, LIGHT_CARD) >= 2.5, `${c} on light`);
  }
});

test('every starter category has a starter icon', () => {
  for (const c of DEFAULT_CATEGORIES) assert.ok(DEFAULT_ICONS[c.id], c.id);
});

test('icon: starter, picked, or none', () => {
  assert.equal(categoryIcon({ id: 'cat-groceries' }), '🛒');
  assert.equal(categoryIcon({ id: 'cat-groceries', icon: '🥦' }), '🥦');
  assert.equal(categoryIcon({ id: 'cat-groceries', icon: '' }), '');
  assert.equal(categoryIcon({ id: 'my-own' }), '');
  assert.equal(categoryLabel({ id: 'cat-groceries', name: 'Groceries' }), '🛒 Groceries');
  assert.equal(categoryLabel({ id: 'my-own', name: 'Dog' }), 'Dog');
  assert.equal(categoryLabel({ id: 'cat-groceries', name: 'Groceries', icon: '' }), 'Groceries');
});

test('the icon is never added twice', () => {
  const once = withIcons([{ id: 'cat-rent', name: 'Rent', kind: 'fixed', monthlyBudget: 0 }]);
  assert.equal(once[0]!.name, '🏠 Rent');
  assert.equal(withIcons(once)[0]!.name, '🏠 Rent');
  assert.equal(categoryLabel(once[0]!), '🏠 Rent');
});

test('only real #rrggbb colors are used', () => {
  const m = categoryColors([{ id: 'a', color: '#338ced' }, { id: 'b' }, { id: 'c', color: 'red; background:url(x)' }]);
  assert.deepEqual([...m], [['a', '#338ced']]);
});

test('a typed icon keeps one emoji or two letters', () => {
  assert.equal(cleanIcon('  '), '');
  assert.equal(cleanIcon('🐶🐱'), '🐶');
  assert.equal(cleanIcon('👨‍👩‍👧 family'), '👨‍👩‍👧');
  assert.equal(cleanIcon('🇪🇸'), '🇪🇸');
  assert.equal(cleanIcon('Dogs'), 'Do');
});
