import 'fake-indexeddb/auto';
import { describe, it } from 'node:test';
import assert from 'node:assert/strict';
import { readFileSync } from 'node:fs';
import * as pdfjs from 'pdfjs-dist/legacy/build/pdf.mjs';
import { extractLines, type TextLine } from '../src/modules/import-budget/extractText.ts';
import { parseStatement, parseMoney } from '../src/modules/import-budget/parseStatement.ts';
import { categorize, normalizeMerchant, recategorize, suggestRuleText, DEFAULT_CATEGORIES } from '../src/modules/import-budget/categorize.ts';
import { buildImport } from '../src/modules/import-budget/importStatement.ts';
import { budgetAlertAt, summarizeMonth, suggestBudgets } from '../src/modules/import-budget/budgetSummary.ts';
import type { Account, Category, CategoryRule, ImportBatch, Transaction } from '../src/lib/types.ts';
import { layoutReport } from '../src/modules/import-budget/layoutReport.ts';
import { migrateCategories } from '../src/modules/import-budget/categoryMigration.ts';
import { ensureCategories, repoFromDb } from '../src/modules/import-budget/repo.ts';
import { DB } from '../src/lib/db.ts';

// Small expect() over node:assert so these tests read like the originals.
function subset(actual: unknown, expected: Record<string, unknown>): void {
  for (const [k, v] of Object.entries(expected)) assert.deepEqual((actual as Record<string, unknown>)?.[k], v, `property ${k}`);
}
const expect = (a: unknown) => ({
  toBe: (b: unknown) => assert.equal(a, b),
  toEqual: (b: unknown) => assert.deepEqual(a, b),
  toBeNull: () => assert.equal(a, null),
  toBeUndefined: () => assert.equal(a, undefined),
  toHaveLength: (n: number) => assert.equal((a as unknown[]).length, n),
  toMatch: (re: RegExp) => assert.match(String(a), re),
  toMatchObject: (o: Record<string, unknown>) => subset(a, o),
});

const load = async (f: string) => extractLines(pdfjs as any, new Uint8Array(readFileSync(`tests/fixtures/statements/${f}`)));
const lines = (...t: string[]): TextLine[] => t.map((text, i) => ({ page: 1, y: 700 - i * 12, cells: [], text }));
let n = 0;
const newId = () => `id${++n}`;
const cats: Category[] = DEFAULT_CATEGORIES.map((c) => ({ ...c, monthlyBudget: 0 }));

describe('parseMoney', () => {
  it('reads common formats in cents', () => {
    expect(parseMoney('$1,234.56')).toMatchObject({ cents: 123456, negativeMarker: false });
    expect(parseMoney('-500.00')).toMatchObject({ cents: 50000, negativeMarker: true });
    expect(parseMoney('(12.00)')).toMatchObject({ cents: 1200, negativeMarker: true });
    expect(parseMoney('25.99 CR')).toMatchObject({ cents: 2599, creditMarker: true, negativeMarker: false });
    expect(parseMoney('12.00-')).toMatchObject({ negativeMarker: true });
    expect(parseMoney('0.10')!.cents).toBe(10); // no float error
    expect(parseMoney('1203')).toBeNull(); // no cents => not money
  });
});

describe('PDF fixtures (real pdf.js extraction)', () => {
  it('credit card statement: signs, years, reconciliation', async () => {
    const p = parseStatement(await load('card.pdf'));
    expect(p.kind).toBe('credit-card');
    expect(p.periodStart).toBe('2026-11-15');
    expect(p.periodEnd).toBe('2026-12-14');
    expect(p.transactions).toHaveLength(10);
    expect(p.reconciliation?.ok).toBe(true);
    const by = Object.fromEntries(p.transactions.map((t) => [t.description, t.amount]));
    expect(by['PAYMENT THANK YOU']).toBe(50000);
    expect(by['AMAZON.COM REFUND AMZN.COM/BILL WA']).toBe(2599);
    expect(by["TRADER JOE'S #552 PORTLAND OR"]).toBe(-8412);
    expect(by['INTEREST CHARGE ON PURCHASES']).toBe(-2115);
    expect(p.transactions.some((t) => /total/i.test(t.description))).toBe(false);
  });

  it('checking statement with separate withdrawal/deposit columns and running balance', async () => {
    const p = parseStatement(await load('checking.pdf'));
    expect(p.kind).toBe('bank');
    expect(p.periodEnd).toBe('2026-11-30');
    expect(p.transactions).toHaveLength(9);
    expect(p.transactions.every((t) => t.signBasis === 'column')).toBe(true);
    expect(p.reconciliation).toMatchObject({ opening: 250000, closing: 311866, ok: true });
    expect(p.transactions.filter((t) => t.amount > 0).map((t) => t.amount)).toEqual([215000, 215000]);
  });

  it('signed single amount column', async () => {
    const p = parseStatement(await load('signed.pdf'));
    expect(p.transactions.map((t) => [t.date, t.amount])).toEqual([['2026-12-03', -50000], ['2026-12-31', 3025]]);
    expect(p.reconciliation?.ok).toBe(true);
  });
});

