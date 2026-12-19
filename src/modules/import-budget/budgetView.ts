/**
 * "Budget" screen: monthly summary, over-budget and room-to-spend, category drill-down with
 * re-categorizing, and budget editing (fixed vs variable).
 */
import { expandSplits } from '../../lib/txExtras';
import type { AppContext, FeatureModule } from '../../lib/module';
import type { Category, Transaction } from '../../lib/types';
import { repeatedImports, reversedCardImports, spendingByCurrency, startMonth, switchedImport, type RepeatImport, type ReversedImport } from './budgetChecks';
import { undoImport } from './saveImport';
import { budgetAlertAt, summarizeMonth, suggestBudgets, type CategoryLine, type MonthSummary } from './budgetSummary';
import { UNCATEGORIZED_ID } from './categorize';
import { txList } from './txList';
import { openTransactions } from './transactionsView';
import { ensureCategories, repoFromDb, type StatementsRepo } from './repo';
import { centsToInput, parseMoney } from '../../lib/money';
import { h } from '../../lib/dom';
import { newId, todayLocal } from '../../lib/id';
import { budgetMonthOf, budgetMonthRange, budgetMonthStart } from '../../lib/period';
import { locale, t, tn } from '../../lib/i18n';
import { localizeCategories } from './categoryNames';
import { categoryColors, withIcons } from './categoryLook';
import './statements.css';
import { budgetBars, monthColumns } from '../../lib/charts';
import { averagesBefore, modeSwitch, monthDonut, vsAverageCard, yearView } from './budgetCharts';

export const budgetModule: FeatureModule = {
  id: 'budget',
  get title() { return t('Budget'); },
  icon: '📊',
  placement: 'tab',
  async render(root, ctx) {
    const repo = repoFromDb(ctx.db);
    await ensureCategories(repo);
    const settings = await ctx.db.settings();
    const base = settings.baseCurrency;
    alertAt = await budgetAlertAt(ctx.db);
    const state = { month: '', open: null as string | null, editing: false, currency: base, mode: 'month' as 'month' | 'year', period: 'last12' };
    const draw = async () => {
      const [allTx, savedCategories, accounts, batches] = await Promise.all([repo.transactions(), repo.categories(), repo.accounts(), repo.batches()]);
      const categories = localizeCategories(savedCategories);
      // Never add up different currencies. Show one currency at a time; budgets are in the base currency.
      const curOf = new Map(accounts.map((a) => [a.id, a.currency]));
      const currencies = [...new Set(allTx.map((t) => curOf.get(t.accountId) ?? base))].sort();
      if (!currencies.includes(state.currency)) state.currency = currencies.includes(base) || !currencies.length ? base : currencies[0]!;
      const transactions = allTx.filter((t) => (curOf.get(t.accountId) ?? base) === state.currency);
      // Open on this month, or on the latest month with transactions (statements end in the past).
      if (!state.month) state.month = startMonth(transactions, todayLocal());
      const cur = state.currency;
      const cx: AppContext = { ...ctx, money: (c, currency) => ctx.money(c, currency ?? cur) };
      const repeated = repeatedImports(batches, accounts);
      // The budget screens show each category with its icon; the editor keeps the plain names.
      const cats = withIcons(cur === base ? categories : categories.map((c) => ({ ...c, monthlyBudget: 0 })));
      root.replaceChildren(state.editing
        ? editBudgets(cx, repo, categories, allTx.filter((t) => (curOf.get(t.accountId) ?? base) === base), () => { state.editing = false; void draw(); })
        : view(cx, repo, state, transactions, cats, draw, { currencies, base }, {
            repeated,
            // An older import that is a repeat is dealt with by removing it, not by switching it.
            reversed: reversedCardImports(batches, accounts, allTx, categories).filter((r) => !repeated.some((x) => x.older.id === r.batch.id)),
            otherCurrencies: [...spendingByCurrency(allTx, (id) => curOf.get(id) ?? base, categories, state.month)].filter(([c]) => c !== state.currency),
            allTx,
          }));
    };
    await draw();
  },
};


