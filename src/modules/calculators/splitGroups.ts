/** Groups and trips: shared expenses over time, running balances, and who pays whom to settle up. */
import type { AppContext } from '../../lib/module';
import { h, field, moneyInput, select, sheet } from '../../lib/dom';
import { CURRENCIES } from '../../lib/currencies';
import { normalizeDecimal } from '../../lib/money';
import { newId, nowISO, todayLocal } from '../../lib/id';
import { locale, t, tn } from '../../lib/i18n';
import { expenseShares, settleUp, spentPerMember } from './engine';
import { moneyValue, readMoney, segmented, stat } from './ui';
import { deleteGroup, groupBalances, memberInUse, memberName, saveGroup, type SplitExpense, type SplitGroup, type SplitPayment } from './splitStore';
import { shareText } from './splitShare';

const isDate = (s: string) => /^\d{4}-\d{2}-\d{2}$/.test(s);
const dateLabel = (d: string) => new Date(`${d}T00:00:00`).toLocaleDateString(locale(), { day: 'numeric', month: 'short' });

/** List of groups with how much is still unsettled in each. */
export function groupsList(ctx: AppContext, groups: SplitGroup[], baseCurrency: string, open: (id: string) => void, changed: () => void): HTMLElement {
  const rows = groups.map((g) => {
    const open$ = Object.values(groupBalances(g)).filter((c) => c > 0).reduce((a, b) => a + b, 0);
    const detail = open$ > 0 ? t('{amount} to settle', { amount: ctx.money(open$, g.currency) }) : g.expenses.length ? t('Settled up ✓') : t('No expenses yet');
    return h('li', {}, h('button', { type: 'button', class: 'row', onclick: () => open(g.id) },
      h('span', { class: 'row-main' }, h('strong', {}, g.name), h('small', { class: 'muted' }, `${tn(g.members.length, '{n} person', '{n} people')} · ${detail}`)),
      h('span', { class: 'chev' }, '›')));
  });
  return h('section', { class: 'card' },
    h('h2', {}, t('Groups & trips')),
    groups.length ? h('ul', { class: 'list' }, rows)
      : h('p', { class: 'muted' }, t('Keep a running tab for a trip, a shared flat or a regular dinner. Add what each person paid and the app works out who owes whom.')),
    h('div', { class: 'actions' }, h('button', { type: 'button', class: 'btn primary', onclick: () => groupForm(ctx, undefined, baseCurrency, (id) => (id ? open(id) : changed())) }, t('+ New group'))));
}

