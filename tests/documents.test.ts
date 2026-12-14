// Investment statements and pay stubs: telling the kinds of document apart, reading each kind,
// and saving them to Accounts and Income. Fixtures are synthetic (tests/fixtures/documents/make_documents.py).
import 'fake-indexeddb/auto';
import { describe, it } from 'node:test';
import assert from 'node:assert/strict';
import { readFileSync } from 'node:fs';
import * as pdfjs from 'pdfjs-dist/legacy/build/pdf.mjs';
import { extractLines, type TextLine } from '../src/modules/import-budget/extractText.ts';
import { parseStatement } from '../src/modules/import-budget/parseStatement.ts';
import { detectDocumentType } from '../src/modules/import-budget/documentType.ts';
import { parseInvestment } from '../src/modules/import-budget/parseInvestment.ts';
import { freqFromPeriod, parsePayslip } from '../src/modules/import-budget/parsePayslip.ts';
import { incomeFromPayslip, isOlderPayslip, matchIncome, savePayslip } from '../src/modules/import-budget/saveIncome.ts';
import { saveImport, undoImport } from '../src/modules/import-budget/saveImport.ts';
import { decideBalanceUpdate } from '../src/modules/import-budget/accountBalance.ts';
import { detectInstitution, detectLast4, newAccountFromStatement, suggestAccountName, matchAccount } from '../src/modules/import-budget/detectAccount.ts';
import { groupStatements } from '../src/modules/import-budget/statementHistory.ts';
import { repoFromDb } from '../src/modules/import-budget/repo.ts';
import { monthlyTakeHome, PERIODS_PER_YEAR } from '../src/lib/money.ts';
import { DB } from '../src/lib/db.ts';
import type { IncomeSource } from '../src/lib/types.ts';

const load = async (dir: string, f: string) => extractLines(pdfjs as any, new Uint8Array(readFileSync(`tests/fixtures/${dir}/${f}`)));
const doc = (f: string) => load('documents', f);
const typeOf = (lines: TextLine[]) => { const p = parseStatement(lines); return detectDocumentType(lines, p.kind, !!p.reconciliation?.ok).type; };
const lines = (...t: string[]): TextLine[] => t.map((text, i) => ({ page: 1, y: 700 - i * 12, cells: [], text }));
const newRepo = async () => { const db = await DB.open(indexedDB, `t-${Math.random()}`); return { db, repo: repoFromDb(db) }; };

describe('which kind of document', () => {
  it('investment statements and pay stubs from the US, Spain and Mexico', async () => {
    for (const f of ['us_brokerage.pdf', 'us_401k.pdf', 'es_fondos.pdf', 'mx_afore.pdf']) assert.equal(typeOf(await doc(f)), 'investment', f);
    for (const f of ['us_paystub.pdf', 'es_nomina.pdf', 'mx_recibo.pdf']) assert.equal(typeOf(await doc(f)), 'income', f);
  });

  it('bank and card statements stay bank and card statements', async () => {
    const expected: Record<string, string> = {
      'card.pdf': 'credit-card', 'checking.pdf': 'bank', 'signed.pdf': 'bank', 'es_cuenta.pdf': 'bank',
      'es_tarjeta.pdf': 'credit-card', 'mx_cheques.pdf': 'bank', 'mx_tarjeta.pdf': 'credit-card',
    };
    for (const [f, type] of Object.entries(expected)) assert.equal(typeOf(await load('statements', f)), type, f);
  });

  it('a "cuenta nómina" bank statement with a payroll deposit is not a pay stub', () => {
    const l = lines('BANCO EJEMPLO', 'CUENTA NÓMINA', 'Periodo: del 01/11/2026 al 30/11/2026', 'Saldo anterior 1.000,00',
      '05/11 ABONO NÓMINA EMPRESA 2.100,00', '10/11 RECIBO LUZ -60,00', 'Saldo final 3.040,00');
    assert.equal(typeOf(l), 'bank');
  });

  it('the user can say a statement is a card or bank statement', () => {
    const l = lines('Statement period 11/01/2026 - 11/30/2026', 'Previous balance 100.00', '11/03 STORE 20.00', 'New balance 120.00');
    assert.equal(parseStatement(l, { kind: 'credit-card' }).kind, 'credit-card');
    assert.equal(parseStatement(l, { kind: 'credit-card' }).transactions[0]!.amount, -2000);
    assert.equal(parseStatement(l, { kind: 'bank' }).kind, 'bank');
  });
});

