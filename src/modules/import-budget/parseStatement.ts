/**
 * Turn the text lines of a bank or credit card statement into transactions.
 * Runs entirely on the device. Pure functions, no network, no storage.
 *
 * Supports US, Spanish and Mexican statements:
 *  - US:     dates month/day (11/03 = Nov 3), amounts 1,234.56, English labels.
 *  - Spain:  dates day/month (03/11 = 3 Nov), amounts 1.234,56 (often with €), Spanish labels.
 *  - Mexico: dates day/month, amounts 1,234.56 (with $), Spanish labels.
 * The format is detected automatically and can be forced by the caller.
 *
 * Statements differ a lot between banks, so this is heuristic. Every transaction gets a
 * confidence level and the whole statement gets a reconciliation check (opening balance +
 * transactions = closing balance) so the user can see when something was missed.
 */
import type { Cents, ISODate } from '../../lib/types';
import type { TextLine } from './extractText';

export type StatementKind = 'credit-card' | 'bank' | 'unknown';

export type StatementRegion = 'us' | 'es' | 'mx';

export interface NumberFormat {
  /** Order of numeric dates. */
  dateOrder: 'mdy' | 'dmy';
  /** Decimal separator in amounts. */
  decimal: '.' | ',';
}

export const REGION_FORMATS: Record<StatementRegion, NumberFormat> = {
  us: { dateOrder: 'mdy', decimal: '.' },
  es: { dateOrder: 'dmy', decimal: ',' },
  mx: { dateOrder: 'dmy', decimal: '.' },
};

export interface ParsedTransaction {
  date: ISODate;
  description: string;
  /** Cents. Negative = money out (purchase, withdrawal, fee), positive = money in. */
  amount: Cents;
  /** How we decided the sign. 'guess' means the user should check it. */
  signBasis: 'column' | 'balance' | 'marker' | 'section' | 'statement-type' | 'guess';
  confidence: 'high' | 'medium' | 'low';
  page: number;
  rawLine: string;
  /** CSV files only: a category name, notes and tags given in the file (a spreadsheet, or this app's own export). */
  extra?: { category?: string; notes?: string; tags?: string[] };
}

export interface Reconciliation {
  opening: Cents;
  closing: Cents;
  /** Expected change according to the printed balances, in the app's sign convention. */
  expectedNet: Cents;
  /** Sum of the parsed transactions. */
  parsedNet: Cents;
  /** expectedNet - parsedNet. 0 means every cent is accounted for. */
  difference: Cents;
  ok: boolean;
}

export interface ParsedStatement {
  kind: StatementKind;
  format: NumberFormat;
  /** Best guess of the statement's region, from its language and number format. */
  region: StatementRegion;
  /** Currency printed on the statement if we could tell (USD, EUR, MXN). */
  currency?: string;
  periodStart?: ISODate;
  periodEnd?: ISODate;
  transactions: ParsedTransaction[];
  reconciliation?: Reconciliation;
  warnings: string[];
}

/** Lowercase and strip accents so "Depósitos" matches "depositos". */
export function fold(s: string): string {
  return s.normalize('NFD').replace(/[̀-ͯ]/g, '').toLowerCase();
}

// ---------------------------------------------------------------- amounts

const CUR_PREFIX = String.raw`(?:\$|€|US\$|MX\$|USD|EUR|MXN)?`;
const CUR_SUFFIX = String.raw`(?:\s?(?:€|EUR|USD|MXN|M\.?N\.?))?`;

function numberSrc(decimal: '.' | ','): string {
  // Money must have cents so that dates, reference numbers and zip codes are not read as money.
  return decimal === '.'
    ? String.raw`(?:\d{1,3}(?:,\d{3})+|\d+)\.\d{2}`
    : String.raw`(?:\d{1,3}(?:\.\d{3})+|\d+),\d{2}`;
}

function amountSrc(decimal: '.' | ','): string {
  const n = numberSrc(decimal);
  return String.raw`(?:[-+]\s?)?\(?[-+]?${CUR_PREFIX}\s?[-+]?${n}\)?${CUR_SUFFIX}(?:\s?(?:CR|DR|-|\+))?`;
}

export interface MoneyToken {
  cents: Cents; // always >= 0
  negativeMarker: boolean; // leading/trailing minus or parentheses
  creditMarker: boolean; // "CR" suffix or explicit "+"
  debitMarker: boolean; // "DR" suffix
}

