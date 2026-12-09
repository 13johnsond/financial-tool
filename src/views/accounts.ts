import type { AppContext, FeatureModule } from '../lib/module';
import type { Account, AccountType } from '../lib/types';
import { fill, h, field, moneyInput, select, sheet } from '../lib/dom';
import { centsToInput, isLiability, parseMoney, parsePercent } from '../lib/money';
import { newId, nowISO, todayLocal } from '../lib/id';
import { CURRENCIES } from '../lib/currencies';

export const TYPE_LABELS: Record<AccountType, string> = {
  checking: 'Checking',
  savings: 'Savings',
  cash: 'Cash',
  investment: 'Investment',
  retirement: 'Retirement',
  credit_card: 'Credit card',
  loan: 'Loan',
};
const GROUPS: { title: string; types: AccountType[] }[] = [
  { title: 'Bank', types: ['checking', 'savings', 'cash'] },
  { title: 'Investments', types: ['investment', 'retirement'] },
  { title: 'Credit cards', types: ['credit_card'] },
  { title: 'Loans', types: ['loan'] },
];

function rateLabel(t: AccountType): { label: string; hint: string } {
  if (t === 'credit_card') return { label: 'APR %', hint: 'Purchase APR from your statement, e.g. 24.99' };
  if (t === 'loan') return { label: 'Interest rate (APR) %', hint: '' };
  if (t === 'investment' || t === 'retirement') return { label: 'Expected yearly return %', hint: 'Your own estimate, used only for forecasts' };
  return { label: 'Interest (APY) %', hint: 'Optional' };
}

export function accountForm(ctx: AppContext, existing: Account | undefined, onSaved: () => void, defaultCurrency: string) {
  const a = existing;
  const typeSel = select('type', Object.entries(TYPE_LABELS) as [string, string][], a?.type ?? 'checking');
  const name = h('input', { name: 'name', value: a?.name ?? '', placeholder: 'e.g. Chase Checking', required: true, autocomplete: 'off' });
  const inst = h('input', { name: 'institution', value: a?.institution ?? '', placeholder: 'Bank or broker (optional)', autocomplete: 'off' });
  const last4 = h('input', { name: 'last4', value: a?.last4 ?? '', placeholder: '1234', inputmode: 'numeric', maxlength: 4, pattern: '\\d{4}', autocomplete: 'off' });
  const cur = select('currency', CURRENCIES.map((c) => [c, c]), a?.currency ?? defaultCurrency);
  const bal = moneyInput('balance', centsToInput(a?.balance));
  const asOf = h('input', { name: 'asOf', type: 'date', value: a?.balanceAsOf ?? todayLocal() });
  const apr = h('input', { name: 'apr', value: a?.apr?.toString() ?? '', inputmode: 'decimal', placeholder: '0', autocomplete: 'off' });
  const limit = moneyInput('limit', centsToInput(a?.creditLimit));
  const minPay = moneyInput('minPay', centsToInput(a?.minPayment));
  const due = h('input', { name: 'due', value: a?.dueDay?.toString() ?? '', inputmode: 'numeric', placeholder: '1 to 31', autocomplete: 'off' });
  const notes = h('textarea', { name: 'notes', rows: 2 }, a?.notes ?? '');
  const err = h('p', { class: 'error', role: 'alert' });

  const balField = field('Balance', bal);
  const aprField = field('', apr);
  const limitField = field('Credit limit', limit);
  const minField = field('Minimum payment', minPay);
  const dueField = field('Payment due day of month', due);
  const last4Field = field('Last 4 digits', last4, 'Optional. Never enter the full number.');

  const sync = () => {
    const t = typeSel.value as AccountType;
    const debt = isLiability(t);
    balField.querySelector('.field-label')!.textContent = debt ? 'Amount owed' : t === 'investment' || t === 'retirement' ? 'Current value' : 'Balance';
    const r = rateLabel(t);
    aprField.querySelector('.field-label')!.textContent = r.label;
    const hint = aprField.querySelector('.hint') ?? aprField.appendChild(h('small', { class: 'hint' }));
    hint.textContent = r.hint;
    limitField.hidden = t !== 'credit_card';
    minField.hidden = !debt;
    dueField.hidden = !debt;
    last4Field.hidden = t === 'cash';
  };
  typeSel.addEventListener('change', sync);
  sync();

  const form = h('form', { class: 'form', novalidate: true },
    field('Type', typeSel), field('Name', name), field('Institution', inst), last4Field,
    h('div', { class: 'row2' }, balField, field('Currency', cur)),
    field('Balance as of', asOf), aprField, limitField, minField, dueField, field('Notes', notes), err,
    h('div', { class: 'actions' },
      a ? h('button', { type: 'button', class: 'btn danger-outline', onclick: async () => {
        if (!confirm(`Delete "${a.name}" and all its transactions? This cannot be undone.`)) return;
        await ctx.db.deleteAccount(a.id); s.close(); ctx.toast('Account deleted'); onSaved();
      } }, 'Delete') : null,
      h('button', { type: 'submit', class: 'btn primary' }, a ? 'Save' : 'Add account')));

  form.addEventListener('submit', async (e) => {
    e.preventDefault();
    const t = typeSel.value as AccountType;
    const debt = isLiability(t);
    const problems: string[] = [];
    const balance = parseMoney(bal.value);
    if (!name.value.trim()) problems.push('Enter a name.');
    if (balance === null) problems.push('Enter the balance as a number, e.g. 1250.00');
    if (last4.value && !/^\d{4}$/.test(last4.value)) problems.push('Last 4 digits must be exactly 4 numbers.');
    const rate = apr.value.trim() ? parsePercent(apr.value) : undefined;
    if (rate === null) problems.push('Enter the rate as a number, e.g. 24.99');
    const lim = t === 'credit_card' && limit.value.trim() ? parseMoney(limit.value) : undefined;
    if (lim === null || (lim !== undefined && lim < 0)) problems.push('Credit limit must be a positive amount.');
    const mp = debt && minPay.value.trim() ? parseMoney(minPay.value) : undefined;
    if (mp === null || (mp !== undefined && mp < 0)) problems.push('Minimum payment must be a positive amount.');
    const dd = debt && due.value.trim() ? Number(due.value) : undefined;
    if (dd !== undefined && !(Number.isInteger(dd) && dd >= 1 && dd <= 31)) problems.push('Due day must be 1 to 31.');
    if (problems.length) { err.textContent = problems.join(' '); return; }
    const now = nowISO();
    const rec: Account = {
      id: a?.id ?? newId(),
      name: name.value.trim(),
      type: t,
      institution: inst.value.trim() || undefined,
      last4: t !== 'cash' && last4.value ? last4.value : undefined,
      currency: cur.value,
      balance: balance!,
      balanceAsOf: asOf.value || todayLocal(),
      apr: rate ?? undefined,
      creditLimit: lim ?? undefined,
      minPayment: mp ?? undefined,
      dueDay: dd,
      archived: a?.archived,
      notes: notes.value.trim() || undefined,
      createdAt: a?.createdAt ?? now,
      updatedAt: now,
    };
    await ctx.db.put('accounts', rec);
    s.close();
    ctx.toast(a ? 'Saved' : 'Account added');
    onSaved();
  });

  const s = sheet(a ? 'Edit account' : 'Add account', form);
  if (!a) setTimeout(() => name.focus(), 250);
}

