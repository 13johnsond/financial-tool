/** Filtering for the Transactions screen, and the data check (counts only). Pure. */
import type { Account, Category, ImportBatch, Transaction } from '../../lib/types';
import { fold } from './parseStatement';
import { budgetMonthOf } from '../../lib/period';

export interface TxFilter {
  text?: string;
  accountId?: string;
  /** 'YYYY-MM' (a budget month, see lib/period.ts) or 'YYYY' (calendar year) */
  period?: string;
  /** A category id, or NO_CATEGORY. */
  categoryId?: string;
  direction?: 'out' | 'in';
  batchId?: string;
}
export const NO_CATEGORY = '__none__';

export function filterTransactions(txs: Transaction[], f: TxFilter, categories: Category[]): Transaction[] {
  const known = new Set(categories.map((c) => c.id));
  const q = f.text ? fold(f.text.trim()) : '';
  return txs.filter((x) =>
    (!f.accountId || x.accountId === f.accountId)
    && (!f.period || (f.period.length === 7 ? budgetMonthOf(x.date) === f.period : x.date.startsWith(f.period)))
    && (!f.batchId || x.importBatchId === f.batchId)
    && (!f.direction || (f.direction === 'out' ? x.amount < 0 : x.amount > 0))
    && (!f.categoryId || (f.categoryId === NO_CATEGORY ? !x.categoryId || !known.has(x.categoryId) : x.categoryId === f.categoryId))
    && (!q || fold(x.description).includes(q) || fold(x.notes ?? '').includes(q)),
  ).sort((a, b) => b.date.localeCompare(a.date) || a.description.localeCompare(b.description));
}

/** Months with transactions, newest first ('YYYY-MM'). */
export function monthsWithTransactions(txs: Pick<Transaction, 'date'>[]): string[] {
  return [...new Set(txs.map((x) => budgetMonthOf(x.date)))].sort().reverse();
}

/**
 * A data check the user can copy and share: counts only. No names, descriptions, amounts or
 * account numbers. Accounts are A1, A2... and imports I1, I2...
 */
export function dataCheck(a: {
  accounts: Account[]; transactions: Transaction[]; batches: ImportBatch[]; categories: Category[];
  baseCurrency: string; today: string; build?: string; deletedTransactions?: number; budgetMonth?: string;
}): string {
  const out: string[] = [];
  const kind = new Map(a.categories.map((c) => [c.id, c.kind]));
  const aid = new Map(a.accounts.map((x, i) => [x.id, `A${i + 1}`]));
  const bid = new Map(a.batches.map((x, i) => [x.id, `I${i + 1}`]));
  const label = (id: string) => aid.get(id) ?? (id ? 'A?(missing account)' : 'A-(none)');
  out.push('Data check (counts only: no names, descriptions, amounts or account numbers)');
  out.push(`Build: ${a.build ?? '?'} · today ${a.today} · main currency ${a.baseCurrency}`);
  out.push(`Accounts: ${a.accounts.length}`);
  for (const x of a.accounts) {
    const n = a.transactions.filter((t) => t.accountId === x.id).length;
    out.push(`  ${label(x.id)}: ${x.type}, ${x.currency}${x.archived ? ', archived' : ''}, ${n} transactions`);
  }
  const orphan = a.transactions.filter((t) => !aid.has(t.accountId)).length;
  if (orphan) out.push(`  Transactions with no account: ${orphan}`);
  out.push(`Transactions: ${a.transactions.length} (from statements ${a.transactions.filter((t) => t.source === 'pdf').length}, typed ${a.transactions.filter((t) => t.source === 'manual').length})`);
  if (a.deletedTransactions !== undefined) out.push(`Transactions deleted on this device (ever): ${a.deletedTransactions}`);
  out.push(`Categories: ${a.categories.length}; transactions with a missing category: ${a.transactions.filter((t) => !t.categoryId || !kind.has(t.categoryId)).length}`);
  if (a.budgetMonth) out.push(`Budget opens on: ${a.budgetMonth}`);
  out.push('By account and month (out = money out, in = money in; by category type):');
  const rows = new Map<string, Transaction[]>();
  for (const t of a.transactions) {
    const k = `${label(t.accountId)} ${t.date.slice(0, 7)}`;
    rows.set(k, [...(rows.get(k) ?? []), t]);
  }
  for (const k of [...rows.keys()].sort()) {
    const list = rows.get(k)!;
    const part = (sign: number) => {
      const sub = list.filter((t) => Math.sign(t.amount) === sign);
      const by = new Map<string, number>();
      for (const t of sub) { const kk = (t.categoryId && kind.get(t.categoryId)) || 'none'; by.set(kk, (by.get(kk) ?? 0) + 1); }
      return `${sub.length}${sub.length ? ` (${[...by].map(([kk, n]) => `${kk} ${n}`).join(', ')})` : ''}`;
    };
    out.push(`  ${k}: out ${part(-1)} · in ${part(1)}`);
  }
  out.push(`Imports: ${a.batches.length}`);
  for (const b of a.batches) {
    const saved = a.transactions.filter((t) => t.importBatchId === b.id).length;
    out.push(`  ${bid.get(b.id)} → ${b.docType === 'income' ? 'pay stub' : label(b.accountId)}: ${b.docType ?? 'bank'}, ${b.periodStart ?? '?'} to ${b.periodEnd ?? '?'}, imported ${b.importedAt.slice(0, 10)}, ${b.transactionCount} to save, ${saved} saved now`);
  }
  return out.join('\n');
}