/** Create or edit a group: name, currency and people. */
export function groupForm(ctx: AppContext, existing: SplitGroup | undefined, baseCurrency: string, done: (id: string | null) => void): void {
  const g = existing;
  const name = h('input', { name: 'groupName', value: g?.name ?? '', placeholder: t('e.g. Lisbon trip, Flat 4B'), autocomplete: 'off' });
  const cur = select('groupCurrency', CURRENCIES.map((c) => [c, c]), g?.currency ?? baseCurrency);
  if (g && g.expenses.length + g.payments.length > 0) cur.disabled = true;
  const rows: { id: string; input: HTMLInputElement }[] = [];
  const box = h('div', { class: 'form' });
  const addRow = (id = newId(), value = '') => {
    const input = h('input', { name: `member-${id}`, value, placeholder: t('Name'), autocomplete: 'off', 'aria-label': t('Name') });
    const row = { id, input };
    const inUse = g ? memberInUse(g, id) : false;
    const el = h('div', { class: 'split-person' }, input, inUse ? null : h('button', { type: 'button', class: 'icon-btn', 'aria-label': t('Remove'), onclick: () => { rows.splice(rows.indexOf(row), 1); el.remove(); } }, '✕'));
    rows.push(row); box.append(el);
  };
  if (g) g.members.forEach((m) => addRow(m.id, m.name)); else { addRow(); addRow(); }
  const err = h('p', { class: 'error', role: 'alert' });
  const form = h('form', { class: 'form', novalidate: true },
    field(t('Group name'), name),
    field(t('Currency'), cur, cur.disabled ? t('Can’t be changed once the group has expenses.') : undefined),
    h('h3', { class: 'calc-section-title' }, t('People')), box,
    h('div', { class: 'actions' }, h('button', { type: 'button', class: 'btn', onclick: () => { addRow(); rows[rows.length - 1]!.input.focus(); } }, t('+ Add person'))),
    g && g.members.some((m) => memberInUse(g, m.id)) ? h('p', { class: 'small muted' }, t('People with expenses or payments can be renamed but not removed.')) : null,
    err,
    h('div', { class: 'actions' },
      g ? h('button', { type: 'button', class: 'btn danger-outline', onclick: async () => {
        if (!confirm(t('Delete "{name}" and all its expenses?', { name: g.name }))) return;
        await deleteGroup(ctx.db, g.id); s.close(); ctx.toast(t('Group deleted')); done(null);
      } }, t('Delete')) : null,
      h('button', { type: 'submit', class: 'btn primary' }, g ? t('Save') : t('Create group'))));
  form.addEventListener('submit', async (e) => {
    e.preventDefault();
    const members = rows.map((r) => ({ id: r.id, name: r.input.value.trim() })).filter((m) => m.name || (g && memberInUse(g, m.id)));
    const problems: string[] = [];
    if (!name.value.trim()) problems.push(t('Enter a name.'));
    if (members.length < 2) problems.push(t('Add at least two people.'));
    if (members.some((m) => !m.name)) problems.push(t('Every person needs a name.'));
    const lower = members.map((m) => m.name.toLocaleLowerCase());
    if (new Set(lower).size !== lower.length) problems.push(t('Two people have the same name. Add an initial to tell them apart.'));
    if (problems.length) { err.textContent = problems.join(' '); return; }
    const next: SplitGroup = g ? { ...g, name: name.value.trim(), currency: cur.value, members }
      : { id: newId(), name: name.value.trim(), currency: cur.value, members, expenses: [], payments: [], createdAt: nowISO() };
    await saveGroup(ctx.db, next);
    s.close(); ctx.toast(g ? t('Saved') : t('Group created')); done(next.id);
  });
  const s = sheet(g ? t('Edit group') : t('New group'), form);
}

