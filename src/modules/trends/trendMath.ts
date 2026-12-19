/**
 * Math behind the Trends screen: cash flow per month, spending by day of the week, card utilization
 * and each category's monthly trend. Pure functions over cents, no DOM, so they are tested in Node.
 *
 * Same rules as the Budget screen: transfers and card payments are not spending, refunds lower
 * their category, transactions with no category count as variable spending.
 */
import { expandSplits } from '../../lib/txExtras';
import type { Account, Category, Cents, ID, ISODate, Transaction } from '../../lib/types';
import { summarizeMonth } from '../import-budget/budgetSummary';
import { addDays, weekStartOf } from '../../lib/period';
import { toBase } from '../../lib/netWorth';
import type { RateTable } from '../calculators/engine/currency';

// ---------- Cash flow ----------

export interface CashFlowMonth { month: string; income: Cents; spending: Cents; net: Cents }

/** Money in (income categories) and spending for each budget month. */
export function cashFlow(months: string[], transactions: Transaction[], categories: Category[], uncategorizedId?: ID): CashFlowMonth[] {
  return months.map((month) => {
    const s = summarizeMonth({ month, transactions, categories, uncategorizedId });
    return { month, income: s.income, spending: s.spending, net: s.income - s.spending };
  });
}

// ---------- Spending by day ----------

/**
 * Spending on each date (money out minus refunds, never below 0 per day). With `variableOnly`, fixed
 * bills (rent, insurance...) are left out: they fall on set dates, so they would hide day-to-day habits.
 */
export function spendingByDate(transactions: Transaction[], categories: Category[], from: ISODate, to: ISODate, variableOnly = false): Map<ISODate, Cents> {
  const kind = new Map(categories.map((c) => [c.id, c.kind]));
  const net = new Map<ISODate, Cents>();
  // Split transactions: only the parts in spending categories count (variableOnly then keeps the variable parts).
  for (const t of expandSplits(transactions)) {
    if (t.date < from || t.date > to) continue;
    const k = t.categoryId ? kind.get(t.categoryId) ?? 'variable' : 'variable';
    if (k === 'income' || k === 'transfer' || (variableOnly && k === 'fixed')) continue;
    net.set(t.date, (net.get(t.date) ?? 0) - t.amount);
  }
  for (const [d, v] of net) if (v < 0) net.set(d, 0);
  return net;
}

export interface HeatWeek { start: ISODate; days: { date: ISODate; spent: Cents | null }[] }
export interface DayHeatmap {
  start: ISODate;
  end: ISODate;
  weeks: HeatWeek[];
  /** JavaScript weekday numbers (0 = Sunday) in the order the columns show them. */
  weekdays: number[];
  /** Average spending per column's weekday over the days shown (days after `end` are not counted). */
  weekdayAverage: Cents[];
  max: Cents;
  /** Column index of the weekday with the highest average, or -1 when nothing was spent. */
  busiest: number;
}

/**
 * The last `weeks` weeks up to `end`, one row per week and one column per weekday (starting on
 * `firstDay`), with the variable spending of each day (fixed bills left out). Days after `end` are null.
 */
export function dayHeatmap(transactions: Transaction[], categories: Category[], end: ISODate, firstDay: number, weeks = 12): DayHeatmap {
  const lastWeek = weekStartOf(end, firstDay);
  const start = addDays(lastWeek, -7 * (weeks - 1));
  const spent = spendingByDate(transactions, categories, start, end, true);
  const out: HeatWeek[] = [];
  const totals = Array<number>(7).fill(0), counts = Array<number>(7).fill(0);
  let max = 0;
  for (let w = 0; w < weeks; w++) {
    const ws = addDays(start, w * 7);
    const days = Array.from({ length: 7 }, (_, i) => {
      const date = addDays(ws, i);
      if (date > end) return { date, spent: null };
      const v = spent.get(date) ?? 0;
      totals[i]! += v; counts[i]!++;
      if (v > max) max = v;
      return { date, spent: v };
    });
    out.push({ start: ws, days });
  }
  const weekdayAverage = totals.map((v, i) => (counts[i] ? Math.round(v / counts[i]!) : 0));
  let busiest = -1;
  weekdayAverage.forEach((v, i) => { if (v > 0 && (busiest < 0 || v > weekdayAverage[busiest]!)) busiest = i; });
  return { start, end, weeks: out, weekdays: Array.from({ length: 7 }, (_, i) => (firstDay + i) % 7), weekdayAverage, max, busiest };
}

