/**
 * "Transactions" screen: every saved transaction (statement files are not kept, the transactions
 * are), searchable and filterable by account, month or year, category and money in/out, with
 * recategorizing. Also the data check (counts only) to share when something looks wrong.
 */
import { categoryLabel } from './categoryLook';
import type { AppContext, FeatureModule } from '../../lib/module';
import { h, sheet } from '../../lib/dom';
import { locale, t, tn } from '../../lib/i18n';
import { todayLocal } from '../../lib/id';
import { localizeCategories } from './categoryNames';
import { ensureCategories, repoFromDb, type StatementsRepo } from './repo';
import { dataCheck, filterTransactions, monthsWithTransactions, NO_CATEGORY, type TxFilter } from './transactionFilter';
import { startMonth } from './budgetChecks';
import { txList } from './txList';
import './statements.css';

/** Other screens can open this one already filtered (for example to one statement). */
const FILTER_KEY = 'transactions.filter';
export function openTransactions(ctx: AppContext, f: TxFilter): void {
  sessionStorage.setItem(FILTER_KEY, JSON.stringify(f));
  ctx.go('transactions');
}

const PAGE = 200;

export const transactionsModule: FeatureModule = {
  id: 'transactions',
  get title() { return t('Transactions'); },
  icon: '🧾',
  placement: 'more',
  async render(root, ctx) {
    const repo = repoFromDb(ctx.db);
    await ensureCategories(repo);
    let f: TxFilter = {};
    try { f = JSON.parse(sessionStorage.getItem(FILTER_KEY) ?? '{}') as TxFilter; } catch { /* none */ }
    sessionStorage.removeItem(FILTER_KEY);
    const state = { f, limit: PAGE };
    const draw = async () => draw2(root, ctx, repo, state, draw);
    await draw();
  },
};

function monthName(ym: string): string {
  if (ym.length === 4) return ym;
  const [y, m] = ym.split('-').map(Number);
  return new Intl.DateTimeFormat(locale(), { month: 'long', year: 'numeric' }).format(new Date(y!, m! - 1, 1));
}

