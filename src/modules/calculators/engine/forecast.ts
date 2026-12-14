/**
 * Month-by-month cash flow and net worth forecast.
 *
 * Inputs follow the app's shared types (integer cents, 'YYYY-MM-DD' dates,
 * rates as annual percentages). Output is one row per calendar month.
 */
import { type Cents, assertCents, percentToDecimal, roundCents } from "./money";
import { type ISODate, addMonthsClamped, formatDay, monthStart, parseDate, ymd } from "./dates";
import type { MultiPlanResult } from "./payoff";

export type Frequency = "weekly" | "biweekly" | "semimonthly" | "monthly" | "annual" | "once";

export interface RecurringItem {
  name?: string;
  /** Amount per occurrence, cents, positive. */
  amount: Cents;
  frequency: Frequency;
  /** First occurrence. Sets the weekday for weekly/biweekly, the day for monthly, and the date for annual/once. */
  startDate?: ISODate;
  endDate?: ISODate;
  /**
   * Twice-a-month items only: the two days of the month, 1-31. A day past the
   * month's end means its last day (31 = "last day"). Default [15, 31].
   */
  payDays?: [number, number];
}

export interface IncomeItem extends RecurringItem {
  basis: "gross" | "net";
  /** Gross items only: percent taken for tax on this income. Falls back to `grossIncomeTaxPercent`. */
  taxPercent?: number;
}

export type ForecastAccountType = "checking" | "savings" | "investment" | "retirement" | "credit_card" | "loan" | "cash";

export interface ForecastAccount {
  id: string;
  type: ForecastAccountType;
  /** Cents. Amount held, or amount owed for credit cards and loans. */
  balance: Cents;
  /** Savings: APY. Investment/retirement: expected annual return (user's guess). Percent. */
  apr?: number;
}

export interface Contribution {
  /** Savings, investment or retirement account that receives money from cash each month. */
  accountId: string;
  monthly: Cents;
  /** Only for the first this-many forecast months (e.g. until a savings goal's date). Default: every month. */
  months?: number;
}

export interface ForecastInput {
  /** First forecast month, 'YYYY-MM'. Starting balances are as of the 1st of this month. */
  startMonth: string;
  months: number;
  accounts: ForecastAccount[];
  incomes: IncomeItem[];
  /** Fixed/recurring bills (rent, subscriptions, insurance...). */
  expenses: RecurringItem[];
  /** Expected variable spending per month (groceries, dining...), cents. */
  monthlyVariableSpending?: Cents;
  /**
   * Percent withheld from gross income to estimate take-home pay.
   * GUESS default 25%. Users with net (take-home) income should enter it as net.
   */
  grossIncomeTaxPercent?: number;
  contributions?: Contribution[];
  /** Credit card plan from planMultipleCards/simulateCard. Without one, card balances stay flat and no card payments are counted. */
  debtPlan?: Pick<MultiPlanResult, "monthlyPayments" | "monthlyBalances">;
}

export interface ForecastMonth {
  month: string; // 'YYYY-MM'
  income: Cents;
  expenses: Cents;
  debtPayments: Cents;
  contributions: Cents;
  /** Change in cash this month = income - expenses - debtPayments - contributions. */
  netCashFlow: Cents;
  cash: Cents;
  savings: Cents;
  investments: Cents;
  debt: Cents;
  netWorth: Cents;
  /** True when cash went below zero this month. */
  shortfall: boolean;
}

export interface ForecastResult {
  rows: ForecastMonth[];
  warnings: string[];
}

export const DEFAULT_GROSS_TAX_PERCENT = 25;

/** Dates (day numbers) an item occurs on within [from, to). */
export function occurrences(item: RecurringItem, from: number, to: number, defaultAnchor: number): number[] {
  const anchor = item.startDate ? parseDate(item.startDate) : defaultAnchor;
  const end = item.endDate ? parseDate(item.endDate) : Infinity;
  const lo = Math.max(from, item.startDate ? anchor : -Infinity);
  const hi = Math.min(to, end + 1);
  if (lo >= hi) return [];
  const out: number[] = [];
  const push = (d: number) => { if (d >= lo && d < hi) out.push(d); };
  switch (item.frequency) {
    case "once":
      push(anchor);
      break;
    case "weekly":
    case "biweekly": {
      const step = item.frequency === "weekly" ? 7 : 14;
      let d = anchor + Math.ceil((lo - anchor) / step) * step;
      for (; d < hi; d += step) push(d);
      break;
    }
    case "semimonthly": {
      // Default: the 15th and the last day of the month. Days past the month's end fall on its last day.
      const days = [...new Set(item.payDays ?? [15, 31])].sort((x, y) => x - y);
      for (const d of days) if (!Number.isInteger(d) || d < 1 || d > 31) throw new RangeError("payDays must be 1-31");
      for (let m = monthStart(lo); m < hi; m = monthStart(m, 1)) {
        const last = monthStart(m, 1) - 1;
        for (const d of new Set(days.map((d) => Math.min(m + d - 1, last)))) push(d);
      }
      break;
    }
    case "monthly":
    case "annual": {
      const a = ymd(anchor);
      const step = item.frequency === "monthly" ? 1 : 12;
      // Walk from the anchor's month in steps, clamped to month length.
      const startOffset = (() => {
        const l = ymd(lo);
        const diff = (l.y - a.y) * 12 + (l.m - a.m);
        return Math.floor(diff / step) * step - step;
      })();
      for (let k = startOffset; ; k += step) {
        const d = addMonthsClamped(Date.UTC(a.y, a.m - 1, 1) / 86_400_000, k, a.d);
        if (d >= hi) break;
        push(d);
      }
      break;
    }
  }
  return out;
}

