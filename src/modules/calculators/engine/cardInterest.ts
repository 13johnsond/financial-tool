/**
 * Credit card interest accrual.
 *
 * Most US card issuers use the "average daily balance (including new
 * purchases)" method with a daily periodic rate (DPR) of APR / 365, and many
 * compound daily (yesterday's interest is part of today's balance). Both
 * variants are offered here; the issuer's cardholder agreement says which one
 * a given card uses.
 *
 * APR is an annual percentage: 24.99 means 24.99%.
 */
import { type Cents, assertCents, percentToDecimal, roundCents } from "./money";

export type AccrualMethod = "dailyCompound" | "averageDailyBalance";

export interface CycleTransaction {
  /** Day of the billing cycle the transaction posts, 0 = first day. */
  day: number;
  /** Positive for purchases/fees, negative for payments/credits. */
  amount: Cents;
}

export interface CycleInput {
  startingBalance: Cents;
  apr: number;
  cycleDays: number;
  transactions?: CycleTransaction[];
  method?: AccrualMethod;
  /** Days per year used for the daily rate. Almost always 365. */
  dayCountBasis?: 365 | 360;
  /**
   * True when the previous statement balance was paid in full by its due date
   * and this statement will be too. In that case purchases get the grace
   * period and no interest is charged.
   */
  gracePeriodApplies?: boolean;
}

export interface CycleResult {
  interest: Cents;
  averageDailyBalance: Cents;
  endingBalance: Cents;
  dailyPeriodicRate: number;
}

/** Daily periodic rate as a decimal, e.g. 24.99% APR -> 0.000684658. */
export function dailyPeriodicRate(aprPercent: number, dayCountBasis: 365 | 360 = 365): number {
  return percentToDecimal("apr", aprPercent) / dayCountBasis;
}

export function interestForCycle(input: CycleInput): CycleResult {
  const {
    startingBalance,
    apr,
    cycleDays,
    transactions = [],
    method = "averageDailyBalance",
    dayCountBasis = 365,
    gracePeriodApplies = false,
  } = input;
  assertCents("startingBalance", startingBalance);
  if (!Number.isInteger(cycleDays) || cycleDays < 1 || cycleDays > 62) {
    throw new RangeError(`cycleDays must be 1-62, got ${cycleDays}`);
  }
  for (const t of transactions) {
    assertCents("transaction amount", t.amount);
    if (!Number.isInteger(t.day) || t.day < 0 || t.day >= cycleDays) {
      throw new RangeError(`transaction day must be 0-${cycleDays - 1}, got ${t.day}`);
    }
  }

  const dpr = dailyPeriodicRate(apr, dayCountBasis);
  const byDay = new Map<number, Cents>();
  for (const t of transactions) byDay.set(t.day, (byDay.get(t.day) ?? 0) + t.amount);

  let principal = startingBalance; // cents, excludes accrued interest
  let accrued = 0; // fractional cents
  let sumDailyBalances = 0;

  for (let d = 0; d < cycleDays; d++) {
    principal += byDay.get(d) ?? 0;
    const balance = method === "dailyCompound" ? principal + accrued : principal;
    sumDailyBalances += balance;
    if (balance > 0) accrued += balance * dpr;
  }

  const adb = sumDailyBalances / cycleDays;
  let interest: Cents =
    method === "dailyCompound" ? roundCents(accrued) : roundCents(Math.max(0, adb) * dpr * cycleDays);
  if (gracePeriodApplies) interest = 0;

  return {
    interest,
    averageDailyBalance: roundCents(adb),
    endingBalance: principal + interest,
    dailyPeriodicRate: dpr,
  };
}

/** Quick estimate of one month's interest on a balance that does not change. */
export function estimateMonthlyInterest(balance: Cents, apr: number, days = 30): Cents {
  return interestForCycle({ startingBalance: balance, apr, cycleDays: days }).interest;
}
