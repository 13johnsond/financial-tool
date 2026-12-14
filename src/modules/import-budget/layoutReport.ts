/**
 * A "layout check" of a statement that can be shared to help fix the reader, without sharing
 * anything personal: every merchant name, number, amount and date is masked. Only common
 * statement words (headings like "PAYMENTS AND OTHER CREDITS", "PURCHASE", "New Balance") stay,
 * plus what the reader decided for each line. Built on the device; the user copies it themselves.
 */
import type { TextLine } from './extractText';
import { fold, type ParsedStatement } from './parseStatement';

// Statement vocabulary (English and Spanish, folded). Anything else is masked.
const KEEP = new Set(`
account accounts activity summary statement period opening closing date dates of from to through
previous new beginning ending balance balances total totals subtotal year-to-date ytd
payment payments credit credits debit debits purchase purchases adjustments refund refunds return returns
cash advance advances transfer transfers fee fees charged charge charges interest finance annual percentage rate apr
minimum due past late warning access line available limit rewards points
merchant name transaction transactions description amount details reference posted posting
deposits deposit withdrawals withdrawal checks check paid other additions subtractions electronic atm card
continued page and thank you autopay automatic mobile online web
portfolio market value values holdings holding position positions quantity shares units price cost basis
unrealized gain gains loss losses dividend dividends contributions contribution distributions equities stocks
etf etfs exchange traded fund funds mutual fixed income bonds sweep money prior current this last month quarter
change investment investments securities symbol yield estimated asset allocation net gross pay earnings deductions taxes tax
saldo anterior final actual nuevo fecha concepto importe movimientos movimiento cargos cargo abonos abono
pagos pago compras compra comisiones comision intereses periodo tarjeta cuenta
limite minimo disponible corte vencimiento liquidacion operacion valor descripcion retiros depositos
`.trim().split(/\s+/));

const DATE = /^(\d{1,2}[/.-]\d{1,2}([/.-]\d{2,4})?|\d{4}-\d{2}-\d{2})$/;
const MONEY = /^[-+(]?\s?(\$|€|us\$|mx\$)?-?\d[\d.,]*[.,]\d{2}\)?(cr|dr|-)?$/i;

function maskWord(w: string): string {
  const f = fold(w).replace(/[^a-z0-9$€%+\-().,/*#&:]/g, '');
  if (!f) return '';
  if (MONEY.test(f)) {
    const neg = /^-|^\(|\$-|-$/.test(f) ? '-' : f.startsWith('+') ? '+' : '';
    const cur = /\$/.test(f) ? '$' : /€/.test(f) ? '€' : '';
    const suf = /cr$/.test(f) ? ' CR' : /dr$/.test(f) ? ' DR' : '';
    return `${neg}${cur}[amount]${suf}`;
  }
  if (DATE.test(f)) return '[date]';
  if (/^[-+]$|^[$€%&*#]$/.test(f)) return f;
  if (/^[a-z]+(\/[a-z]+)+$/.test(f)) return w.split('/').map(maskWord).join('/');
  if (/\d/.test(f)) return '[number]';
  const bare = f.replace(/[^a-z-]/g, '');
  if (KEEP.has(bare) || bare.split('-').every((p) => KEEP.has(p))) return w.replace(/[^\p{L}\-,:&/]/gu, '');
  return '…';
}

/** extra: more summary lines (already free of personal data), e.g. how an investment statement was read. */
export function layoutReport(lines: TextLine[], parsed: ParsedStatement, extra: string[] = []): string {
  const byLine = new Map<string, string>();
  for (const t of parsed.transactions) byLine.set(`${t.page}|${t.rawLine}`, `${t.amount < 0 ? 'OUT' : 'IN'} (${t.signBasis})`);
  const r = parsed.reconciliation;
  const head = [
    'Layout check (no names, numbers or amounts)',
    `kind=${parsed.kind} region=${parsed.region} currency=${parsed.currency ?? '?'} dates=${parsed.format.dateOrder} decimal=${parsed.format.decimal}`,
    `period=${parsed.periodStart ? 'start' : '-'}/${parsed.periodEnd ? 'end' : '-'} balances=${r ? 'found' : 'not found'} totals=${r ? (r.ok ? 'match' : 'do not match') : '?'}`,
    `transactions=${parsed.transactions.length} out=${parsed.transactions.filter((t) => t.amount < 0).length} in=${parsed.transactions.filter((t) => t.amount > 0).length}`,
    ...extra,
    '',
  ];
  const body: string[] = [];
  let page = 0;
  for (const l of lines) {
    if (l.page !== page) { page = l.page; body.push(`--- page ${page}`); }
    const masked = l.text.trim().split(/\s{2,}/).map((cell) => cell.split(/\s+/).map(maskWord).filter(Boolean).join(' ').replace(/(… ?)+/g, '… ')).join(' | ');
    const tag = byLine.get(`${l.page}|${l.text.trim()}`);
    body.push(tag ? `${masked}   => ${tag}` : masked);
  }
  return [...head, ...body].join('\n');
}
