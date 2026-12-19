/**
 * Net worth over time: what you own minus what you owe, month by month. Pure functions over cents.
 *
 * Where the numbers come from:
 *  - Snapshots: each time Home or Trends opens, the app saves every account's balance for the current
 *    calendar month (DB setting 'netWorth.month.YYYY-MM', one record per month so syncing two devices
 *    merges months instead of one device's history replacing the other's). A past month keeps the
 *    last balances seen during it.
 *  - Estimates, for months before snapshots began (or accounts added later): worked back from today's
 *    balance through the account's transactions, and from investment statement values. GUESS: an
 *    account with no transactions that far back is counted at its earliest known balance.
 *  - Different currencies are never added up as they are: they are converted with the exchange
 *    rates saved on this device (Currency converter), and left out (and counted) when no rate is saved.
 *  - Archived accounts are left out of new snapshots; deleted accounts are left out of every month.
 */
import type { Account, AccountType, Cents, ImportBatch, ISODate, Transaction } from './types';
import { isLiability } from './money';
import { convert, type RateTable } from '../modules/calculators/engine/currency';

export const NW_PREFIX = 'netWorth.month.';
export const nwKey = (month: string) => `${NW_PREFIX}${month}`;

/** One account's balance in a snapshot: b = balance (owed, for cards and loans), c = currency, t = type. */
export interface SnapBalance { b: Cents; c: string; t: AccountType }
export interface NetWorthSnapshot { month: string; at: ISODate; balances: Record<string, SnapBalance> }

export interface NetWorthPoint {
  month: string;
  assets: Cents;
  debts: Cents;
  net: Cents;
  /** At least one account's balance this month is worked out rather than saved at the time. */
  estimated: boolean;
}

export interface NetWorthHistory {
  points: NetWorthPoint[];
  /** Accounts left out because their currency has no saved exchange rate. */
  skipped: number;
  /** First month with a saved snapshot, if any. Months before it are estimates. */
  firstSnapshot?: string;
}

const pad = (n: number) => String(n).padStart(2, '0');
export const monthOf = (d: ISODate) => d.slice(0, 7);
export function addMonths(month: string, by: number): string {
  const [y, m] = month.split('-').map(Number) as [number, number];
  const d = new Date(y, m - 1 + by, 1);
  return `${d.getFullYear()}-${pad(d.getMonth() + 1)}`;
}
/** Last day of a calendar month. */
export function monthEnd(month: string): ISODate {
  const [y, m] = month.split('-').map(Number) as [number, number];
  return `${month}-${pad(new Date(y, m, 0).getDate())}`;
}
/** Months from `from` to `to`, both included, oldest first. */
export function monthRange(from: string, to: string): string[] {
  const out: string[] = [];
  for (let m = from; m <= to && out.length < 600; m = addMonths(m, 1)) out.push(m);
  return out;
}

/** This month's snapshot of every open account. */
export function takeSnapshot(accounts: Pick<Account, 'id' | 'balance' | 'currency' | 'type' | 'archived'>[], today: ISODate): NetWorthSnapshot {
  const balances: Record<string, SnapBalance> = {};
  for (const a of accounts) if (!a.archived) balances[a.id] = { b: a.balance, c: a.currency, t: a.type };
  return { month: monthOf(today), at: today, balances };
}

/** True when the new snapshot changes nothing (so it need not be written or synced again). */
export function sameSnapshot(a: NetWorthSnapshot | undefined | null, b: NetWorthSnapshot): boolean {
  if (!a || a.month !== b.month) return false;
  const ka = Object.keys(a.balances ?? {}), kb = Object.keys(b.balances);
  if (ka.length !== kb.length) return false;
  return kb.every((k) => { const x = a.balances[k], y = b.balances[k]!; return !!x && x.b === y.b && x.c === y.c && x.t === y.t; });
}

/** Amount in `base`, or null when there is no saved rate for its currency. */
export function toBase(amount: Cents, currency: string, base: string, rates: RateTable | null): Cents | null {
  if (currency === base) return amount;
  if (!rates) return null;
  try { return convert(Math.round(amount), currency, base, rates); } catch { return null; }
}

type Acct = Pick<Account, 'id' | 'balance' | 'balanceAsOf' | 'currency' | 'type' | 'archived'>;

/**
 * An account's balance at the end of each month, worked back from its current balance.
 * Bank accounts: held then = held now - money in since. Cards and loans: owed then = owed now + money in since
 * (a payment lowers what is owed; a purchase, negative, raises it).
 * Investment statements give the value directly: the latest one on or before the month end.
 */
