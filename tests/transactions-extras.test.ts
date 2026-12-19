import { test } from 'node:test';
import assert from 'node:assert/strict';
import type { Category, Transaction } from '../src/lib/types.ts';
import { allTags, amountInCategory, checkSplits, evenParts, expandSplits, isSplit, normalizeTag, parseTags, withNotesAndTags, withSplits } from '../src/lib/txExtras.ts';
import { summarizeMonth, suggestBudgets } from '../src/modules/import-budget/budgetSummary.ts';
import { weekSpending } from '../src/lib/homeLayout.ts';
import { extraFilterCount, filteredTotals, filterTransactions, NO_TAG } from '../src/modules/import-budget/transactionFilter.ts';
import { csvAmount, detectDelimiter, exportCsv, matchHeadings, parseCsvRows, parseCsvStatement, toCsv } from '../src/modules/import-budget/csv.ts';
import { buildImport } from '../src/modules/import-budget/importStatement.ts';
import { planMerge } from '../src/lib/sync.ts';

const cats: Category[] = [
  { id: 'groc', name: 'Groceries', kind: 'variable', monthlyBudget: 40000 },
  { id: 'shop', name: 'Shopping', kind: 'variable', monthlyBudget: 10000 },
  { id: 'rent', name: 'Rent', kind: 'fixed', monthlyBudget: 100000 },
  { id: 'xfer', name: 'Transfers', kind: 'transfer', monthlyBudget: 0 },
  { id: 'pay', name: 'Income', kind: 'income', monthlyBudget: 0 },
];
let n = 0;
const tx = (date: string, amount: number, categoryId: string, more: Partial<Transaction> = {}): Transaction =>
  ({ id: `t${n++}`, accountId: 'a', date, description: 'COSTCO WHSE #123', amount, categoryId, source: 'pdf', createdAt: '', updatedAt: '', ...more });

// ---------------------------------------------------------------- splits

test('a split must have parts that add up exactly, with the same sign', () => {
  assert.equal(checkSplits(-10000, [{ categoryId: 'groc', amount: -6000 }, { categoryId: 'shop', amount: -4000 }]).ok, true);
  assert.deepEqual(checkSplits(-10000, [{ categoryId: 'groc', amount: -6000 }, { categoryId: 'shop', amount: -3000 }]), { ok: false, remaining: -1000, problem: 'does-not-add-up' });
  assert.equal(checkSplits(-10000, [{ categoryId: 'groc', amount: -11000 }, { categoryId: 'shop', amount: 1000 }]).problem, 'wrong-sign');
  assert.equal(checkSplits(-10000, [{ categoryId: 'groc', amount: -10000 }, { categoryId: 'shop', amount: 0 }]).problem, 'empty-part');
  assert.equal(checkSplits(-10000, [{ categoryId: '', amount: -10000 }]).problem, 'no-category');
});

test('withSplits stores the parts and gives the transaction its biggest part as category; one part removes the split', () => {
  const t0 = tx('2026-12-03', -12000, 'groc');
  const s = withSplits(t0, [{ categoryId: 'groc', amount: -4000 }, { categoryId: 'shop', amount: -8000, note: ' towels ' }], 'now');
  assert.equal(s.categoryId, 'shop');
  assert.deepEqual(s.splits, [{ categoryId: 'groc', amount: -4000 }, { categoryId: 'shop', amount: -8000, note: 'towels' }]);
  assert.ok(isSplit(s));
  const back = withSplits(s, [{ categoryId: 'groc', amount: -12000 }], 'later');
  assert.equal(back.splits, undefined);
  assert.equal(back.categoryId, 'groc');
  assert.throws(() => withSplits(t0, [{ categoryId: 'groc', amount: -1 }, { categoryId: 'shop', amount: -1 }], 'now'));
});

test('evenParts shares the odd cents', () => {
  assert.deepEqual(evenParts(-1000, 3), [-334, -333, -333]);
  assert.deepEqual(evenParts(1001, 2), [501, 500]);
  assert.equal(evenParts(-1000, 3).reduce((a, b) => a + b, 0), -1000);
});

