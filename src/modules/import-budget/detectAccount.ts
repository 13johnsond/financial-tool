/**
 * Work out which account a statement belongs to, from the statement's own text, and find it
 * among the user's accounts (or describe a new one to create). Pure functions, on the device.
 *
 * Privacy: only the LAST 4 digits of an account or card number are ever kept. Full numbers,
 * IBANs and CLABEs are read only to take their last 4 digits and are never returned.
 *
 * Statements differ a lot between banks, so everything here is a best guess that the user
 * confirms on the review screen (they can rename the account or pick another one).
 */
import type { Account, AccountType, Cents, ISODate } from '../../lib/types';
import { t } from '../../lib/i18n';
import type { TextLine } from './extractText';
import { findDates, fold, parseMoney, type ParsedStatement } from './parseStatement';

export interface DetectedAccount {
  type: AccountType;
  institution?: string;
  last4?: string;
  currency?: string;
  /** Credit cards: read from the statement when printed. */
  creditLimit?: Cents;
  minPayment?: Cents;
  dueDate?: ISODate;
  apr?: number;
}

// ---------------------------------------------------------------- institution

/** Well-known banks in the US, Spain and Mexico. [pattern on folded text, display name, needs to be near the top]. */
const KNOWN_BANKS: [RegExp, string, boolean?][] = [
  // US
  [/\bjp ?morgan chase\b|\bchase\b/, 'Chase'],
  [/\bbank of america\b/, 'Bank of America'],
  [/\bwells fargo\b/, 'Wells Fargo'],
  [/\bcapital one\b/, 'Capital One'],
  [/\bamerican express\b|\bamex\b/, 'American Express'],
  [/\bdiscover\b/, 'Discover', true],
  [/\bcitibank\b|\bciti\b(?! ?banamex)/, 'Citi', true],
  [/\bu\.? ?s\.? bank\b/, 'U.S. Bank'],
  [/\bpnc\b/, 'PNC'],
  [/\btd bank\b/, 'TD Bank'],
  [/\btruist\b/, 'Truist'],
  [/\bally bank\b/, 'Ally'],
  [/\bcharles schwab\b|\bschwab\b/, 'Charles Schwab'],
  [/\bfidelity\b/, 'Fidelity', true],
  [/\busaa\b/, 'USAA'],
  [/\bnavy federal\b/, 'Navy Federal'],
  [/\bsynchrony\b/, 'Synchrony'],
  [/\bbarclays\b/, 'Barclays'],
  [/\bgoldman sachs\b|\bapple card\b/, 'Apple Card'],
  [/\bsofi\b/, 'SoFi'],
  [/\bchime\b/, 'Chime', true],
  // US brokers and retirement plans
  [/\bvanguard\b/, 'Vanguard'],
  [/\be\*? ?trade\b/, 'E*TRADE'],
  [/\brobinhood\b/, 'Robinhood'],
  [/\bmerrill( lynch| edge)?\b/, 'Merrill'],
  [/\bmorgan stanley\b/, 'Morgan Stanley'],
  [/\bedward jones\b/, 'Edward Jones'],
  [/\btiaa\b/, 'TIAA'],
  [/\bempower\b/, 'Empower', true],
  [/\binteractive brokers\b/, 'Interactive Brokers'],
  [/\bbetterment\b/, 'Betterment'],
  [/\bwealthfront\b/, 'Wealthfront'],
  // Spain
  [/\bsantander\b/, 'Santander'],
  [/\bbbva\b/, 'BBVA'],
  [/\bcaixabank\b|\bla caixa\b/, 'CaixaBank'],
  [/\bsabadell\b/, 'Sabadell'],
  [/\bbankinter\b/, 'Bankinter'],
  [/\bing\b/, 'ING', true],
  [/\bopenbank\b/, 'Openbank'],
  [/\bunicaja\b/, 'Unicaja'],
  [/\babanca\b/, 'Abanca'],
  [/\bkutxabank\b/, 'Kutxabank'],
  [/\bibercaja\b/, 'Ibercaja'],
  [/\bcajamar\b/, 'Cajamar'],
  [/\bevo banco\b/, 'EVO Banco'],
  [/\brevolut\b/, 'Revolut'],
  [/\bn26\b/, 'N26'],
  [/\bwise\b/, 'Wise', true],
  [/\bmyinvestor\b/, 'MyInvestor'],
  [/\bindexa capital\b/, 'Indexa Capital'],
  [/\brenta 4\b/, 'Renta 4'],
  [/\binversis\b/, 'Inversis'],
  [/\bfinizens\b/, 'Finizens'],
  // Mexico
  [/\bbanorte\b/, 'Banorte'],
  [/\bciti ?banamex\b|\bbanamex\b/, 'Banamex'],
  [/\bhsbc\b/, 'HSBC'],
  [/\bscotiabank\b/, 'Scotiabank'],
  [/\binbursa\b/, 'Inbursa'],
  [/\bbanco azteca\b/, 'Banco Azteca'],
  [/\bbancoppel\b/, 'BanCoppel'],
  [/\bnu mexico\b|\bnubank\b/, 'Nu'],
  [/\bhey ?banco\b/, 'Hey Banco'],
  [/\bbanregio\b/, 'Banregio'],
  [/\bbanbajio\b|\bbanco del bajio\b/, 'BanBajío'],
  [/\bafirme\b/, 'Afirme'],
  [/\bgbm\b/, 'GBM', true],
  [/\bactinver\b/, 'Actinver'],
  [/\bprofuturo\b/, 'Profuturo'],
  [/\bafore sura\b|\bsura\b/, 'SURA', true],
  [/\bpensionissste\b/, 'PENSIONISSSTE'],
  [/\bafore coppel\b/, 'Afore Coppel'],
];