describe('Spanish and Mexican statements (real pdf.js extraction)', () => {
  const rows = (p: Awaited<ReturnType<typeof parseStatement>>) => p.transactions.map((t) => [t.date, t.amount]);
  it('Spain, current account: day/month dates, 1.234,56 amounts, accents', async () => {
    const p = parseStatement(await load('es_cuenta.pdf'));
    expect(p).toMatchObject({ kind: 'bank', region: 'es', currency: 'EUR', periodStart: '2026-11-01', periodEnd: '2026-11-30' });
    expect(p.reconciliation).toMatchObject({ opening: 250000, closing: 350275, ok: true });
    expect(rows(p)).toEqual([['2026-11-01', -95000], ['2026-11-03', 210000], ['2026-11-05', -6235], ['2026-11-13', -8790],
      ['2026-11-14', -2500], ['2026-11-21', 4000], ['2026-11-28', -1200]]);
    expect(p.transactions[1]!.description).toBe('Nómina ACME España SL');
  });
  it('Spain, credit card: "05 nov" dates and sections', async () => {
    const p = parseStatement(await load('es_tarjeta.pdf'));
    expect(p).toMatchObject({ kind: 'credit-card', region: 'es', periodEnd: '2026-12-14' });
    expect(p.reconciliation?.ok).toBe(true);
    expect(rows(p)).toEqual([['2026-11-20', 30000], ['2026-11-05', -4510], ['2026-11-12', -12999], ['2026-11-18', -2350], ['2026-12-02', -1399]]);
  });
  it('Mexico, checking: Cargos/Abonos columns, 05/NOV dates, pesos', async () => {
    const p = parseStatement(await load('mx_cheques.pdf'));
    expect(p).toMatchObject({ kind: 'bank', region: 'mx', currency: 'MXN', periodEnd: '2026-11-30' });
    expect(p.reconciliation).toMatchObject({ opening: 1000000, closing: 2057950, ok: true });
    expect(p.transactions.every((t) => t.signBasis === 'column')).toBe(true);
    expect(rows(p)[0]).toEqual(['2026-11-02', 1850000]);
  });
  it('Mexico, credit card: 16-nov-2026 dates, ignores the payment due date', async () => {
    const p = parseStatement(await load('mx_tarjeta.pdf'));
    expect(p).toMatchObject({ kind: 'credit-card', region: 'mx', periodEnd: '2026-12-14' });
    expect(p.reconciliation?.ok).toBe(true);
    expect(rows(p)).toEqual([['2026-12-05', 200000], ['2026-11-16', -123450], ['2026-11-22', -8900], ['2026-12-01', -34500], ['2026-12-10', -21500]]);
  });
  it('US statements are still read as US', async () => {
    expect(parseStatement(await load('checking.pdf'))).toMatchObject({ region: 'us', currency: 'USD' });
  });
});

describe('formats on text lines', () => {
  it('day/month vs month/day from the numbers themselves', () => {
    const us = parseStatement(lines('Credit Limit', 'Closing Date 03/31/2026', '03/02 THING 10.00'));
    expect(us.transactions[0]!.date).toBe('2026-03-02');
    const forced = parseStatement(lines('Credit Limit', 'Closing Date 31/03/2026', '03/02 THING 10.00'), { region: 'mx' });
    expect(forced.transactions[0]!.date).toBe('2026-02-03');
    const auto = parseStatement(lines('Saldo anterior 0,00', 'Periodo 01/03/2026 - 31/03/2026', '25/03 Compra 10,00', '03/02 Otra 1.000,50'));
    expect(auto.format).toEqual({ dateOrder: 'dmy', decimal: ',' });
    expect(auto.transactions.map((t) => [t.date, Math.abs(t.amount)])).toEqual([['2026-03-25', 1000], ['2026-02-03', 100050]]);
  });
  it('parses euro and peso amount styles', () => {
    expect(parseMoney('1.234,56 €', ',')).toMatchObject({ cents: 123456, negativeMarker: false });
    expect(parseMoney('-45,10', ',')).toMatchObject({ cents: 4510, negativeMarker: true });
    expect(parseMoney('+2.100,00', ',')).toMatchObject({ cents: 210000, creditMarker: true });
    expect(parseMoney('-$2,000.00')).toMatchObject({ cents: 200000, negativeMarker: true });
    expect(parseMoney('$1,234.50 MXN')).toMatchObject({ cents: 123450, negativeMarker: false });
  });
});

describe('parseStatement on text lines', () => {
  it('puts December purchases on a January statement in the previous year', () => {
    const p = parseStatement(lines(
      'Credit Limit $1,000.00', 'Statement closing date 01/14/2027', 'Previous Balance $0.00', 'New Balance $30.00',
      '12/28 GROCERY OUTLET 10.00', '01/03 GROCERY OUTLET 20.00'));
    expect(p.transactions.map((t) => t.date)).toEqual(['2026-12-28', '2027-01-03']);
    expect(p.reconciliation?.ok).toBe(true);
  });
  it('flags a mismatch when a line is missing', () => {
    const p = parseStatement(lines('Credit Limit', 'Closing Date 03/31/2026', 'Previous Balance 0.00', 'New Balance 50.00', '03/02 THING 10.00'));
    expect(p.reconciliation).toMatchObject({ ok: false, difference: -4000 });
    expect(p.warnings.join(' ')).toMatch(/do not add up/);
  });
  it('handles transaction + posting dates and month-name dates', () => {
    const p = parseStatement(lines('Credit Limit', 'Closing Date 03/31/2026', '03/02 03/03 BOOKSTORE 10.00', 'Mar 5 CAFE 4.00'));
    expect(p.transactions.map((t) => [t.date, t.description, t.amount])).toEqual([
      ['2026-03-02', 'BOOKSTORE', -1000], ['2026-03-05', 'CAFE', -400]]);
  });
  it('reports a statement it cannot read', () => {
    const p = parseStatement(lines('Hello', 'Nothing here'));
    expect(p.transactions).toHaveLength(0);
    expect(p.warnings.join(' ')).toMatch(/No transactions/);
  });
});