export function parseMoney(token: string, decimal: '.' | ',' = '.'): MoneyToken | null {
  const t = token.trim();
  const m = t.match(new RegExp(decimal === '.' ? String.raw`(\d{1,3}(?:,\d{3})+|\d+)\.(\d{2})` : String.raw`(\d{1,3}(?:\.\d{3})+|\d+),(\d{2})`));
  if (!m) return null;
  const dollars = Number(m[1]!.replace(/[.,]/g, ''));
  const cents = dollars * 100 + Number(m[2]);
  const core = t.replace(/\s?(CR|DR)$/i, '').replace(/\s?(€|EUR|USD|MXN|M\.?N\.?)$/i, '');
  return {
    cents,
    negativeMarker: /^-|^\(.*\)$|^\(|\)$|-$|\$\s?-|-\s?\$|^[A-Z€$]{1,3}\s?-/.test(core),
    creditMarker: /CR$/i.test(t) || /^\+|\+$/.test(core),
    debitMarker: /DR$/i.test(t),
  };
}

/** Split trailing money columns off a line: "COFFEE  4.50  1,203.11" -> rest + [4.50, 1203.11]. */
export function splitTrailingAmounts(text: string, decimal: '.' | ','): { rest: string; amounts: string[] } {
  const re = new RegExp(String.raw`(?:^|\s)(${amountSrc(decimal)})\s*$`, 'i');
  let rest = text;
  const amounts: string[] = [];
  for (let i = 0; i < 4; i++) {
    const m = rest.match(re);
    if (!m) break;
    amounts.unshift(m[1]!.trim());
    rest = rest.slice(0, m.index).replace(/\s+$/, '');
  }
  return { rest, amounts };
}

// ---------------------------------------------------------------- dates

// English and Spanish month names (folded, no accents). No abbreviation means different months in the two languages.
const MONTHS: Record<string, number> = {
  jan: 1, ene: 1, feb: 2, mar: 3, apr: 4, abr: 4, may: 5, jun: 6, jul: 7,
  aug: 8, ago: 8, sep: 9, set: 9, oct: 10, nov: 11, dec: 12, dic: 12,
};
const MON = String.raw`(?:jan|ene|feb|mar|apr|abr|may|jun|jul|aug|ago|sept?|set|oct|nov|dec|dic)[a-z]*\.?`;

function monthNumber(word: string): number | undefined {
  return MONTHS[fold(word).replace(/\./g, '').slice(0, 3)];
}

export interface LooseDate { y?: number; m: number; d: number }

// A date at the very start of a line (run on folded text so Spanish accents are gone).
const LEADING_DATE = new RegExp(
  String.raw`^\s*(` +
    String.raw`\d{4}-\d{2}-\d{2}` + '|' +
    String.raw`\d{1,2}[/.-]\d{1,2}(?:[/.-]\d{2,4})?` + '|' +
    String.raw`\d{1,2}(?:\s+de)?[\s/-]+${MON}(?:(?:\s+de)?[\s/-]+\d{2,4})?` + '|' +
    String.raw`${MON}\s+\d{1,2}(?:,?\s+\d{4})?` +
    String.raw`)(?=\s|$)`,
  'i',
);

export function parseLooseDate(raw: string, order: 'mdy' | 'dmy'): LooseDate | null {
  const s = fold(raw).replace(/,/g, '').replace(/\s+/g, ' ').trim();
  let m = s.match(/^(\d{4})-(\d{2})-(\d{2})$/);
  if (m) return valid({ y: +m[1]!, m: +m[2]!, d: +m[3]! });
  m = s.match(/^(\d{1,2})[/.-](\d{1,2})(?:[/.-](\d{2,4}))?$/);
  if (m) {
    const y = m[3] ? (m[3].length === 2 ? 2000 + +m[3] : +m[3]) : undefined;
    const a = +m[1]!, b = +m[2]!;
    return valid(order === 'mdy' ? { y, m: a, d: b } : { y, m: b, d: a });
  }
  m = s.match(/^(\d{1,2})(?: de)?[ /-]+([a-z]+\.?)(?:(?: de)?[ /-]+(\d{2,4}))?$/);
  if (m) {
    const mon = monthNumber(m[2]!);
    const y = m[3] ? (m[3].length === 2 ? 2000 + +m[3] : +m[3]) : undefined;
    if (mon) return valid({ y, m: mon, d: +m[1]! });
  }
  m = s.match(/^([a-z]+)\.? (\d{1,2})(?: (\d{4}))?$/);
  if (m) {
    const mon = monthNumber(m[1]!);
    if (mon) return valid({ y: m[3] ? +m[3] : undefined, m: mon, d: +m[2]! });
  }
  return null;
}