test('budgets count each part of a split in its own category', () => {
  const costco = withSplits(tx('2026-12-03', -15000, 'groc'), [{ categoryId: 'groc', amount: -9000 }, { categoryId: 'shop', amount: -6000 }], 'now');
  // Part of a payment that was really a transfer to savings: only the spending part counts.
  const mixed = withSplits(tx('2026-12-04', -50000, 'xfer'), [{ categoryId: 'xfer', amount: -45000 }, { categoryId: 'shop', amount: -5000 }], 'now');
  const s = summarizeMonth({ month: '2026-12', transactions: [costco, mixed], categories: cats });
  const line = (id: string) => s.lines.find((l) => l.categoryId === id)!;
  assert.equal(line('groc').spent, 9000);
  assert.equal(line('shop').spent, 11000);
  assert.equal(line('shop').status, 'over');
  assert.equal(line('shop').transactionCount, 2);
  assert.equal(s.spending, 20000);
  assert.equal(suggestBudgets([costco], cats, ['2026-12']).get('shop'), 6000);
  // Home's "this week" sees the parts too (the transfer part is not spending).
  assert.equal(weekSpending([mixed], cats, '2026-12-05', 1).thisWeek, 5000);
});

test('expandSplits keeps whole transactions and marks parts', () => {
  const costco = withSplits(tx('2026-12-03', -15000, 'groc', { notes: 'big shop' }), [{ categoryId: 'groc', amount: -9000 }, { categoryId: 'shop', amount: -6000, note: 'kettle' }], 'now');
  const plain = tx('2026-12-05', -500, 'groc');
  const out = expandSplits([costco, plain]);
  assert.equal(out.length, 3);
  assert.deepEqual(out[0]!.part, { index: 0, count: 2, total: -15000 });
  assert.equal(out[0]!.notes, 'big shop');
  assert.equal(out[1]!.notes, 'kettle');
  assert.equal(out[1]!.id, costco.id);
  assert.equal(out[2], plain);
  // A broken split (does not add up) counts as a whole transaction.
  const broken = { ...plain, splits: [{ categoryId: 'shop', amount: -100 }, { categoryId: 'groc', amount: -100 }] };
  assert.equal(expandSplits([broken]).length, 1);
  assert.equal(amountInCategory(costco, 'shop'), -6000);
  assert.equal(amountInCategory(plain, 'shop'), 0);
});

// ---------------------------------------------------------------- tags and notes

test('tags are tidied, deduplicated and counted', () => {
  assert.equal(normalizeTag('  #Work   Trip '), 'work trip');
  assert.deepEqual(parseTags('Vacation, #work trip,vacation,, #Mexico'), ['vacation', 'work trip', 'mexico']);
  const a = withNotesAndTags(tx('2026-12-01', -100, 'groc'), '  receipt in drawer ', ['vacation'], 'now');
  assert.equal(a.notes, 'receipt in drawer');
  const b = withNotesAndTags(a, '   ', [], 'now');
  assert.equal(b.notes, undefined);
  assert.equal(b.tags, undefined);
  assert.deepEqual(allTags([a, { tags: ['vacation', 'gift'] }, {}]), [{ tag: 'vacation', count: 2 }, { tag: 'gift', count: 1 }]);
});

// ---------------------------------------------------------------- search and filters

test('search finds notes, tags, category names and exact amounts; filters combine', () => {
  const list = [
    tx('2026-11-02', -4520, 'groc', { description: 'MERCADONA', tags: ['home'] }),
    tx('2026-11-10', -120000, 'rent', { description: 'Landlord', notes: 'November rent' }),
    withSplits(tx('2026-12-03', -15000, 'groc', { description: 'COSTCO', tags: ['vacation', 'home'] }), [{ categoryId: 'groc', amount: -9000 }, { categoryId: 'shop', amount: -6000, note: 'beach towels' }], 'now'),
    tx('2026-12-20', 300000, 'pay', { description: 'Payroll' }),
  ];
  const ids = (f: Parameters<typeof filterTransactions>[1]) => filterTransactions(list, f, cats).map((x) => x.description);
  assert.deepEqual(ids({ text: 'november' }), ['Landlord']);
  assert.deepEqual(ids({ text: 'towels' }), ['COSTCO']);
  assert.deepEqual(ids({ text: '#vac' }), ['COSTCO']);
  assert.deepEqual(ids({ text: 'groceries' }), ['COSTCO', 'MERCADONA']);
  assert.deepEqual(ids({ text: '45.20' }), ['MERCADONA']);
  assert.deepEqual(ids({ text: '45,20' }), ['MERCADONA']);
  assert.deepEqual(ids({ text: '60' }), ['COSTCO']); // a split part's amount
  assert.deepEqual(ids({ categoryId: 'shop' }), ['COSTCO']);
  assert.deepEqual(ids({ tag: 'home' }), ['COSTCO', 'MERCADONA']);
  assert.deepEqual(ids({ tag: NO_TAG }), ['Payroll', 'Landlord']);
  assert.deepEqual(ids({ minAmount: 10000, maxAmount: 200000 }), ['COSTCO', 'Landlord']);
  assert.deepEqual(ids({ from: '2026-11-05', to: '2026-12-10' }), ['COSTCO', 'Landlord']);
  assert.deepEqual(ids({ withNotes: true }), ['COSTCO', 'Landlord']);
  assert.deepEqual(ids({ splitOnly: true }), ['COSTCO']);
  assert.deepEqual(ids({ sort: 'largest' }), ['Payroll', 'Landlord', 'COSTCO', 'MERCADONA']);
  assert.deepEqual(ids({ sort: 'oldest', direction: 'out' }), ['MERCADONA', 'Landlord', 'COSTCO']);
  assert.equal(extraFilterCount({ tag: 'home', minAmount: 0, sort: 'newest' }), 2);
  // With a category filter, totals count only the matching part of a split.
  const shop = filterTransactions(list, { categoryId: 'shop' }, cats);
  assert.deepEqual(filteredTotals(shop, { categoryId: 'shop' }, () => 'USD').get('USD'), { out: 6000, in: 0 });
});