export const accountsView: FeatureModule = {
  id: 'accounts',
  title: 'Accounts',
  icon: '🏦',
  placement: 'tab',
  async render(root, ctx) {
    const settings = await ctx.db.settings();
    const draw = async () => {
      const accounts = (await ctx.db.all('accounts')).sort((x, y) => x.name.localeCompare(y.name));
      fill(root, 
        h('header', { class: 'page-head' }, h('h1', {}, 'Accounts'),
          h('button', { class: 'btn primary', onclick: () => accountForm(ctx, undefined, draw, settings.baseCurrency) }, '+ Add')),
        accounts.length === 0
          ? h('div', { class: 'empty' }, h('p', {}, 'Add your bank accounts, investments and credit cards.'),
              h('p', { class: 'muted' }, 'Balances are typed in by you (or come from statements you import). The app never connects to your bank.'))
          : null,
        ...GROUPS.map((g) => {
          const list = accounts.filter((a) => g.types.includes(a.type));
          if (!list.length) return null;
          return h('section', { class: 'card' },
            h('h2', {}, g.title),
            h('ul', { class: 'list' }, list.map((a) => {
              const debt = isLiability(a.type);
              const meta = [TYPE_LABELS[a.type], a.institution, a.last4 ? `••${a.last4}` : null,
                a.apr !== undefined ? `${a.apr}%${a.type === 'investment' || a.type === 'retirement' ? ' est. return' : debt ? ' APR' : ' APY'}` : null,
                a.type === 'credit_card' && a.creditLimit ? `${Math.round((a.balance / a.creditLimit) * 100)}% used` : null,
              ].filter(Boolean).join(' · ');
              return h('li', {},
                h('button', { class: 'row', onclick: () => accountForm(ctx, a, draw, settings.baseCurrency) },
                  h('span', { class: 'row-main' }, h('strong', {}, a.name), h('small', { class: 'muted' }, meta)),
                  h('span', { class: `amount ${debt && a.balance > 0 ? 'neg' : ''}` }, (debt && a.balance > 0 ? '−' : '') + ctx.money(Math.abs(a.balance), a.currency))));
            })));
        }),
      );
    };
    await draw();
  },
};