/** Days in each month; February allows the 29th when the year is unknown or a leap year. */
const MONTH_DAYS = [31, 29, 31, 30, 31, 30, 31, 31, 30, 31, 30, 31];

function valid(d: LooseDate): LooseDate | null {
  if (!(d.m >= 1 && d.m <= 12 && d.d >= 1)) return null;
  const leap = d.y === undefined || (d.y % 4 === 0 && (d.y % 100 !== 0 || d.y % 400 === 0));
  const max = d.m === 2 && !leap ? 28 : MONTH_DAYS[d.m - 1]!;
  // "02/30" or "04/31" is a reference number or a misread, never a date (saving it would store a date that does not exist).
  return d.d <= max ? d : null;
}

function iso(y: number, m: number, d: number): ISODate {
  return `${y}-${String(m).padStart(2, '0')}-${String(d).padStart(2, '0')}`;
}

/** Fill in a missing year using the statement's closing date (a December purchase on a January statement is last year). */
function resolveYear(d: LooseDate, periodEnd?: ISODate): ISODate {
  if (d.y) return iso(d.y, d.m, d.d);
  if (!periodEnd) return iso(new Date().getFullYear(), d.m, d.d);
  const endY = +periodEnd.slice(0, 4);
  const endM = +periodEnd.slice(5, 7);
  return iso(d.m > endM ? endY - 1 : endY, d.m, d.d);
}

// Full dates (with a year) anywhere in a folded line, for finding the statement period.
const FULL_DATE_ANYWHERE = new RegExp(
  String.raw`(\d{4}-\d{2}-\d{2}|\d{1,2}[/.-]\d{1,2}[/.-]\d{2,4}|\d{1,2}(?:\s+de)?[\s/-]+${MON}(?:\s+de)?[\s/-]+\d{4}|${MON}\s+\d{1,2},?\s+\d{4})`,
  'gi',
);

/** Every full date (with a year) in a line of text, in order. Used to read due dates and the like. */
export function findDates(text: string, order: 'mdy' | 'dmy'): ISODate[] {
  return (fold(text).match(FULL_DATE_ANYWHERE) ?? [])
    .map((s) => parseLooseDate(s, order))
    .filter((d): d is LooseDate => !!d && !!d.y)
    .map((d) => iso(d.y!, d.m, d.d));
}

export function findPeriod(lines: TextLine[], order: 'mdy' | 'dmy'): { start?: ISODate; end?: ISODate } {
  // Drop payment due dates: they come after the period and would be mistaken for its end.
  const head = lines.filter((l) => l.page === 1).map((l) =>
    fold(l.text).replace(/(fecha limite de pago|limite de pago|payment due date|due date|vencimiento|pagar antes de)[:\s]*[^\s]+(\s+(de\s+)?[a-z]+\.?(\s+de)?\s+\d{4})?/g, ' '));
  const PERIOD_WORDS = /(statement|billing)\s+(period|cycle|dates?)|opening\/closing|closing date|period ending|through|\bto\b.*\d{4}|periodo|fecha de corte|\bdel\b.*\bal\b|extracto|liquidacion/;
  const periodLine = head.find((t) => PERIOD_WORDS.test(t) && (t.match(FULL_DATE_ANYWHERE)?.length ?? 0) >= 1);
  const pick = (t: string) =>
    (t.match(FULL_DATE_ANYWHERE) ?? [])
      .map((s) => parseLooseDate(s, order))
      .filter((d): d is LooseDate => !!d && !!d.y)
      .map((d) => iso(d.y!, d.m, d.d))
      .sort();
  const fromPeriod = periodLine ? pick(periodLine) : [];
  const dates = fromPeriod.length ? fromPeriod : pick(head.join('\n'));
  if (!dates.length) return {};
  return { start: fromPeriod.length > 1 ? dates[0] : undefined, end: dates[dates.length - 1] };
}

// ---------------------------------------------------------------- format, region, kind

const SPANISH_WORDS = /\b(saldo|fecha|concepto|movimientos?|cargos?|abonos?|depositos?|retiros?|importe|cuenta|periodo|tarjeta|pago minimo|comision(es)?)\b/g;

