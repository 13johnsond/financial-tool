import { test } from 'node:test';
import assert from 'node:assert/strict';
import fs from 'node:fs';
import path from 'node:path';
import { ES } from '../src/lib/i18n.es.ts';
import { detectLang, setLangForTests, t, tn } from '../src/lib/i18n.ts';
import { parseMoney, parsePercent } from '../src/lib/money.ts';
import { categoryName, localDefaultCategories } from '../src/modules/import-budget/categoryNames.ts';
import { DEFAULT_CATEGORIES } from '../src/modules/import-budget/categorize.ts';
import { engineText, rentRuleText } from '../src/modules/calculators/engineText.ts';
import { forecast, planMultipleCards, rentAffordability } from '../src/modules/calculators/engine/index.ts';

// ---- Every t('...') in the app has Spanish text ----

const SRC = path.join(import.meta.dirname, '..', 'src');
const LIT = String.raw`('(?:[^'\\]|\\.)*'|"(?:[^"\\]|\\.)*"|\`(?:[^\`\\$]|\\.)*\`)`;
const reT = new RegExp(String.raw`(?<![\w.])t\(\s*` + LIT, 'g');
const reTn = new RegExp(String.raw`(?<![\w.])tn\([^,]+,\s*` + LIT + String.raw`\s*,\s*` + LIT, 'g');
const reDynamic = /(?<![\w.])(?:t\((?!\s*['"`])|tn\((?![^,]+,\s*['"`]))/g;

function sourceFiles(dir: string): string[] {
  return fs.readdirSync(dir, { withFileTypes: true }).flatMap((e) => {
    const p = path.join(dir, e.name);
    if (e.isDirectory()) return sourceFiles(p);
    return p.endsWith('.ts') && !/i18n(\.es)?\.ts$/.test(p) ? [p] : [];
  });
}
const unquote = (lit: string): string => new Function(`return ${lit}`)() as string;

const used = new Map<string, string>();
const dynamic: string[] = [];
for (const file of sourceFiles(SRC)) {
  const s = fs.readFileSync(file, 'utf8');
  for (const m of s.matchAll(reT)) used.set(unquote(m[1]!), file);
  for (const m of s.matchAll(reTn)) { used.set(unquote(m[1]!), file); used.set(unquote(m[2]!), file); }
  for (const m of s.matchAll(reDynamic)) dynamic.push(`${path.relative(SRC, file)}: ${s.slice(m.index!, m.index! + 50)}`);
}
const placeholders = (s: string) => [...s.matchAll(/\{(\w+)\}/g)].map((m) => m[1]).sort().join(',');

test('the scan finds the app text', () => {
  assert.ok(used.size > 400, `only ${used.size} strings found`);
  assert.ok(used.has('Add account') && used.has('Card payoff plan') && used.has('Import a statement'));
});

test('t() is only called with literal English text, so the scan sees everything', () => {
  assert.deepEqual(dynamic, []);
});

test('every translatable string has Spanish text', () => {
  const missing = [...used.keys()].filter((k) => !(k in ES)).map((k) => `${k}  (${path.relative(SRC, used.get(k)!)})`);
  assert.deepEqual(missing, []);
});

test('Spanish text keeps the same {placeholders}', () => {
  const bad = Object.entries(ES).filter(([en, es]) => placeholders(en) !== placeholders(es)).map(([en]) => en);
  assert.deepEqual(bad, []);
});

test('no unused or empty Spanish entries', () => {
  assert.deepEqual(Object.keys(ES).filter((k) => !used.has(k)), []);
  assert.deepEqual(Object.entries(ES).filter(([, v]) => !v.trim()).map(([k]) => k), []);
});

test('Spanish text avoids words that differ between Spain and Mexico', () => {
  // vosotros forms, "renta" (= income in Spain), coche/carro, móvil/celular, ordenador/computadora, piso.
  const avoid = /(?<!\p{L})(vosotros|os|tenéis|podéis|renta|coche|carro|móvil|celular|ordenador|computadora|piso|coger)(?!\p{L})/iu;
  assert.deepEqual(Object.values(ES).filter((v) => avoid.test(v)), []);
});

// ---- Language choice ----

test('detectLang follows the phone language', () => {
  assert.equal(detectLang(['es-MX', 'en-US']), 'es');
  assert.equal(detectLang(['es-ES']), 'es');
  assert.equal(detectLang(['en-US', 'es-MX']), 'en');
  assert.equal(detectLang(['fr-FR', 'es-ES']), 'es');
  assert.equal(detectLang(['fr-FR']), 'en');
  assert.equal(detectLang([]), 'en');
});

test('t() translates, fills placeholders and falls back to English', () => {
  setLangForTests('es');
  try {
    assert.equal(t('Add account'), 'Agregar cuenta');
    assert.equal(t('Debt-free in {time}', { time: '2 años' }), 'Sin deudas en 2 años');
    assert.equal(tn(1, '{n} month', '{n} months'), '1 mes');
    assert.equal(tn(3, '{n} month', '{n} months'), '3 meses');
    assert.equal(t('Not a known phrase'), 'Not a known phrase');
  } finally { setLangForTests(null); }
  setLangForTests('en');
  try {
    assert.equal(t('Add account'), 'Add account');
    assert.equal(tn(1, '{n} month', '{n} months'), '1 month');
  } finally { setLangForTests(null); }
});

// ---- Typing amounts the Spanish way ----

test('parseMoney accepts decimal commas and European grouping', () => {
  assert.equal(parseMoney('12,50'), 1250);
  assert.equal(parseMoney('12,5'), 1250);
  assert.equal(parseMoney('1.234,56'), 123456);
  assert.equal(parseMoney('1.234.567,8'), 123456780);
  assert.equal(parseMoney('1.234.567'), 123456700);
  assert.equal(parseMoney('1 234,56 €'), 123456);
  assert.equal(parseMoney('-0,07'), -7);
  // US / Mexico style still works
  assert.equal(parseMoney('1,234'), 123400);
  assert.equal(parseMoney('1,234.56'), 123456);
  assert.equal(parseMoney('$1,234,567.89'), 123456789);
  assert.equal(parseMoney('19.99'), 1999);
  assert.equal(parseMoney('1,2,3'), 12300);
  assert.equal(parseMoney('1.2.3'), null);
  assert.equal(parseMoney('12,'), 1200);
});

test('parsePercent accepts decimal commas', () => {
  assert.equal(parsePercent('24,99'), 24.99);
  assert.equal(parsePercent('24,99 %'), 24.99);
  assert.equal(parsePercent('3,5%'), 3.5);
  assert.equal(parsePercent('24.99'), 24.99);
});

// ---- Starter categories ----

test('starter categories show in the app language unless renamed', () => {
  setLangForTests('es');
  try {
    assert.equal(categoryName({ id: 'cat-groceries', name: 'Groceries' }), 'Supermercado');
    assert.equal(categoryName({ id: 'cat-groceries', name: 'Supermercado' }), 'Supermercado');
    assert.equal(categoryName({ id: 'cat-groceries', name: 'Comida' }), 'Comida');
    assert.equal(categoryName({ id: 'custom-1', name: 'Groceries' }), 'Groceries');
    const seeded = localDefaultCategories();
    assert.equal(seeded.length, DEFAULT_CATEGORIES.length);
    assert.equal(seeded.find((c) => c.id === 'cat-other')?.name, 'Otros');
  } finally { setLangForTests(null); }
  setLangForTests('en');
  try {
    assert.equal(categoryName({ id: 'cat-groceries', name: 'Supermercado' }), 'Groceries');
    assert.deepEqual(localDefaultCategories().map((c) => c.name), DEFAULT_CATEGORIES.map((c) => c.name));
  } finally { setLangForTests(null); }
});

// ---- Messages that come from the calculation engine in English ----

test('engine warnings and rent rules are translated', () => {
  setLangForTests('es');
  try {
    const f = forecast({
      startMonth: '2027-01', months: 3,
      accounts: [{ id: 'c', type: 'checking', balance: 1000 }, { id: 'l', type: 'loan', balance: 500000, apr: 5 }, { id: 'cc', type: 'credit_card', balance: 10000, apr: 20 }],
      incomes: [], expenses: [{ name: 'Bills', amount: 100000, frequency: 'monthly', startDate: '2027-01-01' }], monthlyVariableSpending: 0,
    });
    const english = f.warnings.filter((w) => !w.startsWith('Gross income'));
    const shown = english.map(engineText);
    assert.equal(english.length, 3);
    english.forEach((w, i) => assert.notEqual(shown[i], w, `not translated: ${w}`));
    assert.ok(shown.some((s) => s.startsWith('El efectivo queda por debajo de cero en ')));

    const stuck = planMultipleCards([{ id: 'a', name: 'A', balance: 1_000_000, apr: 99 }], 100, 'avalanche');
    if (stuck.warning) assert.notEqual(engineText(stuck.warning), stuck.warning);

    const r = rentAffordability({ grossAnnualIncome: 6_000_000, netMonthlyIncome: 400_000, monthlyDebtPayments: 0, monthlyHousingExtras: 0 });
    for (const rule of r.rules) {
      const tr = rentRuleText(rule.id, rule.label, rule.explanation);
      assert.notEqual(tr.label, rule.label, `rule ${rule.id} label not translated`);
      assert.notEqual(tr.explanation, rule.explanation, `rule ${rule.id} explanation not translated`);
    }
  } finally { setLangForTests(null); }
});
