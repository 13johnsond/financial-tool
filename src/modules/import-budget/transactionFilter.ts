/** Filtering for the Transactions screen, and the data check (counts only). Pure. */
import type { Account, Category, ImportBatch, Transaction } from '../../lib/types';
import { fold } from './parseStatement';
import { budgetMonthOf } from '../../lib/period';
import { parseMoney } from '../../lib/money';
import { amountInCategory, categoriesOf, isSplit } from '../../lib/txExtras';

export interface TxFilter {
  text?: string;
  accountId?: string;
  /** 'YYYY-MM' (a budget month, see lib/period.ts) or 'YYYY' (calendar year) */
  period?: string;
  /** A category id, or NO_CATEGORY. Split transactions match when any part is in it. */
  categoryId?: string;
  direction?: 'out' | 'in';
  batchId?: string;
  /** A tag (lowercase, no '#'), or NO_TAG for transactions without tags. */
  tag?: string;
  /** Smallest / largest amount, ignoring money in or out. Cents. */
  minAmount?: number;
  maxAmount?: number;
  /** 'YYYY-MM-DD', both included. */
  from?: string;
  to?: string;
  /** Only transactions with a note / split ones. */
  withNotes?: boolean;
  splitOnly?: boolean;
  sort?: TxSort;
}
export type TxSort = 'newest' | 'oldest' | 'largest' | 'smallest';
export const NO_CATEGORY = '__none__';
export const NO_TAG = '__none__';

/** How many of the "more filters" are in use (to show on the closed panel). */
export function extraFilterCount(f: TxFilter): number {
  return [f.tag, f.minAmount, f.maxAmount, f.from, f.to, f.withNotes || undefined, f.splitOnly || undefined, f.sort && f.sort !== 'newest' ? f.sort : undefined]
    .filter((v) => v !== undefined && v !== '').length;
}

/** Typed text that looks like an amount ("45.20", "45,2", "$1,200") -> cents, else null. */
function amountQuery(q: string): number | null {
  if (!/^[-+]?[$€]?\s?\d[\d.,\s]*$/.test(q.trim())) return null;
  const v = parseMoney(q);
  return v === null ? null : Math.abs(v);
}

/**
 * Search matches the description, notes (also on split parts), tags and category names. Text that
 * looks like an amount also matches transactions of exactly that amount (or a split part of it).
 */
export function filterTransactions(txs: Transaction[], f: TxFilter, categories: Category[]): Transaction[] {
  const known = new Set(categories.map((c) => c.id));
  const raw = f.text?.trim() ?? '';
  const q = raw ? fold(raw.replace(/^#/, '')) : '';
  const asAmount = raw ? amountQuery(raw) : null;
  const catName = new Map(categories.map((c) => [c.id, fold(c.name)]));
  const inCat = (x: Transaction, id: string) => categoriesOf(x).includes(id);
  const textHit = (x: Transaction) => {
    if (asAmount !== null && (Math.abs(x.amount) === asAmount || x.splits?.some((s) => Math.abs(s.amount) === asAmount))) return true;
    if (raw.startsWith('#')) return (x.tags ?? []).some((tag) => fold(tag).includes(q));
    return fold(x.description).includes(q) || fold(x.notes ?? '').includes(q)
      || (x.tags ?? []).some((tag) => fold(tag).includes(q))
      || (x.splits ?? []).some((s) => fold(s.note ?? '').includes(q))
      || categoriesOf(x).some((id) => catName.get(id)?.includes(q));
  };
  const out = txs.filter((x) =>
    (!f.accountId || x.accountId === f.accountId)
    && (!f.period || (f.period.length === 7 ? budgetMonthOf(x.date) === f.period : x.date.startsWith(f.period)))
    && (!f.from || x.date >= f.from)
    && (!f.to || x.date <= f.to)
    && (!f.batchId || x.importBatchId === f.batchId)
    && (!f.direction || (f.direction === 'out' ? x.amount < 0 : x.amount > 0))
    && (!f.categoryId || (f.categoryId === NO_CATEGORY ? !x.categoryId || !known.has(x.categoryId) : inCat(x, f.categoryId)))
    && (f.minAmount === undefined || Math.abs(x.amount) >= f.minAmount)
    && (f.maxAmount === undefined || Math.abs(x.amount) <= f.maxAmount)
    && (!f.tag || (f.tag === NO_TAG ? !x.tags?.length : (x.tags ?? []).includes(f.tag)))
    && (!f.withNotes || !!x.notes?.trim() || !!x.splits?.some((s) => s.note))
    && (!f.splitOnly || isSplit(x))
    && (!q || textHit(x)),
  );
  const byDesc = (a: Transaction, b: Transaction) => a.description.localeCompare(b.description);
  switch (f.sort) {
    case 'oldest': return out.sort((a, b) => a.date.localeCompare(b.date) || byDesc(a, b));
    case 'largest': return out.sort((a, b) => Math.abs(b.amount) - Math.abs(a.amount) || b.date.localeCompare(a.date));
    case 'smallest': return out.sort((a, b) => Math.abs(a.amount) - Math.abs(b.amount) || b.date.localeCompare(a.date));
    default: return out.sort((a, b) => b.date.localeCompare(a.date) || byDesc(a, b));
  }
}

/**
 * Money in and out per currency for a filtered list. With a category filter, a split transaction
 * only counts its parts in that category.
 */
export function filteredTotals(txs: Transaction[], f: TxFilter, currencyOf: (accountId: string) => string): Map<string, { out: number; in: number }> {
  const totals = new Map<string, { out: number; in: number }>();
  for (const x of txs) {
    const amount = f.categoryId && f.categoryId !== NO_CATEGORY ? amountInCategory(x, f.categoryId) : x.amount;
    const c = currencyOf(x.accountId);
    const v = totals.get(c) ?? { out: 0, in: 0 };
    if (amount < 0) v.out -= amount; else v.in += amount;
    totals.set(c, v);
  }
  return totals;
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
