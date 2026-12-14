import 'fake-indexeddb/auto';
import { describe, it } from 'node:test';
import assert from 'node:assert/strict';
import { readFileSync } from 'node:fs';
import * as pdfjs from 'pdfjs-dist/legacy/build/pdf.mjs';
import { extractLines, type TextLine } from '../src/modules/import-budget/extractText.ts';
import { parseStatement } from '../src/modules/import-budget/parseStatement.ts';
import { detectAccount, detectInstitution, detectLast4, fillBlanks, matchAccount, newAccountFromStatement, suggestAccountName } from '../src/modules/import-budget/detectAccount.ts';
import { buildImport } from '../src/modules/import-budget/importStatement.ts';
import { decideBalanceUpdate } from '../src/modules/import-budget/accountBalance.ts';
import { saveImport, undoImport, undoRemovesAccount } from '../src/modules/import-budget/saveImport.ts';
import { repoFromDb } from '../src/modules/import-budget/repo.ts';
import { groupStatements } from '../src/modules/import-budget/statementHistory.ts';
import { DEFAULT_CATEGORIES } from '../src/modules/import-budget/categorize.ts';
import { DB } from '../src/lib/db.ts';
import type { Account, Category, ImportBatch } from '../src/lib/types.ts';

const load = async (f: string) => extractLines(pdfjs as any, new Uint8Array(readFileSync(`tests/fixtures/statements/${f}`)));
const lines = (...t: string[]): TextLine[] => t.map((text, i) => ({ page: 1, y: 700 - i * 12, cells: [], text }));
const acct = (p: Partial<Account>): Account => ({ id: Math.random().toString(36).slice(2), name: 'x', type: 'checking', currency: 'USD', balance: 0, balanceAsOf: '2026-01-01', createdAt: '', updatedAt: '', ...p });
let n = 0;
const newId = () => `id${++n}`;
const cats: Category[] = DEFAULT_CATEGORIES.map((c) => ({ ...c, monthlyBudget: 0 }));

describe('detectAccount on the US / Spain / Mexico fixtures', () => {
  it('reads bank, type, currency and card details', async () => {
    const want: Record<string, Partial<ReturnType<typeof detectAccount>>> = {
      'card.pdf': { type: 'credit_card', institution: 'Sample Bank', currency: 'USD', creditLimit: 500000, minPayment: 3500, dueDate: '2027-01-10' },
      'checking.pdf': { type: 'checking', institution: 'Sample Credit Union', currency: 'USD' },
      'es_cuenta.pdf': { type: 'checking', institution: 'Banco Ejemplo', currency: 'EUR', last4: '0000' },
      'es_tarjeta.pdf': { type: 'credit_card', currency: 'EUR', creditLimit: 300000, minPayment: 3000 },
      'mx_cheques.pdf': { type: 'checking', institution: 'Banco Demo', currency: 'MXN', last4: '0000' },
      'mx_tarjeta.pdf': { type: 'credit_card', currency: 'MXN', creditLimit: 5000000, minPayment: 150000, dueDate: '2027-01-03' },
    };
    for (const [f, w] of Object.entries(want)) {
      const l = await load(f);
      const d = detectAccount(l, parseStatement(l));
      for (const [k, v] of Object.entries(w)) assert.deepEqual((d as Record<string, unknown>)[k], v, `${f} ${k}`);
    }
  });
});

describe('detectLast4', () => {
  const cases: [string[], string | undefined][] = [
    [['Account Number: XXXX XXXX XXXX 1234'], '1234'],
    [['Visa Signature card ending in 5678'], '5678'],
    [['Account number ****9012  Statement period'], '9012'],
    [['Account Number 000123456789'], '6789'],
    [['Tarjeta terminada en 4321'], '4321'],
    [['Terminación: **** 2468'], '2468'],
    [['IBAN ES91 2100 0418 4502 0005 1332'], '1332'],
    [['CLABE 012180001234567891'], '7891'],
    [['Número de cuenta: 0123456789'], '6789'],
    [['Routing number 021000021', 'Customer service 1-800-555-0100'], undefined],
    [['Statement period 11/01/2026 to 11/30/2026'], undefined],
  ];
  for (const [l, want] of cases) it(`${l[0]} -> ${want}`, () => assert.equal(detectLast4(lines(...l)), want));
  it('never returns more than 4 digits', () => {
    assert.equal(detectLast4(lines('Account Number 000123456789'))!.length, 4);
  });
});