/** Shade 0-4 for a heatmap cell: 0 = nothing spent, 4 = the top of the range. */
export function heatLevel(v: Cents, max: Cents): 0 | 1 | 2 | 3 | 4 {
  if (v <= 0 || max <= 0) return 0;
  return Math.min(4, Math.max(1, Math.ceil((v / max) * 4))) as 1 | 2 | 3 | 4;
}

// ---------- Card utilization ----------

export interface CardUse { account: Account; balance: Cents; limit: Cents; ratio: number }

/** Share of the limit used on each open card that has a limit, highest first, plus all of them together. */
export function cardUtilization(accounts: Account[], base: string, rates: RateTable | null): { cards: CardUse[]; overall: number | null; skipped: number } {
  const cards = accounts
    .filter((a) => a.type === 'credit_card' && !a.archived && (a.creditLimit ?? 0) > 0)
    .map((a) => ({ account: a, balance: Math.max(0, a.balance), limit: a.creditLimit!, ratio: Math.max(0, a.balance) / a.creditLimit! }))
    .sort((x, y) => y.ratio - x.ratio);
  let bal = 0, lim = 0, skipped = 0;
  for (const c of cards) {
    const b = toBase(c.balance, c.account.currency, base, rates), l = toBase(c.limit, c.account.currency, base, rates);
    if (b === null || l === null) { skipped++; continue; }
    bal += b; lim += l;
  }
  return { cards, overall: lim > 0 ? bal / lim : null, skipped };
}

/** good under 30% (what credit scoring usually rewards), high from 30%, near the limit from `nearAt`. */
export function utilizationLevel(ratio: number, nearAt = 0.9): 'good' | 'high' | 'near' {
  return ratio >= nearAt ? 'near' : ratio >= 0.3 ? 'high' : 'good';
}

// ---------- Category trends ----------

export interface CategoryTrend {
  categoryId: ID;
  name: string;
  kind: Category['kind'];
  /** Spending in each month, oldest first. */
  values: Cents[];
  total: Cents;
  /** Last month in the list. */
  last: Cents;
  /** Average of the earlier months that had any transactions at all (0 when none). */
  averageBefore: Cents;
}

/** Spending per category per budget month, for the categories with any spending, biggest total first. */
export function categoryTrends(months: string[], transactions: Transaction[], categories: Category[], uncategorizedId?: ID): CategoryTrend[] {
  const summaries = months.map((month) => summarizeMonth({ month, transactions, categories, uncategorizedId }));
  const withData = summaries.map((s) => s.lines.some((l) => l.transactionCount > 0) || s.income > 0);
  const byId = new Map<ID, CategoryTrend>();
  summaries.forEach((s, i) => {
    for (const l of s.lines) {
      const tr = byId.get(l.categoryId) ?? { categoryId: l.categoryId, name: l.name, kind: l.kind, values: months.map(() => 0), total: 0, last: 0, averageBefore: 0 };
      tr.values[i] = Math.max(0, l.spent);
      byId.set(l.categoryId, tr);
    }
  });
  const earlier = withData.slice(0, -1).filter(Boolean).length;
  return [...byId.values()]
    .map((tr) => {
      const total = tr.values.reduce((a, b) => a + b, 0);
      const before = tr.values.slice(0, -1).reduce((a, b) => a + b, 0);
      return { ...tr, total, last: tr.values[tr.values.length - 1] ?? 0, averageBefore: earlier ? Math.round(before / earlier) : 0 };
    })
    .filter((tr) => tr.total > 0)
    .sort((a, b) => b.total - a.total);
}