const TOP_LINES = 10;

// Words that describe the product, not the bank ("SAMPLE BANK VISA SIGNATURE" -> "Sample Bank").
const PRODUCT_WORDS = /^(visa|mastercard|master|signature|platinum|gold|classic|rewards?|checking|savings|everyday|statement|account|credit|debit|card|cuenta|cuentas|corriente|cheques|ahorros?|nomina|tarjeta|tarjetas|extracto|estado|de|del|credito|debito|s\.?a\.?|n\.?a\.?|fsb|inc\.?|ltd\.?|c\.?v\.?|ibm|institucion|banca|multiple|grupo|financiero|mexico)$/;
const CORP_TAIL = /[\s,]+(s\.?\s?a\.?(\s+de\s+c\.?\s?v\.?)?|n\.?\s?a\.?|fsb|inc\.?|ltd\.?|s\.?l\.?)\s*$/i;

export function displayCase(s: string): string {
  if (s !== s.toUpperCase()) return s;
  return s.toLowerCase().replace(/(^|[\s'-])(\p{L})/gu, (_, a: string, b: string) => a + b.toUpperCase());
}

/** A bank name from a header such as "SAMPLE CREDIT UNION - EVERYDAY CHECKING" or "BANCO EJEMPLO S.A.". */
function genericInstitution(line: string): string | undefined {
  for (const seg of line.split(/\s+[-–|·]\s+|\s{2,}/)) {
    const f = fold(seg);
    // English: "<name> Bank", "<name> Credit Union". Keep up to the keyword.
    let m = f.match(/^(.*?\b(?:bank|credit union|savings bank|trust|brokerage|securities|investments|wealth management|asset management))\b/);
    if (m && m[1]!.trim().split(/\s+/).length <= 6) return displayCase(seg.slice(0, m[1]!.length).trim());
    // Spanish: "Banco <name>", "Caja <name>". Keep the following words until a product or company word.
    m = f.match(/\b(banco|caja rural|caja de ahorros|caja|afore|casa de bolsa|gestora)\b/);
    if (m) {
      const start = m.index!;
      const words = seg.slice(start).replace(CORP_TAIL, '').split(/\s+/);
      const keep = [words[0]!];
      for (const w of words.slice(1)) {
        if (PRODUCT_WORDS.test(fold(w).replace(/[,:]$/, '')) || /\d/.test(w)) break;
        keep.push(w);
        if (keep.length >= 4) break;
      }
      if (keep.length > 1) return displayCase(keep.join(' ').replace(/[,:]$/, ''));
    }
  }
  return undefined;
}

/**
 * topOnly: look only at the top of page 1. Investment statements need this: their holdings name
 * fund companies (Vanguard, Fidelity, Schwab...) that are not the firm sending the statement.
 */
export function detectInstitution(lines: TextLine[], opts: { topOnly?: boolean } = {}): string | undefined {
  const page1 = lines.filter((l) => l.page === 1);
  const top = fold(page1.slice(0, TOP_LINES).map((l) => l.text).join('\n'));
  const all = opts.topOnly ? fold(page1.slice(0, 4).map((l) => l.text).join('\n')) : fold(page1.map((l) => l.text).join('\n'));
  for (const [re, name, topOnly] of KNOWN_BANKS) if (re.test(topOnly ? top : all)) return name;
  for (const l of page1.slice(0, TOP_LINES)) {
    const g = genericInstitution(l.text.trim());
    if (g) return g;
  }
  return undefined;
}

// ---------------------------------------------------------------- last 4 digits

const NUMBER_LABEL = String.raw`(?:account|acct|card|cuenta|tarjeta|contrato|n[uo]mero de (?:cuenta|tarjeta)|no\. de (?:cuenta|tarjeta))`;

/** Last 4 digits of the account or card number. Never returns more than 4 digits. */
export function detectLast4(lines: TextLine[]): string | undefined {
  const text = lines.filter((l) => l.page === 1).map((l) => fold(l.text));
  const tries: RegExp[] = [
    // "ending in 1234", "terminada en 1234", "terminación 1234"
    /\b(?:ending(?: in)?|ends? in|terminad[ao] en|termina en|terminacion)[:\s]*(?:[x*•·.]+[\s-]*)*(\d{4})\b/,
    // masked: "XXXX XXXX XXXX 1234", "****1234", "•• 1234"
    /(?:^|[^\w])(?:[x*•·]{2,}[\s-]?)+(\d{4})\b/,
    // labeled number with a mask or full digits: "Account Number: 0001-2345-6789", "Cuenta: 0123456789"
    new RegExp(NUMBER_LABEL + String.raw`\s*(?:number|no\.?|num\.?|#|n\.?o)?[:\s#]*((?:[x*•·\d][\s-]?){6,}\d)\b`),
    // IBAN (Spain etc.)
    /\b([a-z]{2}\d{2}(?:\s?[\dx*]{4}){4,7}(?:\s?\d{1,4})?)\b/,
    // CLABE (Mexico, 18 digits)
    /\bclabe[:\s]*((?:\d\s?){18})/,
  ];
  for (const re of tries) {
    for (const line of text) {
      if (/routing|aba\b|swift|bic\b|\brfc\b|customer service|telefono|phone/.test(line) && !/account|cuenta|tarjeta|card/.test(line)) continue;
      const m = line.match(re);
      if (!m) continue;
      const digits = m[1]!.replace(/\D/g, '');
      if (digits.length >= 4) return digits.slice(-4);
    }
  }
  return undefined;
}

// ---------------------------------------------------------------- card details

function amountAfter(text: string, label: RegExp, decimal: '.' | ','): Cents | undefined {
  const f = fold(text);
  const m = label.exec(f);
  if (!m) return undefined;
  const after = text.slice(m.index + m[0].length, m.index + m[0].length + 30);
  const num = decimal === '.' ? /\d{1,3}(?:,\d{3})+\.\d{2}|\d+\.\d{2}/ : /\d{1,3}(?:\.\d{3})+,\d{2}|\d+,\d{2}/;
  const tok = after.match(num);
  return tok ? parseMoney(tok[0], decimal)?.cents : undefined;
}

function cardDetails(lines: TextLine[], parsed: ParsedStatement): Pick<DetectedAccount, 'creditLimit' | 'minPayment' | 'dueDate' | 'apr'> {
  const dec = parsed.format.decimal;
  const out: Pick<DetectedAccount, 'creditLimit' | 'minPayment' | 'dueDate' | 'apr'> = {};
  for (const l of lines) {
    const f = fold(l.text);
    out.creditLimit ??= amountAfter(l.text, /\b(credit limit|limite de credito|credit line)\b[^\d]{0,12}/, dec);
    out.minPayment ??= amountAfter(l.text, /\b(minimum payment( due)?|pago minimo( a pagar)?)\b[^\d]{0,12}/, dec);
    if (!out.dueDate) {
      const m = f.match(/\b(payment due date|due date|fecha limite de pago|fecha de vencimiento|pagar antes de)\b/);
      if (m) out.dueDate = findDates(f.slice(m.index!), parsed.format.dateOrder)[0];
    }
    if (out.apr === undefined) {
      const m = f.match(/\b(?:purchases?|compras)\b[^%\n]{0,30}?(\d{1,2}[.,]\d{1,3})\s?%/)
        ?? f.match(/\b(?:annual percentage rate|apr|tasa de interes anual(?: ordinaria)?|tasa anual|tin)\b[^%\n]{0,30}?(\d{1,2}[.,]\d{1,3})\s?%/);
      if (m) {
        const v = Number(m[1]!.replace(',', '.'));
        if (v > 0 && v < 100) out.apr = v;
      }
    }
  }
  return out;
}

// ---------------------------------------------------------------- main

export function detectAccount(lines: TextLine[], parsed: ParsedStatement): DetectedAccount {
  const head = fold(lines.filter((l) => l.page === 1).slice(0, TOP_LINES * 2).map((l) => l.text).join('\n'));
  let type: AccountType;
  if (parsed.kind === 'credit-card') type = 'credit_card';
  else if (/\b(savings|ahorros?)\b/.test(head) && !/\b(checking|corriente|cheques|nomina)\b/.test(head)) type = 'savings';
  else type = 'checking';
  const d: DetectedAccount = {
    type,
    institution: detectInstitution(lines),
    last4: detectLast4(lines),
    currency: parsed.currency,
  };
  if (type === 'credit_card') Object.assign(d, cardDetails(lines, parsed));
  return d;
}

/** A name for a new account, e.g. "Chase credit card", "Cuenta BBVA", "Checking ••1234". */
export function suggestAccountName(d: DetectedAccount): string {
  const bank = d.institution;
  if (bank) {
    if (d.type === 'credit_card') return t('{bank} credit card', { bank });
    if (d.type === 'savings') return t('{bank} savings', { bank });
    if (d.type === 'investment') return t('{bank} investments', { bank });
    if (d.type === 'retirement') return t('{bank} retirement', { bank });
    return t('{bank} checking', { bank });
  }
  const base = d.type === 'credit_card' ? t('Credit card') : d.type === 'savings' ? t('Savings') : d.type === 'investment' ? t('Investment') : d.type === 'retirement' ? t('Retirement') : t('Checking');
  return d.last4 ? `${base} ••${d.last4}` : base;
}

// ---------------------------------------------------------------- matching

type Group = 'bank' | 'card' | 'loan' | 'invest';
function group(type: AccountType): Group {
  if (type === 'credit_card') return 'card';
  if (type === 'loan') return 'loan';
  if (type === 'investment' || type === 'retirement') return 'invest';
  return 'bank';
}
const key = (s: string) => fold(s).replace(/[^a-z0-9]/g, '');
export function sameInstitution(a: string, b: string): boolean {
  const x = key(a), y = key(b);
  return !!x && !!y && (x.includes(y) || y.includes(x));
}

export interface AccountMatch {
  account?: Account;
  /** exact: same last 4 digits. likely: same bank, or the only account it could be. none: make a new one. */
  confidence: 'exact' | 'likely' | 'none';
}

/** Find the existing account this statement belongs to. Never matches across currencies or account kinds. */
export function matchAccount(d: DetectedAccount, accounts: Account[]): AccountMatch {
  const fits = accounts.filter((a) =>
    !a.archived &&
    group(a.type) === group(d.type) &&
    (!d.currency || a.currency === d.currency) &&
    !(d.last4 && a.last4 && a.last4 !== d.last4) &&
    !(d.institution && a.institution && !sameInstitution(a.institution, d.institution)));

  if (d.last4) {
    const exact = fits.filter((a) => a.last4 === d.last4);
    if (exact.length) return { account: exact.find((a) => a.type === d.type) ?? exact[0], confidence: 'exact' };
  }
  if (d.institution) {
    const byInst = fits.filter((a) => a.institution ? sameInstitution(a.institution, d.institution!) : sameInstitution(a.name, d.institution!));
    if (byInst.length === 1) return { account: byInst[0], confidence: 'likely' };
    if (byInst.length > 1) {
      const sameType = byInst.filter((a) => a.type === d.type);
      if (sameType.length === 1) return { account: sameType[0], confidence: 'likely' };
    }
  }
  // An account the user typed in by hand without a bank or number: if it is the only one of this kind, it is probably it.
  const bare = fits.filter((a) => a.type === d.type && !a.institution && !a.last4);
  const sameKind = fits.filter((a) => a.type === d.type);
  if (bare.length === 1 && sameKind.length === 1) return { account: bare[0], confidence: 'likely' };
  if (!d.institution && !d.last4 && sameKind.length === 1) return { account: sameKind[0], confidence: 'likely' };
  return { confidence: 'none' };
}

/** A new account built from a statement. Not saved: the caller saves it with the import. */
export function newAccountFromStatement(d: DetectedAccount, args: { id: string; name: string; baseCurrency: string; now: string; today: ISODate }): Account {
  return {
    id: args.id,
    name: args.name,
    type: d.type,
    institution: d.institution,
    last4: d.last4,
    currency: d.currency ?? args.baseCurrency,
    // The balance is filled from the statement's closing balance on save (when it was found).
    balance: 0,
    balanceAsOf: '',
    apr: d.apr,
    creditLimit: d.creditLimit,
    minPayment: d.minPayment,
    dueDay: d.dueDate ? Number(d.dueDate.slice(8, 10)) : undefined,
    createdAt: args.now,
    updatedAt: args.now,
  };
}

/** Details an existing account is missing that the statement knows (never overwrites what the user typed). */
export function fillBlanks(a: Account, d: DetectedAccount): Partial<Account> | null {
  const p: Partial<Account> = {};
  if (!a.institution && d.institution) p.institution = d.institution;
  if (!a.last4 && d.last4) p.last4 = d.last4;
  if (a.type === 'credit_card') {
    if (a.apr === undefined && d.apr !== undefined) p.apr = d.apr;
    if (a.creditLimit === undefined && d.creditLimit !== undefined) p.creditLimit = d.creditLimit;
    if (a.minPayment === undefined && d.minPayment !== undefined) p.minPayment = d.minPayment;
    if (a.dueDay === undefined && d.dueDate) p.dueDay = Number(d.dueDate.slice(8, 10));
  }
  return Object.keys(p).length ? p : null;
}
