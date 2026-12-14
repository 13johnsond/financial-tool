/**
 * Automatic categorizing, plus "fix it once and remember" re-categorizing.
 * Pure functions, no network. User rules always beat built-in keywords.
 */
import type { Category, CategoryRule, ID, Transaction } from '../../lib/types';

/** Starter categories, in the order Dylan chose. Budgets start at 0 so the user sets their own. */
export const DEFAULT_CATEGORIES: Omit<Category, 'monthlyBudget'>[] = [
  // Fixed expenses
  { id: 'cat-loans', name: 'Loan Payments', kind: 'fixed' },
  { id: 'cat-insurance', name: 'Insurance', kind: 'fixed' },
  { id: 'cat-phone-internet', name: 'Phone & Internet', kind: 'fixed' },
  { id: 'cat-rent', name: 'Rent', kind: 'fixed' },
  { id: 'cat-subscriptions', name: 'Subscriptions', kind: 'fixed' },
  { id: 'cat-utilities', name: 'Utilities', kind: 'fixed' },
  // Transfers (not spending)
  { id: 'cat-card-payment', name: 'Credit Card Payments', kind: 'transfer' },
  { id: 'cat-transfer', name: 'Transfers', kind: 'transfer' },
  // Variable expenses
  { id: 'cat-interest', name: 'Interest Payments', kind: 'variable' },
  { id: 'cat-fees', name: 'Fees', kind: 'variable' },
  { id: 'cat-dining', name: 'Food & Drink', kind: 'variable' },
  { id: 'cat-groceries', name: 'Groceries', kind: 'variable' },
  { id: 'cat-shopping', name: 'Shopping', kind: 'variable' },
  { id: 'cat-travel', name: 'Travel', kind: 'variable' },
  { id: 'cat-transport', name: 'Gas & Transport', kind: 'variable' },
  { id: 'cat-gifts', name: 'Gifts & Donations', kind: 'variable' },
  { id: 'cat-health', name: 'Health/Fitness', kind: 'variable' },
  { id: 'cat-entertainment', name: 'Entertainment', kind: 'variable' },
  { id: 'cat-other', name: 'Other', kind: 'variable' },
  // Money in
  { id: 'cat-income', name: 'Income', kind: 'income' },
];

export const UNCATEGORIZED_ID: ID = 'cat-other';

