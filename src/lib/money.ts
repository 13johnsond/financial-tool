import { locale } from './i18n';
import { formatVersion, formatWithStyle, numberStyle, showCents } from './format';
import type { Account, AccountType, Cents, IncomeFrequency, IncomeSource } from './types';

/**
 * Clean up a typed number so both "1,234.56" (US/Mexico) and "1.234,56" or "12,50" (Spain, Spanish
 * iPhone keyboards) read correctly. Returns plain "1234.56" style text (not yet validated).
 * Rules: with both separators, the last one is the decimal point. A lone comma followed by 1 or 2
 * digits is a decimal comma ("12,5"); otherwise commas group thousands ("1,234"). Several dots are
 * thousands ("1.234.567").
 */
export function normalizeDecimal(input: string): string {
  let s = input.trim().replace(/[$€£¥\s\u00a0\u202f]/g, '');
  const lastComma = s.lastIndexOf(','), lastDot = s.lastIndexOf('.');
  if (lastComma >= 0 && lastDot >= 0) {
    s = lastComma > lastDot ? s.replace(/\./g, '').replace(',', '.') : s.replace(/,/g, '');
  } else if (lastComma >= 0) {
    const single = s.indexOf(',') === lastComma;
    const after = s.length - lastComma - 1;
    s = single && after >= 1 && after <= 2 ? s.replace(',', '.') : s.replace(/,/g, '');
  } else if (lastDot >= 0 && s.indexOf('.') !== lastDot && /^[-+]?\d{1,3}(\.\d{3})+$/.test(s)) {
    s = s.replace(/\./g, '');
  }
  return s;
}

/** Parse user-typed money ("$1,234.56", "-12", "12,50", "1.234,56") into integer cents. Returns null if invalid. */
export function parseMoney(input: string): Cents | null {
  const s = normalizeDecimal(input);
  if (s === '') return null;
  if (!/^[-+]?(\d+\.?\d*|\.\d+)$/.test(s)) return null;
  const neg = s.startsWith('-');
  const [whole, frac = ''] = s.replace(/^[-+]/, '').split('.');
  if (frac.length > 2) {
    // round half away from zero on the third decimal
    const cents = Number(whole || '0') * 100 + Number(frac.slice(0, 2).padEnd(2, '0')) + (Number(frac[2]) >= 5 ? 1 : 0);
    return neg ? -cents : cents;
  }
  const cents = Number(whole || '0') * 100 + Number(frac.padEnd(2, '0'));
  return neg && cents !== 0 ? -cents : cents;
}

/** Cents -> plain editable string, e.g. 123456 -> "1234.56" */
export function centsToInput(c: Cents | undefined): string {
  if (c === undefined || c === null) return '';
  const neg = c < 0;
  const a = Math.abs(c);
  return `${neg ? '-' : ''}${Math.floor(a / 100)}.${String(a % 100).padStart(2, '0')}`;
}

const fmtCache = new Map<string, Intl.NumberFormat>();
let fmtVersion = -1;
/** Cents as money in the user's chosen number format (Settings > Numbers and dates). */
export function formatMoney(c: Cents, currency = 'USD'): string {
  if (fmtVersion !== formatVersion()) { fmtCache.clear(); fmtVersion = formatVersion(); }
  const cents = showCents();
  const fixed = numberStyle() !== 'auto'; // a chosen style groups every number, so 1234 shows as 1,234 / 1.234
  const key = `${currency}|${cents}|${fixed}`;
  let f = fmtCache.get(key);
  if (!f) {
    const opts: Intl.NumberFormatOptions = {
      ...(cents ? {} : { minimumFractionDigits: 0, maximumFractionDigits: 0 }),
      ...(fixed ? { useGrouping: 'always' as unknown as boolean } : {}), // 'always' is ES2023; older lib types only know booleans
    };
    try {
      f = new Intl.NumberFormat(locale(), { style: 'currency', currency, ...opts });
    } catch {
      f = new Intl.NumberFormat(locale(), { style: 'currency', currency: 'USD', ...opts });
    }
    fmtCache.set(key, f);
  }
  return formatWithStyle(f, c / 100);
}

