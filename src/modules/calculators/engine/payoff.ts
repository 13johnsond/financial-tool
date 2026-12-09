/**
 * Credit card payment plans: minimum payments, fixed payments, "pay off by a
 * target date", and multi-card avalanche / snowball plans.
 *
 * Each simulated month: interest accrues on the balance carried in, then the
 * payment is applied at the end of the month. APR is an annual percentage
 * (24.99 means 24.99%). Money is integer cents.
 */
import { type Cents, assertCents, percentToDecimal, roundCents } from "./money";

/**
 * How a month's interest is computed.
 * - "dailyCompound": (1 + APR/365)^(365/12) - 1 per month. Closest to how
 *   most issuers bill (daily rate, compounding daily) on a steady balance.
 * - "simpleMonthly": APR / 12 per month. Matches textbook amortization and
 *   most online payoff calculators.
 */
export type InterestModel = "dailyCompound" | "simpleMonthly";

export function monthlyRate(aprPercent: number, model: InterestModel = "dailyCompound"): number {
  const apr = percentToDecimal("apr", aprPercent);
  return model === "simpleMonthly" ? apr / 12 : Math.pow(1 + apr / 365, 365 / 12) - 1;
}

/**
 * Minimum payment formula. Issuers differ; the common US shapes are
 * "1% of balance + this month's interest, at least $25-$40" and
 * "2-3% of balance, at least $25-$40". The card's agreement has the exact rule.
 */
export interface MinimumPaymentRule {
  /** Percent of the balance, e.g. 1 for 1%. */
  percentOfBalance: number;
  /** Add the month's interest on top of the percentage. */
  plusInterest: boolean;
  /** Dollar floor in cents, e.g. 3500 for $35. */
  floor: Cents;
}

/** GUESS: a common issuer rule (1% + interest, $35 floor). Users should check their statement. */
export const DEFAULT_MINIMUM_RULE: MinimumPaymentRule = { percentOfBalance: 1, plusInterest: true, floor: 3500 };

/**
 * Minimum payment due given the balance after this month's interest.
 * Never more than the balance owed.
 */
export function minimumPayment(
  balanceAfterInterest: Cents,
  interestThisMonth: Cents,
  rule: MinimumPaymentRule = DEFAULT_MINIMUM_RULE,
): Cents {
  if (balanceAfterInterest <= 0) return 0;
  const pct = percentToDecimal("percentOfBalance", rule.percentOfBalance);
  const base = rule.plusInterest
    ? roundCents((balanceAfterInterest - interestThisMonth) * pct) + interestThisMonth
    : roundCents(balanceAfterInterest * pct);
  return Math.min(balanceAfterInterest, Math.max(rule.floor, base));
}

/** An intro or promotional rate, e.g. 0% for 15 months, after which `apr` applies. */
export interface PromoRate {
  /** Intro APR percent, usually 0. */
  apr: number;
  /** Months the intro rate still has to run, counting the first simulated month. */
  months: number;
}

export interface CardInput {
  id: string;
  name?: string;
  balance: Cents;
  apr: number;
  promo?: PromoRate;
  minimumRule?: MinimumPaymentRule;
}

/** Monthly rate for a card in a given month (1-based), honouring an intro rate. */
export function cardMonthlyRate(card: Pick<CardInput, 'apr' | 'promo'>, month: number, model: InterestModel = "dailyCompound"): number {
  const p = card.promo;
  if (p && p.months > 0 && month <= p.months) return monthlyRate(p.apr, model);
  return monthlyRate(card.apr, model);
}

export interface MonthRow {
  month: number; // 1-based
  startingBalance: Cents;
  interest: Cents;
  payment: Cents;
  endingBalance: Cents;
}

export interface PayoffResult {
  paidOff: boolean;
  /** Months until the balance reaches zero (or the cap if it never does). */
  months: number;
  totalInterest: Cents;
  totalPaid: Cents;
  schedule: MonthRow[];
  /** Set when the plan cannot pay off the card, e.g. payment <= interest. */
  warning?: string;
}

export type SinglePlan =
  | { kind: "minimum" }
  | { kind: "fixed"; payment: Cents }
  | { kind: "targetMonths"; months: number };

export interface SimOptions {
  interestModel?: InterestModel;
  /** Safety cap on simulated months. Default 600 (50 years). */
  maxMonths?: number;
}

