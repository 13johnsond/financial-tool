/**
 * CSV files: read a bank's transaction export (or a spreadsheet) into the same shape as a parsed
 * PDF statement, so it goes through the same review screen; and write transactions out as CSV.
 * Pure functions, on the device.
 *
 * Reads US, Spanish and Mexican exports:
 *  - Separators: comma, semicolon (Spanish banks and Excel in Spanish), tab or '|'.
 *  - Columns found by their headings in English or Spanish ("Date", "Fecha operación", "Concepto",
 *    "Importe", "Cargos"/"Abonos", "Debit"/"Credit", "Saldo"...). Rows above the headings (account
 *    details some banks print first) are skipped. A file with no headings is read by its contents.
 *  - Dates 11/25/2026, 25/11/2026, 2026-11-25, 25-nov-2026; which way round is worked out from the
 *    file (a day over 12 settles it), else from the format picked or the number style.
 *  - Amounts 1,234.56 or 1.234,56, with or without symbols, minus signs, (parentheses), CR/DR.
 *  - Signs: one amount column keeps its sign, except on card files where purchases are positive
 *    (American Express, Discover...), which are switched. Separate money out / money in columns
 *    give the sign. The review screen can switch any row or all of them.
 */
import type { Cents, ISODate } from '../../lib/types';
import { t, tn } from '../../lib/i18n';
import type { TextLine } from './extractText';
import { fold, parseLooseDate, REGION_FORMATS, type NumberFormat, type ParsedStatement, type ParsedTransaction, type StatementRegion } from './parseStatement';
import { parseTags } from '../../lib/txExtras';

// ---------------------------------------------------------------- reading rows

/** Which character separates the fields: the one that splits the first lines most evenly. */
export function detectDelimiter(text: string): string {
  const lines = text.split(/\r?\n/).filter((l) => l.trim()).slice(0, 30);
  let best = ',', bestScore = -1;
  for (const d of [',', ';', '\t', '|']) {
    const counts = lines.map((l) => splitLine(l, d).length - 1);
    const max = Math.max(0, ...counts);
    if (!max) continue;
    // Lines with the most common count (the table), weighted by how many fields that gives.
    const freq = new Map<number, number>();
    for (const c of counts) if (c > 0) freq.set(c, (freq.get(c) ?? 0) + 1);
    const [n, times] = [...freq].sort((a, b) => b[1] - a[1] || b[0] - a[0])[0]!;
    const score = times * 10 + n;
    if (score > bestScore) { best = d; bestScore = score; }
  }
  return best;
}

function splitLine(line: string, d: string): string[] {
  return parseCsvRows(line, d)[0] ?? [];
}

/** RFC 4180 rows: quoted fields may hold the separator, "" for a quote, and line breaks. */
export function parseCsvRows(text: string, delimiter = detectDelimiter(text)): string[][] {
  const rows: string[][] = [];
  let row: string[] = [], cell = '', quoted = false, i = 0;
  const s = text.replace(/^\uFEFF/, '');
  while (i < s.length) {
    const c = s[i]!;
    if (quoted) {
      if (c === '"') {
        if (s[i + 1] === '"') { cell += '"'; i += 2; continue; }
        quoted = false; i++; continue;
      }
      cell += c; i++; continue;
    }
    if (c === '"' && cell.trim() === '') { quoted = true; cell = ''; i++; continue; }
    if (c === delimiter) { row.push(cell); cell = ''; i++; continue; }
    if (c === '\r' || c === '\n') {
      row.push(cell); cell = '';
      if (row.some((x) => x.trim())) rows.push(row);
      row = [];
      i += c === '\r' && s[i + 1] === '\n' ? 2 : 1;
      continue;
    }
    cell += c; i++;
  }
  row.push(cell);
  if (row.some((x) => x.trim())) rows.push(row);
  return rows.map((r) => r.map((x) => x.trim()));
}

// ---------------------------------------------------------------- columns

type Role = 'date' | 'description' | 'amount' | 'debit' | 'credit' | 'balance' | 'currency' | 'category' | 'notes' | 'tags' | 'type';
export type Columns = Partial<Record<Role, number>>;