// Lines about a purchase made in another currency ("EUR 41.20 X 1.0866 EXCHG RATE"). They say nothing
// about the statement's own currency: a dollar card used in Spain is full of euro amounts.
const FX_LINE = /exchange|exchg|exch\.? rate|conversion|converted|foreign (currency|transaction)|fx rate|tipo de cambio|divisa|moneda extranjera|cambio aplicado|\brate\b/;
const BALANCE_LINE = /balance|saldo|credit limit|limite de credito|minimum payment|pago minimo|total (due|a pagar)|amount due|importe total/;

function currencyVotes(text: string): { EUR: number; USD: number; MXN: number; dollar: number } {
  const n = (re: RegExp) => (text.match(re) ?? []).length;
  return {
    EUR: n(/€|\beur\b|\beuros?\b/g),
    USD: n(/\busd\b|us\$|\bu\.s\. dollars?|\bdollars?\b|\bdolares\b/g),
    MXN: n(/\bmxn\b|mx\$|\bm\.n\.|\bpesos\b|moneda nacional/g),
    dollar: n(/\$/g) - n(/us\$|mx\$/g),
  };
}

/**
 * The statement's own currency. Order of evidence:
 *  1. currency marks on the balance lines (opening/closing balance, credit limit, amount due);
 *  2. currency marks on all other lines, ignoring lines about foreign purchases or exchange rates;
 *  3. the number format (US style -> USD, Mexico style -> MXN, Spain style -> EUR).
 * A "$" means MXN only on a Mexican-style statement. Returns undefined when unsure,
 * so the caller can fall back to the account's or the user's main currency.
 */
export function detectCurrency(lines: TextLine[], f: { decimal: '.' | ','; spanish: boolean; dateOrder: 'mdy' | 'dmy' }): string | undefined {
  const folded = lines.map((l) => fold(l.text)).filter((t) => !FX_LINE.test(t));
  const mexicanStyle = f.spanish && f.decimal === '.' && f.dateOrder === 'dmy';
  const pick = (v: ReturnType<typeof currencyVotes>, strictEuro: boolean): string | undefined => {
    const score = { EUR: v.EUR, USD: v.USD + (v.MXN || mexicanStyle ? 0 : v.dollar), MXN: v.MXN + (v.MXN || mexicanStyle ? v.dollar : 0) };
    // A US-style statement in English is very rarely in euros: only trust strong evidence.
    if (strictEuro && f.decimal === '.' && !f.spanish) score.EUR = 0;
    const ranked = (Object.entries(score) as [string, number][]).sort((a, b) => b[1] - a[1]);
    return ranked[0]![1] > 0 && ranked[0]![1] > ranked[1]![1] ? ranked[0]![0] : undefined;
  };
  const fromBalances = pick(currencyVotes(folded.filter((t) => BALANCE_LINE.test(t)).join('\n')), false);
  if (fromBalances) return fromBalances;
  const fromAll = pick(currencyVotes(folded.join('\n')), true);
  if (fromAll) return fromAll;
  if (f.decimal === ',') return 'EUR';
  if (mexicanStyle || (f.spanish && f.dateOrder === 'dmy')) return 'MXN';
  if (!f.spanish && f.dateOrder === 'mdy') return 'USD';
  return undefined;
}

/** Work out date order and decimal separator from the text itself. */
export function detectFormat(lines: TextLine[]): { format: NumberFormat; region: StatementRegion; currency?: string } {
  const all = fold(lines.map((l) => l.text).join('\n'));
  const commaDec = (all.match(/\d,\d{2}(?![\d,.])/g) ?? []).length;
  const dotDec = (all.match(/\d\.\d{2}(?![\d,.])/g) ?? []).length;
  const decimal: '.' | ',' = commaDec > dotDec ? ',' : '.';
  const spanish = (all.match(SPANISH_WORDS) ?? []).length >= 3;

  // Numeric evidence beats language: 25/11 can only be day/month, 11/25 only month/day.
  let dayFirst = 0, monthFirst = 0;
  for (const l of lines) {
    const m = l.text.match(/^\s*(\d{1,2})[/.-](\d{1,2})\b/);
    if (!m) continue;
    if (+m[1]! > 12 && +m[2]! <= 12) dayFirst++;
    if (+m[2]! > 12 && +m[1]! <= 12) monthFirst++;
  }
  const dateOrder: 'mdy' | 'dmy' = dayFirst > monthFirst ? 'dmy' : monthFirst > dayFirst ? 'mdy' : spanish || decimal === ',' ? 'dmy' : 'mdy';

  let currency = detectCurrency(lines, { decimal, spanish, dateOrder });

  const region: StatementRegion = decimal === ',' || currency === 'EUR' ? 'es' : spanish || dateOrder === 'dmy' || currency === 'MXN' ? 'mx' : 'us';
  if (!currency && region === 'us') currency = 'USD';
  return { format: { dateOrder, decimal }, region, currency };
}

