/**
 * Rent calculators: how much rent you can afford, what a lease really costs
 * per month, and how to split rent between roommates. Money is integer cents.
 */
import { type Cents, assertCents, percentToDecimal, roundCents } from "./money";

export interface AffordabilityInput {
  /** Gross (pre-tax) annual income, cents. */
  grossAnnualIncome: Cents;
  /** Take-home pay per month, cents. Optional; enables the 50/30/20 check. */
  netMonthlyIncome?: Cents;
  /** Required monthly debt payments (cards, car, student loans), cents. */
  monthlyDebtPayments?: Cents;
  /** Expected monthly utilities + renter's insurance, cents. Counted as housing in the 50/30/20 check. */
  monthlyHousingExtras?: Cents;
}

export interface AffordabilityRule {
  id: "thirtyPercent" | "fortyTimes" | "debtToIncome36" | "fiftyThirtyTwenty";
  label: string;
  maxRent: Cents;
  explanation: string;
}

export interface AffordabilityResult {
  rules: AffordabilityRule[];
  /** The lowest (most cautious) of the rules that apply. */
  recommendedMax: Cents;
}

/**
 * Common rules of thumb (not lending standards):
 * - 30% rule: rent <= 30% of gross monthly income.
 * - 40x rule: many landlords require gross annual income >= 40 x monthly rent.
 * - 36% debt-to-income: rent + debt payments <= 36% of gross monthly income.
 * - 50/30/20: needs (rent + housing extras + minimum debt) <= 50% of take-home pay.
 *   GUESS: treating minimum debt payments as "needs" is one common reading.
 */
export function rentAffordability(input: AffordabilityInput): AffordabilityResult {
  const { grossAnnualIncome, netMonthlyIncome, monthlyDebtPayments = 0, monthlyHousingExtras = 0 } = input;
  assertCents("grossAnnualIncome", grossAnnualIncome);
  assertCents("monthlyDebtPayments", monthlyDebtPayments);
  assertCents("monthlyHousingExtras", monthlyHousingExtras);
  const grossMonthly = grossAnnualIncome / 12;
  const floorCents = (v: number) => Math.max(0, Math.floor(v + 1e-9));
  const rules: AffordabilityRule[] = [
    {
      id: "thirtyPercent", label: "30% of gross income",
      maxRent: floorCents(grossMonthly * 0.3),
      explanation: "Rent at or under 30% of pre-tax monthly income.",
    },
    {
      id: "fortyTimes", label: "Landlord 40x rule",
      maxRent: floorCents(grossAnnualIncome / 40),
      explanation: "Many landlords want yearly pre-tax income of at least 40 times the monthly rent.",
    },
    {
      id: "debtToIncome36", label: "36% debt-to-income",
      maxRent: floorCents(grossMonthly * 0.36 - monthlyDebtPayments),
      explanation: "Rent plus debt payments at or under 36% of pre-tax monthly income.",
    },
  ];
  if (netMonthlyIncome !== undefined) {
    assertCents("netMonthlyIncome", netMonthlyIncome);
    rules.push({
      id: "fiftyThirtyTwenty", label: "50/30/20 budget",
      maxRent: floorCents(netMonthlyIncome * 0.5 - monthlyHousingExtras - monthlyDebtPayments),
      explanation: "Needs (rent, utilities, minimum debt payments) at or under half of take-home pay.",
    });
  }
  return { rules, recommendedMax: Math.min(...rules.map((r) => r.maxRent)) };
}

export interface LeaseCostInput {
  monthlyRent: Cents;
  leaseMonths: number;
  /** Months of free rent offered as a concession. */
  freeMonths?: number;
  /** Recurring monthly costs: utilities, parking, pet rent, renter's insurance. */
  monthlyExtras?: Cents;
  /** One-time non-refundable costs: broker fee, application fee, move-in fee, movers. */
  oneTimeCosts?: Cents;
  /** Refundable security deposit (shown separately; not a cost if returned). */
  securityDeposit?: Cents;
}

export interface LeaseCostResult {
  /** Rent after free months, spread over the lease. */
  netEffectiveRent: Cents;
  /** Everything (rent, extras, one-time costs) spread over the lease. */
  trueMonthlyCost: Cents;
  totalLeaseCost: Cents;
  /** Cash needed at signing: first month + deposit + one-time costs. */
  upfrontCash: Cents;
}

export function leaseCost(input: LeaseCostInput): LeaseCostResult {
  const { monthlyRent, leaseMonths, freeMonths = 0, monthlyExtras = 0, oneTimeCosts = 0, securityDeposit = 0 } = input;
  for (const [k, v] of Object.entries({ monthlyRent, monthlyExtras, oneTimeCosts, securityDeposit })) assertCents(k, v);
  if (!Number.isInteger(leaseMonths) || leaseMonths < 1) throw new RangeError("leaseMonths must be a whole number >= 1");
  if (freeMonths < 0 || freeMonths > leaseMonths) throw new RangeError("freeMonths must be between 0 and leaseMonths");
  const rentTotal = monthlyRent * (leaseMonths - freeMonths);
  const total = rentTotal + monthlyExtras * leaseMonths + oneTimeCosts;
  return {
    netEffectiveRent: roundCents(rentTotal / leaseMonths),
    trueMonthlyCost: roundCents(total / leaseMonths),
    totalLeaseCost: total,
    upfrontCash: (freeMonths > 0 ? 0 : monthlyRent) + securityDeposit + oneTimeCosts,
  };
}

/**
 * Split a total by weights (equal, by income, by room size...). Uses the
 * largest remainder method so the shares always add up to the exact total.
 */
export function splitByWeights(total: Cents, weights: number[]): Cents[] {
  assertCents("total", total);
  if (weights.length === 0 || weights.some((w) => !(w >= 0)) || weights.every((w) => w === 0)) {
    throw new RangeError("weights must be non-negative with at least one above zero");
  }
  const sum = weights.reduce((s, w) => s + w, 0);
  const raw = weights.map((w) => (total * w) / sum);
  const shares = raw.map(Math.floor);
  let left = total - shares.reduce((s, v) => s + v, 0);
  const order = raw.map((r, i) => [r - Math.floor(r), i] as const).sort((a, b) => b[0] - a[0] || a[1] - b[1]);
  for (let k = 0; left > 0; k++, left--) shares[order[k % order.length]![1]]! += 1;
  return shares;
}

export type SplitMethod = { kind: "equal"; people: number } | { kind: "income"; incomes: Cents[] } | { kind: "roomSize"; squareFeet: number[] };

export function splitRent(total: Cents, method: SplitMethod): Cents[] {
  switch (method.kind) {
    case "equal": return splitByWeights(total, Array(method.people).fill(1));
    case "income": return splitByWeights(total, method.incomes);
    case "roomSize": return splitByWeights(total, method.squareFeet);
  }
}

/** Yearly rent increase applied for `years` renewals, e.g. 3% a year. */
export function rentAfterIncreases(monthlyRent: Cents, increasePercent: number, years: number): Cents {
  const r = percentToDecimal("increasePercent", increasePercent);
  return roundCents(monthlyRent * Math.pow(1 + r, years));
}