/** Add or edit an expense in a group. */
function expenseForm(ctx: AppContext, g: SplitGroup, existing: SplitExpense | undefined, done: () => void): void {
  const ex = existing;
  const desc = h('input', { name: 'expDesc', value: ex?.description ?? '', placeholder: t('e.g. Groceries, Hotel, Taxi'), autocomplete: 'off' });
  const amount = moneyInput('expAmount', moneyValue(ex?.amount));
  const date = h('input', { type: 'date', name: 'expDate', value: ex?.date ?? todayLocal() });
  const payer = select('expPayer', g.members.map((m) => [m.id, m.name]), ex?.paidBy ?? g.members[0]?.id);
  const startHow = ex ? (ex.how === 'bill' ? 'amounts' : ex.how) : 'even';
  const how = segmented('expHow', [['even', t('Even')], ['shares', t('Shares')], ['amounts', t('Exact')]], startHow);
  const on = new Set(ex ? Object.keys(ex.shares) : g.members.map((m) => m.id));
  const rows = g.members.map((m) => {
    const check = h('input', { type: 'checkbox', name: `on-${m.id}`, checked: on.has(m.id) });
    const value = h('input', { name: `val-${m.id}`, inputmode: 'decimal', autocomplete: 'off', class: 'split-value', 'aria-label': m.name,
      value: ex?.how === 'shares' ? String(ex.weights?.[m.id] ?? '') : ex && (ex.how === 'amounts' || ex.how === 'bill') && ex.shares[m.id] ? moneyValue(ex.shares[m.id]) : '' });
    const share = h('small', { class: 'muted split-share' });
    const el = h('label', { class: 'split-member' }, check, h('span', { class: 'split-member-name' }, m.name), value, share);
    return { m, check, value, share, el };
  });
  const status = h('p', { class: 'small muted' });
  const err = h('p', { class: 'error', role: 'alert' });

  /** Works out the shares from the form, or returns a problem to show. */
  const read = (): { shares?: Record<string, number>; weights?: Record<string, number>; problem?: string } => {
    const amt = readMoney(amount, null);
    if (amt === null || amt === 0) return { problem: t('Enter the amount.') };
    const chosen = rows.filter((r) => r.check.checked);
    if (!chosen.length) return { problem: t('Pick who shares this expense.') };
    const ids = chosen.map((r) => r.m.id);
    try {
      if (how.value === 'even') return { shares: expenseShares(amt, ids, { kind: 'even' }) };
      if (how.value === 'shares') {
        const w = chosen.map((r) => (r.value.value.trim() ? Number(normalizeDecimal(r.value.value)) : 1));
        if (w.some((x) => !(x >= 0)) || w.every((x) => x === 0)) return { problem: t('Shares must be numbers, like 1 or 2.') };
        return { shares: expenseShares(amt, ids, { kind: 'shares', shares: w }), weights: Object.fromEntries(ids.map((id, i) => [id, w[i]!])) };
      }
      const a = chosen.map((r) => readMoney(r.value) ?? NaN);
      if (a.some((x) => Number.isNaN(x))) return { problem: t('Check the amounts.') };
      const left = amt - a.reduce((x, y) => x + y, 0);
      if (left !== 0) return { problem: left > 0 ? t('{amount} still to assign.', { amount: ctx.money(left, g.currency) }) : t('{amount} too much assigned.', { amount: ctx.money(-left, g.currency) }) };
      return { shares: expenseShares(amt, ids, { kind: 'amounts', amounts: a }) };
    } catch (e) { return { problem: (e as Error).message }; }
  };
  const refresh = () => {
    for (const r of rows) {
      r.value.hidden = how.value === 'even' || !r.check.checked;
      r.value.placeholder = how.value === 'shares' ? '1' : '0.00';
    }
    const res = read();
    for (const r of rows) r.share.textContent = res.shares?.[r.m.id] !== undefined ? ctx.money(res.shares[r.m.id]!, g.currency) : '';
    status.textContent = res.problem ?? '';
  };

  const form = h('form', { class: 'form', novalidate: true },
    field(t('What was it?'), desc),
    h('div', { class: 'row2', style: 'grid-template-columns:1fr 1fr' }, field(t('Amount'), amount, t('Negative for a refund')), field(t('Date'), date)),
    field(t('Paid by'), payer),
    field(t('Split'), how),
    h('div', { class: 'split-members' }, rows.map((r) => r.el)),
    status, err,
    h('div', { class: 'actions' },
      ex ? h('button', { type: 'button', class: 'btn danger-outline', onclick: async () => {
        if (!confirm(t('Delete "{name}"?', { name: ex.description }))) return;
        g.expenses = g.expenses.filter((x) => x.id !== ex.id);
        await saveGroup(ctx.db, g); s.close(); ctx.toast(t('Expense deleted')); done();
      } }, t('Delete')) : null,
      h('button', { type: 'submit', class: 'btn primary' }, ex ? t('Save') : t('Add expense'))));
  form.addEventListener('input', refresh);
  form.addEventListener('change', refresh);
  form.addEventListener('submit', async (e) => {
    e.preventDefault();
    const res = read();
    if (!res.shares) { err.textContent = res.problem ?? ''; return; }
    if (!desc.value.trim()) { err.textContent = t('Enter what it was for.'); return; }
    const item: SplitExpense = { id: ex?.id ?? newId(), date: isDate(date.value) ? date.value : todayLocal(), description: desc.value.trim(),
      amount: readMoney(amount)!, paidBy: payer.value, shares: res.shares, how: how.value as SplitExpense['how'], weights: res.weights };
    const i = g.expenses.findIndex((x) => x.id === item.id);
    if (i >= 0) g.expenses[i] = item; else g.expenses.push(item);
    await saveGroup(ctx.db, g); s.close(); ctx.toast(ex ? t('Saved') : t('Expense added')); done();
  });
  const s = sheet(ex ? t('Edit expense') : t('Add expense'), form);
  refresh();
}