export function estimateBalances(
  account: Acct,
  months: string[],
  transactions: Pick<Transaction, 'accountId' | 'date' | 'amount'>[],
  statementValues: { date: ISODate; value: Cents }[] = [],
): Map<string, Cents> {
  const out = new Map<string, Cents>();
  const asOf = account.balanceAsOf || '9999-12-31';
  const owed = isLiability(account.type);
  const txs = transactions.filter((t) => t.accountId === account.id && t.date <= asOf).sort((a, b) => b.date.localeCompare(a.date));
  const values = [...statementValues].filter((v) => v.date < asOf).sort((a, b) => a.date.localeCompare(b.date));
  // Walk from the newest month back, taking off the transactions that happened after each month end.
  let running = account.balance;
  let i = 0;
  for (const month of [...months].sort().reverse()) {
    const end = monthEnd(month);
    if (end >= asOf) { out.set(month, account.balance); continue; }
    while (i < txs.length && txs[i]!.date > end) { running += owed ? txs[i]!.amount : -txs[i]!.amount; i++; }
    let v = running;
    if (values.length) {
      let pick: { date: ISODate; value: Cents } | undefined;
      for (const sv of values) if (sv.date <= end) pick = sv;
      // Before the first statement: worked back from transactions if it has any, else the first statement's value.
      v = pick ? pick.value : txs.length ? running : values[0]!.value;
    }
    out.set(month, v);
  }
  return out;
}

/** Investment statement values per account, from the import history. */
export function statementValues(batches: Pick<ImportBatch, 'accountId' | 'docType' | 'summary' | 'periodEnd'>[]): Map<string, { date: ISODate; value: Cents }[]> {
  const out = new Map<string, { date: ISODate; value: Cents }[]>();
  for (const b of batches) {
    if (b.docType !== 'investment' || !b.accountId || !b.periodEnd || typeof b.summary?.value !== 'number') continue;
    const list = out.get(b.accountId) ?? [];
    list.push({ date: b.periodEnd, value: b.summary.value });
    out.set(b.accountId, list);
  }
  return out;
}

/** Earliest month that anything is known about: a transaction, an investment statement or a snapshot. */
export function firstDataMonth(transactions: Pick<Transaction, 'date'>[], snapshots: NetWorthSnapshot[], batches: Pick<ImportBatch, 'periodEnd' | 'docType'>[] = []): string | null {
  let first: string | null = null;
  const see = (m: string) => { if (/^\d{4}-\d{2}$/.test(m) && (!first || m < first)) first = m; };
  for (const t of transactions) see(monthOf(t.date));
  for (const s of snapshots) see(s.month);
  for (const b of batches) if (b.docType === 'investment' && b.periodEnd) see(monthOf(b.periodEnd));
  return first;
}

/**
 * Net worth at the end of each month from `from` to the current month, in `base`.
 * Each account uses its saved snapshot for a month when there is one, otherwise the estimate.
 */
export function netWorthHistory(args: {
  accounts: Acct[];
  transactions: Pick<Transaction, 'accountId' | 'date' | 'amount'>[];
  snapshots: NetWorthSnapshot[];
  batches?: Pick<ImportBatch, 'accountId' | 'docType' | 'summary' | 'periodEnd'>[];
  base: string;
  rates: RateTable | null;
  today: ISODate;
  /** Oldest month to show. Missing = the first month with any data. */
  from?: string;
}): NetWorthHistory {
  const now = monthOf(args.today);
  const snaps = new Map(args.snapshots.filter((s) => s && /^\d{4}-\d{2}$/.test(s.month) && s.month <= now).map((s) => [s.month, s]));
  const start = args.from ?? firstDataMonth(args.transactions, args.snapshots, args.batches ?? []) ?? now;
  const months = monthRange(start < now ? start : now, now);
  const values = statementValues(args.batches ?? []);
  const estimates = new Map<string, Map<string, Cents>>();
  const estimateFor = (a: Acct) => {
    let e = estimates.get(a.id);
    if (!e) { e = estimateBalances(a, months, args.transactions, values.get(a.id)); estimates.set(a.id, e); }
    return e;
  };
  const skipped = new Set<string>();
  const points = months.map((month): NetWorthPoint => {
    const snap = month === now ? undefined : snaps.get(month);
    let assets = 0, debts = 0, estimated = false;
    const add = (id: string, bal: Cents, cur: string, type: AccountType) => {
      const v = toBase(bal, cur, args.base, args.rates);
      if (v === null) { skipped.add(id); return; }
      if (isLiability(type)) debts += v; else assets += v;
    };
    for (const a of args.accounts) {
      const s = snap?.balances?.[a.id];
      if (s) { add(a.id, s.b, s.c, s.t); continue; }
      if (month === now) { if (!a.archived) add(a.id, a.balance, a.currency, a.type); continue; }
      // In a saved month, an account missing from it was archived then (leave out) or added later (estimate).
      if (snap && a.archived) continue;
      add(a.id, estimateFor(a).get(month) ?? a.balance, a.currency, a.type);
      estimated = true;
    }
    return { month, assets, debts, net: assets - debts, estimated };
  });
  const saved = [...snaps.keys()].sort();
  return { points, skipped: skipped.size, firstSnapshot: saved[0] };
}

/** Change in net worth from the month before the last point to the last point. */
export function monthChange(points: NetWorthPoint[]): { from: string; change: Cents } | null {
  if (points.length < 2) return null;
  const last = points[points.length - 1]!, prev = points[points.length - 2]!;
  return { from: prev.month, change: last.net - prev.net };
}