export function parsePercent(input: string): number | null {
  const s = normalizeDecimal(input.replace(/%/g, ''));
  if (s === '') return null;
  const n = Number(s);
  if (!Number.isFinite(n) || n < 0 || n > 1000) return null;
  return Math.round(n * 1000) / 1000;
}

export const PERIODS_PER_YEAR: Record<IncomeFrequency, number> = {
  weekly: 52,
  biweekly: 26,
  semimonthly: 24,
  monthly: 12,
  annual: 1,
  once: 0,
};

/** Average monthly amount of an income source (one-off incomes count as 0). */
export function monthlyIncome(i: Pick<IncomeSource, 'amount' | 'frequency'>): Cents {
  return Math.round((i.amount * PERIODS_PER_YEAR[i.frequency]) / 12);
}

/**
 * Is this income being paid now? An income whose end date has passed (an old job) or that has not
 * started yet (a new job next month) is left out of "monthly take-home" totals, but kept in the list.
 */
export function isCurrentIncome(i: Pick<IncomeSource, 'startDate' | 'endDate'>, today: string): boolean {
  if (i.endDate && i.endDate < today) return false;
  if (i.startDate && i.startDate > today) return false;
  return true;
}

/** GUESS used when a before-tax income has no tax rate of its own. */
export const DEFAULT_TAX_PERCENT = 25;

/** Percent of before-tax pay that does not reach the bank: tax plus other paycheck deductions. */
export function takenOutPercent(i: Pick<IncomeSource, 'taxPercent' | 'deductionsPercent'>): number {
  return Math.min(100, (i.taxPercent ?? DEFAULT_TAX_PERCENT) + (i.deductionsPercent ?? 0));
}

/** Monthly take-home pay: net incomes as entered, gross incomes minus their estimated tax. */
export function monthlyTakeHome(i: Pick<IncomeSource, 'amount' | 'frequency' | 'basis' | 'taxPercent' | 'deductionsPercent'>): Cents {
  if (i.basis === 'net') return monthlyIncome(i);
  const keep = 1 - takenOutPercent(i) / 100;
  return Math.round((i.amount * PERIODS_PER_YEAR[i.frequency] * keep) / 12);
}

export const LIABILITY_TYPES: AccountType[] = ['credit_card', 'loan'];
export function isLiability(t: AccountType): boolean {
  return LIABILITY_TYPES.includes(t);
}

export interface Totals {
  currency: string;
  cash: Cents;
  investments: Cents;
  cardDebt: Cents;
  otherDebt: Cents;
  netWorth: Cents;
  creditLimit: Cents;
  /** 0..1, only over cards that have a limit */
  utilization: number | null;
  /** Rough interest the card/loan balances accrue per month at their APR (simple APR/12). */
  monthlyInterest: Cents;
  /** Accounts left out because they are in another currency. */
  skipped: number;
}

export function computeTotals(accounts: Account[], currency: string): Totals {
  const t: Totals = { currency, cash: 0, investments: 0, cardDebt: 0, otherDebt: 0, netWorth: 0, creditLimit: 0, utilization: null, monthlyInterest: 0, skipped: 0 };
  let limitedBal = 0;
  for (const a of accounts) {
    if (a.archived) continue;
    if (a.currency !== currency) { t.skipped++; continue; }
    switch (a.type) {
      case 'checking': case 'savings': case 'cash': t.cash += a.balance; break;
      case 'investment': case 'retirement': t.investments += a.balance; break;
      case 'credit_card':
        t.cardDebt += a.balance;
        if (a.creditLimit && a.creditLimit > 0) { t.creditLimit += a.creditLimit; limitedBal += a.balance; }
        break;
      case 'loan': t.otherDebt += a.balance; break;
    }
    if (isLiability(a.type) && a.apr && a.balance > 0) t.monthlyInterest += Math.round((a.balance * a.apr) / 100 / 12);
  }
  t.netWorth = t.cash + t.investments - t.cardDebt - t.otherDebt;
  t.utilization = t.creditLimit > 0 ? limitedBal / t.creditLimit : null;
  return t;
}
