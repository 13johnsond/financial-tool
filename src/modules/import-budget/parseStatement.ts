/**
 * Turn the text lines of a bank or credit card statement into transactions.
 * Runs entirely on the device. Pure functions, no network, no storage.
 *
 * Statements differ a lot between banks, so this is heuristic. Every transaction gets a
 * confidence level and the whole statement gets a reconciliation check (opening balance +
 * transactions = closing balance) so the user can see when something was missed.
 */
import type { Cents, ISODate } from '../../lib/types';
import type { TextLine } from './extractText';

export type StatementKind = 'credit-card' | 'bank' | 'unknown';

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
}

export interface Reconciliation {
  opening: Cents;
  closing: Cents;
  /** Expected change according to the printed balances, in the app's sign convention. */
  expectedNet: Cents;
  /** Sum of the parsed transactions. */
  parsedNet: Cents;
  /** expectedNet - parsedNet. 0 means every dollar is accounted for. */
  difference: Cents;
  ok: boolean;
}

export interface ParsedStatement {
  kind: StatementKind;
  periodStart?: ISODate;
  periodEnd?: ISODate;
  transactions: ParsedTransaction[];
  reconciliation?: Reconciliation;
  warnings: string[];
}

// ---------------------------------------------------------------- amounts

// Money must have cents (".dd") so that dates, reference numbers and zip codes are not read as money.
const AMOUNT_SRC = String.raw`(?:-\s?)?\(?-?\$?\s?\d{1,3}(?:,\d{3})*\.\d{2}\)?(?:\s?(?:CR|DR|-))?`;
const AMOUNT_AT_END = new RegExp(String.raw`(?:^|\s)(${AMOUNT_SRC})\s*$`, 'i');

export interface MoneyToken {
  cents: Cents; // always >= 0
  negativeMarker: boolean; // leading/trailing minus or parentheses
  creditMarker: boolean; // "CR" suffix
  debitMarker: boolean; // "DR" suffix
}

export function parseMoney(token: string): MoneyToken | null {
  const t = token.trim();
  const m = t.match(/(\d{1,3}(?:,\d{3})*)\.(\d{2})/);
  if (!m) return null;
  const dollars = Number(m[1]!.replace(/,/g, ''));
  const cents = dollars * 100 + Number(m[2]);
  return {
    cents,
    negativeMarker: /^-|^\(.*\)$|^\(|\)$|-$|\$-|-\$/.test(t.replace(/\s?(CR|DR)$/i, '')),
    creditMarker: /CR$/i.test(t),
    debitMarker: /DR$/i.test(t),
  };
}

/** Split trailing money columns off a line: "COFFEE  4.50  1,203.11" -> rest + [4.50, 1203.11]. */
function splitTrailingAmounts(text: string): { rest: string; amounts: string[] } {
  let rest = text;
  const amounts: string[] = [];
  for (let i = 0; i < 4; i++) {
    const m = rest.match(AMOUNT_AT_END);
    if (!m) break;
    amounts.unshift(m[1]!.trim());
    rest = rest.slice(0, m.index).replace(/\s+$/, '');
  }
  return { rest, amounts };
}

// ---------------------------------------------------------------- dates

const MONTHS: Record<string, number> = {
  jan: 1, feb: 2, mar: 3, apr: 4, may: 5, jun: 6, jul: 7, aug: 8, sep: 9, sept: 9, oct: 10, nov: 11, dec: 12,
};
const MON = String.raw`(?:Jan|Feb|Mar|Apr|May|Jun|Jul|Aug|Sept?|Oct|Nov|Dec)[a-z]*\.?`;

interface LooseDate { y?: number; m: number; d: number }

// A date at the very start of a line, optionally followed by a second (posting) date.
const LEADING_DATE = new RegExp(
  String.raw`^\s*(` +
    String.raw`\d{4}-\d{2}-\d{2}` + '|' +
    String.raw`\d{1,2}[/-]\d{1,2}(?:[/-]\d{2,4})?` + '|' +
    String.raw`${MON}\s+\d{1,2}(?:,?\s+\d{4})?` + '|' +
    String.raw`\d{1,2}\s+${MON}(?:\s+\d{4})?` +
    String.raw`)(?=\s|$)`,
  'i',
);