describe('categorize', () => {
  it('normalizes merchants', () => {
    expect(normalizeMerchant('POS DEBIT 12/03 STARBUCKS STORE #1234 SEATTLE WA')).toBe('starbucks store seattle wa');
    expect(suggestRuleText("TRADER JOE'S #552 PORTLAND OR")).toBe("trader joe's");
  });
  it('uses keywords, without false hits on short words', () => {
    expect(categorize('RENT - OAK APARTMENTS', -1, []).categoryId).toBe('cat-rent');
    expect(categorize('CHECKCARD 1124 PARENTS GIFT SHOP', -1, []).categoryId).toBe('cat-other');
    expect(categorize('PAYMENT THANK YOU', 50000, []).categoryId).toBe('cat-card-payment');
    expect(categorize('ACME CORP PAYROLL', 1, []).categoryId).toBe('cat-income');
    expect(categorize('SOME EMPLOYER', 100, []).categoryId).toBe('cat-income');
  });
  it('user rules beat keywords, longest rule first', () => {
    const rules = [{ id: 'r1', match: 'amazon', categoryId: 'cat-groceries' }, { id: 'r2', match: 'amazon prime', categoryId: 'cat-entertainment' }];
    expect(categorize('AMAZON.COM*AB12', -1, rules).categoryId).toBe('cat-groceries');
    expect(categorize('AMAZON PRIME*XY', -1, rules)).toMatchObject({ categoryId: 'cat-entertainment', basis: 'user-rule' });
  });
  it('recategorize: one, similar, and remember', () => {
    const tx = (id: string, d: string, cat: string): Transaction => ({ id, accountId: 'a', date: '2026-11-01', description: d, amount: -100, categoryId: cat, source: 'pdf', createdAt: '', updatedAt: '' });
    const all = [tx('1', 'COSTCO WHSE #0012', 'cat-groceries'), tx('2', 'COSTCO WHSE #0444', 'cat-groceries'), tx('3', 'COSTCO GAS #0444', 'cat-transport'), tx('4', 'COSTCO WHSE #9', 'cat-groceries')];
    const only = recategorize(all, '1', 'cat-shopping', { newId });
    expect(only.changed.map((t) => t.id)).toEqual(['1']);
    expect(only.rule).toBeUndefined();
    const many = recategorize(all, '1', 'cat-shopping', { applyToSimilar: true, remember: true, newId, manuallySet: new Set(['4']) });
    expect(many.changed.map((t) => t.id)).toEqual(['1', '2']);
    expect(many.rule).toMatchObject({ match: 'costco whse', categoryId: 'cat-shopping' });
    expect(categorize('COSTCO WHSE #77', -5, [many.rule!]).categoryId).toBe('cat-shopping');
  });
});

describe('Spanish and Mexican categories', () => {
  it('knows common merchants and wording, ignoring accents', () => {
    const cases: [string, number, string][] = [
      ['Nómina ACME España SL', 1, 'cat-income'], ['Compra tarj. MERCADONA VALENCIA', -1, 'cat-groceries'],
      ['Recibo alquiler piso', -1, 'cat-rent'], ['Comisión mantenimiento', -1, 'cat-fees'], ['Recibo Iberdrola', -1, 'cat-utilities'],
      ['SPEI RECIBIDO NOMINA', 1, 'cat-income'], ['OXXO GAS PEMEX 4421', -1, 'cat-transport'], ['TELCEL PAGO RECURRENTE', -1, 'cat-phone-internet'],
      ['CFE SUMINISTRADOR', -1, 'cat-utilities'], ['SORIANA HIPER 233', -1, 'cat-groceries'], ['TRASPASO A TARJETA', -1, 'cat-card-payment'],
      ['RAPPI RESTAURANTE', -1, 'cat-dining'], ['DECLARACION RENTA AEAT', -1, 'cat-other'],
    ];
    for (const [d, a, c] of cases) expect([d, categorize(d, a, []).categoryId]).toEqual([d, c]);
  });
});

describe('peer payments (Zelle, Venmo, Bizum)', () => {
  it('default to transfers, and a manual move to spending counts in the budget', () => {
    for (const d of ['ZELLE TO SAM ROOMMATE', 'VENMO *ALEX', 'BIZUM ENVIADO A MARIA']) {
      expect(categorize(d, -4000, []).categoryId).toBe('cat-transfer');
    }
    const t: Transaction = { id: 'z', accountId: 'a', date: '2026-11-14', description: 'ZELLE TO SAM ROOMMATE', amount: -4000, categoryId: 'cat-transfer', source: 'pdf', createdAt: '', updatedAt: '' };
    expect(summarizeMonth({ month: '2026-11', transactions: [t], categories: cats }).spending).toBe(0);
    const moved = recategorize([t], 'z', 'cat-rent', { newId }).changed;
    expect(summarizeMonth({ month: '2026-11', transactions: moved, categories: cats }).spending).toBe(4000);
  });
});

describe('buildImport', () => {
  it('categorizes and skips already imported transactions, keeping genuine repeats', async () => {
    const parsed = parseStatement(lines('Credit Limit', 'Closing Date 03/31/2026', '03/02 STARBUCKS 4.00', '03/02 STARBUCKS 4.00', '03/04 NETFLIX.COM 15.49'));
    const first = buildImport({ parsed, accountId: 'card', fileName: 'mar.pdf', existing: [], rules: [], categories: cats, newId });
    expect(first.rows.map((r) => r.tx.categoryId)).toEqual(['cat-dining', 'cat-dining', 'cat-subscriptions']);
    expect(first.batch.transactionCount).toBe(3);
    const existing = [first.rows[0]!.tx]; // only one coffee saved before
    const again = buildImport({ parsed, accountId: 'card', fileName: 'mar.pdf', existing, rules: [], categories: cats, newId });
    expect(again.rows.map((r) => r.duplicate)).toEqual([true, false, false]);
    expect(again.batch.transactionCount).toBe(2);
    // Same purchase on a different account is not a duplicate.
    const other = buildImport({ parsed, accountId: 'other', fileName: 'x', existing, rules: [], categories: cats, newId });
    expect(other.rows.every((r) => !r.duplicate)).toBe(true);
  });
});

