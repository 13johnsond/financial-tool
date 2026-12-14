/**
 * Worked examples. Expected numbers come from hand calculation, closed-form
 * formulas, or an independent Python (Decimal) re-implementation in
 * verify/check.py, never from running this engine.
 */
import { test } from "node:test";
import assert from "node:assert/strict";
import {
  interestForCycle, dailyPeriodicRate,
  simulateCard, paymentForMonths, monthsToPayOff, planMultipleCards, minimumPayment, monthlyRate,
  forecast, occurrences,
  rentAffordability, leaseCost, splitRent, splitByWeights, rentAfterIncreases,
  convert, crossRate, parseRatesResponse, ratesUrl, manualRateTable, isStale, fetchRates,
  roundCents, dollarsToCents,
} from "../src/modules/calculators/engine/index.ts";
import { parseDate, formatDay } from "../src/modules/calculators/engine/dates.ts";

// ---------- money ----------
test("rounding to cents", () => {
  assert.equal(roundCents(2.5), 3);
  assert.equal(roundCents(-2.5), -3);
  assert.equal(dollarsToCents(1.005), 101); // 1.005*100 = 100.49999999999999 in floats
  assert.equal(dollarsToCents(0.1 + 0.2), 30);
});

// ---------- card interest ----------
test("DPR: 24.99% APR / 365", () => {
  assert.ok(Math.abs(dailyPeriodicRate(24.99) - 0.000684657534) < 1e-12);
});

test("ADB: $1,000 at 24.99% for 30 days = $20.54", () => {
  // 1000 x 0.2499/365 x 30 = 20.5397
  const r = interestForCycle({ startingBalance: 100000, apr: 24.99, cycleDays: 30 });
  assert.equal(r.interest, 2054);
  assert.equal(r.averageDailyBalance, 100000);
});

test("daily compounding: $1,000 at 24.99% for 30 days = $20.74", () => {
  // 1000 x ((1 + 0.2499/365)^30 - 1) = 20.7378
  const r = interestForCycle({ startingBalance: 100000, apr: 24.99, cycleDays: 30, method: "dailyCompound" });
  assert.equal(r.interest, 2074);
});

test("ADB with a purchase and a payment mid-cycle", () => {
  // $500 for days 0-9, $800 days 10-19, $600 days 20-29 -> ADB 633.33; x 0.18/365 x 30 = 9.37
  const r = interestForCycle({
    startingBalance: 50000, apr: 18, cycleDays: 30,
    transactions: [{ day: 10, amount: 30000 }, { day: 20, amount: -20000 }],
  });
  assert.equal(r.averageDailyBalance, 63333);
  assert.equal(r.interest, 937);
  assert.equal(r.endingBalance, 60937);
});

test("grace period and credit balances charge no interest", () => {
  assert.equal(interestForCycle({ startingBalance: 100000, apr: 20, cycleDays: 30, gracePeriodApplies: true }).interest, 0);
  assert.equal(interestForCycle({ startingBalance: -5000, apr: 20, cycleDays: 30 }).interest, 0);
  assert.equal(interestForCycle({ startingBalance: 100000, apr: 0, cycleDays: 30 }).interest, 0);
});

test("bad inputs are rejected", () => {
  assert.throws(() => interestForCycle({ startingBalance: 10.5, apr: 20, cycleDays: 30 }));
  assert.throws(() => interestForCycle({ startingBalance: 100, apr: 250, cycleDays: 30 }));
  assert.throws(() => interestForCycle({ startingBalance: 100, apr: 20, cycleDays: 30, transactions: [{ day: 30, amount: 1 }] }));
});

// ---------- payoff ----------
test("monthly rates", () => {
  assert.equal(monthlyRate(18, "simpleMonthly"), 0.015);
  // (1 + 0.18/365)^(365/12) - 1 = 0.0151093 (Python check)
  assert.ok(Math.abs(monthlyRate(18) - 0.0151093) < 1e-6);
});

test("payment to clear $5,000 at 18% in 24 months = $249.62", () => {
  // Textbook amortization: 5000 x 0.015 / (1 - 1.015^-24) = 249.6205
  assert.equal(paymentForMonths(500000, 18, 24, "simpleMonthly"), 24963); // rounded UP so it never falls short
  const r = simulateCard({ id: "a", balance: 500000, apr: 18 }, { kind: "targetMonths", months: 24 }, { interestModel: "simpleMonthly" });
  assert.equal(r.months, 24);
  assert.ok(r.paidOff);
});

