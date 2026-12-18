/**
 * Budget months that can start on any day (for example on payday) and the first day of the week.
 *
 * A budget month is named 'YYYY-MM' like a calendar month. With a start day other than the 1st,
 * a period is named after the calendar month it mostly falls in: starting on the 5th, Dec 5 – Jan 4
 * is "December"; starting on the 25th, Dec 25 – Jan 24 is "January" (pay on the 25th is for the
 * next month). GUESS: Dylan may prefer naming by the starting month.
 *
 * The start day is a synced setting (DB settings 'app'); main.ts and Settings call
 * setBudgetMonthStart so the pure budget functions can read it without passing it everywhere.
 */
import type { ISODate } from './types';

export const MAX_START_DAY = 28;
let startDay = 1;

export function setBudgetMonthStart(day: number | undefined): void {
  startDay = Number.isInteger(day) && day! >= 1 && day! <= MAX_START_DAY ? day! : 1;
}
export const budgetMonthStart = (): number => startDay;

const pad = (n: number) => String(n).padStart(2, '0');
const ym = (y: number, m: number) => { const d = new Date(y, m - 1, 1); return `${d.getFullYear()}-${pad(d.getMonth() + 1)}`; };
const ymd = (d: Date) => `${d.getFullYear()}-${pad(d.getMonth() + 1)}-${pad(d.getDate())}`;
/** Later half of the month: the period is named after the next month. */
const namedAfterNext = (s: number) => s > 15;

/** Budget month ('YYYY-MM') a date belongs to. */
export function budgetMonthOf(date: ISODate, start = startDay): string {
  if (start <= 1) return date.slice(0, 7);
  const y = Number(date.slice(0, 4)), m = Number(date.slice(5, 7)), d = Number(date.slice(8, 10));
  const startMonth = d >= start ? m : m - 1;
  return ym(y, namedAfterNext(start) ? startMonth + 1 : startMonth);
}

/** First and last day of a budget month. */
export function budgetMonthRange(month: string, start = startDay): { start: ISODate; end: ISODate } {
  const [y, m] = month.split('-').map(Number) as [number, number];
  const s = Math.max(1, start);
  const firstMonth = s > 1 && namedAfterNext(s) ? m - 1 : m;
  const from = new Date(y, firstMonth - 1, s);
  const to = new Date(y, firstMonth, s - 1); // day before the next period starts (day 0 = last day of month)
  return { start: ymd(from), end: ymd(to) };
}

/** How far through its budget month `today` is (0..1], or null when today is outside it. */
export function monthElapsed(month: string, today: ISODate, start = startDay): number | null {
  if (budgetMonthOf(today, start) !== month) return null;
  const r = budgetMonthRange(month, start);
  const day = (s: string) => Date.UTC(Number(s.slice(0, 4)), Number(s.slice(5, 7)) - 1, Number(s.slice(8, 10))) / 86400000;
  return (day(today) - day(r.start) + 1) / (day(r.end) - day(r.start) + 1);
}

// ---- Week start ----

/** 0 = Sunday … 6 = Saturday, or 'auto' to follow the phone's region. */
export type WeekStartPref = 'auto' | 0 | 1 | 6;

/** Regions whose calendars start the week on Sunday (US, Canada, Mexico, Brazil, Japan...). */
const SUNDAY_REGIONS = new Set(['US', 'CA', 'MX', 'BR', 'JP', 'IL', 'PH', 'KR', 'TW', 'HK', 'IN', 'ZA', 'AU', 'CO', 'PE', 'VE', 'GT', 'HN', 'SV', 'NI', 'PA', 'DO', 'PR', 'BO', 'PY']);

/** First day of the week for a language tag such as 'en-US' or 'es-ES' (Monday when unsure). */
export function regionWeekStart(tag?: string): 0 | 1 | 6 {
  const lang = tag ?? (typeof navigator !== 'undefined' ? navigator.language : 'en-US');
  try {
    const loc = new Intl.Locale(lang) as Intl.Locale & { getWeekInfo?: () => { firstDay: number }; weekInfo?: { firstDay: number } };
    const first = loc.getWeekInfo?.().firstDay ?? loc.weekInfo?.firstDay;
    if (first) return (first % 7) as 0 | 1 | 6; // Intl: 1 = Monday … 7 = Sunday
    const region = loc.maximize().region;
    if (region) return SUNDAY_REGIONS.has(region) ? 0 : 1;
  } catch { /* old browser */ }
  return 1;
}

export function resolveWeekStart(p: WeekStartPref | undefined, tag?: string): 0 | 1 | 6 {
  return p === 0 || p === 1 || p === 6 ? p : regionWeekStart(tag);
}

/** First day ('YYYY-MM-DD') of the week containing `date`. */
export function weekStartOf(date: ISODate, firstDay: number): ISODate {
  const d = new Date(Number(date.slice(0, 4)), Number(date.slice(5, 7)) - 1, Number(date.slice(8, 10)));
  d.setDate(d.getDate() - ((d.getDay() - firstDay + 7) % 7));
  return ymd(d);
}

export function addDays(date: ISODate, n: number): ISODate {
  const d = new Date(Number(date.slice(0, 4)), Number(date.slice(5, 7)) - 1, Number(date.slice(8, 10)) + n);
  return ymd(d);
}