function parseLooseDate(s: string): LooseDate | null {
  let m = s.match(/^(\d{4})-(\d{2})-(\d{2})$/);
  if (m) return { y: +m[1]!, m: +m[2]!, d: +m[3]! };
  m = s.match(/^(\d{1,2})[/-](\d{1,2})(?:[/-](\d{2,4}))?$/);
  if (m) {
    // GUESS: US order (month/day). Day-first statements (UK/EU) are not handled yet.
    const y = m[3] ? (m[3].length === 2 ? 2000 + +m[3] : +m[3]) : undefined;
    return valid({ y, m: +m[1]!, d: +m[2]! });
  }
  m = s.match(/^([A-Za-z]+)\.?\s+(\d{1,2})(?:,?\s+(\d{4}))?$/);
  if (m) {
    const mon = MONTHS[m[1]!.slice(0, 4).toLowerCase()] ?? MONTHS[m[1]!.slice(0, 3).toLowerCase()];
    if (mon) return valid({ y: m[3] ? +m[3] : undefined, m: mon, d: +m[2]! });
  }
  m = s.match(/^(\d{1,2})\s+([A-Za-z]+)\.?(?:\s+(\d{4}))?$/);
  if (m) {
    const mon = MONTHS[m[2]!.slice(0, 3).toLowerCase()];
    if (mon) return valid({ y: m[3] ? +m[3] : undefined, m: mon, d: +m[1]! });
  }
  return null;
}

