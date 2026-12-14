/**
 * Read an income report: a US pay stub, a Spanish nómina or a Mexican recibo de nómina (CFDI).
 * Runs on the device. Pure functions.
 *
 * What it reads: gross pay, taxes, other deductions, net pay, the pay date and period, how often
 * the person is paid, and the employer. From those it works out the real tax rate (taxes / gross)
 * and the share of pay that goes to other deductions (retirement plan, health insurance, INFONAVIT...).
 *
 * A pay stub's lines are not spending or income transactions: the pay itself shows up as a deposit
 * on the bank statement. The pay stub updates the Income screen instead.
 *
 * Double check: gross pay minus total deductions should equal net pay.
 */
import type { Cents, IncomeFrequency, ISODate } from '../../lib/types';
import type { TextLine } from './extractText';
import { displayCase } from './detectAccount';
import { detectCurrency, detectFormat, findDates, fold, parseMoney, type NumberFormat, type StatementRegion } from './parseStatement';

export interface PayslipItem {
  label: string;
  /** Cents, >= 0. */
  amount: Cents;
  kind: 'tax' | 'deduction';
}

export interface ParsedPayslip {
  format: NumberFormat;
  region: StatementRegion;
  currency?: string;
  employer?: string;
  payDate?: ISODate;
  periodStart?: ISODate;
  periodEnd?: ISODate;
  frequency?: IncomeFrequency;
  /** How the frequency was found: printed on the stub, or worked out from the pay period's length. */
  frequencyBasis?: 'printed' | 'period';
  gross?: Cents;
  net?: Cents;
  /** Income tax, social security, Medicare, IRPF, ISR, IMSS... for this pay period. */
  taxes?: Cents;
  /** Everything taken out: taxes plus other deductions. */
  totalDeductions?: Cents;
  items: PayslipItem[];
  /** taxes / gross, in percent, 2 decimals. */
  taxPercent?: number;
  /** (total deductions - taxes) / gross, in percent, 2 decimals. */
  deductionsPercent?: number;
  check?: { expectedNet: Cents; net: Cents; difference: Cents; ok: boolean };
  warnings: string[];
}

// Labels of totals, anywhere in a line (two can share a line: "TOTAL DEVENGADO 2.500,00  TOTAL A DEDUCIR 520,00").
const GROSS = /\b(gross pay|total gross|gross earnings|total earnings|gross wages|gross amount|total devengado|total devengos|total (de )?percepciones|percepciones totales|suma de percepciones)\b/;
const NET = /\b(net pay|net amount|net check|take home pay|net earnings|net deposit|liquido (total )?a percibir|total liquido|liquido percibido|neto a percibir|neto a pagar|neto pagado|neto a recibir|total neto|sueldo neto|importe neto)\b/;
const TOTAL_DEDUCTIONS = /\b(total deductions|total withholdings|total taxes (and|&) deductions|total a deducir|total (de )?deducciones|deducciones totales|suma de deducciones)\b/;
const TOTAL_TAXES = /\b(total (employee )?taxes( withheld)?|total tax withheld|total impuestos)\b/;

// Single tax lines (employee's share only). Things like a 401(k), health insurance or INFONAVIT are deductions, not taxes.
const TAX = /\b(federal (income )?(tax|withholding|w\/h)|fed(eral)? (inc(ome)? )?(tax|w\/h|withholding)|fed oasdi|\bfit\b|fica|social security( tax)?|soc sec|\boasdi\b|medicare( tax)?|state (income )?(tax|withholding|w\/h)|\bsit\b|\bsdi\b|state disability|paid family leave|\bpfl\b|local (income )?tax|city (income )?tax|county tax|school district tax|irpf|retencion (de )?i\.?r\.?p\.?f|contingencias comunes|desempleo|formacion profesional|\bmei\b|mecanismo de equidad|\bisr\b|impuesto sobre la renta|\bimss\b|cuota (obrera|imss)|seguro social|invalidez y vida|cesantia( y vejez)?|enfermedad y maternidad)\b/;
const STATE_TAX = /^[a-z]{2} (state )?(income )?(tax|w\/h|withholding|sit|sdi|pfl|fli|ui)\b/;
// After these the stub lists what the EMPLOYER pays, which is not taken from the person's pay.
const EMPLOYER_PART = /aportacion(es)? (de la empresa|empresarial(es)?|patronal(es)?)|cuotas patronales|employer (paid|taxes|contributions)|company (paid|contributions)|determinacion de (las )?bases/;

