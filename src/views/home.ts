import type { FeatureModule } from '../lib/module';
import { fill, h } from '../lib/dom';
import { computeTotals, monthlyIncome } from '../lib/money';
import { installHint } from '../lib/install';

export const homeView: FeatureModule = {
  id: 'home',
  title: 'Home',
  icon: '🏠',
  placement: 'tab',
  async render(root, ctx) {
    const [settings, accounts, incomes] = await Promise.all([ctx.db.settings(), ctx.db.all('accounts'), ctx.db.all('incomes')]);
    const cur = settings.baseCurrency;
    const t = computeTotals(accounts, cur);
    const monthlyNet = incomes.filter((i) => i.currency === cur && i.basis === 'net').reduce((s, i) => s + monthlyIncome(i), 0);
    const m = (c: number) => ctx.money(c, cur);
    const stat = (label: string, value: string, cls = '', sub?: string) =>
      h('div', { class: 'stat' }, h('small', { class: 'muted' }, label), h('strong', { class: `big ${cls}` }, value), sub ? h('small', { class: 'muted' }, sub) : null);

    fill(root, 
      h('header', { class: 'page-head' }, h('h1', {}, 'Overview')),
      installHint(),
      accounts.length === 0
        ? h('section', { class: 'card welcome' },
            h('h2', {}, 'Welcome'),
            h('p', {}, 'Everything you enter is saved only on this device. Nothing is uploaded, and there are no accounts, ads or tracking.'),
            h('div', { class: 'actions' },
              h('button', { class: 'btn primary', onclick: () => ctx.go('accounts') }, 'Add an account'),
              h('button', { class: 'btn', onclick: () => ctx.go('income') }, 'Add income')))
        : h('section', { class: 'card stats' },
            stat('Net worth', m(t.netWorth), t.netWorth < 0 ? 'neg' : ''),
            stat('Cash', m(t.cash)),
            stat('Investments', m(t.investments)),
            stat('Credit card debt', m(t.cardDebt), t.cardDebt > 0 ? 'neg' : '',
              t.utilization !== null ? `${Math.round(t.utilization * 100)}% of limits used` : undefined),
            t.otherDebt ? stat('Loans', m(t.otherDebt), 'neg') : null,
            monthlyNet ? stat('Monthly take-home', m(monthlyNet)) : null,
            t.monthlyInterest ? stat('Interest per month (est.)', m(t.monthlyInterest), 'neg', 'At current balances and APRs') : null),
      t.skipped ? h('p', { class: 'muted small' }, `${t.skipped} account(s) in other currencies are not in these totals.`) : null,
      t.utilization !== null && t.utilization > 0.3
        ? h('section', { class: 'card tip' }, h('strong', {}, 'Tip: '), `Your cards are ${Math.round(t.utilization * 100)}% used. Keeping this under 30% usually helps credit scores.`)
        : null,
    );
  },
};