describe('investment statements', () => {
  it('US brokerage: values, period totals, holdings with tickers, all adding up', async () => {
    const p = parseInvestment(await doc('us_brokerage.pdf'));
    assert.equal(p.currency, 'USD');
    assert.equal(p.accountType, 'investment');
    assert.deepEqual([p.periodStart, p.periodEnd], ['2026-10-01', '2026-12-31']);
    assert.deepEqual([p.openingValue, p.closingValue], [2431055, 2702557]);
    // "This period", not the year-to-date column.
    assert.deepEqual([p.contributions, p.withdrawals, p.dividends, p.fees, p.marketChange], [150000, 0, 18240, 1250, 104512]);
    assert.deepEqual(p.holdings.map((h) => [h.symbol, h.value]), [['VTI', 1140400], ['IVV', 930600], ['BND', 515200], [undefined, 116357]]);
    assert.equal(p.holdings[1]!.name, 'ISHARES CORE S&P 500 ETF');
    assert.equal(p.holdings[0]!.quantity, 40);
    assert.equal(p.check?.ok, true);
    // Activity lines (dated) are not holdings.
    assert.equal(p.holdings.length, 4);
  });

  it('US 401(k): retirement account, employee + employer contributions, a market loss', async () => {
    const l = await doc('us_401k.pdf');
    const p = parseInvestment(l);
    assert.equal(p.accountType, 'retirement');
    assert.equal(p.contributions, 187500);
    assert.equal(p.marketChange, -83040);
    assert.equal(p.closingValue, 4924460); // not the vested balance
    assert.equal(p.check?.ok, true);
    assert.equal(detectLast4(l), '7710');
  });

  it('Spain: fondos de inversión in euros with ISINs', async () => {
    const p = parseInvestment(await doc('es_fondos.pdf'));
    assert.equal(p.currency, 'EUR');
    assert.deepEqual([p.openingValue, p.closingValue, p.contributions, p.dividends, p.fees, p.marketChange], [1854020, 2027575, 120000, 4530, 2215, 51240]);
    assert.deepEqual(p.holdings.map((h) => [h.name, h.symbol, h.value]), [
      ['Fondo Indexado Global', 'IE00B03HCZ61', 1301346], ['Fondo Renta Fija Europa', 'LU0996177134', 661500], ['Liquidez', undefined, 64729]]);
    assert.equal(p.check?.ok, true);
  });

  it('Mexico: AFORE in pesos, by subcuenta', async () => {
    const p = parseInvestment(await doc('mx_afore.pdf'));
    assert.equal(p.currency, 'MXN');
    assert.equal(p.accountType, 'retirement');
    assert.deepEqual([p.openingValue, p.closingValue, p.contributions, p.fees, p.marketChange], [18540000, 19827045, 960000, 105030, 432075]);
    assert.equal(p.holdings.length, 3);
    assert.equal(p.check?.ok, true);
    assert.equal(detectInstitution(await doc('mx_afore.pdf'), { topOnly: true }), 'Afore Ejemplo');
  });

  it('"Portfolio Value" in Prior Month / This Month columns (Chase-style), holdings grouped with subtotals', async () => {
    const l = await doc('us_portfolio.pdf');
    assert.equal(typeOf(l), 'investment');
    const p = parseInvestment(l);
    assert.deepEqual([p.openingValue, p.closingValue], [1025000, 1081240]);
    assert.deepEqual([p.contributions, p.dividends], [30000, 1420]); // this month's column, not last month's
    assert.deepEqual(p.holdings.map((h) => h.value), [412500, 600000, 68740]);
    assert.equal(p.check?.ok, true);
  });

  it('few investment words, and "Portfolio Value" with its amounts on the next line', async () => {
    const l = await doc('us_selfdirected.pdf');
    assert.equal(typeOf(l), 'investment');
    const p = parseInvestment(l);
    assert.deepEqual([p.openingValue, p.closingValue], [2010000, 2104055]);
  });

  it('"Portfolio Value" in a sentence, or with its column headings on the label line', () => {
    const cellsLine = (cells: [number, string][], y: number): TextLine => ({ page: 1, y, cells: cells.map(([x, text]) => ({ x, text })), text: cells.map((c) => c[1]).join('  ') });
    let p = parseInvestment(lines('Statement period 11/01/2026 - 11/30/2026', 'Your Portfolio Value as of 11/30/2026: $3,210.00'));
    assert.equal(p.closingValue, 321000);
    p = parseInvestment([
      cellsLine([[40, 'Portfolio Value'], [300, 'This Month'], [420, 'Last Month']], 700),
      cellsLine([[300, '$8,000.00'], [420, '$7,500.00']], 688),
    ]);
    assert.deepEqual([p.openingValue, p.closingValue], [750000, 800000]);
    // "Ending Account Value" is still read as the ending value, not as a "Portfolio Value" line.
    p = parseInvestment(lines('Beginning Account Value $1,000.00', 'Ending Account Value $1,100.00'));
    assert.deepEqual([p.openingValue, p.closingValue], [100000, 110000]);
  });

  it('"Portfolio Value" without headings, with dates, or in Spanish', () => {
    const cellsLine = (cells: [number, string][], y: number): TextLine => ({ page: 1, y, cells: cells.map(([x, text]) => ({ x, text })), text: cells.map((c) => c[1]).join('  ') });
    // Two dated lines: the later one is the balance.
    let p = parseInvestment(lines('Statement period 10/01/2026 - 12/31/2026', 'Portfolio Value as of 09/30/2026 $9,000.00', 'Portfolio Value as of 12/31/2026 $9,500.00'));
    assert.deepEqual([p.openingValue, p.closingValue], [900000, 950000]);
    // Current value printed first, then last month's and the change, under headings.
    p = parseInvestment([
      cellsLine([[40, 'Account Summary'], [250, 'Current Value'], [350, 'Previous Value'], [450, 'Change']], 700),
      cellsLine([[40, 'Account Value'], [250, '$5,500.00'], [350, '$5,000.00'], [450, '$500.00']], 688),
    ]);
    assert.deepEqual([p.openingValue, p.closingValue], [500000, 550000]);
    // No headings: last period's first.
    p = parseInvestment(lines('Statement period 11/01/2026 - 11/30/2026', 'Total Market Value 1,000.00 1,200.00'));
    assert.deepEqual([p.openingValue, p.closingValue], [100000, 120000]);
    // A lone value.
    p = parseInvestment(lines('Periodo: del 01/11/2026 al 30/11/2026', 'Valor de la cartera 12.345,67 €'));
    assert.equal(p.closingValue, 1234567);
    // "Ending Account Value" still wins over a later "Portfolio Value" line.
    p = parseInvestment(lines('Statement period 11/01/2026 - 11/30/2026', 'Ending Account Value $2,000.00', 'Portfolio Value $1,999.00'));
    assert.equal(p.closingValue, 200000);
  });

  it('saving updates or creates the investment account with its holdings, and undo puts it back', async () => {
    const { repo } = await newRepo();
    const l = await doc('us_brokerage.pdf');
    const inv = parseInvestment(l);
    const d = { type: inv.accountType, institution: detectInstitution(l, { topOnly: true }), last4: detectLast4(l), currency: inv.currency };
    assert.equal(d.last4, '4821');
    assert.equal(d.institution, 'Northwind Brokerage'); // not Vanguard, a fund it holds
    assert.equal(matchAccount(d, []).confidence, 'none');
    const account = newAccountFromStatement(d, { id: 'inv1', name: suggestAccountName(d), baseCurrency: 'EUR', now: 'now', today: '2027-01-05' });
    assert.equal(account.currency, 'USD');
    const decision = decideBalanceUpdate({ account, closing: inv.closingValue, periodEnd: inv.periodEnd, statementCurrency: inv.currency, totalsMatch: inv.check!.ok });
    assert.equal(decision.kind, 'update');
    await saveImport(repo, {
      batch: { id: 'b1', accountId: 'inv1', fileName: 'q4.pdf', importedAt: 'now', periodEnd: inv.periodEnd, transactionCount: 0, docType: 'investment', summary: { value: inv.closingValue, currency: 'USD' } },
      transactions: [], account, isNew: true, detected: d, accountPatch: { holdings: inv.holdings, holdingsAsOf: inv.periodEnd },
      decision, applyBalance: true, today: '2027-01-05', now: 'now',
    });
    const [saved] = await repo.accounts();
    assert.equal(saved!.type, 'investment');
    assert.equal(saved!.balance, 2702557);
    assert.equal(saved!.holdings?.length, 4);
    assert.equal((await repo.transactions()).length, 0); // nothing goes to the budget

    // A second statement for the same account matches it by the last 4 digits.
    assert.equal(matchAccount(d, await repo.accounts()).confidence, 'exact');
    const r = await undoImport(repo, (await repo.batches())[0]!, 'later');
    assert.equal(r.accountRemoved, true);
  });
});

