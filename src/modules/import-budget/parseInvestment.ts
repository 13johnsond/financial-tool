/**
 * Read an investment statement (brokerage account, 401(k)/IRA, Spanish fondo de inversión or plan de
 * pensiones, Mexican AFORE or casa de bolsa). Runs on the device. Pure functions.
 *
 * An investment statement is read differently from a bank statement: what matters is the account's
 * value, what it holds, and the period's contributions, withdrawals, dividends, interest and fees.
 * Its buy/sell/dividend lines are NOT turned into spending or income: money moved in or out already
 * shows up on the bank statement it came from (as a transfer), and dividends that stay invested are
 * not money you can spend. The account's value is updated instead.
 *
 * Double check: the holdings (including cash) should add up to the printed account value.
 */
import type { AccountType, Cents, Holding, ISODate } from '../../lib/types';
import type { TextLine } from './extractText';
import { documentFormat } from './parsePayslip';
import { findDates, findPeriod, fold, parseMoney, splitTrailingAmounts, type NumberFormat, type StatementRegion } from './parseStatement';

export interface ParsedInvestment {
  format: NumberFormat;
  region: StatementRegion;
  currency?: string;
  accountType: Extract<AccountType, 'investment' | 'retirement'>;
  periodStart?: ISODate;
  periodEnd?: ISODate;
  /** Total account value at the start and end of the period (cents). */
  openingValue?: Cents;
  closingValue?: Cents;
  /** This period's totals, all >= 0 except marketChange (gain > 0, loss < 0). */
  contributions?: Cents;
  withdrawals?: Cents;
  dividends?: Cents;
  interest?: Cents;
  fees?: Cents;
  marketChange?: Cents;
  holdings: Holding[];
  /** Holdings vs. account value. Missing when either could not be found. */
  check?: { holdingsTotal: Cents; value: Cents; difference: Cents; ok: boolean };
  warnings: string[];
}

type Field = 'opening' | 'closing' | 'contributions' | 'withdrawals' | 'dividends' | 'interest' | 'fees' | 'marketChange';

// Summary labels at the start of a line (folded text). First match wins, so specific ones come first.
const LABELS: { field: Field; re: RegExp; total?: boolean }[] = [
  { field: 'opening', re: /^(beginning|opening|starting|previous|prior) (account |portfolio |total |market )?(value|balance)\b|^valor (inicial|anterior|al inicio)|^saldo (inicial|anterior)|^patrimonio (inicial|anterior)|^valor de (la )?cartera (anterior|inicial|al inicio)/ },
  { field: 'closing', re: /^(ending|closing|current) (account |portfolio |total |market )?(value|balance)\b|^total (account|portfolio) value\b|^(total )?account value\b|^valor (final|actual|total)\b|^saldo (final|actual|total|al corte)\b|^patrimonio (final|actual|total)\b|^valor (total )?de (la )?cartera\b|^total (de la )?cartera\b|^valor de mercado total\b|^saldo total de (la )?(cuenta|afore)\b/ },
  { field: 'contributions', re: /^total (contributions|aportaciones)\b/, total: true },
  { field: 'contributions', re: /^((employee|employer|your|company|participant|roth|pre-?tax|after-?tax) )*(contributions?|deposits?|additions|match(ing)?( contributions?)?)\b|^aportaciones?\b|^depositos?\b/ },
  { field: 'withdrawals', re: /^(total )?(withdrawals?|distributions?|disbursements?|retiros?|reembolsos?|rescates?|disposiciones)\b/ },
  { field: 'dividends', re: /^(total )?(dividends?|ordinary dividends|qualified dividends|capital gains? distributions?|dividendos?|cupones)\b/ },
  { field: 'interest', re: /^(total )?(interest( earned| income| received)?|intereses?( cobrados| abonados| ganados)?)\b/ },
  { field: 'fees', re: /^(total )?((account|advisory|management|administrative|custody|plan|recordkeeping|service) )?(fees?|charges)\b|^(total )?(commissions?|comision(es)?( de (gestion|administracion|custodia|deposito))?|gastos( de gestion)?)\b/ },
  { field: 'marketChange', re: /^(change in (market |investment |account |portfolio )?value|market (gain|loss|change|appreciation)|investment (gain|loss|change|earnings|return)|gain\/loss|net (gain|loss)|rendimientos?( del periodo| netos?| obtenidos)?|rentabilidad( del periodo)?|plusvalias?( latentes)?|plus\/minusvalias?|minusvalias?|variacion (de|del|en el) valor|cambio en (el )?valor|plusvalia\/minusvalia)\b/ },
];