describe('summarizeMonth', () => {
  const c: Category[] = [
    { id: 'rent', name: 'Rent', kind: 'fixed', monthlyBudget: 160000 },
    { id: 'food', name: 'Groceries', kind: 'variable', monthlyBudget: 40000 },
    { id: 'fun', name: 'Fun', kind: 'variable', monthlyBudget: 10000 },
    { id: 'shop', name: 'Shopping', kind: 'variable', monthlyBudget: 0 },
    { id: 'inc', name: 'Income', kind: 'income', monthlyBudget: 0 },
    { id: 'xfer', name: 'Transfers', kind: 'transfer', monthlyBudget: 0 },
  ];
  const t = (date: string, amount: number, categoryId: string, accountId = 'a'): Transaction =>
    ({ id: `${date}${amount}${categoryId}`, accountId, date, description: '', amount, categoryId, source: 'manual', createdAt: '', updatedAt: '' });
  const txs = [
    t('2026-11-01', -160000, 'rent'), t('2026-11-03', 215000, 'inc'), t('2026-11-17', 215000, 'inc'),
    t('2026-11-05', -30000, 'food'), t('2026-11-20', -9500, 'food'), // 395.00 of 400 => near (98.75%)
    t('2026-11-08', -12500, 'fun'), // 125 of 100 => over by 25
    t('2026-11-09', -12000, 'shop'), t('2026-11-12', 2000, 'shop'), // refund => 100 spent, no budget
    t('2026-11-20', -50000, 'xfer'), // card payment ignored
    t('2026-10-30', -99999, 'food'), // other month ignored
  ];
  it('uses the warning level chosen in Settings', async () => {
    const at = (nearLimit: number) => summarizeMonth({ month: '2026-11', transactions: txs, categories: c, nearLimit }).lines.find((l) => l.categoryId === 'food')!.status;
    expect(at(0.99)).toBe('ok'); // 98.75% used
    expect(at(0.75)).toBe('near');
    const fixedNear = summarizeMonth({ month: '2026-11', transactions: txs, categories: c, nearLimit: 0.5 }).lines.find((l) => l.categoryId === 'rent')!.status;
    expect(fixedNear).toBe('ok'); // fixed bills never warn
    const db = (v: unknown) => ({ getSetting: async <T,>(_k: string, f: T) => (v === undefined ? f : v as T) });
    expect(await budgetAlertAt(db(undefined))).toBe(0.9);
    expect(await budgetAlertAt(db(75))).toBe(0.75);
    expect(await budgetAlertAt(db('junk'))).toBe(0.9);
    expect(await budgetAlertAt(db(0))).toBe(0.9);
  });
  it('computes totals, statuses and ordering by hand', () => {
    const s = summarizeMonth({ month: '2026-11', transactions: txs, categories: c });
    expect(s.income).toBe(430000);
    expect(s.fixedSpent).toBe(160000);
    expect(s.variableSpent).toBe(39500 + 12500 + 10000);
    expect(s.spending).toBe(222000);
    expect(s.net).toBe(208000);
    const by = Object.fromEntries(s.lines.map((l) => [l.categoryId, l]));
    expect(by.fun).toMatchObject({ status: 'over', remaining: -2500, percentUsed: 125 });
    expect(by.food).toMatchObject({ status: 'near', remaining: 500, percentUsed: 98.8 });
    expect(by.rent).toMatchObject({ status: 'ok', remaining: 0 });
    expect(by.shop).toMatchObject({ status: 'no-budget', spent: 10000 });
    expect(s.lines[0]!.categoryId).toBe('fun');
    expect(s.over.map((l) => l.categoryId)).toEqual(['fun']);
    expect(s.roomToSpend.map((l) => l.categoryId)).toEqual(['food']);
  });
  it('projects month-end pace for the current month only', () => {
    const s = summarizeMonth({ month: '2026-11', transactions: txs, categories: c, today: '2026-11-15' });
    const food = s.lines.find((l) => l.categoryId === 'food')!;
    expect(food.projected).toBe(79000); // 395 spent at day 15 of 30 => 790
    expect(s.lines.find((l) => l.categoryId === 'rent')!.projected).toBeUndefined();
  });
  it('filters by account and suggests budgets rounded up to $5', () => {
    const s = summarizeMonth({ month: '2026-11', transactions: [...txs, t('2026-11-02', -5000, 'food', 'b')], categories: c, accountIds: new Set(['a']) });
    expect(s.lines.find((l) => l.categoryId === 'food')!.spent).toBe(39500);
    const sug = suggestBudgets(txs, c, ['2026-10', '2026-11']);
    expect(sug.get('food')).toBe(Math.ceil((99999 + 39500) / 2 / 500) * 500); // 697.50 -> 700.00
    expect(sug.get('food')).toBe(70000);
    expect(sug.has('xfer')).toBe(false);
  });
});

import { decideBalanceUpdate, undoBalance } from '../src/modules/import-budget/accountBalance.ts';

describe('account balance from statements', () => {
  const acct = { balance: 50000, balanceAsOf: '2026-11-30', currency: 'USD' };
  it('newer statement updates to the closing balance and date', () => {
    expect(decideBalanceUpdate({ account: acct, closing: 122947, periodEnd: '2026-12-14', statementCurrency: 'USD', totalsMatch: true }))
      .toEqual({ kind: 'update', balance: 122947, asOf: '2026-12-14' });
    // Same closing day counts as newer (replaces a hand-typed balance for that day).
    expect(decideBalanceUpdate({ account: acct, closing: 1, periodEnd: '2026-11-30', totalsMatch: true }).kind).toBe('update');
  });
  it('older or overlapping statements never overwrite a newer balance', () => {
    expect(decideBalanceUpdate({ account: acct, closing: 1, periodEnd: '2026-11-29', totalsMatch: true })).toEqual({ kind: 'older', asOf: '2026-11-29' });
  });
  it('mismatched totals are offered but not ticked; missing data or other currency changes nothing', () => {
    expect(decideBalanceUpdate({ account: acct, closing: 7, periodEnd: '2026-12-31', totalsMatch: false }).kind).toBe('check-first');
    expect(decideBalanceUpdate({ account: acct, periodEnd: '2026-12-31', totalsMatch: true }).kind).toBe('no-balance');
    expect(decideBalanceUpdate({ account: acct, closing: 7, totalsMatch: true }).kind).toBe('no-balance');
    expect(decideBalanceUpdate({ account: acct, closing: 7, periodEnd: '2026-12-31', statementCurrency: 'EUR', totalsMatch: true }).kind).toBe('currency');
    expect(decideBalanceUpdate({ account: acct, closing: 50000, periodEnd: '2026-11-30', totalsMatch: true }).kind).toBe('same');
  });
  it('credit card: closing balance is the amount owed, same as the account convention', async () => {
    const p = parseStatement(await load('card.pdf'));
    const d = decideBalanceUpdate({ account: { balance: 0, balanceAsOf: '2026-01-01', currency: 'USD' }, closing: p.reconciliation?.closing, periodEnd: p.periodEnd, statementCurrency: p.currency, totalsMatch: !!p.reconciliation?.ok });
    expect(d).toEqual({ kind: 'update', balance: 122947, asOf: '2026-12-14' });
  });
  it('undo restores the old balance only if nothing changed it since', () => {
    const u = { accountId: 'a', previousBalance: 100, previousAsOf: '2026-10-31', appliedBalance: 200, appliedAsOf: '2026-11-30' };
    expect(undoBalance({ balance: 200, balanceAsOf: '2026-11-30' }, u)).toEqual({ balance: 100, balanceAsOf: '2026-10-31' });
    expect(undoBalance({ balance: 999, balanceAsOf: '2026-12-31' }, u)).toBeNull();
  });
});