/** The same statement imported twice: offer to remove the older import (its transactions only). */
function repeatedCard(ctx: AppContext, repo: StatementsRepo, r: RepeatImport, redraw: () => Promise<void>): HTMLElement {
  const fix = h('button', { type: 'button' }, t('Remove the older import'));
  fix.addEventListener('click', async () => {
    if (!window.confirm(tn(r.older.transactionCount, 'Remove the {n} transaction from the older import? The newer import stays.', 'Remove the {n} transactions from the older import? The newer import stays.'))) return;
    fix.disabled = true;
    const res = await undoImport(repo, r.older, new Date().toISOString());
    ctx.toast(tn(res.removed, 'Removed {n} transaction', 'Removed {n} transactions'));
    await redraw();
  });
  return h('div', { class: 'st-card st-notice' },
    h('p', {}, t('“{account}” has two imports of the same dates ({start} to {end}, imported {first} and {second}). Their transactions are counted twice, or cancel each other out if the first one was read wrong.', {
      account: r.account.name, start: r.newer.periodStart ?? '?', end: r.newer.periodEnd ?? '?', first: r.older.importedAt.slice(0, 10), second: r.newer.importedAt.slice(0, 10),
    })),
    fix);
}

/** A card statement saved with purchases as money in: they are missing from spending until switched. */
function reversedCard(ctx: AppContext, repo: StatementsRepo, r: ReversedImport, allTx: Transaction[], redraw: () => Promise<void>): HTMLElement {
  const fix = h('button', { type: 'button' }, t('Switch them to money out'));
  fix.addEventListener('click', async () => {
    fix.disabled = true;
    const switched = switchedImport(allTx, r.batch.id, new Date().toISOString());
    await repo.putTransactions(switched);
    ctx.toast(tn(switched.length, 'Switched {n} transaction', 'Switched {n} transactions'));
    await redraw();
  });
  return h('div', { class: 'st-card st-notice' },
    h('p', {}, tn(r.purchasesAsMoneyIn,
      'A card statement for “{account}” ({start} to {end}) has {n} purchase saved as money in, so it does not count as spending.',
      'A card statement for “{account}” ({start} to {end}) has {n} purchases saved as money in, so they do not count as spending.',
      { account: r.account.name, start: r.batch.periodStart ?? '?', end: r.batch.periodEnd ?? '?' })),
    h('p', { class: 'st-muted' }, t('Switching turns every amount on that statement around: purchases become money out and payments become money in. Categories stay as they are.')),
    fix);
}

const KIND_LABELS: Record<Category['kind'], string> = { fixed: t('Fixed'), variable: t('Variable'), income: t('Income'), transfer: t('Transfers') };

/** The user's "near limit" threshold, read from Settings each time the Budget tab opens. */
let alertAt: number | undefined;

function shiftMonth(month: string, by: number): string {
  const [y, m] = month.split('-').map(Number) as [number, number];
  const d = new Date(y, m - 1 + by, 1);
  return `${d.getFullYear()}-${String(d.getMonth() + 1).padStart(2, '0')}`;
}

function monthLabel(month: string): string {
  const [y, m] = month.split('-').map(Number) as [number, number];
  return new Date(y, m - 1, 1).toLocaleDateString(locale(), { month: 'long', year: 'numeric' });
}

/** "Dec 25 – Jan 24", for budget months that start on another day than the 1st. */
function rangeLabel(month: string): string {
  const r = budgetMonthRange(month);
  const d = (s: string) => new Date(Number(s.slice(0, 4)), Number(s.slice(5, 7)) - 1, Number(s.slice(8, 10))).toLocaleDateString(locale(), { month: 'short', day: 'numeric' });
  return t('{start} – {end}', { start: d(r.start), end: d(r.end) });
}