describe('detectInstitution', () => {
  it('knows major US, Spanish and Mexican banks', () => {
    assert.equal(detectInstitution(lines('JPMorgan Chase Bank, N.A.', 'Statement')), 'Chase');
    assert.equal(detectInstitution(lines('BBVA México, S.A.', 'Estado de cuenta')), 'BBVA');
    assert.equal(detectInstitution(lines('CaixaBank, S.A.', 'Extracto')), 'CaixaBank');
    assert.equal(detectInstitution(lines('Citibanamex', 'Estado de cuenta')), 'Banamex');
  });
  it('ignores common words far from the top (e.g. "discover" in an ad)', () => {
    const l = lines('FIRST TOWN BANK', ...Array.from({ length: 12 }, (_, i) => `line ${i}`), 'Discover our new savings rates');
    assert.equal(detectInstitution(l), 'First Town Bank');
  });
});

describe('suggestAccountName', () => {
  it('uses the bank, or the type and last 4 digits', () => {
    assert.equal(suggestAccountName({ type: 'credit_card', institution: 'Chase' }), 'Chase credit card');
    assert.equal(suggestAccountName({ type: 'checking', last4: '1234' }), 'Checking ••1234');
  });
});

describe('matchAccount', () => {
  const chaseCard = acct({ type: 'credit_card', institution: 'Chase', last4: '1111', name: 'Chase Sapphire' });
  const chaseCard2 = acct({ type: 'credit_card', institution: 'Chase', last4: '2222', name: 'Chase Freedom' });
  const bofa = acct({ type: 'checking', institution: 'Bank of America', name: 'BofA' });
  const euro = acct({ type: 'checking', institution: 'Santander', currency: 'EUR', name: 'Santander' });

  it('matches by last 4 digits', () => {
    const m = matchAccount({ type: 'credit_card', institution: 'Chase', last4: '2222', currency: 'USD' }, [chaseCard, chaseCard2, bofa]);
    assert.equal(m.account?.id, chaseCard2.id);
    assert.equal(m.confidence, 'exact');
  });
  it('a new card at the same bank is a new account', () => {
    assert.equal(matchAccount({ type: 'credit_card', institution: 'Chase', last4: '3333', currency: 'USD' }, [chaseCard, chaseCard2]).confidence, 'none');
  });
  it('matches by bank when the number is unknown', () => {
    const m = matchAccount({ type: 'checking', institution: 'Bank of America', currency: 'USD' }, [chaseCard, bofa]);
    assert.equal(m.account?.id, bofa.id);
    assert.equal(m.confidence, 'likely');
  });
  it('matches by the bank in the account name when no institution was typed', () => {
    const named = acct({ type: 'checking', name: 'My Wells Fargo checking' });
    assert.equal(matchAccount({ type: 'checking', institution: 'Wells Fargo', currency: 'USD' }, [named, bofa]).account?.id, named.id);
  });
  it('never matches across currencies or account kinds', () => {
    assert.equal(matchAccount({ type: 'checking', institution: 'Santander', currency: 'MXN' }, [euro]).confidence, 'none');
    assert.equal(matchAccount({ type: 'credit_card', institution: 'Bank of America', currency: 'USD' }, [bofa]).confidence, 'none');
  });
  it('different bank = new account', () => {
    assert.equal(matchAccount({ type: 'checking', institution: 'Chase', currency: 'USD' }, [bofa]).confidence, 'none');
  });
  it('uses the only bare hand-typed account of that type', () => {
    const bare = acct({ type: 'checking', name: 'Checking' });
    assert.equal(matchAccount({ type: 'checking', institution: 'Ally', last4: '9999', currency: 'USD' }, [bare]).account?.id, bare.id);
  });
  it('ignores archived accounts', () => {
    assert.equal(matchAccount({ type: 'credit_card', last4: '1111', currency: 'USD' }, [{ ...chaseCard, archived: true }]).confidence, 'none');
  });
});

describe('fillBlanks', () => {
  it('only fills what is missing', () => {
    const a = acct({ type: 'credit_card', institution: 'My bank', apr: 20 });
    assert.deepEqual(fillBlanks(a, { type: 'credit_card', institution: 'Chase', last4: '1234', apr: 24.99, creditLimit: 500000, dueDate: '2027-01-10' }),
      { last4: '1234', creditLimit: 500000, dueDay: 10 });
    assert.equal(fillBlanks(acct({ last4: '1234', institution: 'X' }), { type: 'checking', last4: '1234', institution: 'X' }), null);
  });
});

async function freshRepo() {
  const db = await DB.open(indexedDB, `t-${Math.random()}`);
  return { db, repo: repoFromDb(db) };
}