export function forecast(input: ForecastInput): ForecastResult {
  const warnings: string[] = [];
  if (!/^\d{4}-\d{2}$/.test(input.startMonth)) throw new RangeError("startMonth must be 'YYYY-MM'");
  if (!Number.isInteger(input.months) || input.months < 1 || input.months > 600) throw new RangeError("months must be 1-600");
  const first = parseDate(`${input.startMonth}-01`);
  const taxPct = input.grossIncomeTaxPercent ?? DEFAULT_GROSS_TAX_PERCENT;
  const keep = 1 - percentToDecimal("grossIncomeTaxPercent", taxPct);
  const keepFor = (inc: IncomeItem) => inc.taxPercent === undefined ? keep : 1 - percentToDecimal("taxPercent", inc.taxPercent);
  if (input.incomes.some((i) => i.basis === "gross" && i.taxPercent === undefined) && input.grossIncomeTaxPercent === undefined) {
    warnings.push(`Gross income is reduced by an assumed ${DEFAULT_GROSS_TAX_PERCENT}% for taxes. Enter take-home pay or your own rate for a better estimate.`);
  }
  const variable = input.monthlyVariableSpending ?? 0;
  assertCents("monthlyVariableSpending", variable);

  type Bucket = "cash" | "savings" | "investments" | "card" | "loan";
  const bucketOf = (t: ForecastAccountType): Bucket =>
    t === "checking" || t === "cash" ? "cash"
    : t === "savings" ? "savings"
    : t === "investment" || t === "retirement" ? "investments"
    : t === "credit_card" ? "card" : "loan";

  const growth = new Map<string, number>(); // monthly growth rate
  const bal = new Map<string, Cents>();
  for (const a of input.accounts) {
    assertCents(`balance of ${a.id}`, a.balance);
    bal.set(a.id, a.balance);
    const b = bucketOf(a.type);
    if (b === "savings" || b === "investments") {
      // Monthly equivalent of an annual effective rate: (1 + annual)^(1/12) - 1.
      growth.set(a.id, Math.pow(1 + percentToDecimal("apr", a.apr ?? 0, -100, 100), 1 / 12) - 1);
    }
  }
  const contribs = input.contributions ?? [];
  for (const c of contribs) {
    const acct = input.accounts.find((a) => a.id === c.accountId);
    if (!acct || !["savings", "investments"].includes(bucketOf(acct.type))) {
      throw new RangeError(`Contribution account ${c.accountId} must be a savings, investment or retirement account`);
    }
    assertCents("contribution", c.monthly);
  }

  const startingCards = input.accounts.filter((a) => a.type === "credit_card").reduce((s, a) => s + a.balance, 0);
  if (!input.debtPlan && startingCards > 0) {
    warnings.push("No card payment plan was given, so card balances stay the same and no card payments are counted.");
  }
  if (input.accounts.some((a) => a.type === "loan")) {
    warnings.push("Loan balances are held flat. Add loan payments as recurring expenses.");
  }

  const rows: ForecastMonth[] = [];
  for (let i = 0; i < input.months; i++) {
    const from = monthStart(first, i);
    const to = monthStart(first, i + 1);

    let income = 0;
    for (const inc of input.incomes) {
      const n = occurrences(inc, from, to, first).length;
      income += n * (inc.basis === "gross" ? roundCents(inc.amount * keepFor(inc)) : inc.amount);
    }
    let expenses = variable;
    for (const e of input.expenses) expenses += occurrences(e, from, to, first).length * e.amount;

    // Growth on balances carried into the month, then this month's contributions.
    for (const [id, r] of growth) bal.set(id, bal.get(id)! + roundCents(bal.get(id)! * r));
    let contributed = 0;
    for (const c of contribs) {
      if (c.months !== undefined && i >= c.months) continue;
      bal.set(c.accountId, bal.get(c.accountId)! + c.monthly); contributed += c.monthly;
    }

    const debtPayments = input.debtPlan?.monthlyPayments[i] ?? 0;
    const net = income - expenses - debtPayments - contributed;
    // Put the month's cash flow into the first cash account (or a virtual one).
    const cashAcct = input.accounts.find((a) => bucketOf(a.type) === "cash");
    const cashKey = cashAcct?.id ?? "__cash__";
    bal.set(cashKey, (bal.get(cashKey) ?? 0) + net);

    const sum = (b: Bucket) => input.accounts.filter((a) => bucketOf(a.type) === b).reduce((s, a) => s + bal.get(a.id)!, 0);
    const cash = sum("cash") + (cashAcct ? 0 : bal.get(cashKey)!);
    const savings = sum("savings");
    const investments = sum("investments");
    const plan = input.debtPlan;
    const cards = plan ? (plan.monthlyBalances[i] ?? 0) : sum("card");
    const debt = cards + sum("loan");
    const { y, m } = ymd(from);
    rows.push({
      month: `${y}-${String(m).padStart(2, "0")}`,
      income, expenses, debtPayments, contributions: contributed, netCashFlow: net,
      cash, savings, investments, debt,
      netWorth: cash + savings + investments - debt,
      shortfall: cash < 0,
    });
  }
  const firstShort = rows.find((r) => r.shortfall);
  if (firstShort) warnings.push(`Cash goes below zero in ${firstShort.month}.`);
  return { rows, warnings };
}

export { formatDay };