const PAY_DATE = /\b(pay date|check date|payment date|advice date|deposit date|fecha de pago|fecha (de )?emision|fecha de abono)\b/;
const PERIOD = /\b(pay period|period (beginning|ending|start|end)|period from|periodo( de pago| de liquidacion| liquidado)?|del periodo|from)\b/;
const FREQ_LABEL = /\b(pay frequency|frequency|periodicidad( de pago| del pago)?|periodo de pago|tipo de nomina|tipo de periodo|pay cycle)\b/;
const EMPLOYER = /^(company|employer|empresa|razon social|nombre o razon social|patron|nombre del patron|empleador|emisor)\s*[:.]?\s+(.+)$/;
const TITLE = /pay ?stub|earnings statement|statement of earnings|recibo|nomina|pay ?slip|advice|comprobante|cfdi|remuneracion|salarios/;

function freqFromWords(s: string): IncomeFrequency | undefined {
  if (/\b(bi-?weekly|every (two|2) weeks|catorcenal|quincena(l)? de 14|biweekly)\b/.test(s)) return 'biweekly';
  if (/\b(semi-?monthly|twice a month|quincenal|quincena)\b/.test(s)) return 'semimonthly';
  if (/\b(weekly|semanal)\b/.test(s)) return 'weekly';
  if (/\b(monthly|mensual)\b/.test(s)) return 'monthly';
  // Mexican CFDI codes: 02 semanal, 03 catorcenal, 04 quincenal, 05 mensual.
  const code = s.match(/\b0([2-5])\b/);
  if (code) return ({ 2: 'weekly', 3: 'biweekly', 4: 'semimonthly', 5: 'monthly' } as const)[Number(code[1]) as 2 | 3 | 4 | 5];
  return undefined;
}

const daysBetween = (a: ISODate, b: ISODate) => Math.round((Date.parse(b) - Date.parse(a)) / 86400000) + 1;
const lastDay = (d: ISODate) => new Date(Date.UTC(+d.slice(0, 4), +d.slice(5, 7), 0)).getUTCDate();

/** How often someone is paid, from the length of the pay period (or the days paid, on Mexican stubs). */
export function freqFromPeriod(start?: ISODate, end?: ISODate, daysPaid?: number): IncomeFrequency | undefined {
  const days = start && end ? daysBetween(start, end) : daysPaid;
  if (!days || days < 1) return undefined;
  if (days >= 6 && days <= 8) return 'weekly';
  if (start && end) {
    const sd = +start.slice(8, 10), ed = +end.slice(8, 10);
    if ((sd === 1 && ed === 15) || (sd === 16 && ed === lastDay(end))) return 'semimonthly';
  }
  if (days === 14) return 'biweekly';
  if (days >= 15 && days <= 16) return 'semimonthly';
  if (days === 13) return 'biweekly';
  if (days >= 28 && days <= 31) return 'monthly';
  return undefined;
}

const REGION_FORMAT = { us: { dateOrder: 'mdy', decimal: '.' }, es: { dateOrder: 'dmy', decimal: ',' }, mx: { dateOrder: 'dmy', decimal: '.' } } as const;
const SPANISH_DOC = /\b(percepciones|deducciones|devengos|nomina|periodo|fecha|aportaciones|saldo|cartera|rendimientos|comisiones|liquido|subcuenta|posiciones|participaciones|dias)\b/g;

