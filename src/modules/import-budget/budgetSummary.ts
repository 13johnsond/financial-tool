/**
 * Monthly spending summary: for each category, budget vs. actual, over budget vs. room left.
 * Pure function over cents.
 *
 * Decisions (marked GUESS where the user may want otherwise):
 *  - Spending in a category = money out minus refunds in that category (a $20 Amazon refund
 *    lowers Shopping). It can go below 0 if refunds exceed purchases; shown as 0 spent.
 *  - Transfers (card payments, moving money between your own accounts) are left out of spending,
 *    because the purchases on the card were already counted. Counting both would double count.
 *  - "Near limit" = 90% or more of a variable budget used by default; the user can change it in Settings.
 *  - Pace: compares spending so far with how far through the month we are, for the current month.
 *  - Months are budget months (lib/period.ts), which can start on any day set in Settings.
 *  - A split transaction counts each part in its own category (lib/txExtras.ts).
 */
import type { Category, Cents, ID, Transaction } from '../../lib/types';
import { budgetMonthOf, monthElapsed } from '../../lib/period';
import { expandSplits } from '../../lib/txExtras';

export type BudgetStatus = 'over' | 'near' | 'ok' | 'no-budget';

export interface CategoryLine {
  categoryId: ID;
  name: string;
  kind: Category['kind'];
  budget: Cents; // 0 = none set
  spent: Cents; // positive number
  remaining: Cents; // budget - spent; negative when over
  percentUsed: number | null; // null when no budget
  status: BudgetStatus;
  /** For the current month only: projected spend by month end at the current pace. */
  projected?: Cents;
  transactionCount: number;
}

export interface MonthSummary {
  month: string; // 'YYYY-MM'
  income: Cents;
  spending: Cents; // fixed + variable (+ unbudgeted)
  fixedSpent: Cents;
  variableSpent: Cents;
  fixedBudget: Cents;
  variableBudget: Cents;
  net: Cents; // income - spending
  lines: CategoryLine[]; // spending categories, biggest problem first
  over: CategoryLine[];
  roomToSpend: CategoryLine[]; // budgeted categories with room left, most room first
  uncategorizedCount: number;
}

export const NEAR_LIMIT = 0.9;
/** Settings choices for the "near limit" warning, in percent. */
export const ALERT_CHOICES = [50, 75, 80, 90, 95];
export const ALERT_KEY = 'budgetAlertPct';

/** The user's warning threshold as a fraction (0.9 = 90%). Bad or missing values fall back to 90%. */
export async function budgetAlertAt(db: { getSetting<T>(key: string, fallback: T): Promise<T> }): Promise<number> {
  const pct = await db.getSetting<number>(ALERT_KEY, NEAR_LIMIT * 100);
  return typeof pct === 'number' && pct > 0 && pct <= 100 ? pct / 100 : NEAR_LIMIT;
}

