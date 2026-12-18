/**
 * Checks that keep card (and other) spending from going missing on the Budget screen. Pure.
 *
 *  - Which month to open on: this month if it has transactions, else the latest month that has
 *    some (a statement imported in December usually ends in November).
 *  - Spending in other currencies, so it is never silently left out of the one on screen.
 *  - Card statements saved with money in and out the wrong way round (by an older version of the
 *    reader, or by "switch all" on the review screen): purchases saved as money in do not count as
 *    spending. Found per import so they can be switched back with one tap.
 */
import type { Account, Category, Cents, ID, ImportBatch, Transaction } from '../../lib/types';
import { budgetMonthOf } from '../../lib/period';
import { expandSplits } from '../../lib/txExtras';

export function startMonth(transactions: Pick<Transaction, 'date'>[], today: string): string {
  const now = budgetMonthOf(today);
  let latest = '';
  for (const t of transactions) {
    const m = budgetMonthOf(t.date);
    if (m === now) return now;
    if (m < now && m > latest) latest = m;
  }
  return latest || now;
}

/** Spending (money out in fixed and variable categories, less refunds) per currency in a month. */
export function spendingByCurrency(
  transactions: Transaction[], currencyOf: (accountId: ID) => string, categories: Category[], month: string,
): Map<string, Cents> {
  const kind = new Map(categories.map((c) => [c.id, c.kind]));
  const out = new Map<string, Cents>();
  for (const t of expandSplits(transactions)) {
    if (budgetMonthOf(t.date) !== month) continue;
    const k = t.categoryId ? kind.get(t.categoryId) : 'variable';
    if (k === 'income' || k === 'transfer') continue;
    const c = currencyOf(t.accountId);
    out.set(c, (out.get(c) ?? 0) - t.amount);
  }
  for (const [c, v] of out) if (v <= 0) out.delete(c);
  return out;
}

export interface ReversedImport { batch: ImportBatch; account: Account; purchasesAsMoneyIn: number }

/**
 * Card imports whose purchases look saved as money in: more money in than money out among
 * spending categories (refunds are money in too, but they are never most of a card statement).
 */
export function reversedCardImports(
  batches: ImportBatch[], accounts: Account[], transactions: Transaction[], categories: Category[],
): ReversedImport[] {
  const kind = new Map(categories.map((c) => [c.id, c.kind]));
  const byBatch = new Map<ID, Transaction[]>();
  for (const t of transactions) if (t.importBatchId) byBatch.set(t.importBatchId, [...(byBatch.get(t.importBatchId) ?? []), t]);
  const out: ReversedImport[] = [];
  for (const b of batches) {
    const account = accounts.find((a) => a.id === b.accountId);
    if (!account || account.type !== 'credit_card') continue;
    const spend = (byBatch.get(b.id) ?? []).filter((t) => { const k = t.categoryId ? kind.get(t.categoryId) : 'variable'; return k === 'fixed' || k === 'variable' || k === undefined; });
    const inCount = spend.filter((t) => t.amount > 0).length;
    const inSum = spend.filter((t) => t.amount > 0).reduce((s, t) => s + t.amount, 0);
    const outSum = -spend.filter((t) => t.amount < 0).reduce((s, t) => s + t.amount, 0);
    if (inCount >= 2 && inSum > outSum) out.push({ batch: b, account, purchasesAsMoneyIn: inCount });
  }
  return out;
}

/** Every transaction of an import with money in and out switched. */
export function switchedImport(transactions: Transaction[], batchId: ID, now: string): Transaction[] {
  return transactions.filter((t) => t.importBatchId === batchId).map((t) => ({ ...t, amount: -t.amount, updatedAt: now }));
}

export interface RepeatImport { older: ImportBatch; newer: ImportBatch; account: Account }

const days = (a: string, b: string) => (Date.parse(b) - Date.parse(a)) / 86400000;

/**
 * The same statement imported twice into one account (for example once by an older version that
 * read it wrong, then again after a fix). Its transactions are then counted twice, or cancel each
 * other out when the first read had money in and out swapped. Pairs of bank/card imports whose
 * dates overlap by more than half.
 */
export function repeatedImports(batches: ImportBatch[], accounts: Account[]): RepeatImport[] {
  const out: RepeatImport[] = [];
  const list = batches
    .filter((b) => b.docType !== 'income' && b.docType !== 'investment' && b.periodStart && b.periodEnd && b.transactionCount > 0)
    .sort((x, y) => x.importedAt.localeCompare(y.importedAt));
  const used = new Set<ID>();
  for (let j = 0; j < list.length; j++) {
    for (let i = 0; i < j; i++) {
      const a = list[i]!, b = list[j]!;
      if (a.accountId !== b.accountId || used.has(a.id) || used.has(b.id)) continue;
      const overlap = days(a.periodStart! > b.periodStart! ? a.periodStart! : b.periodStart!, a.periodEnd! < b.periodEnd! ? a.periodEnd! : b.periodEnd!) + 1;
      const shorter = Math.min(days(a.periodStart!, a.periodEnd!), days(b.periodStart!, b.periodEnd!)) + 1;
      const account = accounts.find((x) => x.id === a.accountId);
      if (account && overlap > shorter / 2) { out.push({ older: a, newer: b, account }); used.add(a.id); used.add(b.id); }
    }
  }
  return out;
}