/** Record someone paying someone back. */
function paymentForm(ctx: AppContext, g: SplitGroup, preset: Partial<SplitPayment> | undefined, done: () => void): void {
  const opts = g.members.map((m) => [m.id, m.name] as [string, string]);
  const from = select('payFrom', opts, preset?.from ?? g.members[0]?.id);
  const to = select('payTo', opts, preset?.to ?? g.members[1]?.id);
  const amount = moneyInput('payAmount', moneyValue(preset?.amount));
  const date = h('input', { type: 'date', name: 'payDate', value: preset?.date ?? todayLocal() });
  const err = h('p', { class: 'error', role: 'alert' });
  const form = h('form', { class: 'form', novalidate: true },
    h('div', { class: 'row2', style: 'grid-template-columns:1fr 1fr' }, field(t('From'), from), field(t('To'), to)),
    h('div', { class: 'row2', style: 'grid-template-columns:1fr 1fr' }, field(t('Amount'), amount), field(t('Date'), date)),
    err,
    h('div', { class: 'actions' }, h('button', { type: 'submit', class: 'btn primary' }, t('Record payment'))));
  form.addEventListener('submit', async (e) => {
    e.preventDefault();
    const amt = readMoney(amount, null);
    if (from.value === to.value) { err.textContent = t('Pick two different people.'); return; }
    if (amt === null || amt <= 0) { err.textContent = t('Enter an amount above zero, e.g. 2400.00'); return; }
    g.payments.push({ id: newId(), from: from.value, to: to.value, amount: amt, date: isDate(date.value) ? date.value : todayLocal() });
    await saveGroup(ctx.db, g); s.close(); ctx.toast(t('Payment recorded')); done();
  });
  const s = sheet(t('Record a payment'), form);
}

export function groupSummary(g: SplitGroup, money: (c: number) => string): string {
  const bal = groupBalances(g);
  const transfers = settleUp(bal, g.members.map((m) => m.id));
  const spent = Object.values(spentPerMember(g.members.map((m) => m.id), g.expenses)).reduce((a, b) => a + b, 0);
  return [
    `${g.name}: ${t('{amount} spent', { amount: money(spent) })}`,
    ...(transfers.length ? transfers.map((tr) => `• ${t('{from} pays {to} {amount}', { from: memberName(g, tr.from), to: memberName(g, tr.to), amount: money(tr.amount) })}`) : [t('Everyone is settled up.')]),
  ].join('\n');
}

