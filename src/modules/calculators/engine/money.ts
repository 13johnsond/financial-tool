/**
 * Money helpers. All amounts in this module are integer cents to avoid
 * floating point drift (0.1 + 0.2 !== 0.3). Rates (APR, APY, growth) are
 * annual percentages as plain numbers, matching the app's shared types:
 * 24.99 means 24.99%.
 */

export type Cents = number;

/** Round half away from zero to the nearest whole cent. */
export function roundCents(value: number): Cents {
  // The small epsilon guards against values like 1.005 * 100 = 100.49999999.
  const sign = value < 0 ? -1 : 1;
  return sign * Math.round(Math.abs(value) + 1e-9);
}

export function dollarsToCents(dollars: number): Cents {
  return roundCents(dollars * 100);
}

export function centsToDollars(cents: Cents): number {
  return cents / 100;
}

export function assertCents(name: string, value: number): void {
  if (!Number.isInteger(value)) {
    throw new RangeError(`${name} must be a whole number of cents, got ${value}`);
  }
}

/** Validate an annual percentage such as 24.99 and return it as a decimal (0.2499). */
export function percentToDecimal(name: string, value: number, min = 0, max = 100): number {
  if (!Number.isFinite(value) || value < min || value > max) {
    throw new RangeError(`${name} must be a percentage between ${min} and ${max}, got ${value}`);
  }
  return value / 100;
}

/** Days in a calendar month. month is 1-12. */
export function daysInMonth(year: number, month: number): number {
  return new Date(Date.UTC(year, month, 0)).getUTCDate();
}
