import type { AppContext, FeatureModule } from '../lib/module';
import type { Account, AccountType } from '../lib/types';
import { fill, h, field, moneyInput, select, sheet } from '../lib/dom';
import { secret } from '../lib/privacy';
import { centsToInput, isLiability, parseMoney, parsePercent } from '../lib/money';
import { newId, nowISO, todayLocal } from '../lib/id';
import { CURRENCIES } from '../lib/currencies';
import { locale, t } from '../lib/i18n';
import { describeMinimumRule, estimateMinimum, ruleFor } from '../lib/minimumRule';

export const TYPE_LABELS: Record<AccountType, string> = {
  checking: t('Checking'),
  savings: t('Savings'),
  cash: t('Cash'),
  investment: t('Investment'),
  retirement: t('Retirement'),
  credit_card: t('Credit card'),
  loan: t('Loan'),
};
const GROUPS: { title: string; types: AccountType[] }[] = [
  { title: t('Bank'), types: ['checking', 'savings', 'cash'] },
  { title: t('Investments'), types: ['investment', 'retirement'] },
  { title: t('Credit cards'), types: ['credit_card'] },
  { title: t('Loans'), types: ['loan'] },
];

function rateLabel(type: AccountType): { label: string; hint: string } {
  if (type === 'credit_card') return { label: t('APR %'), hint: t('Purchase APR from your statement, e.g. 24.99') };
  if (type === 'loan') return { label: t('Interest rate (APR) %'), hint: '' };
  if (type === 'investment' || type === 'retirement') return { label: t('Expected yearly return %'), hint: t('Your own estimate, used only for forecasts') };
  return { label: t('Interest (APY) %'), hint: t('Optional') };
}

/** What an investment account held on its latest imported statement (read-only). */
function holdingsBox(ctx: AppContext, a: Account | undefined): HTMLElement | null {
  if (!a?.holdings?.length) return null;
  return h('details', { class: 'min-rule' },
    h('summary', {}, t('Holdings on {date}', { date: a.holdingsAsOf ?? '?' })),
    h('ul', { class: 'list' }, a.holdings.map((x) => h('li', { class: 'row', style: 'cursor:default' },
      h('span', { class: 'row-main' }, h('strong', {}, x.name), x.symbol ? h('small', { class: 'muted' }, x.symbol) : null),
      h('span', { class: 'amount' }, ctx.money(x.value, a.currency))))),
    h('small', { class: 'hint' }, t('From your latest imported statement. Import a newer one to update it.')));
}