/**
 * Date order, decimal mark, region and currency of a pay stub or investment statement. Like the bank
 * statement reader's, but these documents have few dated lines, so dates anywhere in the text and
 * Spanish payroll/investment words count too. The user can force the region on the Import screen.
 */
export function documentFormat(lines: TextLine[], forced?: StatementRegion): { format: NumberFormat; region: StatementRegion; currency?: string } {
  if (forced) return { format: { ...REGION_FORMAT[forced] }, region: forced, currency: ({ us: 'USD', es: 'EUR', mx: 'MXN' } as const)[forced] };
  const d = detectFormat(lines);
  const all = fold(lines.map((l) => l.text).join('\n'));
  const spanish = new Set(all.match(SPANISH_DOC) ?? []).size >= 2;
  let dayFirst = 0, monthFirst = 0;
  for (const m of all.matchAll(/\b(\d{1,2})[/.-](\d{1,2})[/.-]\d{2,4}\b/g)) {
    if (+m[1]! > 12 && +m[2]! <= 12) dayFirst++;
    if (+m[2]! > 12 && +m[1]! <= 12) monthFirst++;
  }
  const dateOrder = dayFirst > monthFirst ? 'dmy' : monthFirst > dayFirst ? 'mdy' : spanish ? 'dmy' : d.format.dateOrder;
  const format: NumberFormat = { dateOrder, decimal: d.format.decimal };
  if (dateOrder === d.format.dateOrder && !spanish) return { ...d, format };
  const currency = detectCurrency(lines, { decimal: format.decimal, spanish: spanish || d.region !== 'us', dateOrder });
  const region: StatementRegion = format.decimal === ',' || currency === 'EUR' ? 'es' : spanish || dateOrder === 'dmy' || currency === 'MXN' ? 'mx' : 'us';
  return { format, region, currency: currency ?? (region === 'us' ? 'USD' : undefined) };
}

const pct = (part: number, whole: number) => Math.round((part / whole) * 10000) / 100;

/**
 * The amount that goes with a label, from the text after it (up to the next label on the same line).
 * Pay stubs print "this period" then "year to date": with a year-to-date column, take the one before last.
 */
function amountAfter(seg: string, decimal: '.' | ',', hasYtd: boolean): Cents | undefined {
  // Stop at the next words after a number: they belong to the next item on the same line.
  const cut = seg.search(/\d\)?\s*[€$]?\s+(?=\p{L}{3})/u);
  if (cut >= 0) seg = seg.slice(0, seg.slice(cut).search(/\s/) + cut);
  const re = new RegExp(decimal === '.' ? String.raw`-?\(?[$]?\s?-?(?:\d{1,3}(?:,\d{3})+|\d+)\.\d{2}\)?` : String.raw`-?(?:\d{1,3}(?:\.\d{3})+|\d+),\d{2}\s?€?`, 'g');
  const toks = (seg.match(re) ?? []).map((s) => parseMoney(s, decimal)?.cents).filter((c): c is number => c !== undefined);
  if (!toks.length) return undefined;
  if (toks.length >= 2 && hasYtd) return toks[toks.length - 2];
  return toks[toks.length - 1];
}

/** Every total label in a line, with the text that belongs to it. */
function labelled(text: string, decimal: '.' | ',', hasYtd: boolean): { which: 'gross' | 'net' | 'deductions' | 'taxes'; amount?: Cents }[] {
  const f = fold(text);
  const hits: { which: 'gross' | 'net' | 'deductions' | 'taxes'; at: number; end: number }[] = [];
  for (const [which, re] of [['gross', GROSS], ['net', NET], ['deductions', TOTAL_DEDUCTIONS], ['taxes', TOTAL_TAXES]] as const) {
    const m = new RegExp(re.source, 'g');
    let r: RegExpExecArray | null;
    while ((r = m.exec(f))) hits.push({ which, at: r.index, end: r.index + r[0].length });
  }
  hits.sort((a, b) => a.at - b.at);
  return hits.map((hit, i) => ({ which: hit.which, amount: amountAfter(text.slice(hit.end, hits[i + 1]?.at ?? text.length), decimal, hasYtd) }));
}