test("$5,000 at 18% paying $200/month: 32 months, $1,313.97 interest", () => {
  // Closed form n = -ln(1 - 0.015*5000/200)/ln(1.015) = 31.57 -> 32 payments,
  // interest ~ 31.57*200 - 5000 = 1313.60 (cent rounding each month gives 1313.97).
  assert.ok(Math.abs(monthsToPayOff(500000, 18, 20000, "simpleMonthly") - 31.568) < 0.001);
  const r = simulateCard({ id: "a", balance: 500000, apr: 18 }, { kind: "fixed", payment: 20000 }, { interestModel: "simpleMonthly" });
  assert.equal(r.months, 32);
  assert.equal(r.totalInterest, 131397);
  assert.equal(r.totalPaid, 631397);
  assert.equal(r.schedule[0]!.interest, 7500);
  assert.equal(r.schedule.at(-1)!.endingBalance, 0);
  const d = simulateCard({ id: "a", balance: 500000, apr: 18 }, { kind: "fixed", payment: 20000 });
  assert.equal(d.totalInterest, 132706); // daily-compound model, independent check
});

test("payment that does not cover interest is flagged", () => {
  // $10,000 at 24% = $200 interest/month; paying $150 never ends
  const r = simulateCard({ id: "a", balance: 1000000, apr: 24 }, { kind: "fixed", payment: 15000 }, { interestModel: "simpleMonthly" });
  assert.equal(r.paidOff, false);
  assert.match(r.warning!, /does not cover the interest/);
  assert.equal(monthsToPayOff(1000000, 24, 15000, "simpleMonthly"), Infinity);
});

test("minimum payment rule: 1% + interest, $35 floor", () => {
  // $3,000 + $75 interest -> 30 + 75 = $105
  assert.equal(minimumPayment(307500, 7500), 10500);
  // $500 + $10 -> 5 + 10 = $15, floor -> $35
  assert.equal(minimumPayment(51000, 1000), 3500);
  // Tiny balance: pay it all
  assert.equal(minimumPayment(2000, 30), 2000);
  // 3% of balance, $25 floor, no interest added
  assert.equal(minimumPayment(200000, 3000, { percentOfBalance: 3, plusInterest: false, floor: 2500 }), 6000);
});

test("minimum-only payoff eventually ends and costs more than a fixed plan", () => {
  const min = simulateCard({ id: "a", balance: 500000, apr: 18 }, { kind: "minimum" });
  const fixed = simulateCard({ id: "a", balance: 500000, apr: 18 }, { kind: "fixed", payment: 20000 });
  assert.ok(min.paidOff);
  assert.ok(min.months > fixed.months);
  assert.ok(min.totalInterest > fixed.totalInterest);
});

const threeCards = [
  { id: "A", balance: 300000, apr: 29.99 },
  { id: "B", balance: 100000, apr: 19.99 },
  { id: "C", balance: 500000, apr: 9.99 },
];

test("avalanche: $600/month across three cards", () => {
  const r = planMultipleCards(threeCards, 60000, "avalanche", { interestModel: "simpleMonthly" });
  assert.deepEqual(r.order, ["A", "B", "C"]);
  assert.equal(r.months, 17);
  assert.equal(r.totalInterest, 95481);
  assert.equal(r.totalPaid, 995481);
  assert.deepEqual(r.cards.map((c) => c.paidOffMonth), [7, 9, 17]);
  assert.ok(r.monthlyPayments.slice(0, -1).every((p) => p === 60000));
});

test("snowball: same cards, smallest balance first, costs more interest", () => {
  const r = planMultipleCards(threeCards, 60000, "snowball", { interestModel: "simpleMonthly" });
  assert.deepEqual(r.order, ["B", "A", "C"]);
  assert.equal(r.totalInterest, 101261);
  assert.deepEqual(r.cards.map((c) => c.paidOffMonth), [9, 3, 17]);
  const av = planMultipleCards(threeCards, 60000, "avalanche", { interestModel: "simpleMonthly" });
  assert.ok(av.totalInterest <= r.totalInterest);
});