export function accountForm(ctx: AppContext, existing: Account | undefined, onSaved: () => void, defaultCurrency: string) {
  const a = existing;
  const typeSel = select('type', Object.entries(TYPE_LABELS) as [string, string][], a?.type ?? 'checking');
  const name = h('input', { name: 'name', value: a?.name ?? '', placeholder: t('e.g. Chase Checking'), required: true, autocomplete: 'off' });
  const inst = h('input', { name: 'institution', value: a?.institution ?? '', placeholder: t('Bank or broker (optional)'), autocomplete: 'off' });
  const last4 = h('input', { name: 'last4', value: a?.last4 ?? '', placeholder: '1234', inputmode: 'numeric', maxlength: 4, pattern: '\\d{4}', autocomplete: 'off' });
  const cur = select('currency', CURRENCIES.map((c) => [c, c]), a?.currency ?? defaultCurrency);
  const bal = moneyInput('balance', centsToInput(a?.balance));
  const asOf = h('input', { name: 'asOf', type: 'date', value: a?.balanceAsOf ?? todayLocal() });
  const apr = h('input', { name: 'apr', value: a?.apr?.toString() ?? '', inputmode: 'decimal', placeholder: '0', autocomplete: 'off' });
  const limit = moneyInput('limit', centsToInput(a?.creditLimit));
  const minPay = moneyInput('minPay', centsToInput(a?.minPayment));
  const due = h('input', { name: 'due', value: a?.dueDay?.toString() ?? '', inputmode: 'numeric', placeholder: t('1 to 31'), autocomplete: 'off' });
  const rule = ruleFor(a);
  const rulePct = h('input', { name: 'rulePct', value: rule.percentOfBalance.toString(), inputmode: 'decimal', placeholder: '1', autocomplete: 'off' });
  const rulePlus = h('input', { type: 'checkbox', name: 'rulePlus', checked: rule.plusInterest });
  const ruleFloor = moneyInput('ruleFloor', centsToInput(rule.floor));
  const rulePreview = h('small', { class: 'hint', 'aria-live': 'polite' });
  const ruleBox = h('details', { class: 'min-rule' },
    h('summary', {}, t('How this card figures its minimum payment')),
    h('p', { class: 'hint' }, t('Every card agreement has its own rule. Look for “minimum payment” in your card agreement or on a statement. Common rules: 1% of the balance plus interest, or 2% to 3% of the balance, with a floor of $25 to $40.')),
    h('div', { class: 'row2' }, field(t('Percent of balance %'), rulePct), field(t('At least (floor)'), ruleFloor)),
    h('label', { class: 'switch' }, rulePlus, h('span', {}, t('Add the month’s interest on top'))),
    rulePreview);
  const notes = h('textarea', { name: 'notes', rows: 2 }, a?.notes ?? '');
  const err = h('p', { class: 'error', role: 'alert' });

  const balField = field(t('Balance'), bal);
  const aprField = field('', apr);
  const limitField = field(t('Credit limit'), limit);
  const minField = field(t('Minimum payment'), minPay, t('This month’s amount from your statement (optional).'));
  const dueField = field(t('Payment due day of month'), due);
  const last4Field = field(t('Last 4 digits'), last4, t('Optional. Never enter the full number.'));

  const readRule = () => {
    const pct = rulePct.value.trim() ? parsePercent(rulePct.value) : null;
    const floor = ruleFloor.value.trim() ? parseMoney(ruleFloor.value) : 0;
    if (pct === null || pct <= 0 || pct > 100 || floor === null || floor < 0) return null;
    return { percentOfBalance: pct, plusInterest: rulePlus.checked, floor };
  };
  const previewRule = () => {
    const r = readRule();
    const money = (c: number) => ctx.money(c, cur.value);
    if (!r) { rulePreview.textContent = t('Enter a percent above 0, e.g. 1'); return; }
    const b = parseMoney(bal.value), rate = apr.value.trim() ? parsePercent(apr.value) : 0;
    rulePreview.textContent = b && b > 0 && rate !== null
      ? t('{rule}. With this balance, next month’s minimum is about {amount}.', { rule: describeMinimumRule(r, money), amount: money(estimateMinimum(b, rate, r)) })
      : describeMinimumRule(r, money);
  };
  for (const el of [rulePct, rulePlus, ruleFloor, bal, apr, cur]) el.addEventListener('input', previewRule);
  cur.addEventListener('change', previewRule);
  previewRule();

  const sync = () => {
    const type = typeSel.value as AccountType;
    const debt = isLiability(type);
    balField.querySelector('.field-label')!.textContent = debt ? t('Amount owed') : type === 'investment' || type === 'retirement' ? t('Current value') : t('Balance');
    const r = rateLabel(type);
    aprField.querySelector('.field-label')!.textContent = r.label;
    const hint = aprField.querySelector('.hint') ?? aprField.appendChild(h('small', { class: 'hint' }));
    hint.textContent = r.hint;
    limitField.hidden = type !== 'credit_card';
    minField.hidden = !debt;
    ruleBox.hidden = type !== 'credit_card';
    dueField.hidden = !debt;
    last4Field.hidden = type === 'cash';
  };
  typeSel.addEventListener('change', sync);
  sync();

  const form = h('form', { class: 'form', novalidate: true },
    field(t('Type'), typeSel), field(t('Name'), name), field(t('Institution'), inst), last4Field,
    h('div', { class: 'row2' }, balField, field(t('Currency'), cur)),
    field(t('Balance as of'), asOf), holdingsBox(ctx, a), aprField, limitField, minField, ruleBox, dueField, field(t('Notes'), notes), err,
    h('div', { class: 'actions' },
      a ? h('button', { type: 'button', class: 'btn danger-outline', onclick: async () => {
        if (!confirm(t('Delete “{name}” and all its transactions? This cannot be undone.', { name: a.name }))) return;
        await ctx.db.deleteAccount(a.id); s.close(); ctx.toast(t('Account deleted')); onSaved();
      } }, t('Delete')) : null,
      h('button', { type: 'submit', class: 'btn primary' }, a ? t('Save') : t('Add account'))));

  form.addEventListener('submit', async (e) => {
    e.preventDefault();
    const type = typeSel.value as AccountType;
    const debt = isLiability(type);
    const problems: string[] = [];
    const balance = parseMoney(bal.value);
    if (!name.value.trim()) problems.push(t('Enter a name.'));
    if (balance === null) problems.push(t('Enter the balance as a number, e.g. 1250.00'));
    if (last4.value && !/^\d{4}$/.test(last4.value)) problems.push(t('Last 4 digits must be exactly 4 numbers.'));
    const rate = apr.value.trim() ? parsePercent(apr.value) : undefined;
    if (rate === null) problems.push(t('Enter the rate as a number, e.g. 24.99'));
    const lim = type === 'credit_card' && limit.value.trim() ? parseMoney(limit.value) : undefined;
    if (lim === null || (lim !== undefined && lim < 0)) problems.push(t('Credit limit must be a positive amount.'));
    const mp = debt && minPay.value.trim() ? parseMoney(minPay.value) : undefined;
    if (mp === null || (mp !== undefined && mp < 0)) problems.push(t('Minimum payment must be a positive amount.'));
    const dd = debt && due.value.trim() ? Number(due.value) : undefined;
    if (dd !== undefined && !(Number.isInteger(dd) && dd >= 1 && dd <= 31)) problems.push(t('Due day must be 1 to 31.'));
    const minRule = type === 'credit_card' ? readRule() : undefined;
    if (minRule === null) ruleBox.open = true;
    if (minRule === null) problems.push(t('Check the minimum payment rule: the percent must be above 0 and the floor 0 or more.'));
    if (problems.length) { err.textContent = problems.join(' '); return; }
    const now = nowISO();
    const rec: Account = {
      id: a?.id ?? newId(),
      name: name.value.trim(),
      type,
      institution: inst.value.trim() || undefined,
      last4: type !== 'cash' && last4.value ? last4.value : undefined,
      currency: cur.value,
      balance: balance!,
      balanceAsOf: asOf.value || todayLocal(),
      apr: rate ?? undefined,
      creditLimit: lim ?? undefined,
      minPayment: mp ?? undefined,
      minimumRule: minRule ?? undefined,
      dueDay: dd,
      holdings: type === 'investment' || type === 'retirement' ? a?.holdings : undefined,
      holdingsAsOf: type === 'investment' || type === 'retirement' ? a?.holdingsAsOf : undefined,
      archived: a?.archived,
      notes: notes.value.trim() || undefined,
      createdAt: a?.createdAt ?? now,
      updatedAt: now,
    };
    await ctx.db.put('accounts', rec);
    s.close();
    ctx.toast(a ? t('Saved') : t('Account added'));
    onSaved();
  });

  const s = sheet(a ? t('Edit account') : t('Add account'), form);
  if (!a) setTimeout(() => name.focus(), 250);
}

