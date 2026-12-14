/**
 * What kind of document was picked: a bank statement, a credit card statement, an investment
 * statement (brokerage, retirement plan, AFORE, plan de pensiones) or an income report (US pay stub,
 * Spanish nómina, Mexican recibo de nómina). Each kind is read differently.
 *
 * Pure function, on the device. It counts distinct phrases that only one kind of document prints.
 * It is a best guess: the review screen lets the user say what the document really is.
 */
import type { DocumentType } from '../../lib/types';
import type { TextLine } from './extractText';
import { fold, type StatementKind } from './parseStatement';

// Phrases (on folded text: lowercase, no accents) that investment statements print and bank,
// card and pay documents do not. Each counts once however often it appears.
const INVESTMENT: RegExp[] = [
  /market value/, /total (account|portfolio) value/, /(beginning|ending|opening|closing) (account |portfolio |market |total )?value/,
  /\bholdings\b/, /cost basis/, /unrealized (gain|loss)/, /\bshares\b/, /\bquantity\b/, /brokerage/,
  /\b401 ?\(?k\)?|\b403 ?\(?b\)?|\b(roth |traditional |rollover |sep[ -])?ira\b/, /\bvested\b/, /change in (market |investment |account )?value/,
  /asset allocation/, /portfolio value|portfolio summary|your portfolio/, /\bsipc\b|\bfinra\b|securities (llc|inc|corp)|member nyse/, /self-directed|investment account|brokerage account|investing account/,
  /\bequities\b|\bstocks\b|exchange traded funds?|\betfs?\b|mutual funds?|fixed income/, /\bsweep\b|money market fund/, /estimated annual income|\byield\b/, /\bsecurities\b/, /employ(ee|er) contributions?|participant (id|statement|account)/, /unit price|share price|\bnav\b/,
  /investment (gain|loss|earnings|return)|market (gain|loss)/, /(retirement|savings|pension) plan\b/, /dividends? (received|reinvested|paid)|\bdividends\b/, /capital gains?/, /\bsymbol\b|\bticker\b/, /\bcusip\b/,
  // Spain
  /valor de mercado/, /valor (de la |total de la )?cartera/, /cartera de (valores|inversion)/, /posicion(es)? (global|de valores)/,
  /fondos? de inversion/, /participaciones/, /valor liquidativo/, /planes? de pensiones/, /rentabilidad/, /plusvalias?|minusvalias?/,
  /\btitulos\b/, /\bisin\b/, /patrimonio (inicial|final|total)/, /aportaciones? (del periodo|realizadas|acumuladas|voluntarias|extraordinarias|periodicas)/,
  // Mexico
  /\bafore\b/, /\bsiefore\b/, /subcuentas?/, /sociedades? de inversion/, /casa de bolsa/, /rendimientos? (del periodo|netos?|obtenidos)/,
  /ahorro para el retiro/, /cuenta individual/, /ahorro voluntario|aportaciones (obligatorias|patronales|voluntarias)/, /cesantia en edad avanzada/, /\bemisora\b/, /valuacion/,
];

const INCOME: RegExp[] = [
  // US pay stubs
  /gross pay|gross earnings|total gross|gross wages/, /net pay|net check|take home pay/, /pay (period|date)|period (beginning|ending)/, /earnings statement|statement of earnings|pay ?stub|pay ?slip|earnings and deductions/,
  /federal (income )?(tax|withholding|w\/h)|fed(eral)? (inc(ome)? )?(tax|w\/h|withholding)\b|\bfit\b/, /social security( tax)?|\boasdi\b/, /\bmedicare\b/,
  /\bytd\b|year to date/, /\bdeductions\b/, /check date|advice date/, /\bemployee (id|name|number)\b/, /regular (pay|earnings|hours)|\bovertime\b/,
  // Spain (nómina). Not the word "nómina" alone: bank statements say "cuenta nómina" and "abono nómina".
  /total devengado|\bdevengos\b/, /liquido (total )?a percibir/, /\birpf\b/, /contingencias comunes/, /base (de )?cotizacion/, /salario base/,
  /periodo de liquidacion/, /\btrabajador\b/, /\bnum\.? (de )?afiliacion|n\.? ?afiliacion/, /grupo de cotizacion|categoria profesional/, /total a deducir/,
  // Mexico (recibo de nómina, CFDI)
  /recibo de nomina/, /\bpercepciones\b/, /\bdeducciones\b/, /neto a (pagar|recibir)|neto pagado/, /\bisr\b/, /\bimss\b/, /\bcurp\b/, /\bnss\b/,
  /dias pagados/, /subsidio (para|al) el empleo/, /periodicidad/, /\bcfdi\b/,
];

const count = (all: string, list: RegExp[]) => list.filter((re) => re.test(all)).length;

export interface DocumentGuess {
  type: DocumentType;
  /** How many investment / income phrases were seen, for tests and the layout check. */
  scores: { investment: number; income: number };
}

/**
 * Bank and card statements are told apart by the statement reader (parsedKind); this only decides
 * whether the document is one of the other two kinds. A statement whose transactions add up to its
 * printed balances needs more evidence to be read as anything else.
 */
export function detectDocumentType(lines: TextLine[], parsedKind: StatementKind, reconciled = false): DocumentGuess {
  const all = fold(lines.map((l) => l.text).join('\n'));
  const scores = { investment: count(all, INVESTMENT), income: count(all, INCOME) };
  const need = reconciled ? 5 : 3;
  let type: DocumentType = parsedKind === 'credit-card' ? 'credit-card' : 'bank';
  // "Portfolio Value" or a broker's SIPC/FINRA notice settles it with one more hint: banks never print these.
  const strongInvest = /portfolio value|\bsipc\b|\bfinra\b/.test(all);
  if (scores.income >= need && scores.income > scores.investment) type = 'income';
  else if (strongInvest && scores.investment >= 2 && scores.investment > scores.income) type = 'investment';
  else if (scores.investment >= need && scores.investment > scores.income) type = 'investment';
  return { type, scores };
}

/** "investmentScore=4 incomeScore=1" for the layout check. */
export function documentScores(lines: TextLine[]): string {
  const all = fold(lines.map((l) => l.text).join('\n'));
  return `investmentScore=${count(all, INVESTMENT)} incomeScore=${count(all, INCOME)}`;
}
