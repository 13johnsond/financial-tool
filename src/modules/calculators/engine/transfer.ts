/**
 * Balance transfer planner: is moving a card balance to a 0% (or low) intro
 * rate card worth the transfer fee, and what do you need to pay each month
 * to clear it before the intro rate ends?
 *
 * Not modeled: "deferred interest" store-card promos (where all back interest
 * is charged if anything is left at the end), and new purchases on either card.
 */
import { type Cents, assertCents, percentToDecimal, roundCents } from "./money";
import { type InterestModel, type PayoffResult, paymentForMonths, simulateCard } from "./payoff";

export interface TransferInput {
  balance: Cents;
  /** APR on the card you would move the balance from. */
  currentApr: number;
  /** Transfer fee percent, commonly 3-5. */
  feePercent: number;
  /** Smallest fee in cents, from the offer's terms. Default 0 (no minimum). */
  minimumFee?: Cents;
  /** Intro APR on the new card, usually 0. */
  promoApr?: number;
  promoMonths: number;
  /** APR after the intro period ends. */
  goToApr: number;
  /** What you plan to pay each month (same amount in both scenarios). */
  monthlyPayment: Cents;
  interestModel?: InterestModel;
}

export interface TransferResult {
  fee: Cents;
  /** Balance on the new card after the fee is added. */
  transferredBalance: Cents;
  /** Keep the balance where it is and pay `monthlyPayment`. */
  stay: PayoffResult;
  /** Move it and pay `monthlyPayment`. */
  transfer: PayoffResult;
  /** Stay interest minus (transfer interest + fee). Positive means the transfer saves money. */
  saves: Cents;
  /** Level payment that clears the transferred balance before the intro rate ends. */
  paymentToClearDuringPromo: Cents;
  /** What is still owed on the new card when the intro rate ends, at `monthlyPayment`. */
  balanceWhenPromoEnds: Cents;
}

export function balanceTransfer(input: TransferInput): TransferResult {
  const { balance, currentApr, feePercent, minimumFee = 0, promoApr = 0, promoMonths, goToApr, monthlyPayment, interestModel } = input;
  assertCents("balance", balance);
  assertCents("monthlyPayment", monthlyPayment);
  assertCents("minimumFee", minimumFee);
  if (!Number.isInteger(promoMonths) || promoMonths < 1 || promoMonths > 60) throw new RangeError("promoMonths must be 1-60");
  const fee = balance > 0 ? Math.max(minimumFee, roundCents(balance * percentToDecimal("feePercent", feePercent))) : 0;
  const transferredBalance = balance + fee;
  const opts = { interestModel };
  const stay = simulateCard({ id: "stay", balance, apr: currentApr }, { kind: "fixed", payment: monthlyPayment }, opts);
  const transfer = simulateCard(
    { id: "transfer", balance: transferredBalance, apr: goToApr, promo: { apr: promoApr, months: promoMonths } },
    { kind: "fixed", payment: monthlyPayment }, opts);
  const atEnd = transfer.schedule.find((r) => r.month === promoMonths);
  return {
    fee,
    transferredBalance,
    stay,
    transfer,
    saves: stay.paidOff && transfer.paidOff ? stay.totalInterest - (transfer.totalInterest + fee) : stay.paidOff ? -Infinity : Infinity,
    paymentToClearDuringPromo: paymentForMonths(transferredBalance, promoApr, promoMonths, interestModel),
    balanceWhenPromoEnds: atEnd ? Math.max(0, atEnd.endingBalance) : 0,
  };
}