export function summarizeMonth(args: {
  month: string; // 'YYYY-MM'
  transactions: Transaction[];
  categories: Category[];
  /** Account ids to include. Default: all. */
  accountIds?: Set<ID>;
  /** Today's date 'YYYY-MM-DD', used for pace in the current month. */
  today?: string;
  uncategorizedId?: ID;
  /** Warn ("near") once this share of a variable budget is used. Default 0.9. */
  nearLimit?: number;
}): MonthSummary {
  const { month, categories } = args;
  const byId = new Map(categories.map((c) => [c.id, c]));
  const net = new Map<ID, Cents>(); // signed sum per category
  const counts = new Map<ID, number>();
  let income = 0;
  let uncategorizedCount = 0;

  for (const t of expandSplits(args.transactions)) {
    if (budgetMonthOf(t.date) !== month) continue;
    if (args.accountIds && !args.accountIds.has(t.accountId)) continue;
    const cat = t.categoryId ? byId.get(t.categoryId) : undefined;
    if (!cat || t.categoryId === args.uncategorizedId) uncategorizedCount++;
    const kind = cat?.kind ?? 'variable';
    if (kind === 'transfer') continue;
    if (kind === 'income') { income += t.amount; continue; }
    const id = cat?.id ?? '__none__';
    net.set(id, (net.get(id) ?? 0) + t.amount);
    counts.set(id, (counts.get(id) ?? 0) + 1);
  }

  // Pace: fraction of the month elapsed, only for the month containing `today`.
  const elapsed = args.today ? monthElapsed(month, args.today) : null;

  const lines: CategoryLine[] = [];
  const spendCats = categories.filter((c) => (c.kind === 'fixed' || c.kind === 'variable') && !c.archived);
  const ids = new Set<ID>([...spendCats.map((c) => c.id), ...net.keys()]);
  for (const id of ids) {
    const c = byId.get(id);
    if (c && c.archived && !net.has(id)) continue;
    const spent = Math.max(0, -(net.get(id) ?? 0));
    const budget = c?.monthlyBudget ?? 0;
    const pct = budget > 0 ? spent / budget : null;
    const kind = c?.kind ?? 'variable';
    // A fixed bill landing exactly on budget is expected, so "near" is only for variable spending.
    const status: BudgetStatus =
      budget <= 0 ? 'no-budget' : spent > budget ? 'over' : kind === 'variable' && pct! >= (args.nearLimit ?? NEAR_LIMIT) ? 'near' : 'ok';
    const line: CategoryLine = {
      categoryId: id,
      name: c?.name ?? 'Uncategorized',
      kind,
      budget,
      spent,
      remaining: budget - spent,
      percentUsed: pct === null ? null : Math.round(pct * 1000) / 10,
      status,
      transactionCount: counts.get(id) ?? 0,
    };
    // Projection only makes sense for variable spending; fixed bills land once a month.
    if (elapsed && elapsed > 0 && line.kind === 'variable') line.projected = Math.round(spent / elapsed);
    lines.push(line);
  }

  const rank: Record<BudgetStatus, number> = { over: 0, near: 1, ok: 2, 'no-budget': 3 };
  lines.sort((a, b) => rank[a.status] - rank[b.status] || a.remaining - b.remaining || b.spent - a.spent);

  const sum = (f: (l: CategoryLine) => boolean, v: (l: CategoryLine) => number) => lines.filter(f).reduce((s, l) => s + v(l), 0);
  const fixedSpent = sum((l) => l.kind === 'fixed', (l) => l.spent);
  const variableSpent = sum((l) => l.kind !== 'fixed', (l) => l.spent);
  const spending = fixedSpent + variableSpent;

  return {
    month,
    income,
    spending,
    fixedSpent,
    variableSpent,
    fixedBudget: sum((l) => l.kind === 'fixed', (l) => l.budget),
    variableBudget: sum((l) => l.kind !== 'fixed', (l) => l.budget),
    net: income - spending,
    lines,
    over: lines.filter((l) => l.status === 'over'),
    roomToSpend: lines.filter((l) => l.budget > 0 && l.remaining > 0).sort((a, b) => b.remaining - a.remaining),
    uncategorizedCount,
  };
}

/** Average monthly spend per category over past months, to suggest starting budgets. */
export function suggestBudgets(transactions: Transaction[], categories: Category[], months: string[]): Map<ID, Cents> {
  const out = new Map<ID, Cents>();
  if (!months.length) return out;
  const kinds = new Map(categories.map((c) => [c.id, c.kind]));
  const monthSet = new Set(months);
  for (const t of expandSplits(transactions)) {
    if (!t.categoryId || !monthSet.has(budgetMonthOf(t.date))) continue;
    const k = kinds.get(t.categoryId);
    if (k !== 'fixed' && k !== 'variable') continue;
    out.set(t.categoryId, (out.get(t.categoryId) ?? 0) - t.amount);
  }
  for (const [id, total] of out) {
    // Round up to the next $5 so the suggestion is a friendly number.
    out.set(id, Math.max(0, Math.ceil(total / months.length / 500) * 500));
  }
  return out;
}
