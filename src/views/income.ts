import type { AppContext, FeatureModule } from '../lib/module';
import type { IncomeFrequency, IncomeSource } from '../lib/types';
import { fill, h, field, moneyInput, select, sheet } from '../lib/dom';
import { centsToInput, monthlyIncome, parseMoney, PERIODS_PER_YEAR } from '../lib/money';
import { newId, nowISO } from '../lib/id';
import { CURRENCIES } from '../lib/currencies';

export const FREQ_LABELS: Record<IncomeFrequency, string> = {
  weekly: 'Every week',
  biweekly: 'Every 2 weeks',
  semimonthly: 'Twice a month',
  monthly: 'Every month',
  annual: 'Every year',
  once: 'One time',
};

function incomeForm(ctx: AppContext, existing: IncomeSource | undefined, onSaved: () => void, defaultCurrency: string) {
  const i = existing;
  const name = h('input', { name: 'name', value: i?.name ?? '', placeholder: 'e.g. Salary, Side job', autocomplete: 'off' });
  const amount = moneyInput('amount', centsToInput(i?.amount));
  const freq = select('frequency', Object.entries(FREQ_LABELS) as [string, string][], i?.frequency ?? 'biweekly');
  const basis = select('basis', [['net', 'Take-home (after tax)'], ['gross', 'Before tax (gross)']], i?.basis ?? 'net');
  const cur = select('currency', CURRENCIES.map((c) => [c, c]), i?.currency ?? defaultCurrency);
  const acct = select('account', [['', 'Not set']], i?.depositAccountId ?? '');
  const start = h('input', { name: 'start', type: 'date', value: i?.startDate ?? '' });
  const end = h('input', { name: 'end', type: 'date', value: i?.endDate ?? '' });
  const err = h('p', { class: 'error', role: 'alert' });
  ctx.db.all('accounts').then((as) => {
    for (const a of as.filter((a) => a.type !== 'credit_card' && a.type !== 'loan')) acct.append(h('option', { value: a.id, selected: a.id === i?.depositAccountId }, a.name));
  });

  const form = h('form', { class: 'form', novalidate: true },
    field('Name', name),
    h('div', { class: 'row2' }, field('Amount each time', amount), field('Currency', cur)),
    field('How often', freq), field('Amount is', basis, 'Take-home pay gives the most accurate budget.'),
    field('Paid into', acct),
    h('div', { class: 'row2' }, field('Starts', start), field('Ends', end)),
    err,
    h('div', { class: 'actions' },
      i ? h('button', { type: 'button', class: 'btn danger-outline', onclick: async () => {
        if (!confirm(`Delete "${i.name}"?`)) return;
        await ctx.db.delete('incomes', i.id); s.close(); ctx.toast('Income deleted'); onSaved();
      } }, 'Delete') : null,
      h('button', { type: 'submit', class: 'btn primary' }, i ? 'Save' : 'Add income')));

  form.addEventListener('submit', async (e) => {
    e.preventDefault();
    const amt = parseMoney(amount.value);
    const problems: string[] = [];
    if (!name.value.trim()) problems.push('Enter a name.');
    if (amt === null || amt <= 0) problems.push('Enter an amount above zero, e.g. 2400.00');
    if (start.value && end.value && end.value < start.value) problems.push('End date is before start date.');
    if (problems.length) { err.textContent = problems.join(' '); return; }
    const now = nowISO();
    await ctx.db.put('incomes', {
      id: i?.id ?? newId(), name: name.value.trim(), amount: amt!, frequency: freq.value as IncomeFrequency,
      basis: basis.value as 'net' | 'gross', currency: cur.value, depositAccountId: acct.value || undefined,
      startDate: start.value || undefined, endDate: end.value || undefined, createdAt: i?.createdAt ?? now, updatedAt: now,
    });
    s.close();
    ctx.toast(i ? 'Saved' : 'Income added');
    onSaved();
  });
  const s = sheet(i ? 'Edit income' : 'Add income', form);
  if (!i) setTimeout(() => name.focus(), 250);
}

export const incomeView: FeatureModule = {
  id: 'income',
  title: 'Income',
  icon: '💵',
  placement: 'tab',
  async render(root, ctx) {
    const settings = await ctx.db.settings();
    const draw = async () => {
      const list = (await ctx.db.all('incomes')).sort((a, b) => monthlyIncome(b) - monthlyIncome(a));
      const inBase = list.filter((i) => i.currency === settings.baseCurrency);
      const sum = (basis: 'net' | 'gross') => inBase.filter((i) => i.basis === basis).reduce((t, i) => t + monthlyIncome(i), 0);
      const net = sum('net'), gross = sum('gross');
      const yearly = (basis: 'net' | 'gross') => inBase.filter((i) => i.basis === basis).reduce((t, i) => t + i.amount * PERIODS_PER_YEAR[i.frequency], 0);
      fill(root, 
        h('header', { class: 'page-head' }, h('h1', {}, 'Income'),
          h('button', { class: 'btn primary', onclick: () => incomeForm(ctx, undefined, draw, settings.baseCurrency) }, '+ Add')),
        list.length === 0
          ? h('div', { class: 'empty' }, h('p', {}, 'Add your paychecks and other regular income.'),
              h('p', { class: 'muted' }, 'This is used for budgets, forecasts and payoff plans.'))
          : h('section', { class: 'card stats' },
              net ? h('div', {}, h('small', { class: 'muted' }, 'Monthly take-home'), h('strong', { class: 'big' }, ctx.money(net, settings.baseCurrency)), h('small', { class: 'muted' }, `${ctx.money(yearly('net'), settings.baseCurrency)} a year`)) : null,
              gross ? h('div', {}, h('small', { class: 'muted' }, 'Monthly before tax'), h('strong', { class: 'big' }, ctx.money(gross, settings.baseCurrency)), h('small', { class: 'muted' }, `${ctx.money(yearly('gross'), settings.baseCurrency)} a year`)) : null,
              inBase.length < list.length ? h('small', { class: 'muted' }, `${list.length - inBase.length} income(s) in other currencies not included.`) : null),
        list.length ? h('section', { class: 'card' }, h('ul', { class: 'list' }, list.map((i) =>
          h('li', {}, h('button', { class: 'row', onclick: () => incomeForm(ctx, i, draw, settings.baseCurrency) },
            h('span', { class: 'row-main' }, h('strong', {}, i.name), h('small', { class: 'muted' }, `${FREQ_LABELS[i.frequency]} · ${i.basis === 'net' ? 'take-home' : 'before tax'}`)),
            h('span', { class: 'amount pos' }, ctx.money(i.amount, i.currency))))))) : null,
      );
    };
    await draw();
  },
};