// ---------------------------------------------------------------- CSV reading

test('CSV rows: quotes, separators inside quotes, line breaks, BOM', () => {
  assert.deepEqual(parseCsvRows('\uFEFFa,"b, c","say ""hi"""\r\n1,"two\nlines",3\n\n'), [['a', 'b, c', 'say "hi"'], ['1', 'two\nlines', '3']]);
  assert.equal(detectDelimiter('Fecha;Concepto;Importe\n01/12/2026;Café, bar;-3,50\n'), ';');
  assert.equal(detectDelimiter('a\tb\tc\n1\t2\t3'), '\t');
  assert.equal(detectDelimiter('Date,Description,Amount\n12/01/2026,"Coffee; tea",-3.50'), ',');
});

test('CSV amounts in every style', () => {
  assert.equal(csvAmount('1,234.56', '.'), 123456);
  assert.equal(csvAmount('-1.234,56 €', ','), -123456);
  assert.equal(csvAmount('(45.00)', '.'), -4500);
  assert.equal(csvAmount('$-12.5', '.'), -1250);
  assert.equal(csvAmount('20.00 CR', '.'), 2000);
  assert.equal(csvAmount('20.00 DR', '.'), -2000);
  assert.equal(csvAmount('15.00-', '.'), -1500);
  assert.equal(csvAmount('MX$1,000', '.'), 100000);
  assert.equal(csvAmount('', '.'), null);
  assert.equal(csvAmount('abc', '.'), null);
  assert.equal(csvAmount('0.29', '.'), 29);
});

test('headings in English and Spanish', () => {
  assert.deepEqual(matchHeadings(['Details', 'Posting Date', 'Description', 'Amount', 'Type', 'Balance', 'Check or Slip #']),
    { date: 1, amount: 3, balance: 5, type: 4, description: 2 });
  assert.deepEqual(matchHeadings(['Fecha Operación', 'Fecha Valor', 'Concepto', 'Importe (€)', 'Saldo']),
    { date: 0, amount: 3, balance: 4, description: 2 });
  const amex = matchHeadings(['Date', 'Description', 'Card Member', 'Account #', 'Amount']);
  assert.equal(amex.description, 1);
});

test('US checking CSV (newest first, with balances) reconciles', () => {
  const csv = [
    'Details,Posting Date,Description,Amount,Type,Balance,Check or Slip #',
    'DEBIT,12/05/2026,"STARBUCKS STORE 123",-5.75,DEBIT_CARD,1194.25,,',
    'CREDIT,12/03/2026,"PAYROLL ACME INC",1000.00,ACH_CREDIT,1200.00,,',
    'DEBIT,12/01/2026,"RENT PAYMENT",-800.00,ACH_DEBIT,200.00,,',
  ].join('\n');
  const { parsed } = parseCsvStatement(csv);
  assert.equal(parsed.kind, 'bank');
  assert.equal(parsed.region, 'us');
  assert.deepEqual(parsed.transactions.map((x) => [x.date, x.amount, x.description]), [
    ['2026-12-05', -575, 'STARBUCKS STORE 123'], ['2026-12-03', 100000, 'PAYROLL ACME INC'], ['2026-12-01', -80000, 'RENT PAYMENT']]);
  assert.equal(parsed.periodStart, '2026-12-01');
  assert.equal(parsed.periodEnd, '2026-12-05');
  assert.equal(parsed.reconciliation?.ok, true);
  assert.equal(parsed.reconciliation?.opening, 100000);
  assert.equal(parsed.reconciliation?.closing, 119425);
});