describe('real-world layouts: currency and money in / out', () => {
  it('a dollar card used in Spain stays in dollars (euro amounts on purchase lines do not count)', () => {
    const p = parseStatement(lines(
      'Opening/Closing Date 11/15/26 - 12/14/26',
      'Previous Balance $100.00',
      'New Balance $186.30',
      '11/20 MERCADONA VALENCIA ES 49.70',
      '11/20 EUR 45.90 X 1.0828 (EXCHG RATE)',
      '11/22 RENFE VIAJEROS MADRID 36.60',
      '11/22 EUR 33.80 X 1.0828 (EXCHG RATE)',
      '11/25 FOREIGN TRANSACTION FEE 2.58',
      '12/01 AUTOMATIC PAYMENT - THANK YOU -2.58',
    ));
    expect(p.currency).toBe('USD');
    expect(p.region).toBe('us');
  });
  it('euro amounts written right on purchase lines still do not make a US-style statement euros', () => {
    const p = parseStatement(lines(
      'Statement period 11/01/2026 to 11/30/2026',
      '11/03 CAFE CENTRAL MADRID EUR 4.50 4.88',
      '11/04 EL CORTE INGLES EUR 59.99 65.02',
      '11/05 MUSEO DEL PRADO EUR 15.00 16.26',
    ));
    expect(p.currency).toBe('USD');
  });
  it('real euro statements are still euros', async () => {
    expect(parseStatement(lines('Saldo anterior 1.000,00 €', 'Saldo final 900,00 €', '03/11/2026 Mercadona -100,00')).currency).toBe('EUR');
  });
  it('card-style signs on a statement without card words: purchases are spending, the minus line is a payment', () => {
    const p = parseStatement(lines(
      'Statement period 11/01/2026 to 11/30/2026',
      '11/02 WHOLE FOODS 54.10',
      '11/05 SHELL OIL 40.00',
      '11/09 NETFLIX.COM 15.49',
      '11/12 UBER TRIP 23.75',
      '11/20 PAYMENT RECEIVED -300.00',
    ));
    const by = Object.fromEntries(p.transactions.map((t) => [t.description, t.amount]));
    expect(by['WHOLE FOODS']).toBe(-5410);
    expect(by['NETFLIX.COM']).toBe(-1549);
    expect(by['PAYMENT RECEIVED']).toBe(30000);
    expect(p.kind).toBe('credit-card');
  });
  it('bank-style signs (withdrawals with a minus) are kept', () => {
    const p = parseStatement(lines(
      'Statement period 11/01/2026 to 11/30/2026',
      '11/02 GROCERY STORE -54.10',
      '11/05 GAS STATION -40.00',
      '11/09 STREAMING -15.49',
      '11/15 PAYROLL DEPOSIT 2,000.00',
    ));
    const by = Object.fromEntries(p.transactions.map((t) => [t.description, t.amount]));
    expect(by['GROCERY STORE']).toBe(-5410);
    expect(by['PAYROLL DEPOSIT']).toBe(200000);
  });
  it('the printed balances settle which layout it is', () => {
    // Few minus lines, but the balances show they are withdrawals (bank layout).
    const p = parseStatement(lines(
      'Statement period 11/01/2026 to 11/30/2026',
      'Beginning balance 1,000.00',
      'Ending balance 2,900.00',
      '11/01 PAYROLL 1,000.00',
      '11/15 PAYROLL 1,000.00',
      '11/16 REFUND 50.00',
      '11/20 RENT -150.00',
    ));
    expect(p.reconciliation?.ok).toBe(true);
    expect(p.transactions.find((t) => t.description === 'RENT')!.amount).toBe(-15000);
  });
});

describe('Chase-style card statement', () => {
  it('purchases under "PURCHASE" (or an unknown heading) after the payments section are spending', () => {
    for (const heading of ['PURCHASE', 'SHOPPING AND DINING']) {
      const p = parseStatement(lines(
        'Opening/Closing Date 11/15/26 - 12/14/26',
        'Previous Balance $1,000.00',
        'Payment, Credits -$500.00',
        'Purchases +$130.50',
        'New Balance $630.50',
        'Minimum Payment Due $40.00',
        'Payment Due Date 01/10/27',
        'ACCOUNT ACTIVITY',
        'Date of Transaction  Merchant Name or Transaction Description  $ Amount',
        'PAYMENTS AND OTHER CREDITS',
        '11/20  AUTOMATIC PAYMENT - THANK YOU  -500.00',
        heading,
        '11/16  MERCADONA VALENCIA  45.90',
        '11/18  RENFE MADRID  36.60',
        '11/22  STARBUCKS NEW YORK NY  6.25',
        '12/01  AMAZON.COM  41.75',
      ));
      expect(p.kind).toBe('credit-card');
      expect(p.currency).toBe('USD');
      const by = Object.fromEntries(p.transactions.map((t) => [t.description, t.amount]));
      expect(p.transactions.find((t) => t.description.startsWith('AUTOMATIC PAYMENT'))!.amount).toBe(50000);
      expect(by['MERCADONA VALENCIA']).toBe(-4590);
      expect(by['AMAZON.COM']).toBe(-4175);
      expect(p.reconciliation?.ok).toBe(true);
    }
  });
});