/**
 * Level monthly payment that pays off `balance` in exactly `months` months
 * (standard amortization formula, rounded up to the cent so it never falls short).
 * P = B * r / (1 - (1 + r)^-n)
 */
export function paymentForMonths(balance: Cents, aprPercent: number, months: number, model: InterestModel = "dailyCompound"): Cents {
  assertCents("balance", balance);
  if (!Number.isInteger(months) || months < 1) throw new RangeError("months must be a whole number >= 1");
  if (balance <= 0) return 0;
  const r = monthlyRate(aprPercent, model);
  if (r === 0) return Math.ceil(balance / months);
  return Math.ceil(balance * r / (1 - Math.pow(1 + r, -months)) - 1e-9);
}

/**
 * Closed-form number of months to pay off with a fixed payment (fractional),
 * n = -ln(1 - rB/P) / ln(1 + r). Infinity when the payment does not cover interest.
 * Used to cross-check the simulation.
 */
export function monthsToPayOff(balance: Cents, aprPercent: number, payment: Cents, model: InterestModel = "dailyCompound"): number {
  if (balance <= 0) return 0;
  const r = monthlyRate(aprPercent, model);
  if (r === 0) return balance / payment;
  const x = 1 - (r * balance) / payment;
  if (x <= 0) return Infinity;
  return -Math.log(x) / Math.log(1 + r);
}

export function simulateCard(card: CardInput, plan: SinglePlan, opts: SimOptions = {}): PayoffResult {
  const model = opts.interestModel ?? "dailyCompound";
  assertCents("balance", card.balance);
  const fixed =
    plan.kind === "fixed" ? plan.payment
    : plan.kind === "targetMonths" ? paymentForMonths(card.balance, card.apr, plan.months, model)
    : undefined;
  if (fixed !== undefined) assertCents("payment", fixed);
  return simulateCards([card], (cards, mins) => {
    const c = cards[0]!;
    return [fixed === undefined ? mins[0]! : Math.min(c.owed, Math.max(fixed, 0))];
  }, opts).cards[0]!;
}

export type Strategy = "avalanche" | "snowball";

export interface MultiPlanResult {
  paidOff: boolean;
  months: number;
  totalInterest: Cents;
  totalPaid: Cents;
  /** Order cards are targeted for extra payments at the start (avalanche re-checks each month for intro rates). */
  order: string[];
  cards: Array<PayoffResult & { id: string; paidOffMonth?: number }>;
  /** Total paid across all cards per month, index 0 = month 1. */
  monthlyPayments: Cents[];
  /** Total owed across all cards at the end of each month. */
  monthlyBalances: Cents[];
  warning?: string;
}

/**
 * Pay several cards from one monthly budget. Every card gets its minimum;
 * all money left over goes to the target card (highest APR for avalanche,
 * smallest balance for snowball), and when a card is paid off its payment
 * rolls to the next one.
 */
export function planMultipleCards(cards: CardInput[], monthlyBudget: Cents, strategy: Strategy, opts: SimOptions = {}): MultiPlanResult {
  assertCents("monthlyBudget", monthlyBudget);
  // Snowball order is fixed at the start (smallest starting balance first), like most guides describe.
  // Avalanche targets the card with the highest rate *this month*, so a card in a 0% intro period
  // waits until its intro rate ends. Without intro rates that is the same as a fixed APR order.
  const model = opts.interestModel ?? "dailyCompound";
  const order = [...cards].sort((a, b) =>
    strategy === "avalanche"
      ? cardMonthlyRate(b, 1, model) - cardMonthlyRate(a, 1, model) || b.apr - a.apr || a.balance - b.balance
      : a.balance - b.balance || b.apr - a.apr,
  ).map((c) => c.id);
  const rank = new Map(order.map((id, i) => [id, i]));
  const result = simulateCards(cards, (state, mins, month) => {
    const pay = mins.slice();
    let left = monthlyBudget - pay.reduce((s, v) => s + v, 0);
    const byRank = (a: number, b: number) => rank.get(state[a]!.id)! - rank.get(state[b]!.id)!;
    const idx = state.map((_, i) => i).sort(strategy === "avalanche"
      ? (a, b) => cardMonthlyRate(cards[b]!, month, model) - cardMonthlyRate(cards[a]!, month, model) || cards[b]!.apr - cards[a]!.apr || byRank(a, b)
      : byRank);
    for (const i of idx) {
      if (left <= 0) break;
      const extra = Math.min(left, state[i]!.owed - pay[i]!);
      pay[i]! += extra;
      left -= extra;
    }
    return pay;
  }, opts);
  const totalMin = cards.length ? firstMonthMinimums(cards, opts).reduce((s, v) => s + v, 0) : 0;
  if (monthlyBudget < totalMin) {
    result.warning = `Budget is less than the first month's minimum payments (${totalMin} cents). Minimums are paid anyway; the plan uses more than the budget.`;
  }
  return { ...result, order };
}