function view(
  ctx: AppContext, repo: StatementsRepo,
  state: { month: string; open: string | null; editing: boolean; currency: string; mode: 'month' | 'year'; period: string },
  transactions: Transaction[], categories: Category[], redraw: () => Promise<void>,
  cur: { currencies: string[]; base: string },
  checks: { repeated: RepeatImport[]; reversed: ReversedImport[]; otherCurrencies: [string, number][]; allTx: Transaction[] },
): HTMLElement {
  const s = summarizeMonth({ month: state.month, transactions, categories, today: todayLocal(), uncategorizedId: UNCATEGORIZED_ID, nearLimit: alertAt });
  const wrap = h('div', { class: 'st-wrap' });

  const prev = h('button', { type: 'button', 'aria-label': t('Previous month') }, '‹');
  const next = h('button', { type: 'button', 'aria-label': t('Next month') }, '›');
  prev.addEventListener('click', () => { state.month = shiftMonth(state.month, -1); state.open = null; void redraw(); });
  next.addEventListener('click', () => { state.month = shiftMonth(state.month, 1); state.open = null; void redraw(); });
  const edit = h('button', { type: 'button' }, t('Edit budgets'));
  edit.addEventListener('click', () => { state.editing = true; void redraw(); });
  if (cur.currencies.length > 1) {
    const curSel = h('select', { 'aria-label': t('Currency') }, ...cur.currencies.map((c) => h('option', { value: c, selected: c === state.currency }, c)));
    curSel.addEventListener('change', () => { state.currency = curSel.value; state.open = null; void redraw(); });
    wrap.append(h('div', { class: 'st-row' }, h('span', { class: 'st-muted' }, t('Accounts in')), curSel));
    if (state.currency !== cur.base) {
      wrap.append(h('p', { class: 'st-muted' }, t('Budgets are set in {base}, so {currency} spending is shown without budget limits.', { base: cur.base, currency: state.currency })));
    }
  }
  const imp = h('button', { type: 'button' }, t('Import statement'));
  imp.addEventListener('click', () => ctx.go('import'));
  const txBtn = h('button', { type: 'button' }, t('All transactions'));
  txBtn.addEventListener('click', () => openTransactions(ctx, { period: state.mode === 'year' ? undefined : state.month }));
  // Same statement imported twice: shown in both views, since it changes every total.
  for (const r of checks.repeated) wrap.append(repeatedCard(ctx, repo, r, redraw));
  if (transactions.length) wrap.append(modeSwitch(state.mode, (m) => { state.mode = m; state.open = null; void redraw(); }));
  if (state.mode === 'year' && transactions.length) {
    wrap.append(h('div', { class: 'st-row' }, edit, imp, txBtn));
    wrap.append(...yearView(ctx, state, state.month, transactions, categories, () => void redraw(),
      (m) => { state.month = m; state.mode = 'month'; void redraw(); }));
    return wrap;
  }
  wrap.append(h('div', { class: 'st-row' }, prev, h('h2', {}, monthLabel(state.month)), next));
  if (budgetMonthStart() > 1) wrap.append(h('p', { class: 'st-muted center' }, rangeLabel(state.month)));
  wrap.append(h('div', { class: 'st-row' }, edit, imp, txBtn));
  for (const r of checks.reversed) wrap.append(reversedCard(ctx, repo, r, checks.allTx, redraw));
  if (checks.otherCurrencies.length) {
    const note = h('p', { class: 'st-warn' }, t('Also spent this month, not included here: {list}. Pick the currency above to see it.', {
      list: checks.otherCurrencies.map(([c, v]) => ctx.money(v, c)).join(', '),
    }));
    wrap.append(note);
  }

  if (!transactions.length) {
    const go = h('button', { type: 'button' }, t('Import a statement'));
    go.addEventListener('click', () => ctx.go('import'));
    wrap.append(h('div', { class: 'st-card' }, h('p', {}, t('No transactions yet. Import a statement PDF to see where your money goes.')), go));
    return wrap;
  }

  wrap.append(overview(ctx, s));
  const cmp = averagesBefore(state.month, transactions, categories);
  const colors = categoryColors(categories);
  wrap.append(...spendingCharts(ctx, s, cmp, state.month, colors));

  if (s.over.length) {
    const c = h('div', { class: 'st-card' }, h('h3', { class: 'st-bad' }, t('Over budget')));
    for (const l of s.over) c.append(h('div', { class: 'st-row' }, h('span', {}, l.name), h('span', { class: 'st-bad st-amt' }, t('{amount} over', { amount: ctx.money(-l.remaining) }))));
    wrap.append(c);
  }
  if (s.roomToSpend.length) {
    const c = h('div', { class: 'st-card' }, h('h3', { class: 'st-ok' }, t('Room to spend')));
    for (const l of s.roomToSpend) {
      const pace = l.projected !== undefined && l.projected > l.budget ? ` · ${t('on pace to go over by {amount}', { amount: ctx.money(l.projected - l.budget) })}` : '';
      c.append(h('div', { class: 'st-row' }, h('span', {}, l.name, h('span', { class: 'st-muted' }, pace)), h('span', { class: 'st-amt' }, t('{amount} left', { amount: ctx.money(l.remaining) }))));
    }
    wrap.append(c);
  }
  if (s.uncategorizedCount) {
    wrap.append(h('p', { class: 'st-warn' }, tn(s.uncategorizedCount, '{n} transaction this month is in “{other}”. Open it below to sort it.', '{n} transactions this month are in “{other}”. Open it below to sort them.', { other: categories.find((c) => c.id === UNCATEGORIZED_ID)?.name ?? t('Other') })));
  }

  wrap.append(trendChart(ctx, state.month, transactions, categories));

  const all = h('div', { class: 'st-card' }, h('h3', {}, t('All categories')));
  // Split transactions show up under each of their categories, with that part's amount.
  const monthTx = expandSplits(transactions).filter((t) => budgetMonthOf(t.date) === state.month);
  for (const l of s.lines) {
    if (l.spent === 0 && l.budget === 0 && l.transactionCount === 0) continue;
    all.append(categoryRow(ctx, l, colors.get(l.categoryId), () => { state.open = state.open === l.categoryId ? null : l.categoryId; void redraw(); }));
    if (state.open === l.categoryId) {
      all.append(txList(ctx, repo, monthTx.filter((t) => (t.categoryId ?? '__none__') === l.categoryId), transactions, categories, redraw));
    }
  }
  // Income and transfers are not budget lines, but users still need to fix mislabeled ones there.
  for (const kind of ['income', 'transfer'] as const) {
    const ids = new Set(categories.filter((c) => c.kind === kind).map((c) => c.id));
    const txs = monthTx.filter((t) => t.categoryId && ids.has(t.categoryId));
    if (!txs.length) continue;
    const key = `__${kind}`;
    const total = txs.reduce((a, t) => a + t.amount, 0);
    const btn = h('button', { type: 'button', class: 'st-cat', 'aria-expanded': String(state.open === key) },
      h('div', { class: 'st-row' }, h('span', {}, kind === 'income' ? t('Income') : t('Transfers'), h('span', { class: 'st-muted' }, kind === 'transfer' ? ` · ${t('not spending')}` : '')),
        h('span', { class: `st-amt ${total > 0 ? 'st-in' : ''}` }, ctx.money(total))));
    btn.addEventListener('click', () => { state.open = state.open === key ? null : key; void redraw(); });
    all.append(btn);
    if (state.open === key) all.append(txList(ctx, repo, txs, transactions, categories, redraw));
  }
  wrap.append(all);
  return wrap;
}

