import type { AppContext, FeatureModule } from '../lib/module';
import type { IncomeFrequency, IncomeSource } from '../lib/types';
import { fill, h, field, moneyInput, select, sheet } from '../lib/dom';
import { centsToInput, DEFAULT_TAX_PERCENT, isCurrentIncome, monthlyIncome, monthlyTakeHome, parseMoney, parsePercent, PERIODS_PER_YEAR } from '../lib/money';
import { newId, nowISO, todayLocal } from '../lib/id';
import { CURRENCIES } from '../lib/currencies';
import { locale, t, tn } from '../lib/i18n';

export const FREQ_LABELS: Record<IncomeFrequency, string> = {
  weekly: t('Every week'),
  biweekly: t('Every 2 weeks'),
  semimonthly: t('Twice a month'),
  monthly: t('Every month'),
  annual: t('Every year'),
  once: t('One time'),
};

export const DEFAULT_PAY_DAYS: [number, number] = [15, 31];

/** What the Starts date means for each kind of pay. */
const START_HINTS: Record<IncomeFrequency, string> = {
  weekly: t('Starts: pick any recent payday. It sets the day of the week you are paid.'),
  biweekly: t('Starts: pick any recent payday. It sets which weeks you are paid.'),
  semimonthly: t('Starts and Ends are optional. Leave them empty for ongoing pay.'),
  monthly: t('Starts: pick a payday. It sets the day of the month you are paid.'),
  annual: t('Starts: the date you are paid each year.'),
  once: t('Starts: the date you are paid.'),
};

const dayText = (d: number) => (d >= 31 ? t('last day') : String(d));

/** "Twice a month (15 and last day)" etc. */
export function freqText(i: Pick<IncomeSource, 'frequency' | 'payDays'>): string {
  if (i.frequency !== 'semimonthly') return FREQ_LABELS[i.frequency];
  const [a, b] = i.payDays ?? DEFAULT_PAY_DAYS;
  return t('Twice a month ({first} and {second})', { first: dayText(a), second: dayText(b) });
}

