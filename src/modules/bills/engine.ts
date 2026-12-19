/**
 * Recurring bills and subscriptions: the pure math (no DOM, no database).
 *  - findRecurring() spots charges that repeat on a schedule in imported transactions.
 *  - occurrences() / billCalendar() list when saved bills and card payments fall due.
 * Money is integer cents, dates are 'YYYY-MM-DD' (see lib/types.ts).
 */
import type { Account, Category, CategoryKind, Cents, CurrencyCode, ID, ISODate, Transaction } from '../../lib/types';
import { estimateMinimum, ruleFor } from '../../lib/minimumRule';
import { DEFAULT_CATEGORIES } from '../import-budget/categorize';

export type Cadence = 'weekly' | 'biweekly' | 'monthly' | 'quarterly' | 'yearly';
export const CADENCES: Cadence[] = ['weekly', 'biweekly', 'monthly', 'quarterly', 'yearly'];

export interface Bill {
  id: ID;
  name: string;
  /** What one payment costs, as a positive number of cents. For bills that change, a typical amount. */
  amount: Cents;
  currency: CurrencyCode;
  cadence: Cadence;
  /** One due date the schedule repeats from (any past or future one). Monthly bills on the 31st fall on the last day of short months. */
  anchor: ISODate;
  /** Account it is paid from, if known. */
  accountId?: ID;
  categoryId?: ID;
  /** Merchant key (see merchantKey) of the charge, to tell whether a due date has been paid. */
  match?: string;
  /** The amount changes from one bill to the next (electricity, water...). */
  varies?: boolean;
  /** Last due date; empty = no end. */
  endDate?: ISODate;
  createdAt: string;
  updatedAt: string;
}

/** Saved bills and dismissed suggestions live in the synced settings store under these keys. */
export const BILLS_KEY = 'bills.list';
export const DISMISSED_KEY = 'bills.dismissed';

// ---- Dates ----

const pad = (n: number) => String(n).padStart(2, '0');
const dayNum = (d: ISODate) => Date.UTC(+d.slice(0, 4), +d.slice(5, 7) - 1, +d.slice(8, 10)) / 86400000;
const fromDayNum = (n: number): ISODate => { const d = new Date(n * 86400000); return `${d.getUTCFullYear()}-${pad(d.getUTCMonth() + 1)}-${pad(d.getUTCDate())}`; };
export const daysBetween = (a: ISODate, b: ISODate) => Math.round(dayNum(b) - dayNum(a));
export const addDays = (d: ISODate, n: number) => fromDayNum(dayNum(d) + n);

/** Day `day` of a month counted from year/month (month may overflow), clamped to the month's last day. */
function onDay(y: number, m: number, day: number): ISODate {
  const first = new Date(Date.UTC(y, m - 1, 1));
  const yy = first.getUTCFullYear(), mm = first.getUTCMonth() + 1;
  const last = new Date(Date.UTC(yy, mm, 0)).getUTCDate();
  return `${yy}-${pad(mm)}-${pad(Math.min(day, last))}`;
}

const STEP_DAYS: Partial<Record<Cadence, number>> = { weekly: 7, biweekly: 14 };
const STEP_MONTHS: Partial<Record<Cadence, number>> = { monthly: 1, quarterly: 3, yearly: 12 };

/** Payments per year, to turn any cadence into a monthly cost. */
export const PER_YEAR: Record<Cadence, number> = { weekly: 52, biweekly: 26, monthly: 12, quarterly: 4, yearly: 1 };
export const monthlyCost = (b: Pick<Bill, 'amount' | 'cadence'>): Cents => Math.round((b.amount * PER_YEAR[b.cadence]) / 12);

/** Due dates of a bill from `from` to `to`, both included. */
export function occurrences(b: Pick<Bill, 'cadence' | 'anchor' | 'endDate'>, from: ISODate, to: ISODate): ISODate[] {
  const end = b.endDate && b.endDate < to ? b.endDate : to;
  if (end < from) return [];
  const out: ISODate[] = [];
  const sd = STEP_DAYS[b.cadence];
  if (sd) {
    const a = dayNum(b.anchor);
    for (let k = Math.ceil((dayNum(from) - a) / sd); ; k++) {
      const d = fromDayNum(a + k * sd);
      if (d > end) break;
      out.push(d);
    }
    return out;
  }
  const sm = STEP_MONTHS[b.cadence]!;
  const ay = +b.anchor.slice(0, 4), am = +b.anchor.slice(5, 7), ad = +b.anchor.slice(8, 10);
  const monthsFromAnchor = (+from.slice(0, 4) - ay) * 12 + (+from.slice(5, 7) - am);
  for (let k = Math.floor(monthsFromAnchor / sm) - 1; ; k++) {
    const d = onDay(ay, am + k * sm, ad);
    if (d > end) break;
    if (d >= from) out.push(d);
  }
  return out;
}

