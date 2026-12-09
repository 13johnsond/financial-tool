/**
 * "Budget" screen: monthly summary, over-budget and room-to-spend, category drill-down with
 * re-categorizing, and budget editing (fixed vs variable).
 */
import type { AppContext, FeatureModule } from '../../lib/module';
import type { Category, Transaction } from '../../lib/types';
import { summarizeMonth, suggestBudgets, type CategoryLine, type MonthSummary } from './budgetSummary';
import { normalizeMerchant, recategorize, suggestRuleText, UNCATEGORIZED_ID } from './categorize';
import { categorySelect } from './importView';
import { ensureCategories, repoFromDb, type StatementsRepo } from './repo';
import { centsToInput, parseMoney } from '../../lib/money';
import { h } from '../../lib/dom';
import { newId, todayLocal } from '../../lib/id';
import './statements.css';

export const budgetModule: FeatureModule = {
  id: 'budget',
  title: 'Budget',
  icon: '📊',
  placement: 'tab',
  async render(root, ctx) {
    const repo = repoFromDb(ctx.db);
    await ensureCategories(repo);
    const settings = await ctx.db.settings();
    const base = settings.baseCurrency;
    const state = { month: todayLocal().slice(0, 7), open: null as string | null, editing: false, currency: base };
    const draw = async () => {
      const [allTx, categories, accounts] = await Promise.all([repo.transactions(), repo.categories(), repo.accounts()]);
      // Never add up different currencies. Show one currency at a time; budgets are in the base currency.
      const curOf = new Map(accounts.map((a) => [a.id, a.currency]));
      const currencies = [...new Set(allTx.map((t) => curOf.get(t.accountId) ?? base))].sort();
      if (!currencies.includes(state.currency)) state.currency = currencies.includes(base) || !currencies.length ? base : currencies[0]!;
      const transactions = allTx.filter((t) => (curOf.get(t.accountId) ?? base) === state.currency);
      const cur = state.currency;
      const cx: AppContext = { ...ctx, money: (c, currency) => ctx.money(c, currency ?? cur) };
      const cats = cur === base ? categories : categories.map((c) => ({ ...c, monthlyBudget: 0 }));
      root.replaceChildren(state.editing
        ? editBudgets(cx, repo, categories, allTx.filter((t) => (curOf.get(t.accountId) ?? base) === base), () => { state.editing = false; void draw(); })
        : view(cx, repo, state, transactions, cats, draw, { currencies, base }));
    };
    await draw();
  },
};


function shiftMonth(month: string, by: number): string {
  const [y, m] = month.split('-').map(Number) as [number, number];
  const d = new Date(y, m - 1 + by, 1);
  return `${d.getFullYear()}-${String(d.getMonth() + 1).padStart(2, '0')}`;
}

function monthLabel(month: string): string {
  const [y, m] = month.split('-').map(Number) as [number, number];
  return new Date(y, m - 1, 1).toLocaleDateString(undefined, { month: 'long', year: 'numeric' });
}