function incomeForm(ctx: AppContext, existing: IncomeSource | undefined, onSaved: () => void, defaultCurrency: string) {
  const i = existing;
  const name = h('input', { name: 'name', value: i?.name ?? '', placeholder: t('e.g. Salary, Side job'), autocomplete: 'off' });
  const amount = moneyInput('amount', centsToInput(i?.amount));
  const freq = select('frequency', Object.entries(FREQ_LABELS) as [string, string][], i?.frequency ?? 'biweekly');
  const basis = select('basis', [['net', t('Take-home (after tax)')], ['gross', t('Before tax (gross)')]], i?.basis ?? 'net');
  const tax = h('input', { name: 'tax', value: String(i?.taxPercent ?? DEFAULT_TAX_PERCENT), inputmode: 'decimal', placeholder: String(DEFAULT_TAX_PERCENT), autocomplete: 'off' });
  const taxField = field(t('Estimated tax on this income %'), tax,
    t('Only for before-tax pay. A rough guess of income tax and social security, so the app can estimate take-home pay. Check a payslip for your real number.'));
  const ded = h('input', { name: 'deductions', value: i?.deductionsPercent !== undefined ? String(i.deductionsPercent) : '', inputmode: 'decimal', placeholder: '0', autocomplete: 'off' });
  const dedField = field(t('Other paycheck deductions %'), ded,
    t('Optional. Retirement plan, health insurance and other money taken out of each paycheck that is not tax. Importing a pay stub fills this in.'));
  const syncBasis = () => { taxField.hidden = basis.value !== 'gross'; dedField.hidden = basis.value !== 'gross'; };
  basis.addEventListener('change', syncBasis);
  syncBasis();
  const dayOptions: [string, string][] = [...Array.from({ length: 30 }, (_, k) => [String(k + 1), String(k + 1)] as [string, string]), ['31', t('Last day')]];
  const [d1, d2] = i?.payDays ?? DEFAULT_PAY_DAYS;
  const day1 = select('payDay1', dayOptions, String(d1));
  const day2 = select('payDay2', dayOptions, String(d2));
  const daysField = h('div', { class: 'row2', style: 'grid-template-columns:1fr 1fr' }, field(t('First payday'), day1), field(t('Second payday'), day2));
  const startHint = h('small', { class: 'hint' });
  const syncFreq = () => {
    const f = freq.value as IncomeFrequency;
    daysField.hidden = f !== 'semimonthly';
    startHint.textContent = START_HINTS[f];
  };
  freq.addEventListener('change', syncFreq);
  syncFreq();
  const cur = select('currency', CURRENCIES.map((c) => [c, c]), i?.currency ?? defaultCurrency);
  const acct = select('account', [['', t('Not set')]], i?.depositAccountId ?? '');
  const start = h('input', { name: 'start', type: 'date', value: i?.startDate ?? '' });
  const end = h('input', { name: 'end', type: 'date', value: i?.endDate ?? '' });
  const err = h('p', { class: 'error', role: 'alert' });
  ctx.db.all('accounts').then((as) => {
    for (const a of as.filter((a) => a.type !== 'credit_card' && a.type !== 'loan')) acct.append(h('option', { value: a.id, selected: a.id === i?.depositAccountId }, a.name));
  });

  const form = h('form', { class: 'form', novalidate: true },
    field(t('Name'), name),
    h('div', { class: 'row2' }, field(t('Amount each time'), amount), field(t('Currency'), cur)),
    field(t('How often'), freq), daysField, field(t('Amount is'), basis, t('Take-home pay (what lands in your bank) is easiest and most accurate. No tax math needed.')),
    taxField, dedField,
    field(t('Paid into'), acct),
    h('div', { class: 'row2' }, field(t('Starts'), start), field(t('Ends'), end)), startHint,
    err,
    h('div', { class: 'actions' },
      i ? h('button', { type: 'button', class: 'btn danger-outline', onclick: async () => {
        if (!confirm(t('Delete “{name}”?', { name: i.name }))) return;
        await ctx.db.delete('incomes', i.id); s.close(); ctx.toast(t('Income deleted')); onSaved();
      } }, t('Delete')) : null,
      h('button', { type: 'submit', class: 'btn primary' }, i ? t('Save') : t('Add income'))));

  form.addEventListener('submit', async (e) => {
    e.preventDefault();
    const amt = parseMoney(amount.value);
    const problems: string[] = [];
    if (!name.value.trim()) problems.push(t('Enter a name.'));
    if (amt === null || amt <= 0) problems.push(t('Enter an amount above zero, e.g. 2400.00'));
    const isGross = basis.value === 'gross';
    const taxPct = isGross ? (tax.value.trim() ? parsePercent(tax.value) : DEFAULT_TAX_PERCENT) : undefined;
    if (isGross && (taxPct === null || taxPct! < 0 || taxPct! >= 100)) problems.push(t('Enter the tax as a percent from 0 to 99, e.g. 25'));
    const dedPct = isGross && ded.value.trim() ? parsePercent(ded.value) : undefined;
    if (dedPct === null || (dedPct !== undefined && (dedPct < 0 || dedPct + (taxPct ?? 0) >= 100))) problems.push(t('Enter other deductions as a percent, so that tax plus deductions stays under 100.'));
    const semi = freq.value === 'semimonthly';
    const payDays: [number, number] = [Number(day1.value), Number(day2.value)].sort((x, y) => x - y) as [number, number];
    if (semi && payDays[0] === payDays[1]) problems.push(t('Pick two different paydays.'));
    if (start.value && end.value && end.value < start.value) problems.push(t('End date is before start date.'));
    if (problems.length) { err.textContent = problems.join(' '); return; }
    const now = nowISO();
    await ctx.db.put('incomes', {
      id: i?.id ?? newId(), name: name.value.trim(), amount: amt!, frequency: freq.value as IncomeFrequency,
      basis: basis.value as 'net' | 'gross', taxPercent: isGross ? taxPct! : undefined, deductionsPercent: isGross && dedPct ? dedPct : undefined, fromPayslip: i?.fromPayslip, payDays: semi ? payDays : undefined, currency: cur.value, depositAccountId: acct.value || undefined,
      startDate: start.value || undefined, endDate: end.value || undefined, createdAt: i?.createdAt ?? now, updatedAt: now,
    });
    s.close();
    ctx.toast(i ? t('Saved') : t('Income added'));
    onSaved();
  });
  const s = sheet(i ? t('Edit income') : t('Add income'), form);
  if (!i) setTimeout(() => name.focus(), 250);
}