function overview(ctx: AppContext, s: MonthSummary): HTMLElement {
  const line = (label: string, value: string, cls = '') => h('div', { class: 'st-row' }, h('span', {}, label), h('span', { class: `st-amt ${cls}` }, value));
  return h('div', { class: 'st-card' },
    line(t('Money in'), ctx.money(s.income), 'st-in'),
    line(t('Spent'), ctx.money(s.spending)),
    line(s.net >= 0 ? t('Left over') : t('Overspent'), ctx.money(Math.abs(s.net)), s.net >= 0 ? 'st-ok' : 'st-bad'),
    h('hr', {}),
    line(t('Fixed costs'), t('{spent} · budget {budget}', { spent: ctx.money(s.fixedSpent), budget: ctx.money(s.fixedBudget) })),
    line(t('Variable'), t('{spent} · budget {budget}', { spent: ctx.money(s.variableSpent), budget: ctx.money(s.variableBudget) })),
  );
}

/** Spending by category (donut), this month vs. the usual month, and budget vs. actual for every budgeted category. */
function spendingCharts(ctx: AppContext, s: MonthSummary, cmp: ReturnType<typeof averagesBefore>, month: string, colors: Map<string, string>): HTMLElement[] {
  const out: HTMLElement[] = [];
  const donut = monthDonut(ctx, s, new Map(cmp.rows.map((r) => [r.categoryId, r.average])), colors);
  if (donut) out.push(donut);
  const vs = vsAverageCard(ctx, month, cmp);
  if (vs) out.push(vs);
  const budgeted = s.lines.filter((l) => l.budget > 0);
  if (budgeted.length) {
    out.push(h('div', { class: 'st-card' }, h('h3', {}, t('Budget vs. spent')),
      budgetBars(budgeted.map((l) => ({ label: l.name, budget: l.budget, spent: l.spent })), (v) => ctx.money(v),
        { spent: t('Spent'), budget: t('Budget'), over: t('Over budget') })));
  }
  return out;
}