/** The next due date on or after `today`, if the bill has not ended. */
export function nextDue(b: Pick<Bill, 'cadence' | 'anchor' | 'endDate'>, today: ISODate): ISODate | undefined {
  return occurrences(b, today, addDays(today, 400))[0];
}

// ---- Spotting repeating charges ----

/** Words that banks put in front of the merchant name, and that say nothing about who was paid. */
const NOISE = new Set([
  'pos', 'purchase', 'purchases', 'debit', 'credit', 'card', 'recurring', 'payment', 'payments', 'pmt', 'bill', 'autopay', 'web', 'ach', 'online', 'withdrawal',
  'compra', 'compras', 'pago', 'tarjeta', 'tarj', 'cargo', 'recibo', 'adeudo', 'domiciliacion', 'domiciliado', 'con', 'de', 'del', 'en', 'la', 'el',
  'sq', 'tst', 'pp', 'paypal', 'www', 'com', 'inc', 'llc', 'ltd', 'sa', 'sl', 'cv', 'the', 'us', 'usa', 'mx', 'es',
]);

/**
 * A short key for the merchant in a transaction description, the same from one month to the next:
 * "NETFLIX.COM 866-579-7172 CA" and "Netflix.com 12/03" both give "netflix". Reference numbers,
 * dates and bank words are dropped.
 */
export function merchantKey(description: string): string {
  const words = description
    .normalize('NFD').replace(/[\u0300-\u036f]/g, '').toLowerCase()
    .split(/[^a-z0-9]+/)
    .filter((w) => w.length > 1 && !/\d/.test(w) && !NOISE.has(w));
  // A two-letter word at the end is usually a US state or country code.
  if (words.length > 1 && words[words.length - 1]!.length === 2) words.pop();
  return words.slice(0, 3).join(' ');
}

/** A readable name for a bill from a description: "NETFLIX.COM 866-579-7172 CA" -> "Netflix". */
export function prettyName(description: string): string {
  const key = merchantKey(description);
  if (!key) return description.trim().slice(0, 40);
  // Very short keys ("pg" from "PG&E") read better as the bank printed them.
  if (key.length <= 3) return description.trim().split(/\s+/)[0]!.slice(0, 40);
  return key.split(' ').map((w) => w[0]!.toUpperCase() + w.slice(1)).join(' ');
}

export interface RecurringFound {
  /** merchantKey of the charges. */
  key: string;
  name: string;
  cadence: Cadence;
  /** Typical (median) amount, positive cents. */
  amount: Cents;
  currency: CurrencyCode;
  /** The amount was not the same every time. */
  varies: boolean;
  accountId: ID;
  categoryId?: ID;
  /** Dates seen, oldest first. */
  dates: ISODate[];
  lastDate: ISODate;
  /** When the next one is expected. */
  nextDate: ISODate;
  transactionIds: ID[];
}

/** Gap in days between two charges, for each cadence: [shortest, longest]. */
const GAP: Record<Cadence, [number, number]> = { weekly: [5, 9], biweekly: [12, 17], monthly: [26, 35], quarterly: [82, 100], yearly: [345, 385] };
const PERIOD: Record<Cadence, number> = { weekly: 7, biweekly: 14, monthly: 30.44, quarterly: 91.3, yearly: 365.25 };
/** How many charges it takes before a schedule is believable. */
const MIN_SEEN: Record<Cadence, number> = { weekly: 4, biweekly: 3, monthly: 3, quarterly: 2, yearly: 2 };
/** Everyday spending that often repeats by chance; only suggested when the amount is nearly the same every time. */
const EVERYDAY = new Set(['cat-groceries', 'cat-dining', 'cat-shopping', 'cat-transport', 'cat-travel']);

const median = (xs: number[]) => { const s = [...xs].sort((a, b) => a - b); const m = s.length >> 1; return s.length % 2 ? s[m]! : Math.round((s[m - 1]! + s[m]!) / 2); };

export interface FindOptions {
  /** Merchant keys to leave out: ones already saved as bills or dismissed. */
  skip?: Set<string>;
  /** Treat this as the latest date with data (default: the newest transaction). */
  asOf?: ISODate;
}

/**
 * Charges from the same merchant that repeat weekly, every two weeks, monthly, quarterly or yearly.
 * Money in, transfers and card payments are left out (card due dates come from the card accounts).
 * Charges that stopped (none in the last one and a half periods) are left out too.
 */