export const accountsView: FeatureModule = {
  id: 'accounts',
  get title() { return t('Accounts'); },
  icon: '🏦',
  placement: 'tab',
  async render(root, ctx) {
    const settings = await ctx.db.settings();
    const draw = async () => {
      const accounts = (await ctx.db.all('accounts')).sort((x, y) => x.name.localeCompare(y.name));
      fill(root, 
        h('header', { class: 'page-head' }, h('h1', {}, t('Accounts')),
          h('button', { class: 'btn primary', onclick: () => accountForm(ctx, undefined, draw, settings.baseCurrency) }, t('+ Add'))),
        accounts.length === 0
          ? h('div', { class: 'empty' }, h('p', {}, t('Add your bank accounts, investments and credit cards.')),
              h('p', { class: 'muted' }, t('Balances are typed in by you (or come from statements you import). The app never connects to your bank.')),
              h('button', { class: 'btn', onclick: () => ctx.go('import') }, t('Import a statement instead')),
              h('p', { class: 'muted' }, t('Importing a statement adds its account for you.')))
          : null,
        ...GROUPS.map((g) => {
          const list = accounts.filter((a) => g.types.includes(a.type));
          if (!list.length) return null;
          return h('section', { class: 'card' },
            h('h2', {}, g.title),
            h('ul', { class: 'list' }, list.map((a) => {
              const debt = isLiability(a.type);
              const meta = [TYPE_LABELS[a.type], a.institution, a.last4 ? `••${a.last4}` : null,
                a.apr !== undefined ? (a.type === 'investment' || a.type === 'retirement' ? t('{rate}% est. return', { rate: a.apr.toLocaleString(locale()) }) : debt ? t('{rate}% APR', { rate: a.apr.toLocaleString(locale()) }) : t('{rate}% APY', { rate: a.apr.toLocaleString(locale()) })) : null,
                a.type === 'credit_card' && a.creditLimit ? t('{pct}% used', { pct: Math.round((a.balance / a.creditLimit) * 100) }) : null,
              ].filter(Boolean).join(' · ');
              return h('li', {},
                h('button', { class: 'row', onclick: () => accountForm(ctx, a, draw, settings.baseCurrency) },
                  h('span', { class: 'row-main' }, h('strong', {}, a.name), h('small', { class: 'muted' }, meta)),
                  secret((debt && a.balance > 0 ? '−' : '') + ctx.money(Math.abs(a.balance), a.currency), `amount ${debt && a.balance > 0 ? 'neg' : ''}`)));
            })));
        }),
      );
    };
    await draw();
  },
};
