/**
 * Savings goals: how much to save each month to reach a target by a date,
 * and when you reach it at a given monthly amount.
 *
 * Matches the forecast: each month the balance grows at the account's APY
 * (monthly rate (1 + APY)^(1/12) - 1, rounded to the cent), then that
 * month's saving is added at the end of the month.
 */
import { type Cents, assertCents, percentToDecimal, roundCents } from "./money";

function monthlyGrowth(apyPercent: number): number {
  return Math.pow(1 + percentToDecimal("apy", apyPercent, 0, 100), 1 / 12) - 1;
}

/** Balance after `months` months of saving `monthly` (same rounding as the forecast). */
export function balanceAfter(current: Cents, monthly: Cents, months: number, apyPercent = 0): Cents {
  const r = monthlyGrowth(apyPercent);
  let b = current;
  for (let i = 0; i < months; i++) b += roundCents(b * r) + monthly;
  return b;
}

/**
 * Smallest monthly saving (whole cents) that reaches `target` within `months` months.
 * Closed form P = (T - C(1+r)^n) * r / ((1+r)^n - 1), then nudged up a cent at a time
 * if month-by-month rounding leaves it short.
 */
export function monthlyForGoal(target: Cents, current: Cents, months: number, apyPercent = 0): Cents {
  assertCents("target", target);
  assertCents("current", current);
  if (!Number.isInteger(months) || months < 1) throw new RangeError("months must be a whole number >= 1");
  const r = monthlyGrowth(apyPercent);
  const g = Math.pow(1 + r, months);
  const need = target - current * g;
  if (need <= 0 && balanceAfter(current, 0, months, apyPercent) >= target) return 0;
  let p = Math.max(0, Math.ceil(r === 0 ? need / months : (need * r) / (g - 1)));
  while (balanceAfter(current, p, months, apyPercent) < target) p++;
  return p;
}

/** Months until the goal is reached at `monthly` a month, or null if not within `maxMonths`. */
export function monthsToGoal(target: Cents, current: Cents, monthly: Cents, apyPercent = 0, maxMonths = 1200): number | null {
  assertCents("monthly", monthly);
  if (current >= target) return 0;
  const r = monthlyGrowth(apyPercent);
  let b = current;
  for (let m = 1; m <= maxMonths; m++) {
    b += roundCents(b * r) + monthly;
    if (b >= target) return m;
  }
  return null;
}

/**
 * Number of monthly savings between the start month and the target date's month, inclusive.
 * startMonth and the result use 'YYYY-MM'; e.g. from 2027-01 to 2027-12-31 is 12.
 */
export function monthsUntil(startMonth: string, targetDate: string): number {
  const s = /^(\d{4})-(\d{2})/.exec(startMonth), t = /^(\d{4})-(\d{2})/.exec(targetDate);
  if (!s || !t) throw new RangeError("Expected 'YYYY-MM' dates");
  return (+t[1]! * 12 + +t[2]!) - (+s[1]! * 12 + +s[2]!) + 1;
}