test('card CSVs: signed (Chase), purchases positive (Amex), and debit/credit columns (Capital One)', () => {
  const chase = parseCsvStatement('Transaction Date,Post Date,Description,Category,Type,Amount,Memo\n12/02/2026,12/03/2026,AMAZON MKTPL,Shopping,Sale,-25.10,\n12/10/2026,12/10/2026,Payment Thank You-Mobile,,Payment,500.00,\n').parsed;
  assert.equal(chase.kind, 'credit-card');
  assert.deepEqual(chase.transactions.map((x) => x.amount), [-2510, 50000]);
  const amex = parseCsvStatement('Date,Description,Card Member,Account #,Amount\n12/02/2026,UBER TRIP,J DOE,-12345,18.40\n12/04/2026,WHOLE FOODS,J DOE,-12345,62.00\n12/09/2026,AUTOPAY PAYMENT - THANK YOU,J DOE,-12345,-300.00\n').parsed;
  assert.equal(amex.kind, 'credit-card');
  assert.deepEqual(amex.transactions.map((x) => x.amount), [-1840, -6200, 30000]);
  assert.ok(!amex.transactions.some((x) => /J DOE/.test(x.description)));
  const capone = parseCsvStatement('Transaction Date,Posted Date,Card No.,Description,Category,Debit,Credit\n2026-12-01,2026-12-02,1234,SHELL OIL,Gas/Automotive,40.12,\n2026-12-08,2026-12-08,1234,CAPITAL ONE AUTOPAY PYMT,Payment/Credit,,250.00\n').parsed;
  assert.equal(capone.kind, 'credit-card');
  assert.deepEqual(capone.transactions.map((x) => [x.date, x.amount]), [['2026-12-01', -4012], ['2026-12-08', 25000]]);
});

test('Spanish bank CSV: preamble rows, semicolons, day-first dates, decimal commas, euros', () => {
  const csv = [
    'Cuenta;ES12 3456 7890 1234 5678 9012',
    'Titular;***',
    '',
    'Fecha Operación;Fecha Valor;Concepto;Importe (€);Saldo',
    '02/12/2026;02/12/2026;Compra Mercadona Valencia;-45,20;1.954,80',
    '05/12/2026;05/12/2026;Bizum recibido;20,00;1.974,80',
    '10/12/2026;10/12/2026;Recibo alquiler;-1.100,00;874,80',
    'Total;;;-1.125,20;',
  ].join('\r\n');
  const r = parseCsvStatement(csv);
  assert.equal(r.parsed.region, 'es');
  assert.equal(r.parsed.currency, 'EUR');
  assert.deepEqual(r.parsed.transactions.map((x) => [x.date, x.amount]), [['2026-12-02', -4520], ['2026-12-05', 2000], ['2026-12-10', -110000]]);
  assert.equal(r.parsed.reconciliation?.ok, true);
  assert.equal(r.lines.length, 2); // the rows above the headings, for finding the account
  assert.ok(r.parsed.warnings.some((w) => /1 row was skipped/.test(w)));
});

test('Mexican bank CSV with Cargos and Abonos columns', () => {
  const csv = 'Fecha,Descripción,Cargos,Abonos,Saldo\n03/12/2026,OXXO REFORMA,"1,250.00",,"8,750.00"\n15/12/2026,DEPOSITO NOMINA,,"12,000.00","20,750.00"\n';
  const { parsed } = parseCsvStatement(csv);
  assert.equal(parsed.region, 'mx');
  assert.equal(parsed.format.dateOrder, 'dmy');
  assert.deepEqual(parsed.transactions.map((x) => [x.date, x.amount]), [['2026-12-03', -125000], ['2026-12-15', 1200000]]);
});

test('a CSV with no headings is read by its contents; ambiguous dates follow the format picked', () => {
  const csv = '"12/01/2026","-45.20","*","","CHECKCARD STARBUCKS"\n"12/02/2026","1500.00","*","","DIRECT DEP ACME"\n';
  const us = parseCsvStatement(csv).parsed;
  assert.deepEqual(us.transactions.map((x) => [x.date, x.amount, x.description]), [['2026-12-01', -4520, 'CHECKCARD STARBUCKS'], ['2026-12-02', 150000, 'DIRECT DEP ACME']]);
  const mx = parseCsvStatement(csv, { region: 'mx' }).parsed;
  assert.equal(mx.transactions[0]!.date, '2026-01-12');
});

