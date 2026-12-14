/**
 * Remove personal details from text the app keeps (transaction descriptions, learned rules).
 * Account and card numbers keep only their last 4 digits. Names of people paid or paid by
 * (Zelle, Venmo, Bizum, SPEI, bank transfers), email addresses, phone numbers and ID numbers
 * (SSN, DNI/NIE, CURP, RFC) are replaced with •••. Pure; runs on the device.
 *
 * Merchant names stay, so categories still work. A person's name printed with no clue around it
 * (for example a small business named after its owner) cannot be told apart from a shop name.
 */

export const HIDDEN = '•••';

const last4 = (s: string) => {
  const d = s.replace(/\D/g, '');
  return d.length >= 4 ? `••${d.slice(-4)}` : HIDDEN;
};

// Words that come after "transfer to" and friends but are not a person's name.
const NOT_A_NAME = new Set([
  'savings', 'saving', 'checking', 'chk', 'sav', 'account', 'acct', 'card', 'credit', 'debit', 'loan', 'brokerage', 'investment',
  'conf', 'confirmation', 'id', 'ref', 'reference', 'web', 'ppd', 'ccd', 'online', 'mobile', 'transfer', 'payment', 'on', 'for',
  'the', 'my', 'your', 'own', 'external', 'internal', 'bank', 'visa', 'mastercard', 'amex', 'trn', 'trace', 'via', 'and', 'with',
  'cuenta', 'ahorro', 'ahorros', 'nomina', 'nómina', 'tarjeta', 'concepto', 'referencia', 'con', 'por', 'el', 'la', 'los', 'las',
  'del', 'mi', 'su', 'propia', 'propio', 'inmediata', 'ordinaria', 'sepa', 'recibida', 'emitida', 'enviada', 'enviado', 'recibido',
  'credito', 'crédito', 'debito', 'débito', 'cheques', 'inversion', 'inversión', 'fecha', 'hora', 'clave', 'rastreo', 'numero', 'número',
]);

// Words that start a person's name after them.
const BEFORE_NAME = new RegExp(String.raw`\b(?:` + [
  String.raw`zelle(?:\s+(?:payment|transfer|pmt))?\s+(?:to|from)`,
  String.raw`venmo(?:\s+(?:payment|cashout))?\s+(?:to|from)`, String.raw`venmo\s*\*`,
  String.raw`cash\s*app(?:\s+(?:payment|transfer))?\s+(?:to|from)`, String.raw`cash\s*app\s*\*`,
  String.raw`paypal(?:\s+(?:transfer|payment))?\s+(?:to|from)`,
  String.raw`apple\s+cash(?:\s+(?:sent|received))?\s+(?:to|from)`,
  String.raw`(?:online\s+|wire\s+|external\s+)?transfer\s+(?:to|from)`,
  String.raw`wire\s+(?:to|from)`,
  String.raw`bizum(?:\s+(?:enviado|recibido|emitido))?(?:\s+(?:a|de|para))?`,
  String.raw`transf(?:erencia|\.)?(?:\s+(?:inmediata|sepa|ordinaria|recibida|emitida|enviada|interbancaria))*\s+(?:a\s+favor\s+de|de|a|para)`,
  String.raw`traspaso\s+(?:a|de)`,
  String.raw`spei(?:\s+(?:enviado|recibido))?\s+(?:a|de)`,
  String.raw`pago\s+movil\s+(?:a|de)`,
].join('|') + String.raw`)(?:(?<=\*)|(?=[\s:*]|$))[\s:*]*`, 'giu');

// "Name: John Smith" style fields (ACH details, SPEI, Spanish transfers).
const NAME_FIELD = /\b(?:ind\s+name|receiver\s+name|sender\s+name|recipient|beneficiary|cardholder|account\s+holder|beneficiario|ordenante|titular|remitente|destinatario|nombre(?:\s+del?\s+(?:beneficiario|ordenante|cliente|titular))?)\s*[:#]\s*/giu;

/** Swallow up to 4 name words starting at `from`. Returns the end index, or `from` if none. */
function nameEnd(s: string, from: number): number {
  const word = /([\p{L}][\p{L}.'’-]*)(\s+|$)/uy;
  let end = from;
  let i = from;
  for (let n = 0; n < 4; n++) {
    word.lastIndex = i;
    const m = word.exec(s);
    if (!m) break;
    const w = m[1]!.toLowerCase().replace(/[.'’-]+$/, '');
    if (NOT_A_NAME.has(w)) break;
    // "ACME CORP ORIG ID:" – stop at the next "LABEL:".
    if (s[i + m[1]!.length] === ':') break;
    end = i + m[1]!.length;
    i = word.lastIndex;
  }
  return end;
}

function hideNamesAfter(s: string, re: RegExp): string {
  let out = '';
  let pos = 0;
  re.lastIndex = 0;
  for (let m = re.exec(s); m; m = re.exec(s)) {
    const start = m.index + m[0].length;
    const end = nameEnd(s, start);
    if (end > start) {
      out += s.slice(pos, start) + HIDDEN;
      pos = end;
    }
    re.lastIndex = Math.max(end, start, m.index + 1);
  }
  return out + s.slice(pos);
}

export function scrubText(input: string): string {
  let s = input;
  // Email addresses.
  s = s.replace(/[\p{L}\d._%+-]+@[\p{L}\d.-]+\.[a-z]{2,}/giu, HIDDEN);
  // ID numbers: US SSN, Spanish DNI/NIE, Mexican CURP and RFC.
  s = s.replace(/\b\d{3}-\d{2}-\d{4}\b/g, HIDDEN);
  s = s.replace(/\b[XYZ]?-?\d{7,8}-?[A-Z]\b/gi, HIDDEN);
  s = s.replace(/\b[A-Z]{4}\d{6}[HM][A-Z]{5}[A-Z\d]\d\b/gi, HIDDEN);
  s = s.replace(/\b[A-ZÑ&]{3,4}\d{6}[A-Z\d]{3}\b/gi, HIDDEN);
  // IBAN: last 4 only.
  s = s.replace(/\b[A-Z]{2}\d{2}(?: ?[A-Z\d]{4}){3,7}(?: ?[A-Z\d]{1,4})?\b/g, (m) => (/\d{8}/.test(m.replace(/\s/g, '')) ? last4(m) : m));
  // Masked numbers ("XXXX XXXX 1234", "****1234") and long numbers (cards, accounts, phones, references): last 4 only.
  s = s.replace(/(?:[x*•]{2,}[ -]?)+(\d{4})\b/gi, (_m, d: string) => `••${d}`);
  const isDate = (x: string) => /^(\d{1,2}[./-]\d{1,2}([./-]\d{2,4})?|\d{4}-\d{2}-\d{2})$/.test(x);
  const long = (x: string) => x.replace(/\D/g, '').length >= 7 && !isDate(x);
  s = s.replace(/\+?\(?\d[\d() .-]*\d/g, (m) => {
    const parts = m.split(' ');
    // A date next to a number ("STORE 34567 2026-11-03"): look at each part on its own.
    if (parts.length > 1 && parts.some(isDate)) return parts.map((x) => (long(x) ? last4(x) : x)).join(' ');
    return long(m) ? last4(m) : m;
  });
  // Names of people paid or paying.
  s = hideNamesAfter(s, NAME_FIELD);
  s = hideNamesAfter(s, BEFORE_NAME);
  return s.replace(/\s{2,}/g, ' ').trim();
}