describe('saving an import into a new account', () => {
  it('creates the account with the statement balance, keeps the file, and undo removes it all', async () => {
    const { db, repo } = await freshRepo();
    const l = await load('card.pdf');
    const parsed = parseStatement(l);
    const d = detectAccount(l, parsed);
    assert.equal(matchAccount(d, await repo.accounts()).confidence, 'none');
    const account = newAccountFromStatement(d, { id: 'new1', name: suggestAccountName(d), baseCurrency: 'EUR', now: 'now', today: '2026-12-15' });
    assert.equal(account.currency, 'USD'); // from the statement, not the base currency
    assert.equal(account.dueDay, 10);
    const p = buildImport({ parsed, accountId: account.id, fileName: 'card.pdf', existing: [], rules: [], categories: cats, newId });
    const decision = decideBalanceUpdate({ account, closing: p.reconciliation?.closing, periodEnd: p.batch.periodEnd, statementCurrency: p.statementCurrency, totalsMatch: true });
    assert.equal(decision.kind, 'update');
    const data = new Uint8Array(readFileSync('tests/fixtures/statements/card.pdf')).buffer;
    await saveImport(repo, { batch: p.batch, transactions: p.rows.map((r) => r.tx), account, isNew: true, detected: d, decision, applyBalance: true,
      file: { name: 'card.pdf', type: 'application/pdf', data }, today: '2026-12-15', now: 'now' });

    const [saved] = await repo.accounts();
    assert.equal(saved!.name, 'Sample Bank credit card');
    assert.equal(saved!.balance, 122947);
    assert.equal(saved!.balanceAsOf, '2026-12-14');
    assert.equal(saved!.creditLimit, 500000);
    assert.equal((await repo.transactions()).length, 10);
    const file = await repo.statementFile(p.batch.id);
    assert.equal(file?.size, data.byteLength);
    assert.deepEqual([...(await repo.statementFileIds())], [p.batch.id]);

    // Backup keeps the file (as text) and restores it byte for byte.
    const backup = JSON.parse(JSON.stringify(await db.exportAll()));
    assert.equal(typeof backup.data.statementFiles[0].data, 'string');
    await db.eraseAll();
    assert.equal((await repo.statementFileIds()).size, 0);
    await db.importAll(backup);
    const back = await repo.statementFile(p.batch.id);
    assert.deepEqual(new Uint8Array(back!.data), new Uint8Array(data));

    const batch = (await repo.batches())[0]!;
    assert.equal(batch.createdAccount, true);
    assert.equal(await undoRemovesAccount(repo, batch), true);
    const r = await undoImport(repo, batch, 'later');
    assert.deepEqual(r, { removed: 10, accountRemoved: true });
    assert.equal((await repo.accounts()).length, 0);
    assert.equal((await repo.transactions()).length, 0);
    assert.equal((await repo.statementFileIds()).size, 0);
    db.close();
  });

  it('a second statement for the same account goes into it, and undoing the first keeps the account', async () => {
    const { db, repo } = await freshRepo();
    const l = await load('es_cuenta.pdf');
    const parsed = parseStatement(l);
    const d = detectAccount(l, parsed);
    const account = newAccountFromStatement(d, { id: 'es1', name: suggestAccountName(d), baseCurrency: 'USD', now: 'now', today: '2026-12-15' });
    const p1 = buildImport({ parsed, accountId: account.id, fileName: 'nov.pdf', existing: [], rules: [], categories: cats, newId });
    await saveImport(repo, { batch: p1.batch, transactions: p1.rows.map((r) => r.tx), account, isNew: true, detected: d, decision: { kind: 'no-balance' }, applyBalance: false, today: '2026-12-15', now: 'now' });
    assert.equal((await repo.accounts())[0]!.balance, 0);
    assert.equal((await repo.accounts())[0]!.balanceAsOf, '2026-12-15');

    const m = matchAccount(d, await repo.accounts());
    assert.equal(m.account?.id, 'es1');
    assert.equal(m.confidence, 'exact');
    // Same statement again: everything is a duplicate.
    const p2 = buildImport({ parsed, accountId: 'es1', fileName: 'nov again.pdf', existing: await repo.transactions(), rules: [], categories: cats, newId });
    assert.ok(p2.rows.every((r) => r.duplicate));
    await saveImport(repo, { batch: p2.batch, transactions: [], account: m.account!, isNew: false, detected: d, decision: { kind: 'no-balance' }, applyBalance: false, today: '2026-12-15', now: 'now' });

    const first = (await repo.batches()).find((b) => b.id === p1.batch.id)!;
    assert.equal(await undoRemovesAccount(repo, first), false);
    await undoImport(repo, first, 'later');
    assert.equal((await repo.accounts()).length, 1);
    db.close();
  });

  it('fills missing details on an existing account and updates its balance (undo puts it back)', async () => {
    const { db, repo } = await freshRepo();
    const mine = acct({ id: 'mine', type: 'credit_card', name: 'My Visa', balance: 90000, balanceAsOf: '2026-11-01' });
    await repo.putAccount(mine);
    const l = await load('card.pdf');
    const parsed = parseStatement(l);
    const d = detectAccount(l, parsed);
    const m = matchAccount(d, await repo.accounts());
    assert.equal(m.account?.id, 'mine');
    const p = buildImport({ parsed, accountId: 'mine', fileName: 'card.pdf', existing: [], rules: [], categories: cats, newId });
    const decision = decideBalanceUpdate({ account: mine, closing: p.reconciliation?.closing, periodEnd: p.batch.periodEnd, statementCurrency: p.statementCurrency, totalsMatch: true });
    await saveImport(repo, { batch: p.batch, transactions: p.rows.map((r) => r.tx), account: mine, isNew: false, detected: d, decision, applyBalance: true, today: '2026-12-15', now: 'now' });
    const after = (await repo.accounts())[0]!;
    assert.equal(after.name, 'My Visa');
    assert.equal(after.institution, 'Sample Bank');
    assert.equal(after.creditLimit, 500000);
    assert.equal(after.balance, 122947);
    await undoImport(repo, (await repo.batches())[0]!, 'later');
    const undone = (await repo.accounts())[0]!;
    assert.equal(undone.balance, 90000);
    assert.equal(undone.balanceAsOf, '2026-11-01');
    db.close();
  });
});

