/**
 * Spending over a longer stretch (the last 12 months, or one calendar year): totals and monthly
 * averages per category, and how one month compares with the average. Pure functions over cents.
 *
 * Decisions (marked GUESS where the user may want otherwise):
 *  - Same rules as the monthly summary: transfers and card payments are not spending, refunds
 *    lower their category, income is counted separately.
 *  - Averages divide by the months that have imported transactions, not by 12, so someone with
 *    3 months of statements sees a real monthly average instead of one that is far too low. GUESS.
 *  - "This month vs. average" compares with the 12 months before it (the month itself is left out,
 *    so a month in progress does not pull its own average down).
 */
import type { Category, Cents, ID, Transaction } from '../../lib/types';
import { summarizeMonth, type MonthSummary } from './budgetSummary';
import { budgetMonthOf } from '../../lib/period';

export interface PeriodCategory {
  categoryId: ID;
  name: string;
  kind: Category['kind'];
  total: Cents;
  /** total / months with data, rounded to the cent. */
  average: Cents;
}

export interface PeriodSummary {
  /** Every month in the period, oldest first ('YYYY-MM'). */
  months: string[];
  /** Months in the period that have at least one transaction. */
  monthsWithData: string[];
  monthly: MonthSummary[];
  spending: Cents;
  income: Cents;
  fixedSpent: Cents;
  variableSpent: Cents;
  averageSpending: Cents;
  averageIncome: Cents;
  /** Average left over (income - spending) per month; negative when overspending. */
  averageNet: Cents;
  /** Categories with spending in the period, biggest total first. */
  categories: PeriodCategory[];
  /** The month with the most spending, if any. */
  biggestMonth?: { month: string; spending: Cents };
}

export function shiftMonth(month: string, by: number): string {
  const [y, m] = month.split('-').map(Number) as [number, number];
  const d = new Date(y, m - 1 + by, 1);
  return `${d.getFullYear()}-${String(d.getMonth() + 1).padStart(2, '0')}`;
}

/** The 12 months ending with `endMonth`, oldest first. */
export function last12Months(endMonth: string): string[] {
  return Array.from({ length: 12 }, (_, i) => shiftMonth(endMonth, i - 11));
}

/** January to December of a year, oldest first. */
export function yearMonths(year: string): string[] {
  return Array.from({ length: 12 }, (_, i) => `${year}-${String(i + 1).padStart(2, '0')}`);
}

/**
 * Years that have transactions, newest first. A year is its 12 budget months, so with budget months
 * named after the next month (start day after the 15th) a purchase on Dec 20 belongs to next year.
 */
export function yearsWithData(transactions: Transaction[]): string[] {
  return [...new Set(transactions.map((t) => budgetMonthOf(t.date).slice(0, 4)))].filter((y) => /^\d{4}$/.test(y)).sort().reverse();
}

export function summarizePeriod(args: {
  months: string[];
  transactions: Transaction[];
  categories: Category[];
  uncategorizedId?: ID;
}): PeriodSummary {
  const { months, transactions, categories } = args;
  const inPeriod = new Set(months);
  const have = new Set(transactions.map((t) => budgetMonthOf(t.date)).filter((m) => inPeriod.has(m)));
  const monthsWithData = months.filter((m) => have.has(m));
  const monthly = months.map((month) => summarizeMonth({ month, transactions, categories, uncategorizedId: args.uncategorizedId }));
  const n = monthsWithData.length;
  const avg = (v: number) => (n ? Math.round(v / n) : 0);

  const byCat = new Map<ID, PeriodCategory>();
  for (const s of monthly) {
    for (const l of s.lines) {
      if (l.spent <= 0) continue;
      const c = byCat.get(l.categoryId) ?? { categoryId: l.categoryId, name: l.name, kind: l.kind, total: 0, average: 0 };
      c.total += l.spent;
      byCat.set(l.categoryId, c);
    }
  }
  const cats = [...byCat.values()].map((c) => ({ ...c, average: avg(c.total) })).sort((a, b) => b.total - a.total);

  const sum = (f: (s: MonthSummary) => number) => monthly.reduce((a, s) => a + f(s), 0);
  const spending = sum((s) => s.spending);
  const income = sum((s) => s.income);
  let biggestMonth: PeriodSummary['biggestMonth'];
  for (const s of monthly) if (s.spending > 0 && (!biggestMonth || s.spending > biggestMonth.spending)) biggestMonth = { month: s.month, spending: s.spending };

  return {
    months,
    monthsWithData,
    monthly,
    spending,
    income,
    fixedSpent: sum((s) => s.fixedSpent),
    variableSpent: sum((s) => s.variableSpent),
    averageSpending: avg(spending),
    averageIncome: avg(income),
    averageNet: avg(income - spending),
    categories: cats,
    biggestMonth,
  };
}

export interface VsAverageRow {
  categoryId: ID;
  name: string;
  thisMonth: Cents;
  average: Cents;
  /** thisMonth - average: positive = spent more than usual. */
  diff: Cents;
}

/**
 * How each category's spending in `month` compares with its monthly average over the 12 months
 * before. Categories with neither spending this month nor an average are left out. Biggest
 * difference (either way) first. `basis` is how many earlier months had data (0 = nothing to compare).
 */
export function compareWithAverage(args: {
  month: string;
  transactions: Transaction[];
  categories: Category[];
  uncategorizedId?: ID;
}): { basis: number; total: { thisMonth: Cents; average: Cents }; rows: VsAverageRow[] } {
  const now = summarizeMonth({ month: args.month, transactions: args.transactions, categories: args.categories, uncategorizedId: args.uncategorizedId });
  const before = summarizePeriod({ ...args, months: last12Months(shiftMonth(args.month, -1)) });
  const basis = before.monthsWithData.length;
  if (!basis) return { basis, total: { thisMonth: now.spending, average: 0 }, rows: [] };
  const avgById = new Map(before.categories.map((c) => [c.categoryId, c]));
  const ids = new Set<ID>([...now.lines.filter((l) => l.spent > 0).map((l) => l.categoryId), ...avgById.keys()]);
  const nameOf = new Map(now.lines.map((l) => [l.categoryId, l.name]));
  const rows: VsAverageRow[] = [];
  for (const id of ids) {
    const thisMonth = now.lines.find((l) => l.categoryId === id)?.spent ?? 0;
    const average = avgById.get(id)?.average ?? 0;
    if (!thisMonth && !average) continue;
    rows.push({ categoryId: id, name: nameOf.get(id) ?? avgById.get(id)?.name ?? id, thisMonth, average, diff: thisMonth - average });
  }
  rows.sort((a, b) => Math.abs(b.diff) - Math.abs(a.diff) || b.thisMonth - a.thisMonth);
  return { basis, total: { thisMonth: now.spending, average: before.averageSpending }, rows };
}
