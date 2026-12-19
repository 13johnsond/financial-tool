/**
 * Expense splitting: one bill split between people (even, shares, percent, exact amounts or by item,
 * with tax and tip), and a group or trip ledger that works out who owes whom.
 * All amounts are integer cents. Every split adds up to the exact total: leftover cents go to
 * the people with the largest remainders (ties: earlier person first).
 */
import { assertCents, roundCents, type Cents } from "./money";

/**
 * Split `total` in proportion to `weights` so the parts add up exactly to `total`.
 * When every weight is 0 the total is split evenly. Works for negative totals (refunds) too.
 */
export function allocate(total: Cents, weights: number[]): Cents[] {
  assertCents("total", total);
  if (weights.length === 0) throw new RangeError("need at least one person");
  if (weights.some((w) => !(w >= 0) || !Number.isFinite(w))) throw new RangeError("weights must be zero or more");
  const ws = weights.every((w) => w === 0) ? weights.map(() => 1) : weights;
  const sign = total < 0 ? -1 : 1;
  const abs = Math.abs(total);
  const sum = ws.reduce((s, w) => s + w, 0);
  const raw = ws.map((w) => (abs * w) / sum);
  const parts = raw.map((r) => Math.floor(r + 1e-9));
  let left = abs - parts.reduce((s, v) => s + v, 0);
  const order = raw.map((r, i) => [r - parts[i]!, i] as const).filter(([, i]) => ws[i]! > 0).sort((a, b) => b[0] - a[0] || a[1] - b[1]);
  for (let k = 0; left > 0; k++, left--) parts[order[k % order.length]![1]]! += 1;
  return parts.map((p) => (p === 0 ? 0 : sign * p));
}

export type BillSplit =
  | { kind: "even" }
  /** e.g. [2, 1, 1]: the first person pays half. */
  | { kind: "shares"; shares: number[] }
  /** Must add up to 100. */
  | { kind: "percent"; percents: number[] }
  /** Each person's own part before tax and tip. The bill's subtotal is their sum. */
  | { kind: "amounts"; amounts: Cents[] }
  /** Each item is shared evenly by the people listed (indexes). An item with nobody listed is shared by everyone. */
  | { kind: "items"; items: { price: Cents; people: number[] }[] };

export type TaxInput = { kind: "amount"; amount: Cents } | { kind: "percent"; percent: number };
export type TipInput = { kind: "amount"; amount: Cents } | { kind: "percent"; percent: number; onTotalWithTax?: boolean };

export interface BillInput {
  people: number;
  /** Before tax and tip. Ignored for "amounts" and "items", whose subtotal is the sum of the parts. */
  subtotal: Cents;
  tax?: TaxInput;
  tip?: TipInput;
  split: BillSplit;
}

export interface PersonShare { subtotal: Cents; tax: Cents; tip: Cents; total: Cents }

export interface BillResult {
  subtotal: Cents;
  tax: Cents;
  tip: Cents;
  total: Cents;
  people: PersonShare[];
}

function percentOk(p: number): boolean {
  return Number.isFinite(p) && p >= 0 && p <= 100;
}

/** Split one bill. Throws RangeError for input that does not add up (check `billProblem` first in a UI). */
export function splitBill(input: BillInput): BillResult {
  const n = input.people;
  if (!Number.isInteger(n) || n < 1) throw new RangeError("need at least one person");
  const s = input.split;
  let parts: Cents[];
  switch (s.kind) {
    case "even":
      assertCents("subtotal", input.subtotal);
      parts = allocate(input.subtotal, Array(n).fill(1));
      break;
    case "shares":
      if (s.shares.length !== n || s.shares.every((x) => !(x > 0))) throw new RangeError("give each person a share");
      parts = allocate(input.subtotal, s.shares);
      break;
    case "percent": {
      if (s.percents.length !== n || !s.percents.every(percentOk)) throw new RangeError("percentages must be 0-100");
      const sum = s.percents.reduce((a, b) => a + b, 0);
      if (Math.abs(sum - 100) > 0.001) throw new RangeError("percentages must add up to 100");
      parts = allocate(input.subtotal, s.percents);
      break;
    }
    case "amounts":
      if (s.amounts.length !== n) throw new RangeError("give each person an amount");
      s.amounts.forEach((a) => assertCents("amount", a));
      parts = [...s.amounts];
      break;
    case "items": {
      parts = Array(n).fill(0);
      for (const item of s.items) {
        assertCents("price", item.price);
        const who = [...new Set(item.people.filter((i) => Number.isInteger(i) && i >= 0 && i < n))].sort((a, b) => a - b);
        const sharers = who.length ? who : [...Array(n).keys()];
        allocate(item.price, sharers.map(() => 1)).forEach((c, k) => { parts[sharers[k]!]! += c; });
      }
      break;
    }
  }
  const subtotal = parts.reduce((a, b) => a + b, 0);
  let tax = 0;
  if (input.tax?.kind === "amount") { assertCents("tax", input.tax.amount); tax = input.tax.amount; }
  else if (input.tax?.kind === "percent") {
    if (!percentOk(input.tax.percent)) throw new RangeError("tax must be 0-100%");
    tax = roundCents((subtotal * input.tax.percent) / 100);
  }
  let tip = 0;
  if (input.tip?.kind === "amount") { assertCents("tip", input.tip.amount); tip = input.tip.amount; }
  else if (input.tip?.kind === "percent") {
    if (!percentOk(input.tip.percent)) throw new RangeError("tip must be 0-100%");
    tip = roundCents(((input.tip.onTotalWithTax ? subtotal + tax : subtotal) * input.tip.percent) / 100);
  }
  // Tax and tip follow what each person ordered. With nothing ordered by anyone, they split evenly.
  const weights = parts.map((p) => Math.max(0, p));
  const taxParts = allocate(tax, weights);
  const tipParts = allocate(tip, weights);
  const people = parts.map((p, i) => ({ subtotal: p, tax: taxParts[i]!, tip: tipParts[i]!, total: p + taxParts[i]! + tipParts[i]! }));
  return { subtotal, tax, tip, total: subtotal + tax + tip, people };
}