describe('pay stubs', () => {
  it('US weekly pay stub: current column (not YTD), real tax rate, other deductions', async () => {
    const p = parsePayslip(await doc('us_paystub.pdf'));
    assert.equal(p.currency, 'USD');
    assert.equal(p.employer, 'Northwind Trading Co.');
    assert.deepEqual([p.payDate, p.periodStart, p.periodEnd], ['2026-12-04', '2026-11-23', '2026-11-29']);
    assert.equal(p.frequency, 'weekly');
    assert.deepEqual([p.gross, p.taxes, p.totalDeductions, p.net], [115000, 23838, 33788, 81212]);
    assert.deepEqual(p.items.map((i) => i.label), ['Federal Income Tax', 'Social Security', 'Medicare', 'CA State Income Tax', 'CA SDI']);
    assert.equal(p.taxPercent, 20.73);
    assert.equal(p.deductionsPercent, 8.65);
    assert.equal(p.check?.ok, true);
  });

  it('Spain: nómina, employee contributions only (not the company\'s), monthly from the period', async () => {
    const p = parsePayslip(await doc('es_nomina.pdf'));
    assert.equal(p.currency, 'EUR');
    assert.equal(p.employer, 'Comercial Ejemplo');
    assert.deepEqual([p.gross, p.taxes, p.totalDeductions, p.net], [280000, 57344, 67344, 212656]);
    assert.equal(p.items.find((i) => /irpf/i.test(i.label))?.amount, 39200);
    assert.equal(p.items.filter((i) => /contingencias/i.test(i.label)).length, 1);
    assert.equal(p.frequency, 'monthly');
    assert.equal(p.frequencyBasis, 'period');
    assert.equal(p.check?.ok, true);
  });

  it('Mexico: recibo de nómina with side-by-side percepciones and deducciones, quincenal', async () => {
    const p = parsePayslip(await doc('mx_recibo.pdf'));
    assert.equal(p.currency, 'MXN');
    assert.equal(p.employer, 'Comercializadora Ejemplo');
    assert.deepEqual([p.payDate, p.periodStart, p.periodEnd], ['2026-11-30', '2026-11-16', '2026-11-30']);
    assert.equal(p.frequency, 'semimonthly');
    assert.deepEqual([p.gross, p.taxes, p.totalDeductions, p.net], [1050000, 125655, 166655, 883345]);
    assert.deepEqual(p.items.map((i) => [i.label, i.amount]), [['ISR', 102140], ['IMSS', 23515]]); // INFONAVIT is not a tax
    assert.equal(p.check?.ok, true);
  });

  it('how often from the pay period', () => {
    assert.equal(freqFromPeriod('2026-11-23', '2026-11-29'), 'weekly');
    assert.equal(freqFromPeriod('2026-11-16', '2026-11-29'), 'biweekly');
    assert.equal(freqFromPeriod('2026-11-01', '2026-11-15'), 'semimonthly');
    assert.equal(freqFromPeriod('2026-02-16', '2026-02-28'), 'semimonthly');
    assert.equal(freqFromPeriod('2026-11-01', '2026-11-30'), 'monthly');
    assert.equal(freqFromPeriod(undefined, undefined, 15), 'semimonthly');
    assert.equal(freqFromPeriod(undefined, undefined, 7), 'weekly');
  });

  it('the saved income gives the same take-home pay as the stub', async () => {
    const p = parsePayslip(await doc('us_paystub.pdf'));
    const inc = incomeFromPayslip(p, { id: 'i1', name: p.employer!, frequency: 'weekly', basis: 'gross', currency: 'USD', now: 'now' });
    assert.equal(inc.amount, 115000);
    assert.equal(inc.taxPercent, 20.73);
    assert.equal(inc.deductionsPercent, 8.65);
    assert.equal(inc.startDate, '2026-12-04'); // sets the weekday of payday
    assert.equal(inc.fromPayslip, '2026-12-04');
    const stubMonthly = Math.round((81212 * PERIODS_PER_YEAR.weekly) / 12);
    assert.ok(Math.abs(monthlyTakeHome(inc) - stubMonthly) <= 50, `${monthlyTakeHome(inc)} vs ${stubMonthly}`);
    const net = incomeFromPayslip(p, { id: 'i1', name: 'x', frequency: 'weekly', basis: 'net', currency: 'USD', now: 'now' });
    assert.deepEqual([net.amount, net.taxPercent], [81212, undefined]);
  });

  it('finds the income to update, and an older stub does not replace a newer one', () => {
    const base = { amount: 1, frequency: 'weekly', basis: 'net', currency: 'USD', createdAt: '', updatedAt: '' } as const;
    const incomes: IncomeSource[] = [{ ...base, id: 'a', name: 'Northwind Trading' }, { ...base, id: 'b', name: 'Side job' }, { ...base, id: 'c', name: 'Northwind', currency: 'EUR' }];
    assert.equal(matchIncome({ employer: 'Northwind Trading Co.', currency: 'USD' }, incomes)?.id, 'a');
    assert.equal(matchIncome({ employer: 'Someone Else', currency: 'USD' }, incomes), undefined);
    assert.equal(matchIncome({ employer: undefined, currency: 'USD' }, [incomes[0]!])?.id, 'a');
    assert.equal(isOlderPayslip({ ...incomes[0]!, fromPayslip: '2026-12-11' }, { payDate: '2026-12-04' }), true);
    assert.equal(isOlderPayslip({ ...incomes[0]!, fromPayslip: '2026-11-27' }, { payDate: '2026-12-04' }), false);
  });

  it('saving a pay stub updates the income; undo puts the old one back or removes a new one', async () => {
    const { repo } = await newRepo();
    const p = parsePayslip(await doc('mx_recibo.pdf'));
    const old: IncomeSource = { id: 'sal', name: 'Comercializadora Ejemplo', amount: 1600000, frequency: 'monthly', basis: 'gross', currency: 'MXN', createdAt: 'c', updatedAt: 'u0' };
    await repo.putIncome(old);
    const existing = matchIncome(p, await repo.incomes());
    assert.equal(existing?.id, 'sal');
    const income = incomeFromPayslip(p, { existing, id: 'x', name: existing!.name, frequency: p.frequency!, basis: 'gross', currency: 'MXN', now: 'u1' });
    await savePayslip(repo, { batch: { id: 'b1', accountId: '', fileName: 'recibo.pdf', importedAt: 'u1', transactionCount: 0 }, income, previous: existing, now: 'u1' });
    const [saved] = await repo.incomes();
    assert.deepEqual([saved!.amount, saved!.frequency, saved!.taxPercent], [1050000, 'semimonthly', 11.97]);
    const batch = (await repo.batches())[0]!;
    assert.deepEqual([batch.docType, batch.incomeId, batch.accountId], ['income', 'sal', '']);
    assert.equal(groupStatements(await repo.batches(), [], await repo.incomes())[0]!.title, 'Comercializadora Ejemplo');
    await undoImport(repo, batch, 'later');
    assert.deepEqual(await repo.incomes(), [old]);
    assert.equal((await repo.batches()).length, 0);

    // A stub that added a new income: undo removes it.
    const fresh = incomeFromPayslip(p, { id: 'new', name: 'Nuevo', frequency: 'semimonthly', basis: 'gross', currency: 'MXN', now: 'u2' });
    await savePayslip(repo, { batch: { id: 'b2', accountId: '', fileName: 'r2.pdf', importedAt: 'u2', transactionCount: 0 }, income: fresh, now: 'u2' });
    assert.equal((await repo.incomes()).length, 2);
    const r = await undoImport(repo, (await repo.batches())[0]!, 'later');
    assert.equal(r.incomeRemoved, true);
    assert.deepEqual((await repo.incomes()).map((i) => i.id), ['sal']);
  });
});