test('export then import: same amounts, categories, notes and tags', () => {
  const text = exportCsv([
    { date: '2026-12-03', account: 'Visa ••1234', description: 'COSTCO', amount: -9000, currency: 'USD', category: 'Groceries', tags: ['home'], notes: 'big shop', part: '1/2' },
    { date: '2026-12-03', account: 'Visa ••1234', description: 'COSTCO', amount: -6000, currency: 'USD', category: 'Shopping', tags: ['home'], notes: '', part: '2/2' },
    { date: '2026-12-04', account: 'Visa ••1234', description: '=HYPERLINK("x")', amount: 123456, currency: 'USD', category: '', tags: [], notes: 'a, "quoted" note' },
  ], '.');
  assert.ok(text.startsWith('\uFEFFDate,Account,Description,Amount'));
  assert.ok(text.includes(`'=HYPERLINK`)); // formulas defused
  const { parsed } = parseCsvStatement(text);
  assert.deepEqual(parsed.transactions.map((x) => x.amount), [-9000, -6000, 123456]);
  assert.equal(parsed.currency, 'USD');
  assert.deepEqual(parsed.transactions[0]!.extra, { category: 'Groceries', notes: 'big shop', tags: ['home'] });
  assert.equal(parsed.transactions[2]!.extra?.notes, 'a, "quoted" note');
  const preview = buildImport({ parsed, accountId: 'a', fileName: 'x.csv', existing: [], rules: [], categories: cats, newId: () => `id${n++}` });
  assert.equal(preview.rows[1]!.tx.categoryId, 'shop');
  assert.equal(preview.rows[1]!.guess.basis, 'file');
  assert.deepEqual(preview.rows[0]!.tx.tags, ['home']);
  assert.equal(preview.rows[0]!.tx.notes, 'big shop');
  // Decimal commas: semicolons, and it reads back the same.
  const es = exportCsv([{ date: '2026-12-03', account: 'BBVA', description: 'Café', amount: -350, currency: 'EUR', category: 'Food & Drink', tags: [], notes: '' }], ',');
  assert.ok(es.includes('2026-12-03;BBVA;Café;-3,50;EUR'));
  assert.equal(parseCsvStatement(es).parsed.transactions[0]!.amount, -350);
  assert.equal(toCsv([['a;b', 'c']], ';'), '"a;b";c\r\n');
});

test('sync carries split parts and maps their categories', () => {
  const local = { data: { categories: [{ id: 'mine', name: 'Pets', kind: 'variable', monthlyBudget: 0 }], accounts: [{ id: 'a', name: 'Visa', type: 'credit_card', currency: 'USD', balance: 0, balanceAsOf: '2026-12-01', createdAt: '', updatedAt: '' }] }, meta: [] };
  const split = withSplits(tx('2026-12-03', -1000, 'groc'), [{ categoryId: 'theirs', amount: -400 }, { categoryId: 'groc', amount: -600 }], '2026-12-04T00:00:00Z');
  const remote = { data: {
    categories: [{ id: 'theirs', name: 'Pets', kind: 'variable', monthlyBudget: 0 }],
    accounts: [{ id: 'a', name: 'Visa', type: 'credit_card', currency: 'USD', balance: 0, balanceAsOf: '2026-12-01', createdAt: '', updatedAt: '' }],
    transactions: [split] }, meta: [] };
  const plan = planMerge(local as never, remote as never);
  const put = plan.puts.find((p) => p.store === 'transactions')!.value as Transaction;
  assert.deepEqual(put.splits!.map((s) => s.categoryId), ['mine', 'groc']);
});

test('the weekday heatmap counts only the spending parts of a split', async () => {
  const { spendingByDate } = await import('../src/modules/trends/trendMath.ts');
  const mixed = withSplits(tx('2026-12-04', -50000, 'xfer'), [{ categoryId: 'xfer', amount: -45000 }, { categoryId: 'shop', amount: -5000 }], 'now');
  const rentSplit = withSplits(tx('2026-12-05', -20000, 'rent'), [{ categoryId: 'rent', amount: -15000 }, { categoryId: 'groc', amount: -5000 }], 'now');
  const all = spendingByDate([mixed, rentSplit], cats, '2026-12-01', '2026-12-31');
  assert.equal(all.get('2026-12-04'), 5000);
  assert.equal(all.get('2026-12-05'), 20000);
  assert.equal(spendingByDate([rentSplit], cats, '2026-12-01', '2026-12-31', true).get('2026-12-05'), 5000);
});