/**
 * Round each person's total up to a whole unit (e.g. $23.40 -> $24), handy for cash.
 * Returns the rounded totals and how much extra that collects over the bill.
 */
export function roundUpShares(totals: Cents[], unit: Cents = 100): { totals: Cents[]; extra: Cents } {
  const out = totals.map((c) => (c <= 0 ? c : Math.ceil(c / unit) * unit));
  return { totals: out, extra: out.reduce((a, b) => a + b, 0) - totals.reduce((a, b) => a + b, 0) };
}

// ---------- Group / trip ledger ----------

export interface LedgerExpense {
  /** Member id of whoever paid. */
  paidBy: string;
  amount: Cents;
  /** Member id -> part of `amount` they owe. Adds up to `amount`. */
  shares: Record<string, Cents>;
}

export interface LedgerPayment { from: string; to: string; amount: Cents }

/** Splits an expense between members: evenly, by shares, or with exact amounts (which must add up to the total). */
export function expenseShares(
  amount: Cents,
  memberIds: string[],
  split: { kind: "even" } | { kind: "shares"; shares: number[] } | { kind: "amounts"; amounts: Cents[] },
): Record<string, Cents> {
  assertCents("amount", amount);
  if (memberIds.length === 0) throw new RangeError("pick at least one person");
  let parts: Cents[];
  if (split.kind === "even") parts = allocate(amount, memberIds.map(() => 1));
  else if (split.kind === "shares") {
    if (split.shares.length !== memberIds.length || split.shares.every((x) => !(x > 0))) throw new RangeError("give each person a share");
    parts = allocate(amount, split.shares);
  } else {
    if (split.amounts.length !== memberIds.length) throw new RangeError("give each person an amount");
    split.amounts.forEach((a) => assertCents("amount", a));
    if (split.amounts.reduce((a, b) => a + b, 0) !== amount) throw new RangeError("amounts must add up to the total");
    parts = split.amounts;
  }
  const out: Record<string, Cents> = {};
  memberIds.forEach((id, i) => { out[id] = (out[id] ?? 0) + parts[i]!; });
  return out;
}

/**
 * Net balance per member: positive means the group owes them, negative means they owe the group.
 * Balances always add up to zero.
 */
export function balances(memberIds: string[], expenses: LedgerExpense[], payments: LedgerPayment[]): Record<string, Cents> {
  const b: Record<string, Cents> = {};
  for (const id of memberIds) b[id] = 0;
  const add = (id: string, c: Cents) => { b[id] = (b[id] ?? 0) + c; };
  for (const e of expenses) {
    add(e.paidBy, e.amount);
    for (const [id, c] of Object.entries(e.shares)) add(id, -c);
  }
  // Paying someone back moves the payer toward zero and the receiver down by the same amount.
  for (const p of payments) { add(p.from, p.amount); add(p.to, -p.amount); }
  return b;
}

export interface Transfer { from: string; to: string; amount: Cents }

/**
 * The payments that settle everyone up, using few transfers: the person who owes the most pays the
 * person owed the most, and so on. At most (people - 1) payments. Order of `memberIds` breaks ties.
 */
export function settleUp(bal: Record<string, Cents>, memberIds: string[] = Object.keys(bal)): Transfer[] {
  const ids = [...memberIds, ...Object.keys(bal).filter((id) => !memberIds.includes(id))];
  const rank = (id: string) => ids.indexOf(id);
  const owed = ids.filter((id) => (bal[id] ?? 0) > 0).map((id) => ({ id, left: bal[id]! }));
  const owes = ids.filter((id) => (bal[id] ?? 0) < 0).map((id) => ({ id, left: -bal[id]! }));
  const out: Transfer[] = [];
  const pick = (list: { id: string; left: number }[]) =>
    list.filter((x) => x.left > 0).sort((a, b) => b.left - a.left || rank(a.id) - rank(b.id))[0];
  for (;;) {
    const d = pick(owes), c = pick(owed);
    if (!d || !c) break;
    const amt = Math.min(d.left, c.left);
    out.push({ from: d.id, to: c.id, amount: amt });
    d.left -= amt; c.left -= amt;
  }
  return out;
}

/** Each member's total share of the group's spending (what they consumed, not what they paid). */
export function spentPerMember(memberIds: string[], expenses: LedgerExpense[]): Record<string, Cents> {
  const out: Record<string, Cents> = {};
  for (const id of memberIds) out[id] = 0;
  for (const e of expenses) for (const [id, c] of Object.entries(e.shares)) out[id] = (out[id] ?? 0) + c;
  return out;
}