async function draw2(root: HTMLElement, ctx: AppContext, repo: StatementsRepo, state: { f: TxFilter; limit: number }, redraw: () => Promise<void>): Promise<void> {
  const [all, saved, accounts, batches] = await Promise.all([repo.transactions(), repo.categories(), repo.accounts(), repo.batches()]);
  const categories = localizeCategories(saved);
  const f = state.f;
  const curOf = new Map(accounts.map((a) => [a.id, a.currency]));
  const acctName = new Map(accounts.map((a) => [a.id, `${a.name}${a.last4 ? ` ••${a.last4}` : ''}`]));
  const months = monthsWithTransactions(all);
  const years = [...new Set(months.map((m) => m.slice(0, 4)))];

  const set = (patch: Partial<TxFilter>) => { state.f = { ...state.f, ...patch }; state.limit = PAGE; void redraw(); };
  const search = h('input', { type: 'search', placeholder: t('Search'), value: f.text ?? '', 'aria-label': t('Search') });
  let timer = 0;
  search.addEventListener('input', () => { clearTimeout(timer); timer = window.setTimeout(() => set({ text: search.value || undefined }), 300); });
  const acctSel = h('select', { 'aria-label': t('Account') }, h('option', { value: '' }, t('All accounts')),
    ...accounts.map((a) => h('option', { value: a.id, selected: f.accountId === a.id }, acctName.get(a.id)!)));
  acctSel.addEventListener('change', () => set({ accountId: acctSel.value || undefined }));
  const perSel = h('select', { 'aria-label': t('Month') }, h('option', { value: '' }, t('All months')),
    ...years.map((y) => h('option', { value: y, selected: f.period === y }, t('All of {year}', { year: y }))),
    ...months.map((m) => h('option', { value: m, selected: f.period === m }, monthName(m))));
  perSel.addEventListener('change', () => set({ period: perSel.value || undefined }));
  const catSel = h('select', { 'aria-label': t('Category') }, h('option', { value: '' }, t('All categories')),
    ...categories.filter((c) => !c.archived || f.categoryId === c.id).map((c) => h('option', { value: c.id, selected: f.categoryId === c.id }, categoryLabel(c))),
    h('option', { value: NO_CATEGORY, selected: f.categoryId === NO_CATEGORY }, t('No category')));
  catSel.addEventListener('change', () => set({ categoryId: catSel.value || undefined }));
  const dirSel = h('select', { 'aria-label': t('Money in or out') }, h('option', { value: '' }, t('Money in and out')),
    h('option', { value: 'out', selected: f.direction === 'out' }, t('Money out')),
    h('option', { value: 'in', selected: f.direction === 'in' }, t('Money in')));
  dirSel.addEventListener('change', () => set({ direction: (dirSel.value || undefined) as TxFilter['direction'] }));

  const shown = filterTransactions(all, f, categories);
  const wrap = h('div', { class: 'st-wrap' });
  wrap.append(h('h2', {}, t('Transactions')),
    h('p', { class: 'st-muted' }, t('Every transaction saved on this device, from statements you imported or typed in. Statement files are not kept, but their transactions are.')),
    h('div', { class: 'st-card st-filters' }, search, acctSel, perSel, catSel, dirSel,
      f.batchId ? h('p', { class: 'st-muted' }, t('Showing one statement.'), ' ', h('button', { type: 'button', class: 'st-linkbtn', onclick: () => set({ batchId: undefined }) }, t('Show all'))) : null));

  // Totals per currency (never added across currencies).
  const totals = new Map<string, { out: number; in: number }>();
  for (const x of shown) {
    const c = curOf.get(x.accountId) ?? '?';
    const v = totals.get(c) ?? { out: 0, in: 0 };
    if (x.amount < 0) v.out -= x.amount; else v.in += x.amount;
    totals.set(c, v);
  }
  const sum = h('div', { class: 'st-card' }, h('p', {}, tn(shown.length, '{n} transaction', '{n} transactions')));
  for (const [c, v] of totals) sum.append(h('p', { class: 'st-muted' }, `${c}: ${t('Money out {out} · Money in {in}', { out: ctx.money(v.out, c), in: ctx.money(v.in, c) })}`));
  wrap.append(sum);

  const list = h('div', { class: 'st-card' });
  list.append(txList(ctx, repo, shown.slice(0, state.limit), all, categories, redraw, {
    empty: all.length ? t('No transactions match.') : t('No transactions yet. Import a statement to add some.'),
    fullDate: true,
    currencyOf: (id) => curOf.get(id),
    detail: f.accountId ? undefined : (x) => acctName.get(x.accountId) ?? t('No account'),
  }));
  if (shown.length > state.limit) {
    list.append(h('button', { type: 'button', onclick: () => { state.limit += PAGE; void redraw(); } }, tn(shown.length - state.limit, 'Show {n} more', 'Show {n} more')));
  }
  wrap.append(list);

  const check = h('button', { type: 'button', class: 'st-linkbtn' }, t('Something looks wrong? Make a data check to share'));
  check.addEventListener('click', async () => {
    const deleted = (await ctx.db.syncMeta()).filter((m) => m.store === 'transactions' && m.deleted).length;
    const base = (await ctx.db.settings()).baseCurrency;
    const text = dataCheck({
      accounts, transactions: all, batches, categories, baseCurrency: base, today: todayLocal(), build: __APP_BUILD__, deletedTransactions: deleted,
      budgetMonth: startMonth(all.filter((x) => (curOf.get(x.accountId) ?? base) === base), todayLocal()),
    });
    const area = h('textarea', { readonly: true, rows: 14, class: 'st-report' }, text);
    const copy = h('button', { type: 'button', class: 'btn primary' }, t('Copy'));
    copy.addEventListener('click', async () => {
      try { await navigator.clipboard.writeText(text); copy.textContent = t('Copied'); } catch { area.select(); }
    });
    sheet(t('Data check'), h('div', { class: 'form' },
      h('p', { class: 'muted' }, t('Counts only: how many transactions each account has per month, money in or out, and by category type. No names, descriptions, amounts or account numbers. Read it first, then share it if you are comfortable.')),
      area, copy));
  });
  wrap.append(check);
  root.replaceChildren(wrap);
}