describe('starter categories (Dec 2026 list)', () => {
  it('has the agreed groups and order', () => {
    const by = (k: string) => DEFAULT_CATEGORIES.filter((c) => c.kind === k).map((c) => c.name);
    expect(by('fixed')).toEqual(['Loan Payments', 'Insurance', 'Phone & Internet', 'Rent', 'Subscriptions', 'Utilities']);
    expect(by('transfer')).toEqual(['Credit Card Payments', 'Transfers']);
    expect(by('variable')).toEqual(['Interest Payments', 'Fees', 'Food & Drink', 'Groceries', 'Shopping', 'Travel', 'Gas & Transport', 'Gifts & Donations', 'Health/Fitness', 'Entertainment', 'Other']);
  });
  it('sorts card payments, interest, transfers and gyms into the new categories', () => {
    const c = (d: string, a = -1) => categorize(d, a, []).categoryId;
    expect(c('AUTOMATIC PAYMENT - THANK YOU', 50000)).toBe('cat-card-payment');
    expect(c('CHASE CREDIT CRD AUTOPAY')).toBe('cat-card-payment');
    expect(c('PURCHASE INTEREST CHARGE')).toBe('cat-interest');
    expect(c('INTERESES ORDINARIOS')).toBe('cat-interest');
    expect(c('LATE FEE')).toBe('cat-fees');
    expect(c('ZELLE TO SAM')).toBe('cat-transfer');
    expect(c('BIZUM ENVIADO A LUCIA')).toBe('cat-transfer');
    expect(c('PLANET FITNESS')).toBe('cat-health');
    expect(c('SEPHORA')).toBe('cat-health');
    expect(c('PELUQUERIA MARIA')).toBe('cat-health');
    expect(c('STARBUCKS')).toBe('cat-dining');
  });
});

describe('moving saved categories to the new list', () => {
  const old = (id: string, name: string, kind: Category['kind'], monthlyBudget = 0): Category => ({ id, name, kind, monthlyBudget });
  const tx = (id: string, description: string, categoryId: string, amount = -100): Transaction =>
    ({ id, accountId: 'a', date: '2026-11-01', description, amount, categoryId, source: 'pdf', createdAt: '', updatedAt: '' });
  it('renames untouched starters, adds new ones, folds Personal Care into Health/Fitness, splits payments and interest', () => {
    const categories = [
      old('cat-rent', 'Rent / Mortgage', 'fixed', 120000), old('cat-dining', 'Restaurantes y café', 'variable'),
      old('cat-health', 'Doctor', 'variable', 4000), old('cat-fees', 'Fees & Interest', 'variable', 2000),
      old('cat-transfer', 'Transfers & Card Payments', 'transfer'), old('cat-personal', 'Personal Care', 'variable', 5000),
      old('cat-shopping', 'Shopping', 'variable', 10000), old('my-pets', 'Pets', 'variable', 3000),
    ];
    const transactions = [
      tx('1', 'PAYMENT THANK YOU', 'cat-transfer', 50000), tx('2', 'ZELLE TO SAM', 'cat-transfer'),
      tx('3', 'INTEREST CHARGE ON PURCHASES', 'cat-fees'), tx('4', 'LATE FEE', 'cat-fees'),
      tx('5', 'SEPHORA', 'cat-personal'), tx('6', 'AUTOPAY', 'cat-transfer', 20000), tx('7', 'PETCO', 'my-pets'),
    ];
    const rules: CategoryRule[] = [{ id: 'r1', match: 'barber joe', categoryId: 'cat-personal' }, { id: 'r2', match: 'petco', categoryId: 'my-pets' }];
    const m = migrateCategories({ categories, transactions, rules, manualIds: new Set(['6']), now: 'now' });
    const cat = (id: string) => m.categories.find((c) => c.id === id);
    expect(cat('cat-rent')).toMatchObject({ name: 'Rent', monthlyBudget: 120000 });
    expect(cat('cat-dining')?.name).toBe('Food & Drink');
    expect(cat('cat-health')).toMatchObject({ name: 'Doctor', monthlyBudget: 9000 }); // renamed by the user: name kept, Personal Care budget added
    expect(cat('cat-fees')).toMatchObject({ name: 'Fees', monthlyBudget: 2000 });
    expect(cat('cat-transfer')?.name).toBe('Transfers');
    expect(cat('cat-card-payment')).toMatchObject({ kind: 'transfer', monthlyBudget: 0 });
    expect(cat('cat-interest')).toMatchObject({ kind: 'variable' });
    expect(cat('cat-personal')).toMatchObject({ archived: true, monthlyBudget: 0 });
    expect(cat('cat-shopping')).toBeUndefined();
    expect(cat('my-pets')).toBeUndefined();
    expect(Object.fromEntries(m.transactions.map((t) => [t.id, t.categoryId]))).toEqual({ 1: 'cat-card-payment', 3: 'cat-interest', 5: 'cat-health' });
    expect(m.rules).toEqual([{ id: 'r1', match: 'barber joe', categoryId: 'cat-health' }]);
  });
  it('runs once and keeps custom categories (through the repo)', async () => {
    const db = await DB.open(indexedDB, `cats-${Math.random()}`);
    const repo = repoFromDb(db);
    await repo.putCategories([old('cat-rent', 'Rent / Mortgage', 'fixed'), old('my-pets', 'Pets', 'variable')]);
    const after = await ensureCategories(repo);
    expect(after.find((c) => c.id === 'cat-rent')?.name).toBe('Rent');
    expect(after.some((c) => c.id === 'my-pets')).toBe(true);
    expect(after.filter((c) => !c.archived).length).toBe(DEFAULT_CATEGORIES.length + 1);
    await repo.putCategories([{ ...after.find((c) => c.id === 'cat-rent')!, name: 'Rent / Mortgage' }]);
    expect((await ensureCategories(repo)).find((c) => c.id === 'cat-rent')?.name).toBe('Rent / Mortgage'); // not migrated twice
    db.close();
  });
});

