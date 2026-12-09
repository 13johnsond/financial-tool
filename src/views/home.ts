import type { FeatureModule } from '../lib/module';
import { field, fill, h, select } from '../lib/dom';
import { CURRENCIES } from '../lib/currencies';
import { computeTotals, monthlyIncome } from '../lib/money';
import { installHint } from '../lib/install';
import { t, tn } from '../lib/i18n';

export const homeView: FeatureModule = {
  id: 'home',
  get title() { return t('Home'); },
  icon: '🏠',
  placement: 'tab',
  async render(root, ctx) {
    const [settings, accounts, incomes] = await Promise.all([ctx.db.settings(), ctx.db.all('accounts'), ctx.db.all('incomes')]);
    const cur = settings.baseCurrency;
    const tot = computeTotals(accounts, cur);
    const monthlyNet = incomes.filter((i) => i.currency === cur && i.basis === 'net').reduce((s, i) => s + monthlyIncome(i), 0);
    const m = (c: number) => ctx.money(c, cur);
    // First launch: pick the main currency up front. Not guessed from the region (people abroad often keep their home currency).
    const baseCurrencyPicker = () => {
      const sel = select('baseCurrency', CURRENCIES.map((c) => [c, c]), cur);
      sel.addEventListener('change', async () => { await ctx.db.saveSettings({ baseCurrency: sel.value }); ctx.toast(t('Main currency saved')); });
      return field(t('Main currency'), sel, t('Totals and budgets use this currency. You can change it any time in Settings.'));
    };
    const stat = (label: string, value: string, cls = '', sub?: string) =>
      h('div', { class: 'stat' }, h('small', { class: 'muted' }, label), h('strong', { class: `big ${cls}` }, value), sub ? h('small', { class: 'muted' }, sub) : null);

    fill(root, 
      h('header', { class: 'page-head' }, h('h1', {}, t('Overview'))),
      installHint(),
      accounts.length === 0
        ? h('section', { class: 'card welcome' },
            h('h2', {}, t('Welcome')),
            h('p', {}, t('Everything you enter is saved only on this device. Nothing is uploaded, and there are no accounts, ads or tracking.')),
            baseCurrencyPicker(),
            h('div', { class: 'actions' },
              h('button', { class: 'btn primary', onclick: () => ctx.go('accounts') }, t('Add an account')),
              h('button', { class: 'btn', onclick: () => ctx.go('income') }, t('Add income'))))
        : h('section', { class: 'card stats' },
            stat(t('Net worth'), m(tot.netWorth), tot.netWorth < 0 ? 'neg' : ''),
            stat(t('Cash'), m(tot.cash)),
            stat(t('Investments'), m(tot.investments)),
            stat(t('Credit card debt'), m(tot.cardDebt), tot.cardDebt > 0 ? 'neg' : '',
              tot.utilization !== null ? t('{pct}% of limits used', { pct: Math.round(tot.utilization * 100) }) : undefined),
            tot.otherDebt ? stat(t('Loans'), m(tot.otherDebt), 'neg') : null,
            monthlyNet ? stat(t('Monthly take-home'), m(monthlyNet)) : null,
            tot.monthlyInterest ? stat(t('Interest per month (est.)'), m(tot.monthlyInterest), 'neg', t('At current balances and APRs')) : null),
      tot.skipped ? h('p', { class: 'muted small' }, tn(tot.skipped, '{n} account in another currency is not in these totals.', '{n} accounts in other currencies are not in these totals.')) : null,
      tot.utilization !== null && tot.utilization > 0.3
        ? h('section', { class: 'card tip' }, h('strong', {}, t('Tip:') + ' '), t('Your cards are {pct}% used. Keeping this under 30% usually helps credit scores.', { pct: Math.round(tot.utilization * 100) }))
        : null,
    );
  },
};