/** Built-in keyword rules. Matched against the normalized description. Order matters: first hit wins. */
export const BUILTIN_KEYWORDS: [string, ID][] = [
  // Transfers first so "PAYMENT THANK YOU" is not read as income or a bill.
  ['payment thank you', 'cat-card-payment'], ['automatic payment', 'cat-card-payment'], ['autopay', 'cat-card-payment'],
  ['crd epay', 'cat-card-payment'], ['card payment', 'cat-card-payment'], ['card pmt', 'cat-card-payment'], ['payment received', 'cat-card-payment'],
  ['chase credit crd', 'cat-card-payment'], ['applecard', 'cat-card-payment'], ['amex epayment', 'cat-card-payment'], ['capital one mobile pmt', 'cat-card-payment'],
  ['online transfer', 'cat-transfer'],
  ['transfer to', 'cat-transfer'], ['transfer from', 'cat-transfer'], ['zelle', 'cat-transfer'],
  ['venmo', 'cat-transfer'], ['bizum', 'cat-transfer'], ['cash app', 'cat-transfer'],
  ['payroll', 'cat-income'], ['direct dep', 'cat-income'], ['salary', 'cat-income'], ['interest paid', 'cat-income'],
  ['interest charge', 'cat-interest'], ['finance charge', 'cat-interest'], ['purchase interest', 'cat-interest'], ['interest on', 'cat-interest'], ['late fee', 'cat-fees'], ['annual fee', 'cat-fees'],
  ['overdraft', 'cat-fees'], ['service fee', 'cat-fees'], ['atm fee', 'cat-fees'], ['foreign transaction', 'cat-fees'],
  ['rent', 'cat-rent'], ['mortgage', 'cat-rent'], ['property mgmt', 'cat-rent'], ['apartments', 'cat-rent'],
  ['electric', 'cat-utilities'], ['energy', 'cat-utilities'], ['water', 'cat-utilities'], ['gas co', 'cat-utilities'],
  ['pg&e', 'cat-utilities'], ['con ed', 'cat-utilities'], ['duke energy', 'cat-utilities'],
  ['verizon', 'cat-phone-internet'], ['at&t', 'cat-phone-internet'], ['t-mobile', 'cat-phone-internet'],
  ['comcast', 'cat-phone-internet'], ['xfinity', 'cat-phone-internet'], ['spectrum', 'cat-phone-internet'],
  ['geico', 'cat-insurance'], ['progressive', 'cat-insurance'], ['state farm', 'cat-insurance'], ['allstate', 'cat-insurance'],
  ['lemonade', 'cat-insurance'], ['insurance', 'cat-insurance'],
  ['netflix', 'cat-subscriptions'], ['spotify', 'cat-subscriptions'], ['hulu', 'cat-subscriptions'],
  ['disney plus', 'cat-subscriptions'], ['disney+', 'cat-subscriptions'], ['apple.com/bill', 'cat-subscriptions'],
  ['icloud', 'cat-subscriptions'], ['youtube premium', 'cat-subscriptions'], ['amazon prime', 'cat-subscriptions'],
  ['patreon', 'cat-subscriptions'],
  ['gym', 'cat-health'], ['planet fitness', 'cat-health'], ['equinox', 'cat-health'], ['crossfit', 'cat-health'], ['peloton', 'cat-health'], ['fitness', 'cat-health'],
  ['student loan', 'cat-loans'], ['navient', 'cat-loans'], ['nelnet', 'cat-loans'], ['sallie mae', 'cat-loans'], ['auto loan', 'cat-loans'],
  ['whole foods', 'cat-groceries'], ['trader joe', 'cat-groceries'], ['safeway', 'cat-groceries'], ['kroger', 'cat-groceries'],
  ['aldi', 'cat-groceries'], ['publix', 'cat-groceries'], ['wegmans', 'cat-groceries'], ['heb', 'cat-groceries'],
  ['costco', 'cat-groceries'], ['grocery', 'cat-groceries'], ['market', 'cat-groceries'],
  ['starbucks', 'cat-dining'], ['dunkin', 'cat-dining'], ['mcdonald', 'cat-dining'], ['chipotle', 'cat-dining'],
  ['doordash', 'cat-dining'], ['uber eats', 'cat-dining'], ['grubhub', 'cat-dining'], ['restaurant', 'cat-dining'],
  ['cafe', 'cat-dining'], ['coffee', 'cat-dining'], ['pizza', 'cat-dining'], ['bar ', 'cat-dining'], ['sq *', 'cat-dining'], ['tst*', 'cat-dining'],
  ['shell', 'cat-transport'], ['chevron', 'cat-transport'], ['exxon', 'cat-transport'], ['bp ', 'cat-transport'],
  ['uber', 'cat-transport'], ['lyft', 'cat-transport'], ['parking', 'cat-transport'], ['transit', 'cat-transport'],
  ['mta', 'cat-transport'], ['toll', 'cat-transport'], ['fuel', 'cat-transport'],
  ['amazon', 'cat-shopping'], ['amzn', 'cat-shopping'], ['target', 'cat-shopping'], ['walmart', 'cat-shopping'],
  ['best buy', 'cat-shopping'], ['etsy', 'cat-shopping'], ['ebay', 'cat-shopping'], ['home depot', 'cat-shopping'],
  ['steam', 'cat-entertainment'], ['ticketmaster', 'cat-entertainment'], ['amc', 'cat-entertainment'], ['cinema', 'cat-entertainment'],
  ['cvs', 'cat-health'], ['walgreens', 'cat-health'], ['pharmacy', 'cat-health'], ['dental', 'cat-health'], ['medical', 'cat-health'],
  ['airline', 'cat-travel'], ['delta air', 'cat-travel'], ['united', 'cat-travel'], ['southwest', 'cat-travel'],
  ['airbnb', 'cat-travel'], ['hotel', 'cat-travel'], ['marriott', 'cat-travel'], ['hilton', 'cat-travel'], ['expedia', 'cat-travel'],
  ['salon', 'cat-shopping'], ['barber', 'cat-shopping'], ['sephora', 'cat-shopping'], ['ulta', 'cat-shopping'],
  ['donation', 'cat-gifts'], ['gofundme', 'cat-gifts'], ['charity', 'cat-gifts'],
];

