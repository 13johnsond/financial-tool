/** Per-card minimum payment rule: defaults, plain-language description and a quick estimate. */
import type { Account, Cents, MinimumPaymentRule } from './types';
import { DEFAULT_MINIMUM_RULE, minimumPayment, monthlyRate } from '../modules/calculators/engine/payoff';
import { roundCents } from '../modules/calculators/engine/money';
import { locale, t } from './i18n';

export { DEFAULT_MINIMUM_RULE };

/** The card's own rule, or the default guess when it has none. */
export function ruleFor(a: Pick<Account, 'minimumRule'> | undefined): MinimumPaymentRule {
  return a?.minimumRule ?? DEFAULT_MINIMUM_RULE;
}

/** "1% of the balance + interest, at least $35" */
export function describeMinimumRule(rule: MinimumPaymentRule, money: (c: Cents) => string): string {
  const pct = rule.percentOfBalance.toLocaleString(locale());
  const base = rule.plusInterest
    ? t('{pct}% of the balance + interest', { pct })
    : t('{pct}% of the balance', { pct });
  return rule.floor > 0 ? t('{rule}, at least {floor}', { rule: base, floor: money(rule.floor) }) : base;
}

/** Minimum due next month on `balance` at `apr`, using the same math as the payoff plan. */
export function estimateMinimum(balance: Cents, apr: number, rule: MinimumPaymentRule): Cents {
  if (balance <= 0) return 0;
  const interest = roundCents(balance * monthlyRate(Math.min(100, Math.max(0, apr))));
  return minimumPayment(balance + interest, interest, rule);
}
