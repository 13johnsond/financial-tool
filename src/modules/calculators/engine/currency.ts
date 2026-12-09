/**
 * Currency conversion.
 *
 * Privacy: the only network request is to RATES_HOST, and it carries only
 * currency codes (e.g. ?base=USD). No amounts, balances or identifiers are
 * ever sent; conversion happens on the device. The app must only call
 * fetchRates after the user turns on settings.allowRateDownloads.
 *
 * Amounts use the app's uniform unit: value x 100 for EVERY currency
 * (so $5.00 is 500 and ¥500 is 50000), matching lib/money.ts.
 */
import { roundCents } from "./money";

export const RATES_HOST = "https://api.frankfurter.dev";
/** Cache key the app shell uses in the settings store. */
export const RATES_CACHE_KEY = "fx.rates";

export interface RateTable {
  base: string;
  /** Rates per 1 unit of base, e.g. { USD: 1, EUR: 0.86 }. Always contains base = 1. */
  rates: Record<string, number>;
  /** Date the rates were published, 'YYYY-MM-DD'. */
  date: string;
  /** When this device downloaded them (ISO timestamp), or when the user typed them. */
  fetchedAt: string;
  source: "frankfurter" | "manual";
}

const CODE = /^[A-Z]{3}$/;
function checkCode(c: string): string {
  const u = c.toUpperCase();
  if (!CODE.test(u)) throw new RangeError(`Not a currency code: ${c}`);
  return u;
}

/** Exchange rate from one currency to another using a table with any base. */
export function crossRate(from: string, to: string, table: RateTable): number {
  const f = checkCode(from), t = checkCode(to);
  if (f === t) return 1;
  const rf = f === table.base ? 1 : table.rates[f];
  const rt = t === table.base ? 1 : table.rates[t];
  if (!rf || !rt) throw new RangeError(`No rate for ${!rf ? f : t}`);
  return rt / rf;
}

/** Convert an amount (value x 100) from one currency to another, rounded to the nearest 1/100. */
export function convert(amount: number, from: string, to: string, table: RateTable): number {
  if (!Number.isInteger(amount)) throw new RangeError("amount must be a whole number (value x 100)");
  return roundCents(amount * crossRate(from, to, table));
}

/** The exact URL requested. Contains only a currency code. */
export function ratesUrl(base: string): string {
  return `${RATES_HOST}/v2/rates?base=${checkCode(base)}`;
}

/**
 * Accepts the Frankfurter v2 shape ([{date, base, quote, rate}, ...]) and the
 * older v1 shape ({base, date, rates: {...}}).
 */
export function parseRatesResponse(json: unknown, fetchedAt: string): RateTable {
  const ok = (r: unknown): r is number => typeof r === "number" && Number.isFinite(r) && r > 0;
  if (Array.isArray(json)) {
    if (json.length === 0) throw new Error("Empty rates response");
    const base = checkCode(String(json[0]?.base));
    const rates: Record<string, number> = { [base]: 1 };
    let date = "";
    for (const row of json) {
      if (!row || String(row.base).toUpperCase() !== base || !ok(row.rate)) continue;
      const q = String(row.quote).toUpperCase();
      if (!CODE.test(q)) continue;
      rates[q] = row.rate;
      if (typeof row.date === "string" && row.date > date) date = row.date;
    }
    return { base, rates, date, fetchedAt, source: "frankfurter" };
  }
  if (json && typeof json === "object" && "rates" in json) {
    const j = json as { base: string; date: string; rates: Record<string, unknown> };
    const base = checkCode(j.base);
    const rates: Record<string, number> = { [base]: 1 };
    for (const [k, v] of Object.entries(j.rates)) if (CODE.test(k) && ok(v)) rates[k] = v;
    return { base, rates, date: String(j.date ?? ""), fetchedAt, source: "frankfurter" };
  }
  throw new Error("Unrecognized rates response");
}

/**
 * Download rates. Sends no cookies, no referrer and no personal data.
 * `fetchImpl` is injectable for tests.
 */
export async function fetchRates(base: string, fetchImpl: typeof fetch = fetch, signal?: AbortSignal): Promise<RateTable> {
  const res = await fetchImpl(ratesUrl(base), {
    method: "GET",
    credentials: "omit",
    referrerPolicy: "no-referrer",
    cache: "no-store",
    signal,
  });
  if (!res.ok) throw new Error(`Rates download failed (HTTP ${res.status})`);
  return parseRatesResponse(await res.json(), new Date().toISOString());
}

/** A table from a rate the user typed: 1 `from` = `rate` `to`. */
export function manualRateTable(from: string, to: string, rate: number, now = new Date()): RateTable {
  if (!(rate > 0) || !Number.isFinite(rate)) throw new RangeError("rate must be a positive number");
  const f = checkCode(from), t = checkCode(to);
  return { base: f, rates: { [f]: 1, [t]: rate }, date: now.toISOString().slice(0, 10), fetchedAt: now.toISOString(), source: "manual" };
}

/** True when cached rates are older than `maxAgeHours` (default 24). Central banks publish on business days only. */
export function isStale(table: RateTable, now = new Date(), maxAgeHours = 24): boolean {
  return now.getTime() - Date.parse(table.fetchedAt) > maxAgeHours * 3_600_000;
}