/**
 * Spanish (Spain) and Mexican merchants and statement wording. Written without accents:
 * descriptions are folded (accents removed) before matching. Transfers first, as above.
 */
export const BUILTIN_KEYWORDS_ES_MX: [string, ID][] = [
  ['traspaso a tarjeta', 'cat-card-payment'], ['pago tarjeta', 'cat-card-payment'], ['pago a tarjeta', 'cat-card-payment'], ['pago recibido', 'cat-card-payment'],
  ['pago de tarjeta', 'cat-card-payment'], ['su pago', 'cat-card-payment'], ['liquidacion tarjeta', 'cat-card-payment'],
  ['traspaso', 'cat-transfer'], ['transferencia', 'cat-transfer'], ['spei enviado', 'cat-transfer'], ['retiro cajero', 'cat-transfer'], ['reintegro cajero', 'cat-transfer'],
  ['nomina', 'cat-income'], ['spei recibido', 'cat-income'], ['abono de sueldo', 'cat-income'], ['sueldo', 'cat-income'],
  ['intereses', 'cat-interest'], ['interes ordinario', 'cat-interest'],
  ['comision', 'cat-fees'], ['iva comision', 'cat-fees'], ['anualidad', 'cat-fees'],
  ['alquiler', 'cat-rent'], ['arrendamiento', 'cat-rent'], ['hipoteca', 'cat-rent'], ['renta depto', 'cat-rent'], ['pago de renta', 'cat-rent'],
  ['iberdrola', 'cat-utilities'], ['endesa', 'cat-utilities'], ['naturgy', 'cat-utilities'], ['repsol luz', 'cat-utilities'],
  ['cfe', 'cat-utilities'], ['canal de isabel', 'cat-utilities'], ['aguas de', 'cat-utilities'], ['sacmex', 'cat-utilities'], ['gas natural', 'cat-utilities'],
  ['telcel', 'cat-phone-internet'], ['telmex', 'cat-phone-internet'], ['izzi', 'cat-phone-internet'], ['totalplay', 'cat-phone-internet'],
  ['megacable', 'cat-phone-internet'], ['movistar', 'cat-phone-internet'], ['vodafone', 'cat-phone-internet'], ['orange', 'cat-phone-internet'],
  ['masmovil', 'cat-phone-internet'], ['yoigo', 'cat-phone-internet'], ['digi spain', 'cat-phone-internet'], ['bait', 'cat-phone-internet'],
  ['seguro', 'cat-insurance'], ['mapfre', 'cat-insurance'], ['mutua', 'cat-insurance'], ['gnp', 'cat-insurance'], ['qualitas', 'cat-insurance'], ['axa', 'cat-insurance'],
  ['mercadona', 'cat-groceries'], ['carrefour', 'cat-groceries'], ['lidl', 'cat-groceries'], ['eroski', 'cat-groceries'], ['alcampo', 'cat-groceries'],
  ['supermercado', 'cat-groceries'], ['hipercor', 'cat-groceries'], ['ahorramas', 'cat-groceries'],
  ['soriana', 'cat-groceries'], ['chedraui', 'cat-groceries'], ['bodega aurrera', 'cat-groceries'], ['la comer', 'cat-groceries'],
  ['superama', 'cat-groceries'], ['heb', 'cat-groceries'], ['city market', 'cat-groceries'], ['sams club', 'cat-groceries'], ["sam's", 'cat-groceries'],
  ['oxxo gas', 'cat-transport'], ['pemex', 'cat-transport'], ['gasolinera', 'cat-transport'], ['gasolina', 'cat-transport'], ['cepsa', 'cat-transport'],
  ['repsol', 'cat-transport'], ['galp', 'cat-transport'], ['renfe', 'cat-transport'], ['cabify', 'cat-transport'], ['didi', 'cat-transport'],
  ['metro de', 'cat-transport'], ['peaje', 'cat-transport'], ['caseta', 'cat-transport'], ['iave', 'cat-transport'], ['estacionamiento', 'cat-transport'], ['aparcamiento', 'cat-transport'],
  ['oxxo', 'cat-groceries'], ['7-eleven', 'cat-groceries'],
  ['restaurante', 'cat-dining'], ['cafeteria', 'cat-dining'], ['rappi', 'cat-dining'], ['glovo', 'cat-dining'], ['just eat', 'cat-dining'],
  ['telepizza', 'cat-dining'], ['vips', 'cat-dining'], ['taqueria', 'cat-dining'], ['tacos', 'cat-dining'], ['bar ', 'cat-dining'],
  ['el corte ingles', 'cat-shopping'], ['zara', 'cat-shopping'], ['primark', 'cat-shopping'], ['mercado libre', 'cat-shopping'], ['mercadolibre', 'cat-shopping'],
  ['mercadopago', 'cat-shopping'], ['liverpool', 'cat-shopping'], ['coppel', 'cat-shopping'], ['sears', 'cat-shopping'], ['wal mart', 'cat-shopping'],
  ['walmart', 'cat-shopping'], ['elektra', 'cat-shopping'], ['ikea', 'cat-shopping'], ['decathlon', 'cat-shopping'], ['fnac', 'cat-shopping'], ['mediamarkt', 'cat-shopping'],
  ['cinepolis', 'cat-entertainment'], ['cinemex', 'cat-entertainment'], ['cines', 'cat-entertainment'], ['ticketmaster', 'cat-entertainment'],
  ['farmacia', 'cat-health'], ['farmacias', 'cat-health'], ['similares', 'cat-health'], ['clinica', 'cat-health'], ['hospital', 'cat-health'], ['dentista', 'cat-health'],
  ['vuelo', 'cat-travel'], ['iberia', 'cat-travel'], ['vueling', 'cat-travel'], ['ryanair', 'cat-travel'], ['aeromexico', 'cat-travel'],
  ['volaris', 'cat-travel'], ['viva aerobus', 'cat-travel'], ['ado ', 'cat-travel'], ['hotel', 'cat-travel'], ['booking', 'cat-travel'],
  ['gimnasio', 'cat-health'], ['smart fit', 'cat-health'], ['basic-fit', 'cat-health'], ['sports world', 'cat-health'],
  ['peluqueria', 'cat-shopping'], ['barberia', 'cat-shopping'], ['estetica', 'cat-shopping'],
  ['donativo', 'cat-gifts'], ['donacion', 'cat-gifts'], ['cruz roja', 'cat-gifts'],
];