test("budget below minimums warns", () => {
  const r = planMultipleCards(threeCards, 5000, "avalanche");
  assert.match(r.warning!, /less than the first month's minimum/);
});

// ---------- forecast ----------
test("occurrences: biweekly paychecks from Fri 2027-01-01", () => {
  const item = { amount: 1, frequency: "biweekly" as const, startDate: "2027-01-01" };
  const jan = occurrences(item, parseDate("2027-01-01"), parseDate("2027-02-01"), 0).map(formatDay);
  assert.deepEqual(jan, ["2027-01-01", "2027-01-15", "2027-01-29"]);
  const feb = occurrences(item, parseDate("2027-02-01"), parseDate("2027-03-01"), 0).map(formatDay);
  assert.deepEqual(feb, ["2027-02-12", "2027-02-26"]);
});

test("occurrences: monthly on the 31st clamps to short months", () => {
  const item = { amount: 1, frequency: "monthly" as const, startDate: "2027-01-31" };
  const all = occurrences(item, parseDate("2027-01-01"), parseDate("2027-05-01"), 0).map(formatDay);
  assert.deepEqual(all, ["2027-01-31", "2027-02-28", "2027-03-31", "2027-04-30"]);
});

test("occurrences: annual, once, end dates, semimonthly", () => {
  const from = parseDate("2027-01-01"), to = parseDate("2029-01-01");
  assert.deepEqual(occurrences({ amount: 1, frequency: "annual", startDate: "2026-06-15" }, from, to, 0).map(formatDay), ["2027-06-15", "2028-06-15"]);
  assert.deepEqual(occurrences({ amount: 1, frequency: "once", startDate: "2027-03-02" }, from, to, 0).map(formatDay), ["2027-03-02"]);
  assert.equal(occurrences({ amount: 1, frequency: "weekly", startDate: "2027-01-04", endDate: "2027-01-25" }, from, to, 0).length, 4);
  assert.deepEqual(
    occurrences({ amount: 1, frequency: "semimonthly" }, parseDate("2028-02-01"), parseDate("2028-03-01"), parseDate("2028-02-01")).map(formatDay),
    ["2028-02-15", "2028-02-29"],
  );
});

test("occurrences: twice a month on the user's own days", () => {
  const feb = (payDays?: [number, number]) =>
    occurrences({ amount: 1, frequency: "semimonthly", payDays }, parseDate("2027-02-01"), parseDate("2027-03-01"), parseDate("2027-02-01")).map(formatDay);
  assert.deepEqual(feb([1, 15]), ["2027-02-01", "2027-02-15"]);
  assert.deepEqual(feb([20, 5]), ["2027-02-05", "2027-02-20"]); // order does not matter
  assert.deepEqual(feb([15, 30]), ["2027-02-15", "2027-02-28"]); // day 30 falls on Feb's last day
  assert.deepEqual(feb([30, 31]), ["2027-02-28"]); // both land on the 28th: paid once, not twice
  assert.deepEqual(feb(), ["2027-02-15", "2027-02-28"]); // default: 15th and last day
  assert.throws(() => feb([0, 15]), RangeError);
});

test("forecast: weekly pay, Fridays from 2027-01-01", () => {
  const r = forecast({
    startMonth: "2027-01", months: 2,
    accounts: [{ id: "chk", type: "checking", balance: 0 }],
    incomes: [{ amount: 100000, frequency: "weekly", basis: "net", startDate: "2027-01-01" }],
    expenses: [],
  });
  // January 2027 has five Fridays (1, 8, 15, 22, 29), February four.
  assert.deepEqual(r.rows.map((x) => x.income), [500000, 400000]);
});

test("forecast: 3 months, net pay, rent, savings at 4% APY", () => {
  const r = forecast({
    startMonth: "2027-01", months: 3,
    accounts: [
      { id: "chk", type: "checking", balance: 100000 },
      { id: "sav", type: "savings", balance: 1000000, apr: 4 },
    ],
    incomes: [{ amount: 400000, frequency: "monthly", basis: "net", startDate: "2027-01-01" }],
    expenses: [{ name: "Rent", amount: 150000, frequency: "monthly", startDate: "2026-12-01" }],
    monthlyVariableSpending: 100000,
    contributions: [{ accountId: "sav", monthly: 50000 }],
  });
  assert.deepEqual(r.warnings, []);
  assert.deepEqual(r.rows.map((x) => x.month), ["2027-01", "2027-02", "2027-03"]);
  assert.deepEqual(r.rows.map((x) => x.netCashFlow), [100000, 100000, 100000]);
  assert.deepEqual(r.rows.map((x) => x.cash), [200000, 300000, 400000]);
  // Monthly growth (1.04)^(1/12)-1; verified in verify/check.py
  assert.deepEqual(r.rows.map((x) => x.savings), [1053274, 1106722, 1160345]);
  assert.equal(r.rows[2]!.netWorth, 400000 + 1160345);
});

test("forecast: gross biweekly pay with default 25% tax and a card plan", () => {
  const plan = planMultipleCards([{ id: "A", balance: 100000, apr: 20 }], 30000, "avalanche");
  const r = forecast({
    startMonth: "2027-01", months: 4,
    accounts: [{ id: "chk", type: "checking", balance: 0 }, { id: "A", type: "credit_card", balance: 100000, apr: 20 }],
    incomes: [{ amount: 200000, frequency: "biweekly", basis: "gross", startDate: "2027-01-01" }],
    expenses: [],
    debtPlan: plan,
  });
  assert.match(r.warnings[0]!, /assumed 25%/);
  assert.deepEqual(r.rows.map((x) => x.income), [450000, 300000, 300000, 300000]); // 3,2,2,2 checks x $1,500
  assert.deepEqual(r.rows.map((x) => x.debtPayments), plan.monthlyPayments.concat(0).slice(0, 4));
  assert.equal(r.rows[3]!.debt, 0);
  assert.equal(r.rows[0]!.debt, plan.monthlyBalances[0]);
});

test("forecast flags a cash shortfall", () => {
  const r = forecast({
    startMonth: "2027-01", months: 2,
    accounts: [{ id: "chk", type: "checking", balance: 50000 }],
    incomes: [], expenses: [{ amount: 40000, frequency: "monthly" }],
  });
  assert.deepEqual(r.rows.map((x) => x.shortfall), [false, true]);
  assert.match(r.warnings.at(-1)!, /2027-02/);
});

// ---------- rent ----------
test("rent affordability on $60,000 gross", () => {
  const r = rentAffordability({ grossAnnualIncome: 6000000, netMonthlyIncome: 380000, monthlyDebtPayments: 30000, monthlyHousingExtras: 15000 });
  const by = Object.fromEntries(r.rules.map((x) => [x.id, x.maxRent]));
  assert.equal(by.thirtyPercent, 150000); // 5000 x 30%
  assert.equal(by.fortyTimes, 150000); // 60000 / 40
  assert.equal(by.debtToIncome36, 150000); // 5000 x 36% - 300
  assert.equal(by.fiftyThirtyTwenty, 145000); // 3800 x 50% - 150 - 300
  assert.equal(r.recommendedMax, 145000);
});

test("lease cost with a free month and fees", () => {
  // $2,000 x 12 paid months over 13 = 1846.15; + $100 extras + $500 one-time over 13 -> 25,800 / 13 = 1984.62
  const r = leaseCost({ monthlyRent: 200000, leaseMonths: 13, freeMonths: 1, monthlyExtras: 10000, oneTimeCosts: 50000, securityDeposit: 200000 });
  assert.equal(r.netEffectiveRent, 184615);
  assert.equal(r.totalLeaseCost, 2580000);
  assert.equal(r.trueMonthlyCost, 198462);
  assert.equal(r.upfrontCash, 250000);
});

test("rent splits always add up to the total", () => {
  assert.deepEqual(splitRent(200000, { kind: "equal", people: 3 }), [66667, 66667, 66666]);
  assert.deepEqual(splitRent(300000, { kind: "income", incomes: [6000000, 4000000] }), [180000, 120000]);
  assert.deepEqual(splitRent(250000, { kind: "roomSize", squareFeet: [150, 120, 100] }), [101351, 81081, 67568]);
  for (let t = 0; t < 500; t += 37) assert.equal(splitByWeights(t, [3, 1, 1, 7]).reduce((a, b) => a + b, 0), t);
  assert.equal(rentAfterIncreases(200000, 3, 2), 212180); // 2000 x 1.03^2 = 2121.80
});

// ---------- currency ----------
const table = { base: "EUR", rates: { EUR: 1, USD: 1.1, GBP: 0.85, JPY: 160, KWD: 0.34 }, date: "2026-12-08", fetchedAt: "2026-12-08T16:00:00Z", source: "frankfurter" as const };

test("cross rates through the base currency", () => {
  assert.ok(Math.abs(crossRate("USD", "GBP", table) - 0.85 / 1.1) < 1e-12);
  assert.equal(convert(10000, "USD", "GBP", table), 7727); // $100 -> £77.27
  assert.equal(convert(10000, "EUR", "USD", table), 11000);
  assert.equal(convert(10000, "USD", "USD", table), 10000);
});

test("every currency uses value x 100, including JPY and KWD", () => {
  assert.equal(convert(100000, "JPY", "USD", table), 688); // ¥1,000 -> 1000/160*1.1 = 6.875 -> $6.88
  assert.equal(convert(10000, "USD", "JPY", table), 1454545); // $100 -> ¥14,545.45
  assert.equal(convert(10000, "EUR", "KWD", table), 3400); // €100 -> 34.00 KWD
  assert.throws(() => convert(100, "USD", "XYZ", table), /No rate/);
});

test("rates URL carries only a currency code", () => {
  assert.equal(ratesUrl("usd"), "https://api.frankfurter.dev/v2/rates?base=USD");
  assert.throws(() => ratesUrl("US&amount=5"));
});

test("parses Frankfurter v2 and v1 responses", () => {
  const v2 = parseRatesResponse([
    { date: "2026-12-08", base: "USD", quote: "EUR", rate: 0.91 },
    { date: "2026-12-08", base: "USD", quote: "GBP", rate: 0.78 },
    { date: "2026-12-08", base: "USD", quote: "BAD!", rate: 1 },
    { date: "2026-12-08", base: "USD", quote: "NEG", rate: -1 },
  ], "t");
  assert.deepEqual(v2.rates, { USD: 1, EUR: 0.91, GBP: 0.78 });
  assert.equal(v2.date, "2026-12-08");
  const v1 = parseRatesResponse({ base: "EUR", date: "2026-12-08", rates: { USD: 1.1 } }, "t");
  assert.deepEqual(v1.rates, { EUR: 1, USD: 1.1 });
  assert.throws(() => parseRatesResponse({ hello: 1 }, "t"));
});

test("fetchRates sends no credentials or referrer", async () => {
  let seen: { url: string; init?: RequestInit } | undefined;
  const fake = (async (url: string, init?: RequestInit) => {
    seen = { url, init };
    return new Response(JSON.stringify([{ date: "2026-12-08", base: "USD", quote: "EUR", rate: 0.9 }]), { status: 200 });
  }) as unknown as typeof fetch;
  const t = await fetchRates("USD", fake);
  assert.equal(seen!.url, "https://api.frankfurter.dev/v2/rates?base=USD");
  assert.equal(seen!.init!.credentials, "omit");
  assert.equal(seen!.init!.referrerPolicy, "no-referrer");
  assert.equal(seen!.init!.body, undefined);
  assert.equal(t.rates.EUR, 0.9);
});

test("manual rates and staleness", () => {
  const m = manualRateTable("USD", "MXN", 18.2, new Date("2026-12-09T12:00:00Z"));
  assert.equal(convert(10000, "USD", "MXN", m), 182000);
  assert.equal(convert(182000, "MXN", "USD", m), 10000);
  assert.equal(isStale(m, new Date("2026-12-10T11:00:00Z")), false);
  assert.equal(isStale(m, new Date("2026-12-10T13:00:00Z")), true);
});

// ---------- intro APR, balance transfer, goals (expected values from verify/check2.py, an independent Python version) ----------
import { balanceTransfer, monthlyForGoal, monthsToGoal, balanceAfter, monthsUntil, cardMonthlyRate } from "../src/modules/calculators/engine/index.ts";

test("intro APR: 0% for 6 months then the regular APR", () => {
  const card = { id: "a", balance: 100000, apr: 24, promo: { apr: 0, months: 6 } };
  assert.equal(cardMonthlyRate(card, 6, "simpleMonthly"), 0);
  assert.equal(cardMonthlyRate(card, 7, "simpleMonthly"), 0.02);
  const r = simulateCard(card, { kind: "fixed", payment: 10000 }, { interestModel: "simpleMonthly" });
  assert.deepEqual(r.schedule.slice(0, 6).map((x) => x.interest), [0, 0, 0, 0, 0, 0]);
  assert.equal(r.schedule[6]!.interest, 800); // $400 left after 6 x $100, x 2%
});

test("intro APR: a small payment during 0% is not flagged as never paying off", () => {
  const r = simulateCard({ id: "a", balance: 100000, apr: 24, promo: { apr: 0, months: 12 } }, { kind: "fixed", payment: 0 });
  assert.equal(r.paidOff, false);
  assert.match(r.warning!, /does not cover/); // flagged only after the intro period
  assert.ok(r.months >= 15);
});

test("avalanche skips a card while it is at 0% and targets it when the intro rate ends", () => {
  const r = planMultipleCards([
    { id: "A", balance: 300000, apr: 29.99, promo: { apr: 0, months: 6 } },
    { id: "B", balance: 200000, apr: 19.99 },
  ], 40000, "avalanche", { interestModel: "simpleMonthly" });
  assert.deepEqual(r.order, ["B", "A"]);
  assert.equal(r.months, 14);
  assert.equal(r.totalInterest, 41361);
  assert.deepEqual(r.cards.map((c) => c.paidOffMonth), [14, 6]);
});

test("balance transfer: $5,000 at 24% vs 3% fee and 0% for 18 months, paying $300", () => {
  const r = balanceTransfer({ balance: 500000, currentApr: 24, feePercent: 3, promoMonths: 18, goToApr: 24, monthlyPayment: 30000, interestModel: "simpleMonthly" });
  assert.equal(r.fee, 15000);
  assert.equal(r.transferredBalance, 515000);
  assert.equal(r.stay.months, 21); // closed form 20.48
  assert.equal(r.stay.totalInterest, 114333);
  assert.equal(r.transfer.months, 18);
  assert.equal(r.transfer.totalInterest, 0);
  assert.equal(r.saves, 114333 - 15000);
  assert.equal(r.paymentToClearDuringPromo, 28612); // 5150 / 18 = 286.11, rounded up
  assert.equal(r.balanceWhenPromoEnds, 0);
});

test("balance transfer: paying $250 leaves $650 when the intro rate ends", () => {
  const r = balanceTransfer({ balance: 500000, currentApr: 24, feePercent: 3, promoMonths: 18, goToApr: 24, monthlyPayment: 25000, interestModel: "simpleMonthly" });
  assert.equal(r.balanceWhenPromoEnds, 65000);
  assert.equal(r.transfer.totalInterest, 2469);
  assert.equal(r.transfer.months, 21);
});

test("balance transfer: the minimum fee the user enters applies to small balances", () => {
  const base = { balance: 10000, currentApr: 20, feePercent: 3, promoMonths: 12, goToApr: 20, monthlyPayment: 5000 };
  assert.equal(balanceTransfer(base).fee, 300); // no minimum entered: 3% of $100
  assert.equal(balanceTransfer({ ...base, minimumFee: 500 }).fee, 500); // $5 minimum wins
  assert.equal(balanceTransfer({ ...base, minimumFee: 1000 }).fee, 1000);
  assert.equal(balanceTransfer({ ...base, balance: 500000, minimumFee: 1000 }).fee, 15000); // 3% of $5,000 is more
});

test("savings goal: $10,000 in 24 months from $1,000 at 4.5% APY", () => {
  // Closed form P = (T - C(1+r)^n) r / ((1+r)^n - 1) = 355.7198 -> $355.72, and it lands exactly on $10,000
  const p = monthlyForGoal(1000000, 100000, 24, 4.5);
  assert.equal(p, 35572);
  assert.equal(balanceAfter(100000, p, 24, 4.5), 1000000);
  assert.ok(balanceAfter(100000, p - 1, 24, 4.5) < 1000000);
  assert.equal(monthsToGoal(1000000, 100000, 35572, 4.5), 24);
});

test("savings goal: no interest, already reached, and months between dates", () => {
  assert.equal(monthlyForGoal(120000, 0, 12), 10000);
  assert.equal(monthlyForGoal(100000, 150000, 6), 0);
  assert.equal(monthsToGoal(100000, 0, 0), null);
  assert.equal(monthsToGoal(100000, 0, 30000), 4);
  assert.equal(monthsUntil("2027-01", "2027-12-31"), 12);
  assert.equal(monthsUntil("2027-01", "2027-01-15"), 1);
  assert.equal(monthsUntil("2027-03", "2027-01-15"), -1);
});
