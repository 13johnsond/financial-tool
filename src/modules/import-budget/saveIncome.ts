/**
 * Pay stubs -> the Income screen. Pure helpers to build the income from a pay stub and find the
 * income it belongs to, plus saving and undoing. Everything stays on the device.
 */
import type { ID, ImportBatch, IncomeFrequency, IncomeSource, ISODate, StatementFile } from '../../lib/types';
import type { ParsedPayslip } from './parsePayslip';
import type { StatementsRepo } from './repo';
import type { StoredFileInput } from './saveImport';
import { fold } from './parseStatement';

const nameKey = (s: string) => fold(s).replace(/[^a-z0-9]/g, '');

/** The income this pay stub updates: same currency and employer, or the only income in that currency. */
export function matchIncome(p: Pick<ParsedPayslip, 'employer' | 'currency'>, incomes: IncomeSource[]): IncomeSource | undefined {
  const fits = incomes.filter((i) => !p.currency || i.currency === p.currency);
  if (p.employer) {
    const k = nameKey(p.employer);
    const byName = fits.filter((i) => { const n = nameKey(i.name); return !!n && !!k && (n.includes(k) || k.includes(n)); });
    if (byName.length) return byName[0];
  }
  const regular = fits.filter((i) => i.frequency !== 'once' && i.frequency !== 'annual');
  return regular.length === 1 && !regular[0]!.fromPayslip ? regular[0] : undefined;
}

/** The date a pay stub is for: its pay date, else the end of its pay period. */
export const payslipDate = (p: Pick<ParsedPayslip, 'payDate' | 'periodEnd'>): ISODate | undefined => p.payDate ?? p.periodEnd;

/** An older pay stub than the one the income already came from does not change it (unless the user ticks it). */
export function isOlderPayslip(existing: IncomeSource | undefined, p: Pick<ParsedPayslip, 'payDate' | 'periodEnd'>): boolean {
  const d = payslipDate(p);
  return !!existing?.fromPayslip && !!d && d < existing.fromPayslip;
}

const round2 = (n: number) => Math.round(n * 100) / 100;

/**
 * The income to save. basis 'gross': the pay before tax, with the real tax rate and the other
 * deductions as percents, so take-home works out to the stub's net pay. basis 'net': take-home only.
 */
export function incomeFromPayslip(p: ParsedPayslip, a: {
  existing?: IncomeSource; id: ID; name: string; frequency: IncomeFrequency; basis: 'gross' | 'net'; currency: string; now: string;
}): IncomeSource {
  const e = a.existing;
  const gross = a.basis === 'gross';
  const amount = (gross ? p.gross : p.net) ?? 0;
  let taxPercent: number | undefined;
  let deductionsPercent: number | undefined;
  if (gross) {
    if (p.taxPercent !== undefined) { taxPercent = p.taxPercent; deductionsPercent = p.deductionsPercent; }
    else if (p.gross && p.net !== undefined) taxPercent = round2(((p.gross - p.net) / p.gross) * 100);
    else taxPercent = e?.taxPercent;
  }
  const date = payslipDate(p);
  const sameFreq = e?.frequency === a.frequency;
  return {
    id: e?.id ?? a.id,
    name: a.name,
    amount,
    frequency: a.frequency,
    basis: a.basis,
    taxPercent,
    deductionsPercent: deductionsPercent || undefined,
    payDays: a.frequency === 'semimonthly' ? (sameFreq ? e?.payDays : undefined) : undefined,
    currency: a.currency,
    depositAccountId: e?.depositAccountId,
    // For weekly and every-2-weeks pay, a payday sets which days are paydays.
    startDate: sameFreq && e?.startDate ? e.startDate : a.frequency === 'semimonthly' ? e?.startDate : date ?? e?.startDate,
    endDate: e?.endDate,
    fromPayslip: date && (!e?.fromPayslip || date > e.fromPayslip) ? date : e?.fromPayslip,
    createdAt: e?.createdAt ?? a.now,
    updatedAt: a.now,
  };
}

export interface SavePayslipArgs {
  batch: ImportBatch;
  /** The income to save, or null to keep the Income screen as it is (the stub is only filed). */
  income: IncomeSource | null;
  previous?: IncomeSource;
  file?: StoredFileInput;
  now: string;
}

export async function savePayslip(repo: StatementsRepo, a: SavePayslipArgs): Promise<void> {
  const batch: ImportBatch = { ...a.batch, accountId: '', docType: 'income', incomeId: a.income?.id ?? a.previous?.id, transactionCount: 0 };
  if (a.income) {
    await repo.putIncome(a.income);
    await repo.setIncomeUndo(batch.id, { incomeId: a.income.id, previous: a.previous ?? null, applied: a.income });
  }
  await repo.putBatch(batch);
  if (a.file) {
    const f: StatementFile = {
      id: batch.id, accountId: '', fileName: a.file.name, mimeType: a.file.type || 'application/pdf',
      size: a.file.data.byteLength + (a.file.pages ?? []).reduce((n, p) => n + p.data.byteLength, 0),
      data: a.file.data, pages: a.file.pages?.length ? a.file.pages : undefined, periodStart: batch.periodStart, periodEnd: batch.periodEnd, addedAt: a.now,
    };
    await repo.putStatementFile(f);
  }
}

/** Undo a pay stub: put the income back as it was (or remove it, if the stub added it), unless it was changed since. */
export async function undoPayslip(repo: StatementsRepo, batch: ImportBatch): Promise<{ incomeRemoved: boolean }> {
  const u = await repo.incomeUndo(batch.id);
  let incomeRemoved = false;
  if (u) {
    const now = (await repo.incomes()).find((i) => i.id === u.incomeId);
    const untouched = now && u.applied && now.updatedAt === u.applied.updatedAt;
    if (untouched && u.previous) await repo.putIncome(u.previous);
    else if (untouched && !u.previous) { await repo.deleteIncome(u.incomeId); incomeRemoved = true; }
    await repo.setIncomeUndo(batch.id, null);
  }
  await repo.deleteBatch(batch.id);
  await repo.deleteStatementFile(batch.id);
  return { incomeRemoved };
}