/** "Ended · " or "Starts 2027-01-05 · " in front of an income that is not being paid now. */
function incomeStatus(i: IncomeSource, today: string): string {
  if (i.endDate && i.endDate < today) return `${t('Ended')} · `;
  if (i.startDate && i.startDate > today) return `${t('Starts {date}', { date: i.startDate })} · `;
  return '';
}

export const incomeView: FeatureModule = {
  id: 'income',
  get title() { return t('Income'); },
  icon: '💵',
  placement: 'tab',
  async render(root, ctx) {
    const settings = await ctx.db.settings();
    const draw = async () => {
      const list = (await ctx.db.all('incomes')).sort((a, b) => monthlyIncome(b) - monthlyIncome(a));
      const today = todayLocal();
      // Ended (or not yet started) incomes stay in the list but are not added into the monthly totals.
      const inBase = list.filter((i) => i.currency === settings.baseCurrency && isCurrentIncome(i, today));
      const otherCurrency = list.filter((i) => i.currency !== settings.baseCurrency).length;
      const sum = (basis: 'net' | 'gross') => inBase.filter((i) => i.basis === basis).reduce((t, i) => t + monthlyIncome(i), 0);
      const gross = sum('gross');
      const takeHome = inBase.reduce((t, i) => t + monthlyTakeHome(i), 0);
      const estimated = inBase.filter((i) => i.basis === 'gross').reduce((t, i) => t + monthlyTakeHome(i), 0);
      const yearly = (basis: 'net' | 'gross') => inBase.filter((i) => i.basis === basis).reduce((t, i) => t + i.amount * PERIODS_PER_YEAR[i.frequency], 0);
      fill(root, 
        h('header', { class: 'page-head' }, h('h1', {}, t('Income')),
          h('button', { class: 'btn primary', onclick: () => incomeForm(ctx, undefined, draw, settings.baseCurrency) }, t('+ Add'))),
        list.length === 0
          ? h('div', { class: 'empty' }, h('p', {}, t('Add your paychecks and other regular income.')),
              h('p', { class: 'muted' }, t('This is used for budgets, forecasts and payoff plans.')),
              h('button', { class: 'btn', onclick: () => ctx.go('import') }, t('Import a pay stub instead')),
              h('p', { class: 'muted' }, t('A pay stub (nómina, recibo de nómina) fills in your pay, your real tax rate and how often you are paid.')))
          : h('section', { class: 'card stats' },
              takeHome ? h('div', {}, h('small', { class: 'muted' }, t('Monthly take-home')), h('strong', { class: 'big' }, ctx.money(takeHome, settings.baseCurrency)),
                h('small', { class: 'muted' }, estimated
                  ? t('includes about {amount} estimated from before-tax pay', { amount: ctx.money(estimated, settings.baseCurrency) })
                  : t('{amount} a year', { amount: ctx.money(yearly('net'), settings.baseCurrency) }))) : null,
              gross ? h('div', {}, h('small', { class: 'muted' }, t('Monthly before tax')), h('strong', { class: 'big' }, ctx.money(gross, settings.baseCurrency)), h('small', { class: 'muted' }, t('{amount} a year', { amount: ctx.money(yearly('gross'), settings.baseCurrency) }))) : null,
              otherCurrency ? h('small', { class: 'muted' }, tn(otherCurrency, '{n} income in another currency is not included.', '{n} incomes in other currencies are not included.')) : null),
        list.length ? h('section', { class: 'card' }, h('ul', { class: 'list' }, list.map((i) =>
          h('li', {}, h('button', { class: 'row', onclick: () => incomeForm(ctx, i, draw, settings.baseCurrency) },
            h('span', { class: 'row-main' }, h('strong', {}, i.name), h('small', { class: 'muted' }, `${incomeStatus(i, today)}${freqText(i)} · ${i.basis === 'net' ? t('take-home') : (i.deductionsPercent
              ? t('before tax, {pct}% tax, {ded}% other deductions', { pct: (i.taxPercent ?? DEFAULT_TAX_PERCENT).toLocaleString(locale()), ded: i.deductionsPercent.toLocaleString(locale()) })
              : t('before tax, {pct}% est. tax', { pct: (i.taxPercent ?? DEFAULT_TAX_PERCENT).toLocaleString(locale()) }))}`)),
            h('span', { class: 'amount pos' }, ctx.money(i.amount, i.currency))))))) : null,
      );
    };
    await draw();
  },
};