const HOLDINGS_HEADING = /^(holdings|equities|stocks|common stocks?|mutual funds|exchange traded funds|etfs?|fixed income|bonds|cash (&|and) sweep funds|options|your investments|fund balances|balance by (fund|investment)|investment (summary|balances) by fund|positions|portfolio holdings|investment holdings|your holdings|account holdings|holdings detail|investments|investment detail|detalle de (posiciones|inversiones|(la )?cartera|valores)|posiciones|composicion de (la )?cartera|cartera( de valores| de inversion)?|inversiones|tenencia( de valores)?|posicion (de valores|global)|valores en custodia|fondos de inversion|desglose por siefore|siefores?|saldos? por subcuenta|detalle por subcuenta|subcuentas)\b/;
// A subtotal for one kind of holding (Chase and others group holdings: equities, ETFs, cash...). The holdings go on.
const SUBTOTAL = /^(subtotal|suma parcial|total (equities|stocks|common stocks?|mutual funds|etfs?|exchange traded funds|fixed income|bonds|options|cash( (&|and) sweep funds| (&|and) cash equivalents)?|fondos|acciones|renta (fija|variable)))\b/;

// An account value with no "beginning" or "ending" in its label: "Portfolio Value", "Account Value",
// "Total Market Value". Statements print last period's and this period's side by side, or on two
// lines with their dates, so which is which is worked out from the column headings or the dates.
const VALUE_LINE = /^(total |net )?(portfolio|account|market|investment|asset) value\b|^total value\b|^net (account|portfolio) value\b|^account total\b|^total (account|portfolio) (balance|market value)\b|^valor (de mercado|de la cartera|total|de la cuenta|del portafolio|de tu cuenta)\b|^valor (del )?portafolio\b/;
// The same, not at the start of a line: "Your Portfolio Value: $10,812.40", "Summary  Portfolio Value  $…".
const VALUE_ANYWHERE = /\b(portfolio value|total account value|account value|total market value|net account value|valor de (la )?cartera|valor del portafolio)\b/;
const LEADING_DATE_RE = /^\s*\d{1,2}[/.-]\d{1,2}\b/;
const COL_OPEN = /^(prior|previous|beginning|opening|starting|last) ?(month|period|statement|quarter|year|value|balance)?\b|^(as of )?(last|prior) |^(mes|periodo|trimestre) anterior|^(saldo|valor) (anterior|inicial)|^anterior\b|^inicio\b/;
const COL_CLOSE = /^(current|this|ending|closing|present) ?(month|period|statement|quarter|value|balance)?\b|^(mes|periodo|trimestre) actual|^(saldo|valor) (actual|final)|^actual\b|^final\b|^este (mes|periodo)/;
const COL_CHANGE = /^(\$ |% )?change\b|^(net )?change in|^variacion|^cambio|^diferencia/;

type ValueColumn = { role: 'open' | 'close' | 'change'; x: number };

/** Column headings over account values: "Prior Month | This Month | Change", or two dates (earlier = start). */
function valueColumns(line: TextLine, order: 'mdy' | 'dmy'): ValueColumn[] | null {
  const cols: ValueColumn[] = [];
  const dated: { x: number; d: string }[] = [];
  for (const c of line.cells) {
    const t = fold(c.text).trim();
    if (COL_CHANGE.test(t)) cols.push({ role: 'change', x: c.x });
    else if (COL_OPEN.test(t)) cols.push({ role: 'open', x: c.x });
    else if (COL_CLOSE.test(t)) cols.push({ role: 'close', x: c.x });
    else { const d = findDates(t, order)[0]; if (d) dated.push({ x: c.x, d }); }
  }
  if (dated.length >= 2) {
    const sorted = [...dated].sort((a, b) => a.d.localeCompare(b.d));
    cols.push({ role: 'open', x: sorted[0]!.x }, { role: 'close', x: sorted[sorted.length - 1]!.x });
  }
  return cols.some((c) => c.role === 'close') ? cols : null;
}

const OTHER_HEADING = /^(activity|account activity|transactions?|transaction (history|detail|details)|movimientos|operaciones|actividad|detalle de movimientos|summary|account summary|resumen|income summary|contributions summary|disclosures|important information|informacion importante)\b/;
const HEADER_WORDS = /\b(quantity|shares|units|price|market value|current value|value|cost basis|symbol|description|security|fund|investment|cantidad|titulos|participaciones|precio|valor|importe|emisora|fondo|descripcion|isin)\b/g;
const VALUE_COLUMN = /market value|current value|ending value|closing value|valor de mercado|valoracion|valor actual|valor efectivo|valuacion|valor de la posicion|importe valorado/;
const VALUE_COLUMN_LOOSE = /^(value|balance|valor|importe|saldo|total)$/;
const CASH_ROW = /\b(cash|money market|sweep|core position|efectivo|liquidez|saldo en cuenta|tesoreria)\b/;

