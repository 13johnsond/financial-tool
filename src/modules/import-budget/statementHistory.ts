/** Statement history, grouped for the Statements screen. Pure. */
import type { Account, ImportBatch } from '../../lib/types';

/** Group imports by account, then by statement month (newest first). */
export function groupStatements(batches: ImportBatch[], accounts: Account[]): { account: Account; months: { month: string; batches: ImportBatch[] }[] }[] {
  const monthOf = (b: ImportBatch) => (b.periodEnd ?? b.importedAt).slice(0, 7);
  return accounts
    .filter((a) => batches.some((b) => b.accountId === a.id))
    .sort((x, y) => x.name.localeCompare(y.name))
    .map((account) => {
      const mine = batches.filter((b) => b.accountId === account.id)
        .sort((x, y) => (y.periodEnd ?? y.importedAt).localeCompare(x.periodEnd ?? x.importedAt));
      const months: { month: string; batches: ImportBatch[] }[] = [];
      for (const b of mine) {
        const m = monthOf(b);
        const last = months[months.length - 1];
        if (last?.month === m) last.batches.push(b); else months.push({ month: m, batches: [b] });
      }
      return { account, months };
    });
}