function firstMonthMinimums(cards: CardInput[], opts: SimOptions): Cents[] {
  const model = opts.interestModel ?? "dailyCompound";
  return cards.map((c) => {
    const interest = c.balance > 0 ? roundCents(c.balance * cardMonthlyRate(c, 1, model)) : 0;
    return minimumPayment(c.balance + interest, interest, c.minimumRule);
  });
}

interface LiveCard { id: string; owed: Cents }

/** Shared month loop. `decide` returns the payment for each card this month. */
function simulateCards(
  cards: CardInput[],
  decide: (state: LiveCard[], minimums: Cents[], month: number) => Cents[],
  opts: SimOptions,
): Omit<MultiPlanResult, "order"> {
  const model = opts.interestModel ?? "dailyCompound";
  const maxMonths = opts.maxMonths ?? 600;
  for (const c of cards) { monthlyRate(c.apr, model); if (c.promo) monthlyRate(c.promo.apr, model); } // validate rates up front
  const state: LiveCard[] = cards.map((c) => { assertCents("balance", c.balance); return { id: c.id, owed: c.balance }; });
  const out = cards.map((c) => ({
    id: c.id, paidOff: c.balance <= 0, months: 0, totalInterest: 0, totalPaid: 0,
    schedule: [] as MonthRow[], paidOffMonth: c.balance <= 0 ? 0 : undefined as number | undefined, warning: undefined as string | undefined,
  }));
  const monthlyPayments: Cents[] = [];
  const monthlyBalances: Cents[] = [];
  let month = 0;
  let stuck = 0;

  while (state.some((s) => s.owed > 0) && month < maxMonths) {
    month++;
    const totalBefore = state.reduce((s, c) => s + Math.max(0, c.owed), 0);
    const interest = state.map((s, i) => (s.owed > 0 ? roundCents(s.owed * cardMonthlyRate(cards[i]!, month, model)) : 0));
    const starting = state.map((s) => s.owed);
    state.forEach((s, i) => { s.owed += interest[i]!; });
    const mins = state.map((s, i) => minimumPayment(s.owed, interest[i]!, cards[i]!.minimumRule));
    const pay = decide(state, mins, month).map((p, i) => Math.min(Math.max(0, p), Math.max(0, state[i]!.owed)));
    let monthTotal = 0;
    state.forEach((s, i) => {
      if (starting[i]! <= 0 && pay[i] === 0) return;
      s.owed -= pay[i]!;
      monthTotal += pay[i]!;
      const o = out[i]!;
      o.totalInterest += interest[i]!;
      o.totalPaid += pay[i]!;
      o.schedule.push({ month, startingBalance: starting[i]!, interest: interest[i]!, payment: pay[i]!, endingBalance: s.owed });
      if (s.owed <= 0 && o.paidOffMonth === undefined) { o.paidOff = true; o.paidOffMonth = month; o.months = month; }
    });
    monthlyPayments.push(monthTotal);
    const totalAfter = state.reduce((s, c) => s + Math.max(0, c.owed), 0);
    monthlyBalances.push(totalAfter);
    const promoRunning = cards.some((c) => c.promo && month <= c.promo.months);
    stuck = totalAfter >= totalBefore && !promoRunning ? stuck + 1 : 0;
    if (stuck >= 3) break; // payments are not covering interest
  }

  for (const o of out) {
    if (!o.paidOff) {
      o.months = month;
      o.warning = stuck >= 3
        ? "The payment does not cover the interest, so this balance never goes down."
        : `Not paid off within ${maxMonths} months.`;
    }
  }
  const paidOff = out.every((o) => o.paidOff);
  return {
    paidOff,
    months: month,
    totalInterest: out.reduce((s, o) => s + o.totalInterest, 0),
    totalPaid: out.reduce((s, o) => s + o.totalPaid, 0),
    cards: out,
    monthlyPayments,
    monthlyBalances,
    warning: paidOff ? undefined : out.find((o) => o.warning)?.warning,
  };
}