/** Headings for each column, best first (folded: lowercase, no accents). */
const HEADINGS: Record<Role, string[]> = {
  date: ['transaction date', 'trans. date', 'trans date', 'date', 'fecha operacion', 'fecha de operacion', 'f. operacion', 'fecha', 'fecha valor', 'f. valor', 'posting date', 'post date', 'posted date', 'fecha contable', 'dia'],
  description: ['description', 'descripcion', 'concepto', 'payee', 'merchant', 'narrative', 'detalle', 'movimiento', 'name', 'details', 'transaction', 'referencia', 'reference', 'memo'],
  amount: ['amount', 'importe', 'monto', 'cantidad', 'valor', 'value', 'transaction amount'],
  debit: ['debit', 'debits', 'withdrawal', 'withdrawals', 'money out', 'paid out', 'cargo', 'cargos', 'retiro', 'retiros', 'debe', 'salida', 'salidas', 'gasto', 'gastos', 'outflow', 'charges'],
  credit: ['credit', 'credits', 'deposit', 'deposits', 'money in', 'paid in', 'abono', 'abonos', 'deposito', 'depositos', 'haber', 'entrada', 'entradas', 'ingreso', 'ingresos', 'inflow', 'payments'],
  balance: ['balance', 'running bal.', 'running balance', 'saldo', 'saldo disponible', 'saldo contable'],
  currency: ['currency', 'divisa', 'moneda'],
  category: ['category', 'categoria'],
  notes: ['notes', 'note', 'notas', 'nota'],
  tags: ['tags', 'tag', 'etiquetas', 'etiqueta'],
  type: ['type', 'tipo', 'credit/debit', 'debit/credit', 'dr/cr', 'cr/dr', 'transaction type', 'tipo de movimiento'],
};
const ROLE_ORDER: Role[] = ['date', 'amount', 'debit', 'credit', 'balance', 'currency', 'category', 'notes', 'tags', 'type', 'description'];