function view(
  ctx: AppContext, repo: StatementsRepo,
  state: { month: string; open: string | null; editing: boolean; currency: string },
  transactions: Transaction[], categories: Category[], redraw: () => Promise<void>,
  cur: { currencies: string[]; base: string },
): HTMLElement {
  const s = summarizeMonth({ month: state.month, transactions, categories, today: todayLocal(), uncategorizedId: UNCATEGORIZED_ID });
  const wrap = h('div', { class: 'st-wrap' });

  const prev = h('button', { type: 'button', 'aria-label': 'Previous month' }, '‹');
  const next = h('button', { type: 'button', 'aria-label': 'Next month' }, '›');
  prev.addEventListener('click', () => { state.month = shiftMonth(state.month, -1); state.open = null; void redraw(); });
  next.addEventListener('click', () => { state.month = shiftMonth(state.month, 1); state.open = null; void redraw(); });
  const edit = h('button', { type: 'button' }, 'Edit budgets');
  edit.addEventListener('click', () => { state.editing = true; void redraw(); });
  if (cur.currencies.length > 1) {
    const curSel = h('select', { 'aria-label': 'Currency' }, ...cur.currencies.map((c) => h('option', { value: c, selected: c === state.currency }, c)));
    curSel.addEventListener('change', () => { state.currency = curSel.value; state.open = null; void redraw(); });
    wrap.append(h('div', { class: 'st-row' }, h('span', { class: 'st-muted' }, 'Accounts in'), curSel));
    if (state.currency !== cur.base) {
      wrap.append(h('p', { class: 'st-muted' }, `Budgets are set in ${cur.base}, so ${state.currency} spending is shown without budget limits.`));
    }
  }
  const imp = h('button', { type: 'button' }, 'Import statement');
  imp.addEventListener('click', () => ctx.go('import'));
  wrap.append(h('div', { class: 'st-row' }, prev, h('h2', {}, monthLabel(state.month)), next), h('div', { class: 'st-row' }, edit, imp));

  if (!transactions.length) {
    const go = h('button', { type: 'button' }, 'Import a statement');
    go.addEventListener('click', () => ctx.go('import'));
    wrap.append(h('div', { class: 'st-card' }, h('p', {}, 'No transactions yet. Import a statement PDF to see where your money goes.'), go));
    return wrap;
  }

  wrap.append(overview(ctx, s));

  if (s.over.length) {
    const c = h('div', { class: 'st-card' }, h('h3', { class: 'st-bad' }, 'Over budget'));
    for (const l of s.over) c.append(h('div', { class: 'st-row' }, h('span', {}, l.name), h('span', { class: 'st-bad st-amt' }, `${ctx.money(-l.remaining)} over`)));
    wrap.append(c);
  }
  if (s.roomToSpend.length) {
    const c = h('div', { class: 'st-card' }, h('h3', { class: 'st-ok' }, 'Room to spend'));
    for (const l of s.roomToSpend) {
      const pace = l.projected !== undefined && l.projected > l.budget ? ` · on pace to go over by ${ctx.money(l.projected - l.budget)}` : '';
      c.append(h('div', { class: 'st-row' }, h('span', {}, l.name, h('span', { class: 'st-muted' }, pace)), h('span', { class: 'st-amt' }, `${ctx.money(l.remaining)} left`)));
    }
    wrap.append(c);
  }
  if (s.uncategorizedCount) {
    wrap.append(h('p', { class: 'st-warn' }, `${s.uncategorizedCount} transaction(s) this month are in "Other". Open it below to sort them.`));
  }

  const all = h('div', { class: 'st-card' }, h('h3', {}, 'All categories'));
  const monthTx = transactions.filter((t) => t.date.startsWith(state.month));
  for (const l of s.lines) {
    if (l.spent === 0 && l.budget === 0 && l.transactionCount === 0) continue;
    all.append(categoryRow(ctx, l, () => { state.open = state.open === l.categoryId ? null : l.categoryId; void redraw(); }));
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
      h('div', { class: 'st-row' }, h('span', {}, kind === 'income' ? 'Income' : 'Transfers', h('span', { class: 'st-muted' }, kind === 'transfer' ? ' · not spending' : '')),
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
    line('Money in', ctx.money(s.income), 'st-in'),
    line('Spent', ctx.money(s.spending)),
    line(s.net >= 0 ? 'Left over' : 'Overspent', ctx.money(Math.abs(s.net)), s.net >= 0 ? 'st-ok' : 'st-bad'),
    h('hr', {}),
    line('Fixed costs', `${ctx.money(s.fixedSpent)} · budget ${ctx.money(s.fixedBudget)}`),
    line('Variable', `${ctx.money(s.variableSpent)} · budget ${ctx.money(s.variableBudget)}`),
  );
}

function categoryRow(ctx: AppContext, l: CategoryLine, onClick: () => void): HTMLElement {
  const fill = h('i', {});
  const pct = l.budget > 0 ? Math.min(100, (l.spent / l.budget) * 100) : 0;
  fill.style.width = `${pct}%`; // CSSOM, allowed under strict CSP
  const right = l.budget > 0
    ? `${ctx.money(l.spent)} / ${ctx.money(l.budget)}`
    : `${ctx.money(l.spent)} · no budget`;
  const btn = h('button', { type: 'button', class: 'st-cat', 'aria-label': `${l.name}, ${right}. Show transactions` },
    h('div', { class: 'st-row' }, h('span', {}, l.name, h('span', { class: 'st-muted' }, l.kind === 'fixed' ? ' · fixed' : '')),
      h('span', { class: `st-amt ${l.status === 'over' ? 'st-bad' : ''}` }, right)),
    h('div', { class: `st-bar ${l.status}` }, fill));
  btn.addEventListener('click', onClick);
  return btn;
}

/** Transactions with a category picker. Changing one offers to move similar ones and remember. */
function txList(ctx: AppContext, repo: StatementsRepo, shown: Transaction[], all: Transaction[], categories: Category[], redraw: () => Promise<void>): HTMLElement {
  const box = h('div', {});
  const active = categories.filter((c) => !c.archived);
  for (const t of [...shown].sort((a, b) => b.date.localeCompare(a.date))) {
    const sel = categorySelect(active, t.categoryId);
    const row = h('div', { class: 'st-tx' },
      h('span', { class: 'st-muted' }, t.date.slice(5)),
      h('div', { class: 'desc' }, t.description),
      h('span', { class: `st-amt ${t.amount > 0 ? 'st-in' : ''}` }, ctx.money(t.amount)),
      h('span', {}), sel, h('span', {}));
    const ask = h('div', {});
    sel.addEventListener('change', async () => {
      const newCat = sel.value;
      const matchText = suggestRuleText(t.description);
      const similar = all.filter((o) => o.id !== t.id && matchText && normalizeMerchant(o.description).includes(matchText));
      const [rules, manual] = await Promise.all([repo.rules(), repo.manualIds()]);
      const apply = async (toSimilar: boolean) => {
        const res = recategorize(all, t.id, newCat, { applyToSimilar: toSimilar, remember: toSimilar, matchText, existingRules: rules, manuallySet: manual, newId });
        await repo.putTransactions(res.changed);
        if (res.rule) await repo.putRule(res.rule);
        manual.add(t.id);
        await repo.setManualIds(manual);
        ctx.toast(toSimilar ? `Moved ${res.changed.length} and will remember "${matchText}"` : 'Category changed');
        await redraw();
      };
      if (!matchText) return apply(false);
      const one = h('button', { type: 'button' }, 'Just this one');
      const many = h('button', { type: 'button' }, similar.length ? `All ${similar.length + 1} + future` : 'This + future ones');
      one.addEventListener('click', () => void apply(false));
      many.addEventListener('click', () => void apply(true));
      ask.replaceChildren(h('div', { class: 'st-card' },
        h('p', {}, `Also move other "${matchText}" transactions and remember this for future imports?`),
        h('div', { class: 'st-row' }, one, many)));
    });
    box.append(row, ask);
  }
  if (!shown.length) box.append(h('p', { class: 'st-muted' }, 'No transactions this month.'));
  return box;
}

function editBudgets(ctx: AppContext, repo: StatementsRepo, categories: Category[], transactions: Transaction[], done: () => void): HTMLElement {
  const wrap = h('div', { class: 'st-wrap' }, h('h2', {}, 'Monthly budgets'),
    h('p', { class: 'st-muted' }, 'Fixed costs are about the same every month (rent, phone, insurance). Variable costs change (groceries, eating out). Leave a budget empty if you only want to track it.'));
  const draft = categories.filter((c) => !c.archived).map((c) => ({ ...c }));
  const list = h('div', { class: 'st-card' });

  const drawRows = () => {
    list.replaceChildren();
    for (const c of draft) {
      const name = h('input', { value: c.name, 'aria-label': 'Category name' });
      name.addEventListener('input', () => { c.name = name.value; });
      const kind = h('select', { 'aria-label': 'Type' },
        ...(['fixed', 'variable', 'income', 'transfer'] as const).map((k) => h('option', { value: k, selected: c.kind === k }, k[0]!.toUpperCase() + k.slice(1))));
      kind.addEventListener('change', () => { c.kind = kind.value as Category['kind']; });
      const amt = h('input', { inputmode: 'decimal', placeholder: 'No budget', value: c.monthlyBudget ? centsToInput(c.monthlyBudget) : '', 'aria-label': 'Monthly budget' });
      amt.addEventListener('input', () => {
        const v = parseMoney(amt.value);
        amt.setCustomValidity(amt.value.trim() === '' || (v !== null && v >= 0) ? '' : 'Enter an amount like 250 or 250.00');
        c.monthlyBudget = v !== null && v >= 0 ? v : 0;
      });
      const del = h('button', { type: 'button', 'aria-label': `Hide ${c.name}` }, '✕');
      del.addEventListener('click', () => { c.archived = true; draft.splice(draft.indexOf(c), 1); hidden.push(c); drawRows(); });
      list.append(h('div', { class: 'st-row' }, name, kind, amt, del));
    }
  };
  const hidden: Category[] = [];
  drawRows();

  const add = h('button', { type: 'button' }, '+ Add category');
  add.addEventListener('click', () => { draft.push({ id: newId(), name: 'New category', kind: 'variable', monthlyBudget: 0 }); drawRows(); });
  const suggest = h('button', { type: 'button' }, 'Suggest from last 3 months');
  suggest.addEventListener('click', () => {
    const now = todayLocal().slice(0, 7);
    const months = [1, 2, 3].map((i) => shiftMonth(now, -i));
    const have = new Set(transactions.map((t) => t.date.slice(0, 7)));
    const used = months.filter((m) => have.has(m));
    if (!used.length) { ctx.toast('Import a few months of statements first'); return; }
    const sug = suggestBudgets(transactions, draft, used);
    let n = 0;
    for (const c of draft) if (!c.monthlyBudget && sug.get(c.id)) { c.monthlyBudget = sug.get(c.id)!; n++; }
    drawRows();
    ctx.toast(n ? `Filled ${n} empty budgets from your average over ${used.length} month(s)` : 'Nothing to fill in');
  });
  const save = h('button', { type: 'button' }, 'Save');
  save.addEventListener('click', async () => {
    await repo.putCategories([...draft, ...hidden].map((c) => ({ ...c, name: c.name.trim() || 'Untitled' })));
    ctx.toast('Budgets saved');
    done();
  });
  const cancel = h('button', { type: 'button' }, 'Cancel');
  cancel.addEventListener('click', done);
  wrap.append(list, h('div', { class: 'st-row' }, add, suggest), h('div', { class: 'st-row' }, cancel, save));
  return wrap;
}