// Only card statements print these (banks never ask for a minimum payment). Two or more settle it,
// however many times the statement also mentions checking or savings (Chase card statements do).
const CARD_ONLY = [/minimum payment/, /payment due date/, /payments and other credits/, /credit access line/, /cash access line/,
  /available credit/, /credit limit/, /annual percentage rate/, /late payment warning/, /pago minimo/, /fecha limite de pago/,
  /limite de credito/, /credito disponible/, /pago para no generar intereses/];

function detectKind(lines: TextLine[]): StatementKind {
  const all = fold(lines.map((l) => l.text).join('\n'));
  if (CARD_ONLY.filter((re) => re.test(all)).length >= 2) return 'credit-card';
  const card = (all.match(/credit limit|minimum payment|payment due date|new balance|available credit|cash advance|limite de credito|pago minimo|fecha limite de pago|credito disponible|tarjeta de credito|pago para no generar intereses/g) ?? []).length;
  const bank = (all.match(/checking|savings|beginning balance|ending balance|available balance|routing|cuenta corriente|cuenta de cheques|cuenta de ahorros?|cuenta nomina|saldo inicial|saldo medio|saldo promedio|\biban\b|\bclabe\b/g) ?? []).length;
  if (card === 0 && bank === 0) {
    // Weaker hints.
    if (/purchases|compras/.test(all)) return 'credit-card';
    if (/deposits|withdrawals|depositos|retiros|reintegros/.test(all)) return 'bank';
    return 'unknown';
  }
  return card >= bank ? 'credit-card' : 'bank';
}

type Direction = 'in' | 'out' | null;

const SECTION_IN = /^(deposits?|deposits and (other )?(additions|credits)|additions|credits|other credits|payments(,)? (and|&) (other )?credits|payments|refunds|interest (paid|earned)|abonos|depositos( y abonos)?|ingresos|pagos( y abonos)?|pagos y otros creditos|bonificaciones|devoluciones)\b/;
const SECTION_OUT = /^(withdrawals?|withdrawals and (other )?(debits|subtractions)|debits|other debits|electronic withdrawals|checks( paid)?|atm (and|&) debit card (withdrawals|purchases)|card purchases|purchases?( and adjustments| activity)?|purchases,? (balance transfers|cash advances).*|fees( charged)?|interest charged|service fees|cargos|retiros( y cargos)?|compras( y cargos)?|comisiones( cobradas)?|intereses( cobrados| y comisiones)?|reintegros|adeudos)\b/;

function sectionDirection(text: string, decimal: '.' | ','): Direction {
  const t = fold(text.trim());
  if (t.length > 70) return null;
  if (splitTrailingAmounts(t, decimal).amounts.length > 0) return null;
  if (SECTION_IN.test(t)) return 'in';
  if (SECTION_OUT.test(t)) return 'out';
  return null;
}

// Column headers for statements that print money-in and money-out in separate columns.
type ColumnRole = 'out' | 'in' | 'amount' | 'balance';

function detectColumns(line: TextLine): { role: ColumnRole; x: number }[] | null {
  const lt = fold(line.text);
  if (!/\b(date|fecha|f\. ?valor|f\. ?oper)\b/.test(lt) && !/description|transaction|details|concepto|descripcion|movimiento/.test(lt)) return null;
  const cols: { role: ColumnRole; x: number }[] = [];
  for (const c of line.cells) {
    const t = fold(c.text).replace(/\s*\([+-]\)\s*$/, '').trim();
    if (/^(withdrawals?|debits?|money out|paid out|charges?|cargos?|retiros?|debe|reintegros?|adeudos?)$|withdrawals?\/debits|debits?\/withdrawals?|retiros? ?\/ ?cargos?|cargos? ?\/ ?retiros?/.test(t)) cols.push({ role: 'out', x: c.x });
    else if (/^(deposits?|credits?|money in|paid in|abonos?|depositos?|haber|ingresos?)$|deposits?\/credits|credits?\/deposits?|additions|depositos? ?\/ ?abonos?|abonos? ?\/ ?depositos?/.test(t)) cols.push({ role: 'in', x: c.x });
    else if (/^(running |daily |ending )?balance$|^saldo( final| disponible)?$/.test(t)) cols.push({ role: 'balance', x: c.x });
    else if (/^(amount|importe|monto|cantidad)(\s*\(\$\)|\s*\(?(eur|€|mxn)\)?)?$/.test(t)) cols.push({ role: 'amount', x: c.x });
  }
  return cols.length >= 2 || cols.some((c) => c.role !== 'amount') ? cols : null;
}