/** Fixed and variable spending for the 6 months up to the one on screen, with income for comparison. */
function trendChart(ctx: AppContext, month: string, transactions: Transaction[], categories: Category[]): HTMLElement {
  const months = [5, 4, 3, 2, 1, 0].map((i) => shiftMonth(month, -i));
  const cols = months.map((m) => {
    const sm = summarizeMonth({ month: m, transactions, categories, uncategorizedId: UNCATEGORIZED_ID });
    const [y, mo] = m.split('-').map(Number) as [number, number];
    return { label: new Date(y, mo - 1, 1).toLocaleDateString(locale(), { month: 'short' }), fixed: sm.fixedSpent, variable: sm.variableSpent, income: sm.income };
  });
  return h('div', { class: 'st-card' }, h('h3', {}, t('Last 6 months')),
    monthColumns(cols, (v) => ctx.money(v), { fixed: t('Fixed costs'), variable: t('Variable'), income: t('Money in'), spent: t('Spent') }));
}

function categoryRow(ctx: AppContext, l: CategoryLine, color: string | undefined, onClick: () => void): HTMLElement {
  const fill = h('i', {});
  // The category's own color, unless the bar is showing over or near the limit.
  if (color && (l.status === 'ok' || l.status === 'no-budget')) fill.style.background = color;
  const pct = l.budget > 0 ? Math.min(100, (l.spent / l.budget) * 100) : 0;
  fill.style.width = `${pct}%`; // CSSOM, allowed under strict CSP
  const right = l.budget > 0
    ? `${ctx.money(l.spent)} / ${ctx.money(l.budget)}`
    : `${ctx.money(l.spent)} · ${t('no budget')}`;
  const btn = h('button', { type: 'button', class: 'st-cat', 'aria-label': t('{category}, {amounts}. Show transactions', { category: l.name, amounts: right }) },
    h('div', { class: 'st-row' }, h('span', {}, l.name, h('span', { class: 'st-muted' }, l.kind === 'fixed' ? ` · ${t('fixed')}` : '')),
      h('span', { class: `st-amt ${l.status === 'over' ? 'st-bad' : ''}` }, right)),
    h('div', { class: `st-bar ${l.status}` }, fill));
  btn.addEventListener('click', onClick);
  return btn;
}