describe('statement history', () => {
  it('groups by account, then month, newest first', () => {
    const a = acct({ id: 'a', name: 'B checking' }), b = acct({ id: 'b', name: 'A card' }), c = acct({ id: 'c', name: 'Unused' });
    const batch = (id: string, accountId: string, periodEnd?: string, importedAt = '2026-12-01T00:00:00Z'): ImportBatch => ({ id, accountId, fileName: `${id}.pdf`, importedAt, periodEnd, transactionCount: 1 });
    const g = groupStatements([batch('1', 'a', '2026-10-31'), batch('2', 'a', '2026-11-30'), batch('3', 'b', '2026-11-14'), batch('4', 'a', undefined, '2026-11-02T00:00:00Z')], [a, b, c]);
    assert.deepEqual(g.map((x) => x.account.name), ['A card', 'B checking']);
    assert.deepEqual(g[1]!.months.map((m) => [m.month, m.batches.map((x) => x.id)]), [['2026-11', ['2', '4']], ['2026-10', ['1']]]);
  });
});

describe('database upgrade', () => {
  it('opening an old (version 1) database keeps its data and adds the statement file store', async () => {
    const name = `old-${Math.random()}`;
    await new Promise<void>((resolve, reject) => {
      const r = indexedDB.open(name, 1);
      r.onupgradeneeded = () => {
        const d = r.result;
        for (const s of ['accounts', 'incomes', 'transactions', 'categories', 'categoryRules', 'importBatches']) d.createObjectStore(s, { keyPath: 'id' });
        d.createObjectStore('settings', { keyPath: 'key' });
      };
      r.onsuccess = () => {
        const tx = r.result.transaction('accounts', 'readwrite');
        tx.objectStore('accounts').put(acct({ id: 'keep', name: 'Old' }));
        tx.oncomplete = () => { r.result.close(); resolve(); };
      };
      r.onerror = () => reject(r.error);
    });
    const db = await DB.open(indexedDB, name);
    assert.equal((await db.all('accounts'))[0]!.name, 'Old');
    assert.deepEqual(await db.all('statementFiles'), []);
    db.close();
  });
});

describe('photos of a paper statement', () => {
  it('keeps every page, in order, through a backup', async () => {
    const { db, repo } = await freshRepo();
    const account = acct({ id: 'p1' });
    const page = (n: number) => new Uint8Array([n, n, n]).buffer;
    const batch: ImportBatch = { id: 'b1', accountId: 'p1', fileName: 'Photos of statement', importedAt: 'now', transactionCount: 0 };
    await saveImport(repo, { batch, transactions: [], account, isNew: true, decision: { kind: 'no-balance' }, applyBalance: false, today: '2026-12-15', now: 'now',
      file: { name: 'Photos of statement', type: 'image/jpeg', data: page(1), pages: [{ mimeType: 'image/png', data: page(2) }, { mimeType: 'image/jpeg', data: page(3) }] } });
    const backup = JSON.parse(JSON.stringify(await db.exportAll()));
    await db.importAll(backup);
    const f = (await repo.statementFile('b1'))!;
    assert.equal(f.size, 9);
    assert.deepEqual([f.data, ...f.pages!.map((p) => p.data)].map((d) => new Uint8Array(d)[0]), [1, 2, 3]);
    assert.equal(f.pages![0]!.mimeType, 'image/png');
    db.close();
  });
});