const RETIREMENT = /\b401 ?\(?k\)?|\b403 ?\(?b\)?|\b457 ?\(?b\)?|\b(roth |traditional |rollover |sep[ -]|simple )?ira\b|retirement|pension plan|\bthrift savings\b|planes? de pensiones|plan de (empleo|prevision)|\bppa\b|\bepsv\b|jubilacion|\bafore\b|siefore|ahorro para el retiro|cuenta individual|plan personal de retiro|\bppr\b/;

/** All decimal numbers in a piece of text, as plain numbers (for quantity x price). */
function numbers(text: string, decimal: '.' | ','): number[] {
  const re = decimal === '.' ? /\d{1,3}(?:,\d{3})+(?:\.\d+)?|\d+(?:\.\d+)?/g : /\d{1,3}(?:\.\d{3})+(?:,\d+)?|\d+(?:,\d+)?/g;
  return (text.match(re) ?? []).map((s) => Number(decimal === '.' ? s.replace(/,/g, '') : s.replace(/\./g, '').replace(',', '.'))).filter(Number.isFinite);
}

const SYMBOL = /(?:^|\s)\(?([A-Z]{1,5}(?:\.[A-Z])?|[A-Z]{2}[A-Z0-9]{9}\d)\)?(?=\s|$)/;
const NOT_SYMBOL = /^(INC|LLC|ETF|FUND|USD|EUR|MXN|THE|AND|OF|CL|CLASS|ADM|INV|INST|IDX|TR|CORP|CO|SA|DE|CV|FI|FIM|ACC|DIST|SIEFORE|BASICA|INDEX|TOTAL|STOCK|BOND|MKT|INTL|US|S|A|B|C|I)$/;

function holdingFrom(line: TextLine, decimal: '.' | ',', valueX?: number): Holding | null {
  const text = line.text.trim();
  const { rest, amounts } = splitTrailingAmounts(text, decimal);
  if (!amounts.length) return null;
  const tokens = amounts.map((a) => parseMoney(a, decimal)!).filter(Boolean);
  // Name: everything before the run of numbers at the end (a name can hold numbers: "S&P 500 INDEX").
  const run = rest.match(/(?:\s+\(?-?[$€]?\d[\d.,]*%?\)?)+\s*$/);
  let name = (run ? rest.slice(0, run.index) : rest).replace(/\s{2,}/g, ' ').trim();
  if (!/\p{L}{2}/u.test(name)) return null;
  const between = run ? run[0] : '';

  let value: Cents | undefined;
  let quantity: number | undefined;
  // 1. The amount under the "market value" column, when the table has headings.
  if (valueX !== undefined && line.cells.length) {
    const re = new RegExp(String.raw`^\(?-?[$€]?\s?-?` + (decimal === '.' ? String.raw`(\d{1,3}(,\d{3})+|\d+)\.\d{2}` : String.raw`(\d{1,3}(\.\d{3})+|\d+),\d{2}`) + String.raw`\)?(\s?(€|EUR|USD|MXN))?$`);
    const cells = line.cells.filter((c) => re.test(c.text.trim()));
    if (cells.length) {
      const best = cells.reduce((a, b) => (Math.abs(b.x - valueX) < Math.abs(a.x - valueX) ? b : a));
      if (Math.abs(best.x - valueX) < 90) value = parseMoney(best.text, decimal)?.cents;
    }
  }
  // 2. The amount that equals quantity x price (when there was no column to go by).
  const nums = numbers(`${between} ${amounts.join(' ')}`, decimal);
  if (value === undefined && nums.length >= 3) {
    outer: for (const tok of tokens) {
      for (let i = 0; i < nums.length; i++) {
        for (let j = i + 1; j < nums.length; j++) {
          if (Math.round(nums[i]! * 100) === tok.cents || Math.round(nums[j]! * 100) === tok.cents) continue;
          const prod = nums[i]! * nums[j]! * 100;
          if (prod > 0 && Math.abs(prod - tok.cents) <= Math.max(100, tok.cents * 0.005)) { value = tok.cents; quantity = nums[i]; break outer; }
        }
      }
    }
  }
  if (quantity === undefined && value !== undefined && nums.length >= 3) quantity = nums[0];
  // 3. Otherwise the last amount on the line (a cash line, or a short table).
  value ??= tokens[tokens.length - 1]!.cents;
  const neg = tokens.find((t) => t.cents === value)?.negativeMarker;

  // The ticker usually follows the fund's name, so take the last word that looks like one.
  let symbol: string | undefined;
  const sm = [...name.matchAll(new RegExp(SYMBOL.source, 'g'))].filter((m) => !NOT_SYMBOL.test(m[1]!)).pop();
  if (sm && name.replace(sm[0], '').trim().length >= 2) {
    symbol = sm[1];
    name = name.replace(sm[0], ' ').replace(/\s{2,}/g, ' ').trim();
  }
  return { name, symbol, quantity, value: neg ? -value : value };
}