describe('Chase card statement, harder cases', () => {
  const chase = (activity: string[]) => lines(
    'Manage your account online: Chase.com/cardhelp',
    'Pay from your Chase checking or savings account. Open a Chase savings account. Checking offers. Savings rates.',
    'ACCOUNT SUMMARY',
    'Previous Balance $1,000.00',
    'Payment, Credits -$500.00',
    'Purchases +$130.50',
    'New Balance $630.50',
    'Opening/Closing Date 11/15/26 - 12/14/26',
    'Credit Access Line $10,000',
    'Available Credit $9,369',
    'Payment Due Date: 01/10/27',
    'Minimum Payment Due: $40.00',
    'ACCOUNT ACTIVITY',
    ...activity,
    '2026 Totals Year-to-Date',
    'Total fees charged in 2026 $0.00',
    'Total interest charged in 2026 $0.00',
  );
  const check = (p: ReturnType<typeof parseStatement>) => {
    expect(p.kind).toBe('credit-card');
    const by = Object.fromEntries(p.transactions.map((t) => [t.description, t.amount]));
    expect(by['Payment Thank You-Mobile']).toBe(50000);
    expect(by['MERCADONA VALENCIA']).toBe(-4590);
    expect(by['UBER *TRIP HELP.UBER.COM']).toBe(-1250);
    expect(p.reconciliation?.ok).toBe(true);
  };
  it('reads it as a card even when it talks about checking and savings', () => {
    check(parseStatement(chase([
      'PAYMENTS AND OTHER CREDITS', '11/20  Payment Thank You-Mobile  -500.00',
      'PURCHASE', '11/16  MERCADONA VALENCIA  45.90', '11/18  RENFE MADRID  36.60', '11/22  UBER *TRIP HELP.UBER.COM  12.50', '12/01  AMAZON.COM  35.50',
    ])));
  });
  it('a heading on the same line as the first purchase still switches to purchases', () => {
    check(parseStatement(chase([
      'PAYMENTS AND OTHER CREDITS', '11/20  Payment Thank You-Mobile  -500.00',
      'PURCHASE  11/16  MERCADONA VALENCIA  45.90', '11/18  RENFE MADRID  36.60', '11/22  UBER *TRIP HELP.UBER.COM  12.50', '12/01  AMAZON.COM  35.50',
    ])));
  });
  it('nothing on a card statement is income', () => {
    const p = parseStatement(chase(['PAYMENTS AND OTHER CREDITS', '11/20  Payment Thank You-Mobile  -500.00', '11/21  SOME SHOP REVERSAL  -10.00', 'PURCHASE', '11/16  MERCADONA VALENCIA  140.50']));
    const pv = buildImport({ parsed: p, accountId: 'a', fileName: 'f', existing: [], rules: [], categories: cats, newId, accountType: 'credit_card' });
    expect(pv.rows.map((r) => r.tx.categoryId)).toEqual(['cat-card-payment', 'cat-card-payment', 'cat-groceries']);
  });
});

describe('merchant keywords', () => {
  it('knows common US and Spanish merchants', () => {
    const c = (d: string) => categorize(d, -100, []).categoryId;
    const want: [string, string][] = [
      ['CHIPOTLE 1234 NEW YORK NY', 'cat-dining'], ['SQ *BLUE BOTTLE COFFEE', 'cat-dining'], ['GLOVO*PEDIDO', 'cat-dining'], ['100 MONTADITOS MADRID', 'cat-dining'],
      ['MERCADONA VALENCIA', 'cat-groceries'], ['SUPERMERCADOS DIA', 'cat-groceries'], ['INSTACART', 'cat-groceries'],
      ['RENFE VIAJEROS', 'cat-transport'], ['CABIFY', 'cat-transport'], ['WAWA 812', 'cat-transport'], ['EMT VALENCIA', 'cat-transport'],
      ['ZARA ESPANA', 'cat-shopping'], ['NORDSTROM #345', 'cat-shopping'], ['AMAZON MKTPL*AB12', 'cat-shopping'],
      ['IBERDROLA CLIENTES', 'cat-utilities'], ['VUELING AIRLINES', 'cat-travel'], ['AIRBNB * HMXYZ', 'cat-travel'],
      ['SANITAS SEGUROS', 'cat-insurance'], ['BASIC-FIT SPAIN', 'cat-health'], ['FARMACIA LOPEZ', 'cat-health'],
      ['CINESA DIAGONAL', 'cat-entertainment'], ['ADOBE *CREATIVE CLD', 'cat-subscriptions'], ['FOREIGN TRANSACTION FEE', 'cat-fees'],
    ];
    expect(want.filter(([d, cat]) => c(d) !== cat).map(([d]) => `${d} -> ${c(d)}`)).toEqual([]);
  });
});

describe('layout check', () => {
  it('masks names, numbers, dates and amounts but keeps headings and how lines were read', () => {
    const l = lines('Previous Balance $1,000.00', 'New Balance $954.10', 'PAYMENTS AND OTHER CREDITS', '11/20  Payment Thank You  -500.00', 'PURCHASE', '11/16  MERCADONA VALENCIA 4421  45.90');
    const r = layoutReport(l, parseStatement(l));
    expect(r).toMatch(/PAYMENTS AND OTHER CREDITS/);
    expect(r).toMatch(/\[date\] \| …[^|\n]*\| \[amount\]   => OUT \(section\)/);
    for (const secret of ['MERCADONA', 'VALENCIA', '4421', '45.90', '1,000.00', '11/16', '954']) assert.ok(!r.includes(secret), secret);
  });
});

