/** Calendar helpers for 'YYYY-MM-DD' dates. All math is done in UTC day numbers so time zones never shift a date. */

export type ISODate = string;

const DAY_MS = 86_400_000;

export function parseDate(d: ISODate): number {
  const m = /^(\d{4})-(\d{2})-(\d{2})$/.exec(d);
  if (!m) throw new RangeError(`Expected YYYY-MM-DD, got ${d}`);
  const t = Date.UTC(+m[1]!, +m[2]! - 1, +m[3]!);
  if (formatDay(t / DAY_MS) !== d) throw new RangeError(`Not a real date: ${d}`);
  return t / DAY_MS;
}

export function formatDay(day: number): ISODate {
  return new Date(day * DAY_MS).toISOString().slice(0, 10);
}

export function ymd(day: number): { y: number; m: number; d: number } {
  const dt = new Date(day * DAY_MS);
  return { y: dt.getUTCFullYear(), m: dt.getUTCMonth() + 1, d: dt.getUTCDate() };
}

/** Day number of the 1st of the month `offset` months after the month containing `day`. */
export function monthStart(day: number, offset = 0): number {
  const { y, m } = ymd(day);
  return Date.UTC(y, m - 1 + offset, 1) / DAY_MS;
}

/** Same day-of-month `months` later, clamped to the month's last day (Jan 31 + 1 month = Feb 28/29). */
export function addMonthsClamped(day: number, months: number, anchorDayOfMonth?: number): number {
  const { y, m, d } = ymd(day);
  const want = anchorDayOfMonth ?? d;
  const last = new Date(Date.UTC(y, m - 1 + months + 1, 0)).getUTCDate();
  return Date.UTC(y, m - 1 + months, Math.min(want, last)) / DAY_MS;
}
