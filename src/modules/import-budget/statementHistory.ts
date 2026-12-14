/** Statement history, grouped for the Statements screen. Pure. */
import type { Account, ImportBatch, IncomeSource } from '../../lib/types';

export interface StatementGroup {
  /** The account, or for pay stubs the income they belong to. */
  account?: Account;
  income?: IncomeSource;
  title: string;
  months: { month: string; batches: ImportBatch[] }[];
}

function byMonth(mine: ImportBatch[]): { month: string; batches: ImportBatch[] }[] {
  const monthOf = (b: ImportBatch) => (b.periodEnd ?? b.importedAt).slice(0, 7);
  const sorted = [...mine].sort((x, y) => (y.periodEnd ?? y.importedAt).localeCompare(x.periodEnd ?? x.importedAt));
  const months: { month: string; batches: ImportBatch[] }[] = [];
  for (const b of sorted) {
    const m = monthOf(b);
    const last = months[months.length - 1];
    if (last?.month === m) last.batches.push(b); else months.push({ month: m, batches: [b] });
  }
  return months;
}

/**
 * Group imports by account (pay stubs by income), then by statement month (newest first).
 * Pay stubs whose income was deleted go under `otherPayslips`.
 */
export function groupStatements(batches: ImportBatch[], accounts: Account[], incomes: IncomeSource[] = [], otherPayslips = 'Pay stubs'): StatementGroup[] {
  const groups: StatementGroup[] = accounts
    .filter((a) => batches.some((b) => b.docType !== 'income' && b.accountId === a.id))
    .map((account) => ({
      account, title: `${account.name}${account.last4 ? ` ••${account.last4}` : ''}`,
      months: byMonth(batches.filter((b) => b.docType !== 'income' && b.accountId === account.id)),
    }));
  const stubs = batches.filter((b) => b.docType === 'income');
  for (const income of incomes) {
    const mine = stubs.filter((b) => b.incomeId === income.id);
    if (mine.length) groups.push({ income, title: income.name, months: byMonth(mine) });
  }
  const orphans = stubs.filter((b) => !incomes.some((i) => i.id === b.incomeId));
  if (orphans.length) groups.push({ title: otherPayslips, months: byMonth(orphans) });
  return groups.sort((x, y) => x.title.localeCompare(y.title));
}