describe('budget checks: card spending never goes missing', async () => {
  const { startMonth, spendingByCurrency, reversedCardImports, switchedImport } = await import('../src/modules/import-budget/budgetChecks.ts');
  const { summarizeMonth } = await import('../src/modules/import-budget/budgetSummary.ts');
  const cats = DEFAULT_CATEGORIES.map((c) => ({ ...c, monthlyBudget: 0 }));
  const tx = (id: string, amount: number, categoryId: string, extra: Partial<Transaction> = {}): Transaction =>
    ({ id, accountId: 'card', date: '2026-11-10', description: id, amount, categoryId, source: 'pdf', importBatchId: 'b1', createdAt: 'x', updatedAt: 'x', ...extra });
  const card = { id: 'card', name: 'Chase', type: 'credit_card', currency: 'USD', balance: 0, balanceAsOf: '2026-11-30', createdAt: 'x', updatedAt: 'x' } as Account;
  const batch = { id: 'b1', accountId: 'card', fileName: '', importedAt: 'x', periodStart: '2026-11-01', periodEnd: '2026-11-30', transactionCount: 4, docType: 'credit-card' } as ImportBatch;

  it('card purchases count as spending; card payments do not', () => {
    const s = summarizeMonth({ month: '2026-11', categories: cats, transactions: [tx('a', -5000, 'cat-dining'), tx('b', -2000, 'cat-shopping'), tx('p', 70000, 'cat-card-payment')] });
    assert.equal(s.spending, 7000);
    assert.equal(s.income, 0);
  });

  it('opens on the latest month with transactions when this month has none', () => {
    assert.equal(startMonth([{ date: '2026-11-10' }, { date: '2026-10-01' }], '2026-12-14'), '2026-11');
    assert.equal(startMonth([{ date: '2026-12-01' }, { date: '2026-11-10' }], '2026-12-14'), '2026-12');
    assert.equal(startMonth([], '2026-12-14'), '2026-12');
  });

  it('reports spending in other currencies', () => {
    const m = spendingByCurrency([tx('a', -5000, 'cat-dining'), tx('e', -900, 'cat-dining', { accountId: 'eur' })], (id) => (id === 'eur' ? 'EUR' : 'USD'), cats, '2026-11');
    assert.deepEqual([...m], [['USD', 5000], ['EUR', 900]]);
  });

  it('finds a card statement with purchases saved as money in, and switching fixes it', () => {
    const reversed = [tx('a', 5000, 'cat-dining'), tx('b', 2000, 'cat-shopping'), tx('c', 1500, 'cat-groceries'), tx('p', -70000, 'cat-card-payment')];
    const found = reversedCardImports([batch], [card], reversed, cats);
    assert.equal(found.length, 1);
    assert.equal(found[0]!.purchasesAsMoneyIn, 3);
    const fixed = switchedImport(reversed, 'b1', 'now');
    assert.equal(summarizeMonth({ month: '2026-11', categories: cats, transactions: fixed }).spending, 8500);
    assert.equal(reversedCardImports([batch], [card], fixed, cats).length, 0);
    // A normal statement with a refund or two is left alone.
    const normal = [tx('a', -5000, 'cat-dining'), tx('r', 1200, 'cat-shopping'), tx('r2', 300, 'cat-shopping'), tx('p', 70000, 'cat-card-payment')];
    assert.equal(reversedCardImports([batch], [card], normal, cats).length, 0);
  });
});

describe('transactions history and data check', async () => {
  const { filterTransactions, monthsWithTransactions, dataCheck, NO_CATEGORY } = await import('../src/modules/import-budget/transactionFilter.ts');
  const { repeatedImports } = await import('../src/modules/import-budget/budgetChecks.ts');
  const cats = DEFAULT_CATEGORIES.map((c) => ({ ...c, monthlyBudget: 0 }));
  const tx = (id: string, date: string, amount: number, categoryId: string | undefined, description = id, accountId = 'card'): Transaction =>
    ({ id, accountId, date, description, amount, categoryId, source: 'pdf', importBatchId: 'b1', createdAt: 'x', updatedAt: 'x' });
  const txs = [tx('a', '2026-11-03', -5000, 'cat-dining', 'CHIPOTLE 123'), tx('b', '2026-12-01', -2000, 'cat-shopping', 'AMAZON'), tx('c', '2025-12-01', 900, undefined, 'Refund', 'chk')];

  it('filters by text, account, month, year, category and direction, newest first', () => {
    assert.deepEqual(filterTransactions(txs, {}, cats).map((x) => x.id), ['b', 'a', 'c']);
    assert.deepEqual(filterTransactions(txs, { text: 'chipotle' }, cats).map((x) => x.id), ['a']);
    assert.deepEqual(filterTransactions(txs, { accountId: 'chk' }, cats).map((x) => x.id), ['c']);
    assert.deepEqual(filterTransactions(txs, { period: '2026' }, cats).map((x) => x.id), ['b', 'a']);
    assert.deepEqual(filterTransactions(txs, { period: '2026-11' }, cats).map((x) => x.id), ['a']);
    assert.deepEqual(filterTransactions(txs, { categoryId: NO_CATEGORY }, cats).map((x) => x.id), ['c']);
    assert.deepEqual(filterTransactions(txs, { direction: 'in' }, cats).map((x) => x.id), ['c']);
    assert.deepEqual(monthsWithTransactions(txs), ['2026-12', '2026-11', '2025-12']);
  });

  it('data check has counts only: no descriptions, amounts, names or account numbers', () => {
    const accounts = [{ id: 'card', name: 'Dylan Chase card', last4: '9876', type: 'credit_card', currency: 'USD', balance: 123456, balanceAsOf: 'x', createdAt: 'x', updatedAt: 'x' } as Account];
    const text = dataCheck({ accounts, transactions: txs, batches: [], categories: cats, baseCurrency: 'USD', today: '2026-12-14', deletedTransactions: 3 });
    for (const secret of ['CHIPOTLE', 'AMAZON', 'Refund', 'Dylan', '9876', '50.00', '5000', '1234.56', '123456']) assert.ok(!text.includes(secret), secret);
    assert.match(text, /A1: credit_card, USD, 2 transactions/);
    assert.match(text, /Transactions with no account: 1/);
    assert.match(text, /A1 2026-11: out 1 \(variable 1\) · in 0/);
    assert.match(text, /deleted on this device \(ever\): 3/);
  });

  it('finds the same statement imported twice into one account', () => {
    const card = { id: 'card', name: 'Card', type: 'credit_card', currency: 'USD' } as Account;
    const b = (id: string, start: string, end: string, at: string, accountId = 'card') =>
      ({ id, accountId, fileName: '', importedAt: at, periodStart: start, periodEnd: end, transactionCount: 5, docType: 'credit-card' }) as ImportBatch;
    const r = repeatedImports([b('new', '2026-11-15', '2026-12-14', '2026-12-14T12:00'), b('old', '2026-11-15', '2026-12-14', '2026-12-14T09:00'), b('prev', '2026-10-15', '2026-11-14', '2026-12-01')], [card]);
    assert.deepEqual(r.map((x) => [x.older.id, x.newer.id]), [['old', 'new']]);
    // Back-to-back statements and other accounts are not repeats.
    assert.equal(repeatedImports([b('x', '2026-10-15', '2026-11-14', '1'), b('y', '2026-11-15', '2026-12-14', '2')], [card]).length, 0);
    assert.equal(repeatedImports([b('x', '2026-11-15', '2026-12-14', '1'), b('y', '2026-11-15', '2026-12-14', '2', 'other')], [card]).length, 0);
  });
});