/** One group: balances, settle-up suggestions and the list of expenses and payments. */
export function groupDetail(ctx: AppContext, g: SplitGroup, baseCurrency: string, back: () => void, redraw: () => void): HTMLElement[] {
  const money = (c: number) => ctx.money(c, g.currency);
  const ids = g.members.map((m) => m.id);
  const bal = groupBalances(g);
  const spent = spentPerMember(ids, g.expenses);
  const total = Object.values(spent).reduce((a, b) => a + b, 0);
  const transfers = settleUp(bal, ids);

  const balanceRows = g.members.map((m) => {
    const b = bal[m.id] ?? 0;
    const text = b > 0 ? t('is owed {amount}', { amount: money(b) }) : b < 0 ? t('owes {amount}', { amount: money(-b) }) : t('settled up');
    return h('li', {}, h('span', {}, h('strong', {}, m.name), h('br', {}), h('small', { class: 'muted' }, t('share of spending: {amount}', { amount: money(spent[m.id] ?? 0) }))),
      h('span', { class: `amount ${b > 0 ? 'pos' : b < 0 ? 'neg' : 'muted'}` }, text));
  });

  const activity = [
    ...g.expenses.map((e) => ({ date: e.date, el: h('li', {}, h('button', { type: 'button', class: 'row', onclick: () => expenseForm(ctx, g, e, redraw) },
      h('span', { class: 'row-main' }, h('strong', {}, e.description),
        h('small', { class: 'muted' }, `${dateLabel(e.date)} · ${t('{name} paid', { name: memberName(g, e.paidBy) })} · ${tn(Object.keys(e.shares).length, 'split {n} way', 'split {n} ways')}`)),
      h('span', { class: 'amount' }, money(e.amount)))) })),
    ...g.payments.map((p) => ({ date: p.date, el: h('li', {}, h('button', { type: 'button', class: 'row', onclick: async () => {
      if (!confirm(t('Delete this payment?'))) return;
      g.payments = g.payments.filter((x) => x.id !== p.id); await saveGroup(ctx.db, g); ctx.toast(t('Payment deleted')); redraw();
    } },
      h('span', { class: 'row-main' }, h('strong', {}, t('{from} paid {to}', { from: memberName(g, p.from), to: memberName(g, p.to) })), h('small', { class: 'muted' }, `${dateLabel(p.date)} · ${t('payment')}`)),
      h('span', { class: 'amount muted' }, money(p.amount)))) })),
  ].sort((a, b) => b.date.localeCompare(a.date)).map((x) => x.el);

  return [
    h('header', { class: 'page-head' },
      h('button', { class: 'icon-btn', 'aria-label': t('Back'), onclick: back }, '‹'),
      h('h1', {}, g.name),
      h('button', { class: 'btn', style: 'margin-left:auto', onclick: () => groupForm(ctx, g, baseCurrency, (id) => (id ? redraw() : back())) }, t('Edit'))),
    h('section', { class: 'card' },
      h('div', { class: 'stats' }, stat(t('Total spent'), money(total), tn(g.expenses.length, '{n} expense', '{n} expenses')),
        stat(t('Still to settle'), money(transfers.reduce((a, b) => a + b.amount, 0)), undefined, transfers.length ? 'neg' : 'pos')),
      h('div', { class: 'actions' },
        h('button', { type: 'button', class: 'btn primary', onclick: () => expenseForm(ctx, g, undefined, redraw) }, t('+ Add expense')),
        h('button', { type: 'button', class: 'btn', onclick: () => paymentForm(ctx, g, undefined, redraw) }, t('Record a payment')))),
    h('section', { class: 'card' }, h('h2', {}, t('Settle up')),
      transfers.length ? h('ul', { class: 'calc-list' }, transfers.map((tr) => h('li', {},
        h('span', {}, t('{from} pays {to}', { from: memberName(g, tr.from), to: memberName(g, tr.to) }), h('br', {}), h('strong', {}, money(tr.amount))),
        h('button', { type: 'button', class: 'btn', onclick: () => paymentForm(ctx, g, tr, redraw) }, t('Mark paid')))))
        : h('p', { class: 'muted' }, g.expenses.length ? t('Everyone is settled up.') : t('Add an expense to see who owes whom.')),
      transfers.length > 1 ? h('p', { class: 'small muted' }, t('The fewest payments that settle everyone up.')) : null,
      h('div', { class: 'actions' }, h('button', { type: 'button', class: 'btn', onclick: () => void shareText(ctx, groupSummary(g, money)) }, t('Share summary')))),
    h('section', { class: 'card' }, h('h2', {}, t('Balances')), h('ul', { class: 'calc-list' }, balanceRows)),
    h('section', { class: 'card' }, h('h2', {}, t('Activity')),
      activity.length ? h('ul', { class: 'list' }, activity) : h('p', { class: 'muted' }, t('No expenses yet'))),
  ];
}