function editBudgets(ctx: AppContext, repo: StatementsRepo, categories: Category[], transactions: Transaction[], done: () => void): HTMLElement {
  const wrap = h('div', { class: 'st-wrap' }, h('h2', {}, t('Monthly budgets')),
    h('p', { class: 'st-muted' }, t('Fixed costs are about the same every month (rent, phone, insurance). Variable costs change (groceries, eating out). Leave a budget empty if you only want to track it.')));
  const draft = categories.filter((c) => !c.archived).map((c) => ({ ...c }));
  const list = h('div', { class: 'st-card' });

  const drawRows = () => {
    list.replaceChildren();
    for (const c of draft) {
      const name = h('input', { value: c.name, 'aria-label': t('Category name') });
      name.addEventListener('input', () => { c.name = name.value; });
      const kind = h('select', { 'aria-label': t('Type') },
        ...(['fixed', 'variable', 'income', 'transfer'] as const).map((k) => h('option', { value: k, selected: c.kind === k }, KIND_LABELS[k])));
      kind.addEventListener('change', () => { c.kind = kind.value as Category['kind']; });
      const amt = h('input', { inputmode: 'decimal', placeholder: t('No budget'), value: c.monthlyBudget ? centsToInput(c.monthlyBudget) : '', 'aria-label': t('Monthly budget') });
      amt.addEventListener('input', () => {
        const v = parseMoney(amt.value);
        amt.setCustomValidity(amt.value.trim() === '' || (v !== null && v >= 0) ? '' : t('Enter an amount like 250 or 250.00'));
        c.monthlyBudget = v !== null && v >= 0 ? v : 0;
      });
      const del = h('button', { type: 'button', 'aria-label': t('Hide {category}', { category: c.name }) }, '✕');
      del.addEventListener('click', () => { c.archived = true; draft.splice(draft.indexOf(c), 1); hidden.push(c); drawRows(); });
      list.append(h('div', { class: 'st-row st-cat-edit' }, name, kind, amt, del));
    }
  };
  const hidden: Category[] = [];
  drawRows();

  const add = h('button', { type: 'button' }, t('+ Add category'));
  add.addEventListener('click', () => { draft.push({ id: newId(), name: t('New category'), kind: 'variable', monthlyBudget: 0 }); drawRows(); });
  const suggest = h('button', { type: 'button' }, t('Suggest from last 3 months'));
  suggest.addEventListener('click', () => {
    const now = budgetMonthOf(todayLocal());
    const months = [1, 2, 3].map((i) => shiftMonth(now, -i));
    const have = new Set(transactions.map((t) => budgetMonthOf(t.date)));
    const used = months.filter((m) => have.has(m));
    if (!used.length) { ctx.toast(t('Import a few months of statements first')); return; }
    const sug = suggestBudgets(transactions, draft, used);
    let n = 0;
    for (const c of draft) if (!c.monthlyBudget && sug.get(c.id)) { c.monthlyBudget = sug.get(c.id)!; n++; }
    drawRows();
    ctx.toast(n ? tn(used.length, 'Filled {count} empty budgets from your average over {n} month', 'Filled {count} empty budgets from your average over {n} months', { count: n }) : t('Nothing to fill in'));
  });
  const save = h('button', { type: 'button' }, t('Save'));
  save.addEventListener('click', async () => {
    await repo.putCategories([...draft, ...hidden].map((c) => ({ ...c, name: c.name.trim() || t('Untitled') })));
    ctx.toast(t('Budgets saved'));
    done();
  });
  const cancel = h('button', { type: 'button' }, t('Cancel'));
  cancel.addEventListener('click', done);
  const look = h('button', { type: 'button' }, t('Icons, colors & hidden categories'));
  look.addEventListener('click', () => ctx.go('categories'));
  wrap.append(list, h('div', { class: 'st-row' }, add, suggest), h('div', { class: 'st-row st-wrap-row' }, look), h('div', { class: 'st-row' }, cancel, save));
  return wrap;
}