export function findRecurring(transactions: Transaction[], accounts: Pick<Account, 'id' | 'currency'>[], categories: Pick<Category, 'id' | 'kind'>[], opts: FindOptions = {}): RecurringFound[] {
  // Starter categories count even before the category list is saved on this device.
  const kind = new Map<string, CategoryKind>([...DEFAULT_CATEGORIES, ...categories].map((c) => [c.id, c.kind]));
  const currency = new Map(accounts.map((a) => [a.id, a.currency]));
  const groups = new Map<string, Transaction[]>();
  let newest = '';
  for (const tx of transactions) {
    if (tx.date > newest) newest = tx.date;
    if (tx.amount >= 0) continue;
    const cat = mainCategory(tx);
    const k = cat ? kind.get(cat) : undefined;
    if (k === 'income' || k === 'transfer') continue;
    const key = merchantKey(tx.description);
    const cur = currency.get(tx.accountId);
    if (!key || !cur || opts.skip?.has(key)) continue;
    const g = `${cur}|${key}`;
    (groups.get(g) ?? groups.set(g, []).get(g)!).push(tx);
  }
  const asOf = opts.asOf ?? newest;
  const found: RecurringFound[] = [];
  for (const [g, txs] of groups) {
    txs.sort((a, b) => a.date.localeCompare(b.date));
    // One charge per day: two on the same day are a split order, not a schedule.
    const byDate = new Map<string, Transaction>();
    for (const tx of txs) if (!byDate.has(tx.date)) byDate.set(tx.date, tx);
    const list = [...byDate.values()];
    if (list.length < 2) continue;
    const dates = list.map((x) => x.date);
    const gaps = dates.slice(1).map((d, i) => daysBetween(dates[i]!, d));
    const cadence = CADENCES.find((c) => median(gaps) >= GAP[c][0] && median(gaps) <= GAP[c][1]);
    if (!cadence) continue;
    // Most gaps fit the schedule; the others may be a statement that was never imported (two or three periods).
    const [lo, hi] = GAP[cadence];
    const fits = gaps.filter((x) => x >= lo && x <= hi).length;
    const skipped = gaps.filter((x) => (x >= lo * 2 && x <= hi * 2) || (x >= lo * 3 && x <= hi * 3)).length;
    if (fits + skipped < gaps.length || fits < Math.ceil(gaps.length * 0.6)) continue;

    const amounts = list.map((x) => -x.amount);
    const typical = median(amounts);
    const spread = Math.max(...amounts.map((a) => Math.abs(a - typical))) / typical;
    const cats = list.map(mainCategory).filter((c): c is string => !!c);
    const categoryId = cats.length ? mostCommon(cats) : undefined;
    const fixed = categoryId ? kind.get(categoryId) === 'fixed' : false;
    const everyday = categoryId ? EVERYDAY.has(categoryId) : false;
    // Two charges are enough only when the amount is the same (a subscription), or for quarterly and yearly bills.
    const seen = list.length;
    if (seen < MIN_SEEN[cadence] && !(seen >= 2 && spread <= 0.03)) continue;
    // Amounts that jump around are only a bill when filed under a fixed category (utilities, phone...).
    if (spread > 0.25 && !fixed) continue;
    if (everyday && spread > 0.03) continue;
    const last = list[list.length - 1]!;
    if (daysBetween(last.date, asOf) > PERIOD[cadence] * 1.5 + 5) continue;

    const bill = { cadence, anchor: last.date };
    found.push({
      key: g.slice(g.indexOf('|') + 1),
      name: prettyName(last.description),
      cadence,
      amount: typical,
      currency: g.slice(0, g.indexOf('|')),
      varies: spread > 0.03,
      accountId: last.accountId,
      categoryId,
      dates,
      lastDate: last.date,
      nextDate: occurrences(bill, addDays(last.date, 1), addDays(last.date, 400))[0]!,
      transactionIds: list.map((x) => x.id),
    });
  }
  // Biggest monthly cost first.
  return found.sort((a, b) => monthlyCost(b) - monthlyCost(a) || a.name.localeCompare(b.name));
}

/**
 * The category a charge mostly belongs to. A split transaction (Costco: part groceries, part household)
 * still recurs as one whole charge, so detection keeps the full amount and files it under its biggest part,
 * instead of running it through expandSplits() like category totals do.
 */
function mainCategory(tx: Transaction): ID | undefined {
  const parts = (tx as Transaction & { splits?: { amount: Cents; categoryId: ID }[] }).splits;
  if (!parts || parts.length < 2) return tx.categoryId;
  return parts.reduce((best, p) => (Math.abs(p.amount) > Math.abs(best.amount) ? p : best)).categoryId;
}

function mostCommon(xs: string[]): string {
  const n = new Map<string, number>();
  for (const x of xs) n.set(x, (n.get(x) ?? 0) + 1);
  let best = xs[xs.length - 1]!, max = 0;
  for (const [x, c] of n) if (c > max || (c === max && x === xs[xs.length - 1])) { best = x; max = c; }
  return best;
}