/**
 * Normalize a bank description so the same merchant matches across statements:
 * "POS DEBIT 12/03 STARBUCKS STORE #1234 SEATTLE WA" -> "starbucks store seattle wa".
 */
export function normalizeMerchant(description: string): string {
  return ` ${description.normalize('NFD').replace(/[\u0300-\u036f]/g, '').toLowerCase()} `
    .replace(/\b(pos|debit|credit|card|purchase|recurring|preauthorized|checkcard|visa|mc|ach|withdrawal|web id|ppd id|ccd id|compra|compras|tarj\.?|en comercio|recibo)\b/g, ' ')
    .replace(/\b\d{1,2}\/\d{1,2}(\/\d{2,4})?\b/g, ' ') // embedded dates
    .replace(/#\s?\d+/g, ' ') // store numbers
    .replace(/\b[x*]{2,}\d+\b/g, ' ') // masked card numbers
    .replace(/\b\d{4,}\b/g, ' ') // long reference numbers
    .replace(/\s+/g, ' ')
    .trim();
}

function matches(normDesc: string, needle: string): boolean {
  const n = needle.toLowerCase().trim();
  if (!n) return false;
  // Whole-word-ish match for short keywords so "rent" does not hit "parent" or "current".
  if (n.length <= 4 && /^[a-z]+$/.test(n)) return new RegExp(`(^|[^a-z])${n}([^a-z]|$)`).test(normDesc);
  return normDesc.includes(n);
}

export interface CategoryGuess {
  categoryId: ID;
  basis: 'user-rule' | 'keyword' | 'sign' | 'default';
  ruleId?: ID;
}

/**
 * Pick a category. Order: the user's own rules (most specific/longest first), built-in keywords,
 * then a fallback by sign (money in -> Income, money out -> Other).
 */
export function categorize(
  description: string,
  amount: number,
  userRules: CategoryRule[],
  validCategoryIds?: Set<ID>,
): CategoryGuess {
  const norm = normalizeMerchant(description);
  const ok = (id: ID) => !validCategoryIds || validCategoryIds.has(id);
  const sortedRules = [...userRules].sort((a, b) => b.match.length - a.match.length);
  for (const r of sortedRules) {
    if (ok(r.categoryId) && matches(norm, normalizeMerchant(r.match) || r.match.toLowerCase())) {
      return { categoryId: r.categoryId, basis: 'user-rule', ruleId: r.id };
    }
  }
  for (const [kw, cat] of [...BUILTIN_KEYWORDS, ...BUILTIN_KEYWORDS_ES_MX]) {
    if (!ok(cat)) continue;
    // Income keywords only make sense for money in; skip them for money out.
    if (cat === 'cat-income' && amount < 0) continue;
    if (matches(norm, kw)) return { categoryId: cat, basis: 'keyword' };
  }
  if (amount > 0 && ok('cat-income')) return { categoryId: 'cat-income', basis: 'sign' };
  return { categoryId: UNCATEGORIZED_ID, basis: 'default' };
}

/**
 * Suggest the text a "remember this" rule should match, from a transaction description.
 * Takes the first two meaningful words of the normalized merchant, e.g. "trader joe".
 */
export function suggestRuleText(description: string): string {
  const words = normalizeMerchant(description).split(' ').filter((w) => w.length > 1 && !/^\d+$/.test(w));
  return words.slice(0, 2).join(' ');
}

export interface RecategorizeResult {
  /** Transactions whose category changed, with new values. Save these. */
  changed: Transaction[];
  /** New or updated rule to save, when remember was requested. */
  rule?: CategoryRule;
}

/**
 * The user moved one transaction to a different category.
 * - Always changes that transaction.
 * - With applyToSimilar, also moves other transactions with the same merchant text,
 *   except ones the user already moved by hand (tracked by `manuallySet`).
 * - With remember, returns a rule so future imports land in the right place.
 */
export function recategorize(
  all: Transaction[],
  txId: ID,
  newCategoryId: ID,
  opts: {
    applyToSimilar?: boolean;
    remember?: boolean;
    /** Text to match for "similar". Defaults to suggestRuleText(description). */
    matchText?: string;
    existingRules?: CategoryRule[];
    manuallySet?: Set<ID>;
    newId: () => ID;
    now?: string;
  },
): RecategorizeResult {
  const now = opts.now ?? new Date().toISOString();
  const target = all.find((t) => t.id === txId);
  if (!target) throw new Error(`Transaction ${txId} not found`);
  const matchText = (opts.matchText ?? suggestRuleText(target.description)).toLowerCase().trim();
  const changed: Transaction[] = [];
  for (const t of all) {
    const isTarget = t.id === txId;
    const similar = !isTarget && opts.applyToSimilar && matchText !== '' &&
      !opts.manuallySet?.has(t.id) && matches(normalizeMerchant(t.description), matchText);
    if ((isTarget || similar) && t.categoryId !== newCategoryId) {
      changed.push({ ...t, categoryId: newCategoryId, updatedAt: now });
    }
  }
  let rule: CategoryRule | undefined;
  if (opts.remember && matchText) {
    const existing = opts.existingRules?.find((r) => r.match.toLowerCase().trim() === matchText);
    rule = existing ? { ...existing, categoryId: newCategoryId } : { id: opts.newId(), match: matchText, categoryId: newCategoryId };
  }
  return { changed, rule };
}
