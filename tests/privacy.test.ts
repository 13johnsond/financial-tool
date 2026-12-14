import 'fake-indexeddb/auto';
import { describe, it } from 'node:test';
import assert from 'node:assert/strict';
import { scrubText } from '../src/lib/scrub.ts';
import { buildImport } from '../src/modules/import-budget/importStatement.ts';
import { runPrivacyCleanup, PRIVACY_VERSION } from '../src/modules/import-budget/privacyCleanup.ts';
import { repoFromDb } from '../src/modules/import-budget/repo.ts';
import { DEFAULT_CATEGORIES } from '../src/modules/import-budget/categorize.ts';
import { DB } from '../src/lib/db.ts';
import type { Transaction } from '../src/lib/types.ts';

describe('scrubText: no names, ID numbers or full account numbers are kept', () => {
  const cases: [string, string][] = [
    ['Zelle payment to John Smith 12345678901', 'Zelle payment to ••• ••8901'],
    ['Zelle Payment From MARIA GARCIA Conf# abc123', 'Zelle Payment From ••• Conf# abc123'],
    ['Online Transfer to Savings Account XXXXXX1234', 'Online Transfer to Savings Account ••1234'],
    ['BIZUM DE MARIA LOPEZ GARCIA CONCEPTO cena', 'BIZUM DE ••• CONCEPTO cena'],
    ['TRANSFERENCIA A FAVOR DE Juan Pérez concepto alquiler', 'TRANSFERENCIA A FAVOR DE ••• concepto alquiler'],
    ['TRANSF INMEDIATA DE JUAN', 'TRANSF INMEDIATA DE •••'],
    ['SPEI ENVIADO BANAMEX beneficiario: ROSA MARTINEZ clave rastreo 12345678', 'SPEI ENVIADO BANAMEX beneficiario: ••• clave rastreo ••5678'],
    ['VENMO *JOHN SMITH Visa Direct NY', 'VENMO *••• Visa Direct NY'],
    ['Recibo DNI 12345678Z Iberdrola', 'Recibo DNI ••• Iberdrola'],
    ['NIE X1234567L', 'NIE •••'],
    ['CURP GODE561231HDFRRN09 RFC GODE561231AB1', 'CURP ••• RFC •••'],
    ['SSN 123-45-6789', 'SSN •••'],
    ['email john.smith@gmail.com payment', 'email ••• payment'],
    ['IBAN ES91 2100 0418 4502 0005 1332 transfer', 'IBAN ••1332 transfer'],
    ['Card 4111 1111 1111 1111', 'Card ••1111'],
    ['Call (555) 123-4567', 'Call ••4567'],
  ];
  for (const [input, want] of cases) it(input, () => assert.equal(scrubText(input), want));

  it('ACH details: the person’s name goes, the company stays', () => {
    const s = scrubText('ORIG CO NAME:ACME CORP ORIG ID:1234567890 DESC DATE:121426 CO ENTRY DESCR:PAYROLL SEC:PPD IND NAME:JOHN Q SMITH TRN: 1234567890TC');
    assert.match(s, /ORIG CO NAME:ACME CORP/);
    assert.match(s, /IND NAME:•••/);
    assert.ok(!/JOHN|1234567890/.test(s));
  });

  it('leaves merchants, short numbers and dates alone', () => {
    for (const s of ['STARBUCKS STORE 12345 SEATTLE WA', 'AMZN Mktp US*2K4AB1C23 Amzn.com/bill WA', 'MERCADONA VALENCIA', 'Payment Thank You - Web',
      'UBER *TRIP HELP.UBER.COM CA', '7-ELEVEN 34567 2026-11-03', 'Transfer to Savings', 'OXXO 1234 MONTERREY']) assert.equal(scrubText(s), s);
  });
});

describe('importing never saves personal details', () => {
  it('descriptions are scrubbed before review and save, and still categorize', () => {
    let n = 0;
    const p = buildImport({
      parsed: { transactions: [
        { date: '2026-11-02', description: 'Zelle payment to John Smith', amount: -5000 },
        { date: '2026-11-03', description: 'BIZUM DE MARIA LOPEZ', amount: 2000 },
      ], warnings: [] } as any,
      accountId: 'a1', fileName: 'x.pdf', existing: [], rules: [], categories: DEFAULT_CATEGORIES.map((c) => ({ ...c, monthlyBudget: 0 })), newId: () => `id${n++}`,
    });
    assert.deepEqual(p.rows.map((r) => r.tx.description), ['Zelle payment to •••', 'BIZUM DE •••']);
    assert.deepEqual(p.rows.map((r) => r.tx.categoryId), ['cat-transfer', 'cat-transfer']);
  });
});

describe('one-time cleanup of data saved by older versions', () => {
  it('scrubs imported descriptions, rules and file names; keeps manual entries and stored files (the user deletes those)', async () => {
    const db = await DB.open(indexedDB, `t-${Math.random()}`);
    const repo = repoFromDb(db);
    const tx = (id: string, description: string, source: 'pdf' | 'manual'): Transaction =>
      ({ id, accountId: 'a1', date: '2026-11-01', description, amount: -100, source, createdAt: 'then', updatedAt: 'then' });
    await repo.putTransactions([tx('t1', 'Zelle payment to John Smith 12345678901', 'pdf'), tx('t2', 'MERCADONA', 'pdf'), tx('t3', 'Dinner with John Smith', 'manual')]);
    await repo.putRule({ id: 'r1', match: 'zelle payment to john smith', categoryId: 'cat-gifts' });
    await repo.putBatch({ id: 'b1', accountId: 'a1', fileName: 'John Smith statement 4111111111111111.pdf', importedAt: 'then', transactionCount: 2 });
    await db.put('statementFiles', { id: 'b1', accountId: 'a1', fileName: 'x.pdf', mimeType: 'application/pdf', size: 1, data: new Uint8Array([1]).buffer, addedAt: 'then' });
    await db.setSetting('importBudget.keepFiles', true);

    const r = await runPrivacyCleanup(repo, 'now');
    assert.deepEqual(r, { transactions: 1, rules: 1, batches: 1 });
    const byId = new Map((await repo.transactions()).map((x) => [x.id, x]));
    assert.equal(byId.get('t1')!.description, 'Zelle payment to ••• ••8901');
    assert.equal(byId.get('t2')!.updatedAt, 'then');
    assert.equal(byId.get('t3')!.description, 'Dinner with John Smith');
    assert.equal((await repo.rules())[0]!.match, 'zelle payment to •••');
    assert.equal((await repo.batches())[0]!.fileName, '');
    assert.equal((await repo.statementFileIds()).size, 1);
    assert.equal(await db.getSetting('importBudget.keepFiles', null), null);
    assert.equal(await repo.privacyVersion(), PRIVACY_VERSION);
    // Runs once.
    assert.deepEqual(await runPrivacyCleanup(repo, 'later'), { transactions: 0, rules: 0, batches: 0 });
    db.close();
  });
});