function valid(d: LooseDate): LooseDate | null {
  return d.m >= 1 && d.m <= 12 && d.d >= 1 && d.d <= 31 ? d : null;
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

// Full dates anywhere in a line (used for finding the statement period).
const FULL_DATE_ANYWHERE = new RegExp(
  String.raw`\b(\d{4}-\d{2}-\d{2}|\d{1,2}/\d{1,2}/\d{2,4}|${MON}\s+\d{1,2},?\s+\d{4})\b`,
  'gi',
);

function findPeriod(lines: TextLine[]): { start?: ISODate; end?: ISODate } {
  const head = lines.filter((l) => l.page === 1).map((l) => l.text);
  const periodLine = head.find((t) =>
    /(statement|billing)\s+(period|cycle|dates?)|opening\/closing|closing date|period ending|through|\bto\b.*\d{4}/i.test(t) &&
    (t.match(FULL_DATE_ANYWHERE)?.length ?? 0) >= 1,
  );
  const pick = (t: string) =>
    (t.match(FULL_DATE_ANYWHERE) ?? [])
      .map((s) => parseLooseDate(s.replace(/,/g, '').replace(/\s+/g, ' ')))
      .filter((d): d is LooseDate => !!d && !!d.y)
      .map((d) => iso(d.y!, d.m, d.d))
      .sort();
  const fromPeriod = periodLine ? pick(periodLine) : [];
  const dates = fromPeriod.length ? fromPeriod : pick(head.join('\n'));
  if (!dates.length) return {};
  return { start: fromPeriod.length > 1 ? dates[0] : undefined, end: dates[dates.length - 1] };
}

// ---------------------------------------------------------------- statement kind and sections

function detectKind(lines: TextLine[]): StatementKind {
  const all = lines.map((l) => l.text).join('\n');
  const card = (all.match(/credit limit|minimum payment|payment due date|new balance|available credit|purchases|cash advance/gi) ?? []).length;
  const bank = (all.match(/checking|savings|beginning balance|ending balance|deposits|withdrawals|available balance|routing/gi) ?? []).length;
  if (card === 0 && bank === 0) return 'unknown';
  return card >= bank ? 'credit-card' : 'bank';
}

type Direction = 'in' | 'out' | null;

const SECTION_IN = /^(deposits?|deposits and (other )?(additions|credits)|additions|credits|other credits|payments(,)? (and|&) (other )?credits|payments|refunds|interest (paid|earned))\b/i;
const SECTION_OUT = /^(withdrawals?|withdrawals and (other )?(debits|subtractions)|debits|other debits|electronic withdrawals|checks( paid)?|atm (and|&) debit card (withdrawals|purchases)|card purchases|purchases( and adjustments)?|purchases,? (balance transfers|cash advances).*|fees( charged)?|interest charged|service fees)\b/i;

function sectionDirection(text: string): Direction {
  const t = text.trim();
  if (t.length > 70) return null;
  if (splitTrailingAmounts(t).amounts.length > 0 && !/^total/i.test(t)) return null;
  if (SECTION_IN.test(t)) return 'in';
  if (SECTION_OUT.test(t)) return 'out';
  return null;
}

// Column headers for statements that print money-in and money-out in separate columns.
type ColumnRole = 'out' | 'in' | 'amount' | 'balance';

function detectColumns(line: TextLine): { role: ColumnRole; x: number }[] | null {
  if (!/\b(date)\b/i.test(line.text) && !/description|transaction|details/i.test(line.text)) return null;
  const cols: { role: ColumnRole; x: number }[] = [];
  for (const c of line.cells) {
    const t = c.text.toLowerCase();
    if (/^(withdrawals?|debits?|money out|paid out|charges?)(\s*\(-\))?$|withdrawals?\/debits|debits?\/withdrawals?/.test(t)) cols.push({ role: 'out', x: c.x });
    else if (/^(deposits?|credits?|money in|paid in)(\s*\(\+\))?$|deposits?\/credits|credits?\/deposits?|additions/.test(t)) cols.push({ role: 'in', x: c.x });
    else if (/^(running |daily |ending )?balance$/.test(t)) cols.push({ role: 'balance', x: c.x });
    else if (/^amount(\s*\(\$\))?$/.test(t)) cols.push({ role: 'amount', x: c.x });
  }
  return cols.length >= 2 || cols.some((c) => c.role !== 'amount') ? cols : null;
}

function nearestColumn(cols: { role: ColumnRole; x: number }[], x: number): ColumnRole {
  // Money is usually right-aligned under its header, so compare against the header's span.
  let best = cols[0]!;
  let bestD = Infinity;
  for (const c of cols) {
    const d = Math.abs(c.x - x);
    if (d < bestD) { best = c; bestD = d; }
  }
  return best.role;
}

// ---------------------------------------------------------------- lines we must not treat as transactions

const NOT_A_TRANSACTION = /^(total|subtotal|(beginning|ending|opening|closing|previous|new|daily|average|statement) balance|balance (forward|brought|carried)|minimum payment|payment due|credit limit|available credit|page \d)/i;

const BALANCE_LABELS: { re: RegExp; which: 'opening' | 'closing' }[] = [
  { re: /^(previous|beginning|opening|starting) balance\b/i, which: 'opening' },
  { re: /^balance (forward|brought forward|last statement)\b/i, which: 'opening' },
  { re: /^(new|ending|closing) balance\b/i, which: 'closing' },
  { re: /^balance (this statement|carried forward)\b/i, which: 'closing' },
];

// ---------------------------------------------------------------- main

export function parseStatement(lines: TextLine[]): ParsedStatement {
  const warnings: string[] = [];
  const kind = detectKind(lines);
  const period = findPeriod(lines);
  if (!period.end) warnings.push('Could not find the statement dates, so years on transactions are a guess. Please check them.');

  let section: Direction = null;
  let columns: { role: ColumnRole; x: number }[] | null = null;
  let lastBalance: Cents | null = null;
  let opening: Cents | undefined;
  let closing: Cents | undefined;
  const out: ParsedTransaction[] = [];
  let prev: { tx: ParsedTransaction; line: TextLine } | null = null;

  for (const line of lines) {
    const text = line.text.trim();
    if (!text) continue;

    // Opening/closing balances (may appear anywhere, often in a summary box).
    const stripped = text.replace(LEADING_DATE, '').trim();
    for (const b of BALANCE_LABELS) {
      if (b.re.test(stripped)) {
        const amts = splitTrailingAmounts(stripped).amounts;
        const tok = amts.length ? parseMoney(amts[amts.length - 1]!) : null;
        if (tok) {
          const v = tok.negativeMarker || tok.creditMarker ? -tok.cents : tok.cents;
          if (b.which === 'opening' && opening === undefined) { opening = v; lastBalance = v; }
          if (b.which === 'closing' && closing === undefined) closing = v;
        }
      }
    }

    const cols = detectColumns(line);
    if (cols) { columns = cols; prev = null; continue; }
    const sec = sectionDirection(text);
    if (sec) { section = sec; prev = null; continue; }

    const dm = text.match(LEADING_DATE);
    const { rest, amounts } = splitTrailingAmounts(text);

    if (!dm || amounts.length === 0) {
      // Possible wrapped description line right under a transaction.
      if (prev && !dm && amounts.length === 0 && prev.line.page === line.page &&
          Math.abs(prev.line.y - line.y) < 16 && text.length < 60 && !NOT_A_TRANSACTION.test(text) &&
          !/^(page|continued|account|member fdic)/i.test(text)) {
        prev.tx.description = `${prev.tx.description} ${text}`.trim();
      }
      prev = null;
      continue;
    }

    let afterDate = rest.slice(dm[0].length).trim();
    // Skip a second (posting) date if present.
    const second = afterDate.match(LEADING_DATE);
    if (second && parseLooseDate(second[1]!.replace(/,/g, ''))) afterDate = afterDate.slice(second[0].length).trim();
    const description = afterDate.replace(/\s{2,}/g, ' ').trim();
    if (!description || NOT_A_TRANSACTION.test(description)) { prev = null; continue; }

    const loose = parseLooseDate(dm[1]!.replace(/,/g, '').replace(/\s+/g, ' '));
    if (!loose) { prev = null; continue; }
    const date = resolveYear(loose, period.end);

    // Work out which trailing number is the transaction and which (if any) is a running balance.
    const tokens = amounts.map((a) => parseMoney(a)!).filter(Boolean);
    let amountTok = tokens[0]!;
    let balanceTok: MoneyToken | undefined;
    let colRole: ColumnRole | undefined;

    if (columns && line.cells.length) {
      // Match each money cell to the closest column header.
      const moneyCells = line.cells.filter((c) => parseMoney(c.text) && new RegExp(`^${AMOUNT_SRC}$`, 'i').test(c.text));
      const roles = moneyCells.map((c) => ({ role: nearestColumn(columns!, c.x), tok: parseMoney(c.text)! }));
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
    } else if (bal !== undefined && lastBalance !== null && Math.abs(Math.abs(bal - lastBalance) - amountTok.cents) === 0) {
      const delta = bal - lastBalance;
      sign = (kind === 'credit-card' ? -delta : delta) >= 0 ? 1 : -1; signBasis = 'balance';
    } else if (amountTok.creditMarker) {
      sign = 1; signBasis = 'marker';
    } else if (amountTok.debitMarker) {
      sign = -1; signBasis = 'marker';
    } else if (amountTok.negativeMarker) {
      // Credit cards print payments/refunds as negative; banks print withdrawals as negative.
      sign = kind === 'credit-card' ? 1 : -1; signBasis = 'marker';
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

  // A bank statement that prints withdrawals with a minus sign prints deposits without one.
  if (kind !== 'credit-card' && out.some((t) => t.signBasis === 'marker' && t.amount < 0)) {
    for (const t of out) {
      if (t.signBasis === 'guess') { t.amount = Math.abs(t.amount); t.signBasis = 'marker'; t.confidence = 'medium'; }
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

  return { kind, periodStart: period.start, periodEnd: period.end, transactions: out, reconciliation, warnings };
}