function nearestColumn(cols: { role: ColumnRole; x: number }[], x: number): ColumnRole {
  let best = cols[0]!;
  let bestD = Infinity;
  for (const c of cols) {
    const d = Math.abs(c.x - x);
    if (d < bestD) { best = c; bestD = d; }
  }
  return best.role;
}

// ---------------------------------------------------------------- lines we must not treat as transactions (folded text)

const NOT_A_TRANSACTION = /^(total|subtotal|suma|(beginning|ending|opening|closing|previous|new|daily|average|statement) balance|balance (forward|brought|carried)|minimum payment|payment due|credit limit|available credit|page \d|saldo|pago minimo|limite de credito|credito disponible|pagina \d)/;

const BALANCE_LABELS: { re: RegExp; which: 'opening' | 'closing' }[] = [
  { re: /^(previous|beginning|opening|starting) balance\b/, which: 'opening' },
  { re: /^balance (forward|brought forward|last statement)\b/, which: 'opening' },
  { re: /^saldo (anterior|inicial|al inicio( del periodo)?|de apertura)\b/, which: 'opening' },
  { re: /^(new|ending|closing) balance\b/, which: 'closing' },
  { re: /^balance (this statement|carried forward)\b/, which: 'closing' },
  { re: /^(saldo (final|actual|al corte|a la fecha|al cierre)|nuevo saldo)\b/, which: 'closing' },
];

// ---------------------------------------------------------------- main