const cleanHead = (s: string) => fold(s).replace(/\(.*?\)/g, '').replace(/[“”"*:]/g, '').replace(/\s+/g, ' ').trim();

/** Match headings to columns: exact headings first, then headings that contain a known word. */
export function matchHeadings(row: string[]): Columns {
  const heads = row.map(cleanHead);
  const cols: Columns = {};
  const used = new Set<number>();
  for (const pass of ['exact', 'contains'] as const) {
    for (const role of ROLE_ORDER) {
      if (cols[role] !== undefined) continue;
      for (const kw of HEADINGS[role]) {
        const i = heads.findIndex((hd, j) => !used.has(j) && hd && (pass === 'exact' ? hd === kw
          : kw.length > 3 && new RegExp(`(^|[^a-z])${kw.replace(/[.*+?^${}()|[\]\\/]/g, '\\$&')}([^a-z]|$)`).test(hd)
            && !(role === 'description' && /account|cuenta|card|tarjeta/.test(hd))));
        if (i >= 0) { cols[role] = i; used.add(i); break; }
      }
    }
  }
  return cols;
}

const hasMoney = (c: Columns) => c.amount !== undefined || c.debit !== undefined || c.credit !== undefined;

const DATE_CELL = /^\s*(\d{4}-\d{1,2}-\d{1,2}|\d{1,2}[/.-]\d{1,2}[/.-]\d{2,4}|\d{1,2}[\s/-]+[a-z]{3,}\.?[\s/-]+\d{2,4})(?:[ T]\d{1,2}:\d{2}(:\d{2})?)?\s*$/i;
const MONEY_CELL = /^\s*[(+-]?\s*(?:[$€]|us\$|mx\$|usd|eur|mxn)?\s*[-+]?\d[\d.,\s\u00a0']*(?:\s*(?:[$€]|usd|eur|mxn))?\s*\)?\s*(?:cr|dr|-)?\s*$/i;

/** No headings: the date column is mostly dates, the amount column mostly numbers, the description the wordiest. */
function guessColumns(rows: string[][]): Columns {
  const width = Math.max(...rows.map((r) => r.length));
  const share = (i: number, re: RegExp) => rows.filter((r) => re.test(fold(r[i] ?? ''))).length / rows.length;
  const cols: Columns = {};
  for (let i = 0; i < width; i++) if (cols.date === undefined && share(i, DATE_CELL) > 0.8) cols.date = i;
  for (let i = 0; i < width; i++) if (i !== cols.date && cols.amount === undefined && share(i, MONEY_CELL) > 0.8) cols.amount = i;
  let best = -1, bestLetters = 0;
  for (let i = 0; i < width; i++) {
    if (i === cols.date || i === cols.amount) continue;
    const letters = rows.reduce((a, r) => a + ((r[i] ?? '').match(/\p{L}/gu)?.length ?? 0), 0);
    if (letters > bestLetters) { best = i; bestLetters = letters; }
  }
  if (best >= 0) cols.description = best;
  return cols;
}

// ---------------------------------------------------------------- values

/** "1.234,56 €", "(45.00)", "$-12.5", "20.00 CR" -> signed cents. Null when it is not an amount. */
export function csvAmount(raw: string, decimal: '.' | ','): Cents | null {
  let s = raw.trim();
  if (!s) return null;
  let sign = 1;
  if (/^\(.*\)$/.test(s)) { sign = -1; s = s.slice(1, -1); }
  if (/\bcr\.?$/i.test(s)) s = s.replace(/\s*cr\.?$/i, '');
  else if (/\bdr\.?$/i.test(s)) { sign = -sign; s = s.replace(/\s*dr\.?$/i, ''); }
  s = s.replace(/us\$|mx\$|usd|eur|mxn|m\.n\.|[$€£\s\u00a0\u202f']/gi, '');
  if (s.endsWith('-')) { sign = -sign; s = s.slice(0, -1); }
  if (s.startsWith('-')) { sign = -sign; s = s.slice(1); } else if (s.startsWith('+')) s = s.slice(1);
  if (decimal === '.') s = s.replace(/,/g, '');
  else s = s.replace(/\./g, '').replace(',', '.');
  if (!/^\d+(\.\d+)?$/.test(s)) return null;
  const cents = Math.round(Number(s) * 100);
  return cents === 0 ? 0 : sign * cents;
}

/** Which decimal separator the amounts use: "12,50" and "1.234,56" vote comma; "12.50" and "1,234.56" vote dot. */
function detectDecimal(values: string[]): '.' | ',' | undefined {
  let comma = 0, dot = 0;
  for (const v of values) {
    const s = v.replace(/[^\d.,]/g, '');
    if (/,\d{1,2}$/.test(s) || /\.\d{3},/.test(s)) comma++;
    else if (/\.\d{1,2}$/.test(s) || /,\d{3}\./.test(s)) dot++;
  }
  return comma > dot ? ',' : dot > comma ? '.' : undefined;
}

/** Day first or month first, from the dates themselves when one has a part over 12. */
function detectDateOrder(values: string[]): 'mdy' | 'dmy' | undefined {
  let mdy = 0, dmy = 0;
  for (const v of values) {
    const m = v.match(/^\s*(\d{1,2})[/.-](\d{1,2})[/.-]\d{2,4}/);
    if (!m) continue;
    if (+m[1]! > 12) dmy++;
    else if (+m[2]! > 12) mdy++;
  }
  return dmy > mdy ? 'dmy' : mdy > dmy ? 'mdy' : undefined;
}

function csvDate(raw: string, order: 'mdy' | 'dmy'): ISODate | null {
  const s = raw.trim().replace(/[ T]\d{1,2}:\d{2}(:\d{2})?(\s*[ap]\.?m\.?)?$/i, '');
  const ymd = s.match(/^(\d{4})[-/.](\d{1,2})[-/.](\d{1,2})$/);
  if (ymd) {
    const [y, m, d] = [+ymd[1]!, +ymd[2]!, +ymd[3]!];
    return m >= 1 && m <= 12 && d >= 1 && d <= 31 ? `${y}-${String(m).padStart(2, '0')}-${String(d).padStart(2, '0')}` : null;
  }
  const d = parseLooseDate(s, order);
  if (!d || !d.y) return null;
  return `${d.y}-${String(d.m).padStart(2, '0')}-${String(d.d).padStart(2, '0')}`;
}

const DEBIT_WORDS = /^(debit|debito|dr|d|cargo|withdrawal|retiro|sale|purchase|compra)$/;
const CREDIT_WORDS = /^(credit|credito|cr|c|abono|deposit|deposito|payment|pago|return|refund|devolucion)$/;

function currencyOf(s: string): string | undefined {
  const f = s.toUpperCase();
  if (/\bEUR\b|€/.test(f)) return 'EUR';
  if (/\bMXN\b|MX\$|\bM\.?N\.?\b/.test(f)) return 'MXN';
  if (/\bUSD\b|US\$/.test(f)) return 'USD';
  const code = f.match(/^\s*([A-Z]{3})\s*$/);
  return code?.[1];
}

// ---------------------------------------------------------------- the statement

export interface CsvStatement {
  parsed: ParsedStatement;
  /** Rows above the headings (account details), as text lines for finding the account. */
  lines: TextLine[];
  /** Which columns were used, for the layout check. */
  columns: Columns;
  delimiter: string;
}

export function parseCsvStatement(text: string, opts: { region?: StatementRegion; kind?: 'bank' | 'credit-card' } = {}): CsvStatement {
  const delimiter = detectDelimiter(text);
  const rows = parseCsvRows(text, delimiter);
  const warnings: string[] = [];

  // Headings: the first row (of the first 40) naming a date and an amount column.
  let headerAt = -1;
  let cols: Columns = {};
  for (let i = 0; i < Math.min(rows.length, 40); i++) {
    const c = matchHeadings(rows[i]!);
    if (c.date !== undefined && hasMoney(c)) { headerAt = i; cols = c; break; }
  }
  let data = rows.slice(headerAt + 1);
  if (headerAt < 0) {
    // No headings: use the longest run of rows with the most common width.
    const width = [...rows.reduce((m, r) => m.set(r.length, (m.get(r.length) ?? 0) + 1), new Map<number, number>())].sort((a, b) => b[1] - a[1])[0]?.[0] ?? 0;
    data = rows.filter((r) => r.length === width);
    cols = guessColumns(data);
  }
  if (cols.description === undefined) {
    // Headings without a description: the wordiest column left.
    const free = guessColumns(data.slice(0, 50));
    if (free.description !== undefined && !Object.values(cols).includes(free.description)) cols.description = free.description;
  }
  const preamble = rows.slice(0, Math.max(0, headerAt));
  const lines: TextLine[] = preamble.map((r, i) => {
    const textLine = r.filter(Boolean).join('  ');
    return { page: 1, y: i, cells: [{ x: 0, text: textLine }], text: textLine };
  });

  const cell = (r: string[], role: Role) => (cols[role] === undefined ? '' : r[cols[role]!] ?? '');
  const headText = headerAt >= 0 ? fold(rows[headerAt]!.join(' ')) : '';
  const spanish = /fecha|concepto|importe|saldo|cargo|abono|descripcion|movimiento/.test(headText);

  const moneyValues = data.flatMap((r) => (['amount', 'debit', 'credit', 'balance'] as Role[]).map((k) => cell(r, k))).filter(Boolean);
  const forced = opts.region ? REGION_FORMATS[opts.region] : undefined;
  const decimal = forced?.decimal ?? detectDecimal(moneyValues) ?? (delimiter === ';' ? ',' : '.');
  const dateOrder = detectDateOrder(data.map((r) => cell(r, 'date'))) ?? forced?.dateOrder ?? (decimal === ',' || spanish ? 'dmy' : 'mdy');
  const format: NumberFormat = { dateOrder, decimal };
  const region: StatementRegion = opts.region ?? (decimal === ',' ? 'es' : dateOrder === 'dmy' ? 'mx' : 'us');

  // Currency: a currency column, else a code or symbol in the headings or amounts.
  const curVotes = new Map<string, number>();
  const vote = (c?: string) => { if (c) curVotes.set(c, (curVotes.get(c) ?? 0) + 1); };
  for (const r of data) vote(cols.currency !== undefined ? currencyOf(cell(r, 'currency')) : undefined);
  if (!curVotes.size && headerAt >= 0) for (const hd of rows[headerAt]!) vote(currencyOf(hd.match(/\((.*?)\)/)?.[1] ?? (/€/.test(hd) ? '€' : '')));
  if (!curVotes.size) for (const v of moneyValues.slice(0, 200)) vote(/€|eur/i.test(v) ? 'EUR' : /mxn|mx\$/i.test(v) ? 'MXN' : /usd|us\$/i.test(v) ? 'USD' : undefined);
  const currency = [...curVotes].sort((a, b) => b[1] - a[1])[0]?.[0];
  if (curVotes.size > 1) warnings.push(t('This file has more than one currency. Only import the rows of one account at a time.'));

  // Rows.
  const typeWords = data.map((r) => fold(cell(r, 'type')));
  const typeIsSign = cols.type !== undefined && typeWords.filter((w) => DEBIT_WORDS.test(w) || CREDIT_WORDS.test(w)).length > data.length * 0.8;
  const kind: 'bank' | 'credit-card' = opts.kind
    ?? (typeWords.some((w) => w === 'sale') || /\bcard\b|tarjeta|card member|card no/.test(headText + ' ' + fold(lines.map((l) => l.text).join(' '))) ? 'credit-card' : 'bank');

  let skipped = 0;
  const txs: (ParsedTransaction & { balance?: Cents })[] = [];
  for (const r of data) {
    const date = csvDate(cell(r, 'date'), dateOrder);
    let amount: Cents | null = null;
    if (cols.amount !== undefined) amount = csvAmount(cell(r, 'amount'), decimal);
    if (amount === null && (cols.debit !== undefined || cols.credit !== undefined)) {
      const out = csvAmount(cell(r, 'debit'), decimal);
      const inn = csvAmount(cell(r, 'credit'), decimal);
      if (out) amount = -Math.abs(out);
      else if (inn) amount = Math.abs(inn);
      else if (out === 0 || inn === 0) amount = 0;
    }
    if (!date || amount === null || amount === 0) { if (r.some((x) => /\d/.test(x))) skipped++; continue; }
    if (typeIsSign) {
      const w = fold(cell(r, 'type'));
      amount = DEBIT_WORDS.test(w) ? -Math.abs(amount) : CREDIT_WORDS.test(w) ? Math.abs(amount) : amount;
    }
    const description = cell(r, 'description').replace(/\s+/g, ' ').trim() || cell(r, 'type') || t('(no description)');
    const balance = cols.balance !== undefined ? csvAmount(cell(r, 'balance'), decimal) ?? undefined : undefined;
    const extra = {
      category: cell(r, 'category') || undefined,
      notes: cell(r, 'notes') || undefined,
      tags: cols.tags !== undefined ? parseTags(cell(r, 'tags')) : undefined,
    };
    txs.push({
      date, description, amount, balance,
      signBasis: typeIsSign || cols.debit !== undefined ? 'column' : 'marker',
      confidence: 'high', page: 1, rawLine: r.join(' | '),
      ...(extra.category || extra.notes || extra.tags?.length ? { extra } : {}),
    });
  }

  // Card files that list purchases as positive amounts (most rows positive): switch them.
  if (kind === 'credit-card' && cols.amount !== undefined && !typeIsSign) {
    const pos = txs.filter((x) => x.amount > 0).length;
    if (pos > txs.length / 2) {
      for (const x of txs) { x.amount = -x.amount; x.signBasis = 'statement-type'; }
    }
  }

  if (skipped) warnings.push(tn(skipped, '{n} row was skipped: it had no date or amount (totals and notes rows usually).', '{n} rows were skipped: they had no date or amount (totals and notes rows usually).'));
  if (!txs.length) warnings.push(t('No transactions were found in this file. Check it has a date and an amount column.'));

  const dates = txs.map((x) => x.date).sort();
  const parsed: ParsedStatement = {
    kind, format, region, currency,
    periodStart: dates[0], periodEnd: dates[dates.length - 1],
    transactions: txs.map(({ balance: _b, ...x }) => x),
    reconciliation: kind === 'bank' ? reconcile(txs) : undefined,
    warnings,
  };
  return { parsed, lines, columns: cols, delimiter };
}

/**
 * With a balance column, check the rows add up: balance before the first row + every amount =
 * balance after the last row. Works whether the file lists oldest or newest first.
 */
function reconcile(txs: { amount: Cents; balance?: Cents }[]): ParsedStatement['reconciliation'] {
  if (txs.length < 2 || txs.some((x) => x.balance === undefined)) return undefined;
  let up = 0, down = 0;
  for (let i = 1; i < txs.length; i++) {
    if (txs[i]!.balance! - txs[i - 1]!.balance! === txs[i]!.amount) up++;
    if (txs[i - 1]!.balance! - txs[i]!.balance! === txs[i - 1]!.amount) down++;
  }
  if (Math.max(up, down) < (txs.length - 1) / 2) return undefined;
  const oldest = up >= down ? txs[0]! : txs[txs.length - 1]!;
  const newest = up >= down ? txs[txs.length - 1]! : txs[0]!;
  const opening = oldest.balance! - oldest.amount;
  const closing = newest.balance!;
  const parsedNet = txs.reduce((a, x) => a + x.amount, 0);
  const expectedNet = closing - opening;
  return { opening, closing, expectedNet, parsedNet, difference: expectedNet - parsedNet, ok: expectedNet === parsedNet };
}

/** Is this file a CSV (or other plain-text table) rather than a PDF or photo? */
export function isCsvFile(f: { name: string; type: string }): boolean {
  return /\.(csv|tsv|txt)$/i.test(f.name) || /^text\/(csv|tab-separated-values|plain)$|comma-separated/.test(f.type);
}

// ---------------------------------------------------------------- writing

/** One CSV field: quoted when it holds the separator, a quote or a line break. Formula-looking text is defused for spreadsheets. */
function field(v: string, delimiter: string): string {
  let s = v;
  // A cell starting with = + - @ runs as a formula in Excel; a leading apostrophe stops that (not for plain numbers).
  if (/^[=+\-@\t\r]/.test(s) && !/^[-+]?\d[\d.,]*$/.test(s)) s = `'${s}`;
  return s.includes(delimiter) || /["\r\n]/.test(s) ? `"${s.replace(/"/g, '""')}"` : s;
}

export function toCsv(rows: string[][], delimiter = ','): string {
  return rows.map((r) => r.map((v) => field(v, delimiter)).join(delimiter)).join('\r\n') + '\r\n';
}

/** Cents as a plain number for a spreadsheet: -1234.5 -> "-1234.50" (or "-1234,50"). No thousands separators. */
export function csvNumber(c: Cents, decimal: '.' | ','): string {
  const s = (c / 100).toFixed(2);
  return decimal === ',' ? s.replace('.', ',') : s;
}

export interface ExportRow {
  date: ISODate;
  account: string;
  description: string;
  amount: Cents;
  currency: string;
  category: string;
  tags: string[];
  notes: string;
  /** "1/2" for the parts of a split transaction. */
  part?: string;
}

/**
 * Transactions as a CSV a spreadsheet opens directly. Semicolons and decimal commas when the user's
 * numbers use decimal commas (what Excel in Spain and Latin America expects), else commas and dots.
 * Starts with a byte-order mark so Excel reads accents correctly. This app can import it back.
 */
export function exportCsv(rows: ExportRow[], decimal: '.' | ','): string {
  const delimiter = decimal === ',' ? ';' : ',';
  const head = [t('Date'), t('Account'), t('Description'), t('Amount'), t('Currency'), t('Category'), t('Tags'), t('Notes'), t('Split part')];
  const body = rows.map((r) => [r.date, r.account, r.description, csvNumber(r.amount, decimal), r.currency, r.category, r.tags.join(', '), r.notes, r.part ?? '']);
  return '\uFEFF' + toCsv([head, ...body], delimiter);
}