export function parseInvestment(lines: TextLine[], opts: { region?: StatementRegion } = {}): ParsedInvestment {
  const { format, region, currency } = documentFormat(lines, opts.region);
  const dec = format.decimal;
  const warnings: string[] = [];
  const period = findPeriod(lines, format.dateOrder);
  const head = fold(lines.filter((l) => l.page === 1).slice(0, 25).map((l) => l.text).join('\n'));
  const accountType = RETIREMENT.test(head) ? 'retirement' : 'investment';

  const values: Partial<Record<Field, Cents>> = {};
  const parts: Partial<Record<Field, Cents>> = {};
  const totals = new Set<Field>();
  const holdings: Holding[] = [];
  let holdingsTotal: Cents | undefined;
  let inHoldings = false;
  let valueX: number | undefined;
  let valueCols: ValueColumn[] | null = null;
  /** "Portfolio Value" lines: from columns, or a lone amount (with the line's date, when printed). */
  const generic: { open?: Cents; close?: Cents; date?: string }[] = [];
  /** A "Portfolio Value" label whose amounts are on the next line (they can sit a little lower). */
  let pendingValue: TextLine | null = null;

  for (const line of lines) {
    const text = line.text.trim();
    if (!text) continue;
    const f = fold(text);
    const { amounts } = splitTrailingAmounts(text, dec);

    // Column headings over account values (outside holdings). A summary heading can share the line.
    if (!inHoldings && !amounts.length && line.cells.length >= 2) {
      const vc = valueColumns(line, format.dateOrder);
      if (vc) { valueCols = vc; inHoldings = false; pendingValue = VALUE_LINE.test(f) || VALUE_ANYWHERE.test(f) ? line : pendingValue; continue; }
    }
    // Section headings.
    if (!amounts.length && f.length < 60) {
      if (HOLDINGS_HEADING.test(f)) { inHoldings = true; valueX = undefined; continue; }
      if (OTHER_HEADING.test(f)) { inHoldings = false; continue; }
    }
    // Table headings inside holdings: remember where the value column is.
    if (inHoldings && !amounts.length && (f.match(HEADER_WORDS) ?? []).length >= 2) {
      const cell = line.cells.find((c) => VALUE_COLUMN.test(fold(c.text))) ?? line.cells.find((c) => VALUE_COLUMN_LOOSE.test(fold(c.text).trim()));
      if (cell) valueX = cell.x;
      continue;
    }
    if (inHoldings && amounts.length && SUBTOTAL.test(f)) continue;
    if (inHoldings && amounts.length) {
      if (/^(total|subtotal|suma|valor total|total de (la )?cartera|total holdings|total positions|total investments)\b/.test(f)) {
        if (/^subtotal|^suma parcial/.test(f)) continue;
        // With a value column, the amount nearest it; otherwise the last one.
        const v = holdingFrom(line, dec, valueX)?.value ?? parseMoney(amounts[amounts.length - 1]!, dec)?.cents;
        if (holdingsTotal === undefined && v !== undefined) holdingsTotal = v;
        inHoldings = false;
      } else {
        const h = holdingFrom(line, dec, valueX);
        if (h) { holdings.push(h); continue; }
      }
    }

    // Summary lines. The first amount after the label is "this period" (a second one is often year to date).
    if (!amounts.length) {
      pendingValue = VALUE_LINE.test(f) || VALUE_ANYWHERE.test(f) ? line : null;
      continue;
    }
    const onlyAmounts = splitTrailingAmounts(text, dec).rest.trim() === '';
    const labelled = LABELS.find((l) => l.re.test(f));
    const anywhere = !labelled && !VALUE_LINE.test(f) && !LEADING_DATE_RE.test(f) ? f.match(VALUE_ANYWHERE) : null;
    if (VALUE_LINE.test(f) || anywhere || (pendingValue && onlyAmounts && pendingValue.page === line.page)) {
      pendingValue = null;
      const toks = amounts.map((a) => parseMoney(a, dec)).filter((x): x is NonNullable<typeof x> => !!x).map((x) => (x.negativeMarker ? -x.cents : x.cents));
      const g: { open?: Cents; close?: Cents; date?: string } = {};
      const moneyCells = line.cells.filter((c) => parseMoney(c.text, dec) && /^\(?-?[$€]?\s?-?[\d.,]+\)?(\s?(€|EUR|USD|MXN))?$/.test(c.text.trim()));
      if (valueCols && moneyCells.length) {
        for (const c of moneyCells) {
          const col = valueCols.reduce((a, b) => (Math.abs(b.x - c.x) < Math.abs(a.x - c.x) ? b : a));
          const tok = parseMoney(c.text, dec)!;
          const v = tok.negativeMarker ? -tok.cents : tok.cents;
          if (col.role === 'open') g.open ??= v;
          if (col.role === 'close') g.close ??= v;
        }
      } else if (toks.length === 1) {
        g.close = toks[0];
        g.date = findDates(anywhere ? f.slice(anywhere.index!) : f, format.dateOrder)[0];
      } else if (toks.length >= 2) {
        // No headings: last period's value comes first (a third number would be the change).
        g.open = toks[0]; g.close = toks[1];
      }
      if (g.open !== undefined || g.close !== undefined) generic.push(g);
      continue;
    }
    pendingValue = null;
    const label = labelled;
    if (!label) continue;
    // Under "Prior Month | This Month" headings take this period's column; otherwise the first amount.
    let tok = parseMoney(amounts[0]!, dec);
    const close = valueCols?.find((c) => c.role === 'close');
    if (close && line.cells.length) {
      const cells = line.cells.filter((c) => /\d/.test(c.text) && parseMoney(c.text, dec));
      if (cells.length) tok = parseMoney(cells.reduce((a, b) => (Math.abs(b.x - close.x) < Math.abs(a.x - close.x) ? b : a)).text, dec);
    }
    if (!tok) continue;
    const signed = tok.negativeMarker ? -tok.cents : tok.cents;
    const k = label.field;
    if (k === 'opening' || k === 'closing' || k === 'marketChange') {
      if (values[k] === undefined) values[k] = k === 'marketChange' ? signed : tok.cents;
    } else if (label.total) {
      values[k] = tok.cents; totals.add(k);
    } else if (!totals.has(k)) {
      // "Employee contributions" and "Employer contributions" on separate lines add up.
      parts[k] = (parts[k] ?? 0) + tok.cents;
    }
  }
  // Labelled "beginning"/"ending" values win; then "Portfolio Value" lines.
  if (generic.length) {
    const dated = generic.filter((g) => g.date && g.close !== undefined).sort((a, b) => a.date!.localeCompare(b.date!));
    if (dated.length >= 2) {
      values.opening ??= dated[0]!.close;
      values.closing ??= dated[dated.length - 1]!.close;
    } else {
      const first = generic.find((g) => g.close !== undefined || g.open !== undefined)!;
      values.closing ??= first.close;
      values.opening ??= first.open;
    }
  }
  for (const k of ['contributions', 'withdrawals', 'dividends', 'interest', 'fees'] as const) {
    if (!totals.has(k) && parts[k] !== undefined) values[k] = parts[k];
  }
  if (values.closing === undefined && holdingsTotal !== undefined) values.closing = holdingsTotal;
  if (values.closing === undefined && holdings.length) values.closing = holdings.reduce((s, h) => s + h.value, 0);

  let check: ParsedInvestment['check'];
  if (holdings.length && values.closing !== undefined) {
    const sum = holdings.reduce((s, h) => s + h.value, 0);
    check = { holdingsTotal: sum, value: values.closing, difference: values.closing - sum, ok: sum === values.closing };
    if (!check.ok) warnings.push('The holdings found do not add up to the account value. Some may be missing.');
  } else if (!holdings.length) {
    warnings.push('No holdings were found, so the account value could not be double checked.');
  }
  if (values.closing === undefined) warnings.push('Could not find the account value on this statement.');
  if (!period.end) warnings.push('Could not find the statement dates. Please check them.');

  return {
    format, region, currency, accountType,
    periodStart: period.start, periodEnd: period.end,
    openingValue: values.opening, closingValue: values.closing,
    contributions: values.contributions, withdrawals: values.withdrawals, dividends: values.dividends,
    interest: values.interest, fees: values.fees, marketChange: values.marketChange,
    holdings, check, warnings,
  };
}

/** Cash rows are kept as holdings too; this tells them apart for display. */
export function isCashHolding(h: Holding): boolean {
  return CASH_ROW.test(fold(h.name));
}