export function parseStatement(lines: TextLine[], opts: { region?: StatementRegion; kind?: 'bank' | 'credit-card' } = {}): ParsedStatement {
  const warnings: string[] = [];
  const detected = detectFormat(lines);
  const region = opts.region ?? detected.region;
  const format = opts.region ? REGION_FORMATS[opts.region] : detected.format;
  const currency = opts.region ? ({ us: 'USD', es: 'EUR', mx: 'MXN' } as const)[opts.region] : detected.currency;
  const dec = format.decimal;
  const amountExact = new RegExp(`^${amountSrc(dec)}$`, 'i');
  // The user can say what kind of statement it is on the review screen; then it is never second-guessed.
  let kind: StatementKind = opts.kind ?? detectKind(lines);
  const period = findPeriod(lines, format.dateOrder);
  if (!period.end) warnings.push('Could not find the statement dates, so years on transactions are a guess. Please check them.');

  let section: Direction = null;
  let columns: { role: ColumnRole; x: number }[] | null = null;
  let lastBalance: Cents | null = null;
  let opening: Cents | undefined;
  let closing: Cents | undefined;
  const out: ParsedTransaction[] = [];
  let prev: { tx: ParsedTransaction; line: TextLine } | null = null;
  let cardMinusSeen = false;

  for (const line of lines) {
    let text = line.text.trim();
    if (!text) continue;
    let folded = fold(text);

    // Opening/closing balances (may appear anywhere, often in a summary box).
    const strippedFolded = folded.replace(LEADING_DATE, '').trim();
    for (const b of BALANCE_LABELS) {
      if (b.re.test(strippedFolded)) {
        const amts = splitTrailingAmounts(text.replace(LEADING_DATE, '').trim(), dec).amounts;
        const tok = amts.length ? parseMoney(amts[amts.length - 1]!, dec) : null;
        if (tok) {
          const v = tok.negativeMarker || (tok.creditMarker && !/^\+/.test(amts[amts.length - 1]!)) ? -tok.cents : tok.cents;
          if (b.which === 'opening' && opening === undefined) { opening = v; lastBalance = v; }
          if (b.which === 'closing' && closing === undefined) closing = v;
        }
      }
    }

    const cols = detectColumns(line);
    if (cols) { columns = cols; prev = null; continue; }
    const sec = sectionDirection(text, dec);
    if (sec) { section = sec; prev = null; continue; }
    // A heading printed on the same line as the first transaction under it: "PURCHASE  11/16  STORE  45.90".
    const glued = folded.match(/^([a-z][a-z ,&/-]{2,60}?)\s+(?=\d{1,2}[/.-]\d{1,2}\b)/);
    const gluedSec = glued ? sectionDirection(glued[1]!, dec) : null;
    if (gluedSec) {
      section = gluedSec;
      text = text.slice(glued![0].length);
      folded = folded.slice(glued![0].length);
    }

    const dm = folded.match(LEADING_DATE);
    const { rest, amounts } = splitTrailingAmounts(text, dec);

    if (!dm || amounts.length === 0) {
      // Possible wrapped description line right under a transaction.
      if (prev && !dm && amounts.length === 0 && prev.line.page === line.page &&
          Math.abs(prev.line.y - line.y) < 16 && text.length < 60 && !NOT_A_TRANSACTION.test(folded) &&
          !/^(page|continued|account|member fdic|pagina|continua|cuenta)/.test(folded)) {
        prev.tx.description = `${prev.tx.description} ${text}`.trim();
      }
      prev = null;
      continue;
    }

    // Folding only removes accents and changes case, so lengths line up with the original text.
    let afterDate = rest.slice(dm[0].length).trim();
    // Skip a second (posting / value) date if present.
    const second = fold(afterDate).match(LEADING_DATE);
    if (second && parseLooseDate(second[1]!, format.dateOrder)) afterDate = afterDate.slice(second[0].length).trim();
    const description = afterDate.replace(/\s{2,}/g, ' ').trim();
    if (!description || NOT_A_TRANSACTION.test(fold(description))) { prev = null; continue; }

    const loose = parseLooseDate(dm[1]!, format.dateOrder);
    if (!loose) { prev = null; continue; }
    const date = resolveYear(loose, period.end);

    // Work out which trailing number is the transaction and which (if any) is a running balance.
    const tokens = amounts.map((a) => parseMoney(a, dec)).filter((t): t is MoneyToken => !!t);
    if (!tokens.length) { prev = null; continue; }
    let amountTok = tokens[0]!;
    let balanceTok: MoneyToken | undefined;
    let colRole: ColumnRole | undefined;

    if (columns && line.cells.length) {
      const moneyCells = line.cells.filter((c) => amountExact.test(c.text));
      const roles = moneyCells.map((c) => ({ role: nearestColumn(columns!, c.x), tok: parseMoney(c.text, dec)! }));
      const txCell = roles.find((r) => r.role !== 'balance');
      const balCell = roles.find((r) => r.role === 'balance');
      if (txCell) { amountTok = txCell.tok; colRole = txCell.role; }
      if (balCell) balanceTok = balCell.tok;
    } else if (tokens.length >= 2) {
      // GUESS: with two numbers and no headers, the last one is a running balance.
      amountTok = tokens[tokens.length - 2]!;
      balanceTok = tokens[tokens.length - 1];
    }

    let sign: 1 | -1;
    let signBasis: ParsedTransaction['signBasis'];
    const bal = balanceTok ? (balanceTok.negativeMarker ? -balanceTok.cents : balanceTok.cents) : undefined;

    if (colRole === 'out' || colRole === 'in') {
      sign = colRole === 'out' ? -1 : 1; signBasis = 'column';
    } else if (bal !== undefined && lastBalance !== null && Math.abs(bal - lastBalance) === amountTok.cents) {
      const delta = bal - lastBalance;
      sign = (kind === 'credit-card' ? -delta : delta) >= 0 ? 1 : -1; signBasis = 'balance';
    } else if (amountTok.creditMarker) {
      sign = 1; signBasis = 'marker';
    } else if (amountTok.debitMarker) {
      sign = -1; signBasis = 'marker';
    } else if (amountTok.negativeMarker) {
      // Credit cards print payments/refunds as negative; banks print withdrawals as negative.
      sign = kind === 'credit-card' ? 1 : -1; signBasis = 'marker';
      if (kind === 'credit-card') cardMinusSeen = true;
    } else if (section) {
      sign = section === 'in' ? 1 : -1; signBasis = 'section';
    } else if (kind === 'credit-card') {
      sign = -1; signBasis = 'statement-type'; // a plain positive number on a card statement is a charge
    } else {
      sign = -1; signBasis = 'guess';
    }
    if (bal !== undefined) lastBalance = bal;

    const confidence: ParsedTransaction['confidence'] =
      signBasis === 'guess' ? 'low' : signBasis === 'statement-type' || signBasis === 'section' ? 'medium' : 'high';

    const tx: ParsedTransaction = {
      date, description, amount: sign * amountTok.cents, signBasis, confidence, page: line.page, rawLine: text,
    };
    out.push(tx);
    prev = { tx, line };
  }

  // A card statement that prints payments and refunds with a minus prints every charge without
  // one, whatever heading it sits under (a heading we did not recognize, such as "PURCHASE" right
  // after "PAYMENTS AND OTHER CREDITS", must not turn purchases into money in).
  if (kind === 'credit-card' && cardMinusSeen) {
    for (const t of out) {
      if (t.signBasis === 'section' && t.amount > 0) { t.amount = -t.amount; t.signBasis = 'statement-type'; }
    }
  }

  // Some rows had a minus sign and the rest had none. Two common layouts:
  //  - bank: withdrawals printed with a minus, deposits without one;
  //  - card: payments and refunds printed with a minus, purchases without one.
  // (The printed balances cannot tell these apart: each is the mirror of the other.) A statement
  // with bank wording is read as a bank one. Otherwise pick the layout where spending is the larger
  // group: statements have far more purchases than payments or deposits.
  if (kind !== 'credit-card' && !opts.kind) {
    const minus = out.filter((t) => t.signBasis === 'marker' && t.amount < 0);
    const plain = out.filter((t) => t.signBasis === 'guess');
    if (minus.length && plain.length) {
      const layout: 'bank' | 'card' = kind === 'bank' || minus.length >= plain.length ? 'bank' : 'card';
      if (layout === 'bank') {
        for (const t of plain) { t.amount = Math.abs(t.amount); t.signBasis = 'marker'; t.confidence = 'medium'; }
      } else {
        kind = 'credit-card';
        for (const t of minus) t.amount = Math.abs(t.amount);
        for (const t of plain) { t.signBasis = 'statement-type'; t.confidence = 'medium'; }
      }
    }
  }

  // Every amount has the opposite sign of what the balances say: either all the signs or the
  // kind of statement (bank vs card, which decides which way the balance moves) was read wrong.
  // Keep whichever reading has spending as the larger group. Column and running-balance signs are
  // read straight from the statement, so they are never flipped.
  if (opening !== undefined && closing !== undefined && out.length) {
    const net = out.reduce((s, t) => s + t.amount, 0);
    const expected = kind === 'credit-card' ? opening - closing : closing - opening;
    if (net !== expected && net === -expected) {
      const spendingNow = out.filter((t) => t.amount < 0).length;
      const strong = out.some((t) => t.signBasis === 'column' || t.signBasis === 'balance');
      if (!opts.kind && (strong || spendingNow * 2 >= out.length)) {
        kind = kind === 'credit-card' ? 'bank' : 'credit-card';
      } else {
        for (const t of out) { t.amount = -t.amount; if (t.confidence === 'high') t.confidence = 'medium'; }
      }
    }
  }

  // Reconcile against printed balances.
  let reconciliation: Reconciliation | undefined;
  if (opening !== undefined && closing !== undefined) {
    const parsedNet = out.reduce((s, t) => s + t.amount, 0);
    // Card balances are amounts owed: owed goes UP when money goes out.
    const expectedNet = kind === 'credit-card' ? opening - closing : closing - opening;
    reconciliation = { opening, closing, expectedNet, parsedNet, difference: expectedNet - parsedNet, ok: expectedNet === parsedNet };
    if (!reconciliation.ok) {
      warnings.push(
        `The transactions we found do not add up to the statement's balances (off by ${(Math.abs(reconciliation.difference) / 100).toFixed(2)}). ` +
          'Some lines may be missing or have the wrong sign. Please review before saving.',
      );
    }
  } else {
    warnings.push('Could not find opening and closing balances, so we could not double check the totals.');
  }
  if (out.length === 0) warnings.push('No transactions were recognized in this PDF.');
  if (out.some((t) => t.confidence === 'low')) warnings.push('Some amounts could be money in or money out. They are marked for you to check.');

  return { kind, format, region, currency, periodStart: period.start, periodEnd: period.end, transactions: out, reconciliation, warnings };
}
