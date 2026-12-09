/** Small helpers shared by the calculator screens. */
import './calculators.css';
import { h } from '../../lib/dom';
import { centsToInput, parseMoney, parsePercent } from '../../lib/money';
import { locale, tn } from '../../lib/i18n';

export type Out = Node | string | null | false | undefined;

/** Read a money input; empty counts as `empty` (default 0). Returns null when the text is not a number. */
export function readMoney(input: HTMLInputElement, empty: number | null = 0): number | null {
  if (!input.value.trim()) return empty;
  return parseMoney(input.value);
}

export function readPercent(input: HTMLInputElement, empty: number | null = 0): number | null {
  if (!input.value.trim()) return empty;
  return parsePercent(input.value);
}

export function readInt(input: HTMLInputElement, min: number, max: number, empty: number | null = null): number | null {
  if (!input.value.trim()) return empty;
  const n = Number(input.value);
  return Number.isInteger(n) && n >= min && n <= max ? n : null;
}

export function percentInput(name: string, value?: number, placeholder = '0'): HTMLInputElement {
  return h('input', { name, value: value === undefined ? '' : String(value), placeholder, inputmode: 'decimal', autocomplete: 'off' });
}

export function intInput(name: string, value?: number, placeholder = ''): HTMLInputElement {
  return h('input', { name, value: value === undefined ? '' : String(value), placeholder, inputmode: 'numeric', pattern: '[0-9]*', autocomplete: 'off' });
}

export function moneyValue(c: number | undefined): string {
  return c ? centsToInput(c) : '';
}

/** Re-run `compute` whenever any input inside `form` changes. */
export function live(form: HTMLElement, compute: () => void): void {
  form.addEventListener('input', compute);
  // Text fields already fired 'input'. Re-running on their 'change' (blur) would rebuild the results
  // while a finger is on a button there, and the tap would be lost.
  form.addEventListener('change', (e) => {
    const t = e.target as HTMLInputElement;
    if (t.tagName === 'SELECT' || t.type === 'checkbox' || t.type === 'radio') compute();
  });
  form.addEventListener('submit', (e) => e.preventDefault());
}

export function stat(label: string, value: string, sub?: string, cls?: string): HTMLElement {
  return h('div', {}, h('small', { class: 'muted' }, label), h('strong', { class: `big ${cls ?? ''}` }, value), sub ? h('small', { class: 'muted' }, sub) : null);
}

export function note(text: string, kind: 'tip' | 'danger' = 'tip'): HTMLElement {
  return h('p', { class: `calc-note ${kind}` }, text);
}

/** "in 1 year 3 months" style duration. */
export function duration(months: number): string {
  const y = Math.floor(months / 12), m = months % 12;
  const parts = [y ? tn(y, '{n} year', '{n} years') : '', m ? tn(m, '{n} month', '{n} months') : ''].filter(Boolean);
  return parts.join(' ') || tn(0, '{n} month', '{n} months');
}

/** Month name `offset` months after the current month, e.g. "Mar 2027". */
export function monthLabel(offset: number, from = new Date()): string {
  const d = new Date(from.getFullYear(), from.getMonth() + offset, 1);
  return d.toLocaleDateString(locale(), { month: 'short', year: 'numeric' });
}

export function table(head: string[], rows: (string | number)[][], numericFrom = 1): HTMLElement {
  return h('div', { class: 'calc-table-wrap' },
    h('table', { class: 'calc-table' },
      h('thead', {}, h('tr', {}, head.map((c, i) => h('th', { class: i >= numericFrom ? 'num' : '' }, c)))),
      h('tbody', {}, rows.map((r) => h('tr', {}, r.map((c, i) => h('td', { class: i >= numericFrom ? 'num' : '' }, c)))))));
}

export function segmented(name: string, options: [string, string][], value: string): HTMLElement & { value: string } {
  const wrap = h('div', { class: 'segmented', role: 'radiogroup' }) as unknown as HTMLElement & { value: string };
  wrap.value = value;
  for (const [v, label] of options) {
    const id = `${name}-${v}`;
    const input = h('input', { type: 'radio', name, id, value: v, checked: v === value });
    input.addEventListener('change', () => { wrap.value = v; });
    wrap.append(input, h('label', { for: id }, label));
  }
  return wrap;
}