/** A saved bill made from a suggestion. */
export function billFromFound(f: RecurringFound, id: ID, now: string): Bill {
  return { id, name: f.name, amount: f.amount, currency: f.currency, cadence: f.cadence, anchor: f.nextDate, accountId: f.accountId, categoryId: f.categoryId, match: f.key, varies: f.varies || undefined, createdAt: now, updatedAt: now };
}

// ---- Calendar ----

export interface DueItem {
  date: ISODate;
  kind: 'bill' | 'card';
  /** Bill id or card account id. */
  id: ID;
  name: string;
  /** Bill amount, or the card's minimum payment. */
  amount: Cents;
  currency: CurrencyCode;
  varies?: boolean;
  /** A matching payment was found in the transactions. */
  paid: boolean;
  /** Payments for it can be found in the transactions (a bill linked to a charge, a card with imported statements). */
  canCheck: boolean;
}

/** A charge within this many days of a due date counts as paying it. */
const PAID_WINDOW = 6;

/**
 * Every bill and card payment due from `from` to `to`, by date. Card payments are the minimum
 * (the card's own minimum if set, else its minimum rule) for cards with a balance and a due day.
 */
export function billCalendar(bills: Bill[], accounts: Account[], transactions: Pick<Transaction, 'accountId' | 'date' | 'amount' | 'description' | 'categoryId'>[], from: ISODate, to: ISODate, cardPaymentCategory = 'cat-card-payment'): DueItem[] {
  const items: DueItem[] = [];
  const charges = new Map<string, ISODate[]>();
  for (const tx of transactions) {
    if (tx.amount >= 0 || tx.date < addDays(from, -PAID_WINDOW) || tx.date > addDays(to, PAID_WINDOW)) continue;
    const k = merchantKey(tx.description);
    (charges.get(k) ?? charges.set(k, []).get(k)!).push(tx.date);
  }
  for (const b of bills) {
    const seen = b.match ? charges.get(b.match) ?? [] : [];
    for (const date of occurrences(b, from, to)) {
      const paid = seen.some((d) => Math.abs(daysBetween(date, d)) <= PAID_WINDOW);
      items.push({ date, kind: 'bill', id: b.id, name: b.name, amount: b.amount, currency: b.currency, varies: b.varies, paid, canCheck: !!b.match });
    }
  }
  for (const a of accounts) {
    if (a.type !== 'credit_card' || a.archived || !a.dueDay || a.balance <= 0) continue;
    const minimum = Math.min(a.balance, a.minPayment ?? estimateMinimum(a.balance, a.apr ?? 0, ruleFor(a)));
    const own = transactions.filter((x) => x.accountId === a.id);
    const payments = own.filter((x) => x.amount > 0 && (x.categoryId === cardPaymentCategory || !x.categoryId)).map((x) => x.date);
    for (const date of occurrences({ cadence: 'monthly', anchor: onDay(2000, 1, a.dueDay) }, from, to)) {
      // Paid when a payment reached the card in the three weeks before the due date.
      const paid = payments.some((d) => d <= date && daysBetween(d, date) <= 21);
      items.push({ date, kind: 'card', id: a.id, name: a.name + (a.last4 ? ` ·${a.last4}` : ''), amount: minimum, currency: a.currency, paid, canCheck: own.length > 0 });
    }
  }
  return items.sort((x, y) => x.date.localeCompare(y.date) || y.amount - x.amount);
}

/** Sum of amounts per currency. */
export function totalsByCurrency(items: { amount: Cents; currency: CurrencyCode }[]): Map<CurrencyCode, Cents> {
  const m = new Map<CurrencyCode, Cents>();
  for (const i of items) m.set(i.currency, (m.get(i.currency) ?? 0) + i.amount);
  return m;
}

/** The weeks of a calendar month as rows of 7 dates ('' for days outside the month), weeks starting on `firstDay` (0 = Sunday). */
export function monthGrid(month: string, firstDay: number): string[][] {
  const y = +month.slice(0, 4), m = +month.slice(5, 7);
  const days = new Date(Date.UTC(y, m, 0)).getUTCDate();
  const lead = (new Date(Date.UTC(y, m - 1, 1)).getUTCDay() - firstDay + 7) % 7;
  const cells: string[] = [...Array(lead).fill(''), ...Array.from({ length: days }, (_, i) => `${month}-${pad(i + 1)}`)];
  while (cells.length % 7) cells.push('');
  const rows: string[][] = [];
  for (let i = 0; i < cells.length; i += 7) rows.push(cells.slice(i, i + 7));
  return rows;
}

export function shiftMonth(month: string, by: number): string {
  return onDay(+month.slice(0, 4), +month.slice(5, 7) + by, 1).slice(0, 7);
}