export function parsePayslip(lines: TextLine[], opts: { region?: StatementRegion } = {}): ParsedPayslip {
  const { format, region, currency } = documentFormat(lines, opts.region);
  const dec = format.decimal;
  const all = fold(lines.map((l) => l.text).join('\n'));
  const hasYtd = /\bytd\b|year to date|acumulado|acum\.?\b/.test(all);
  const warnings: string[] = [];

  let gross: Cents | undefined, net: Cents | undefined, totalDeductions: Cents | undefined, taxesTotal: Cents | undefined;
  const items: PayslipItem[] = [];
  const seen = new Set<string>();
  let employerPart = false;
  let payDate: ISODate | undefined;
  const periodDates: ISODate[] = [];
  let frequency: IncomeFrequency | undefined;
  let employer: string | undefined;
  let daysPaid: number | undefined;

  for (const line of lines) {
    const text = line.text.trim();
    if (!text) continue;
    const f = fold(text);
    if (EMPLOYER_PART.test(f)) employerPart = true;

    // Dates and frequency.
    const pd = f.match(PAY_DATE);
    if (pd && !payDate) payDate = findDates(f.slice(pd.index!), format.dateOrder)[0];
    const per = f.match(PERIOD);
    if (per && !(pd && pd.index! <= per.index!)) {
      const seg = pd && pd.index! > per.index! ? f.slice(per.index!, pd.index!) : f.slice(per.index!);
      periodDates.push(...findDates(seg, format.dateOrder));
    }
    const fl = f.match(FREQ_LABEL);
    if (fl && !frequency) frequency = freqFromWords(f.slice(fl.index! + fl[0].length, fl.index! + fl[0].length + 40));
    const dp = f.match(/\b(dias pagados|num\.? dias|total dias|dias)\s*[:.]?\s*(\d{1,2}(?:[.,]\d+)?)\b/);
    if (dp && daysPaid === undefined) daysPaid = Math.round(Number(dp[2]!.replace(',', '.')));
    if (!employer) {
      const m = text.match(/^([^:]{3,40}):\s*(.+)$/);
      const em = fold(text).match(EMPLOYER);
      if (em && m) employer = m[2]!.split(/\s{2,}|\s+(?:cif|rfc|nif|ein|domicilio|address|registro patronal)\b/i)[0]!.trim();
    }

    // Totals.
    for (const l of labelled(text, dec, hasYtd)) {
      if (l.amount === undefined) continue;
      if (l.which === 'gross') gross ??= l.amount;
      else if (l.which === 'net') net ??= l.amount;
      else if (l.which === 'deductions') totalDeductions ??= l.amount;
      else taxesTotal ??= l.amount;
    }

    // Single tax lines, the employee's part only, each label once (a summary often repeats them).
    if (employerPart || /\b(total|subtotal|base|bases)\b/.test(f) || /^(employer|company|empresa)\b/.test(f)) continue;
    // A line can hold two side-by-side tables (Mexican stubs: earnings left, deductions right), so
    // each tax label takes only the amounts right after it.
    const hits = [...f.matchAll(new RegExp(TAX.source, 'g'))].map((m) => ({ at: m.index!, end: m.index! + m[0].length }));
    const st = f.match(STATE_TAX);
    if (st && !hits.length) hits.unshift({ at: 0, end: st[0].length });
    for (const hit of hits) {
      const amount = amountAfter(text.slice(hit.end), dec, hasYtd);
      if (!amount) continue;
      // The label: from the match to the first number ("Social Security Tax", "Retención IRPF").
      // A short prefix such as a state code ("CA State Income Tax") is part of the label.
      const from = hit.at <= 4 && !/\d/.test(text.slice(0, hit.at)) ? 0 : hit.at;
      const label = text.slice(from).split(/\s+[-(]?[$€]?\d/)[0]!.replace(/\s{2,}.*$/, '').replace(/[:.]+$/, '').trim();
      const key = fold(label).replace(/[^a-z]/g, '');
      if (seen.has(key)) continue;
      seen.add(key);
      items.push({ label, amount, kind: 'tax' });
    }
  }

  // Text cells sometimes split "Label: Value" over two lines; also try the first plain line of page 1.
  if (!employer) {
    for (const l of lines.filter((x) => x.page === 1).slice(0, 6)) {
      const tx = l.text.split(/\s{2,}/)[0]!.trim();
      const ft = fold(tx);
      if (tx.length >= 3 && /\p{L}{3}/u.test(tx) && !/\d{3}/.test(tx) && !TITLE.test(ft) && !/:/.test(tx) && !PAY_DATE.test(ft) && !PERIOD.test(ft)) { employer = tx; break; }
    }
  }
  if (employer) employer = displayCase(employer.replace(/[,;]+$/, '').replace(/[\s,]+(s\.?\s?a\.?(\s+de\s+c\.?\s?v\.?)?|s\.?\s?l\.?(\s?u\.?)?|s\.?\s?a\.?\s?u\.?|inc\.?|llc\.?|ltd\.?)\s*$/i, '').trim());

  const taxSum = items.filter((i) => i.kind === 'tax').reduce((s, i) => s + i.amount, 0);
  let taxes = taxesTotal ?? (items.length ? taxSum : undefined);
  if (totalDeductions === undefined && gross !== undefined && net !== undefined && gross >= net) totalDeductions = gross - net;
  if (gross === undefined && net !== undefined && totalDeductions !== undefined) gross = net + totalDeductions;
  if (net === undefined && gross !== undefined && totalDeductions !== undefined) net = gross - totalDeductions;
  if (taxes !== undefined && totalDeductions !== undefined && taxes > totalDeductions) {
    warnings.push('The taxes found add up to more than the total deductions. Please check the tax rate.');
    taxes = totalDeductions;
  }

  periodDates.sort();
  const periodStart = periodDates.length >= 2 ? periodDates[0] : undefined;
  const periodEnd = periodDates.length >= 1 ? periodDates[periodDates.length - 1] : undefined;
  let frequencyBasis: ParsedPayslip['frequencyBasis'];
  if (!frequency) {
    const words = all.match(/\b(quincenal|catorcenal|semanal|mensual|bi-?weekly|semi-?monthly)\b/);
    if (words) frequency = freqFromWords(words[0]);
  }
  if (frequency) frequencyBasis = 'printed';
  else {
    frequency = freqFromPeriod(periodStart, periodEnd, daysPaid);
    if (frequency) frequencyBasis = 'period';
  }

  let check: ParsedPayslip['check'];
  const printedDeductions = TOTAL_DEDUCTIONS.test(all);
  if (gross !== undefined && net !== undefined && totalDeductions !== undefined && printedDeductions) {
    const expectedNet = gross - totalDeductions;
    check = { expectedNet, net, difference: expectedNet - net, ok: expectedNet === net };
    if (!check.ok) warnings.push('Gross pay minus deductions does not equal net pay on this pay stub. Please check the amounts.');
  }
  if (gross === undefined) warnings.push('Could not find the gross pay (before tax).');
  if (net === undefined) warnings.push('Could not find the net pay (take-home).');
  if (taxes === undefined) warnings.push('Could not find the taxes, so the tax rate is unknown.');
  if (!frequency) warnings.push('Could not tell how often you are paid. Please pick it.');

  const taxPercent = taxes !== undefined && gross ? pct(taxes, gross) : undefined;
  const deductionsPercent = taxes !== undefined && totalDeductions !== undefined && gross ? Math.max(0, pct(totalDeductions - taxes, gross)) : undefined;

  return {
    format, region, currency, employer, payDate, periodStart, periodEnd, frequency, frequencyBasis,
    gross, net, taxes, totalDeductions, items, taxPercent, deductionsPercent, check, warnings,
  };
}
