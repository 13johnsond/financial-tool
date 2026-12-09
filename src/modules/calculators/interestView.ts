import type { FeatureModule } from '../../lib/module';
import { fill, h, field, moneyInput, select } from '../../lib/dom';
import { interestForCycle, type AccrualMethod } from './engine';
import { locale, t } from '../../lib/i18n';
import { intInput, live, moneyValue, note, percentInput, readInt, readMoney, readPercent, stat } from './ui';

export const interestView: FeatureModule = {
  id: 'card-interest',
  get title() { return t('Card interest'); },
  icon: '💳',
  placement: 'more',
  async render(root, ctx) {
    const settings = await ctx.db.settings();
    const cards = (await ctx.db.all('accounts')).filter((a) => a.type === 'credit_card' && !a.archived);
    const cur = settings.baseCurrency;

    const pick = select('card', [['', t('Type my own numbers')], ...cards.map((c) => [c.id, c.name] as [string, string])], cards[0]?.id ?? '');
    const balance = moneyInput('balance', moneyValue(cards[0]?.balance));
    const apr = percentInput('apr', cards[0]?.apr, '24.99');
    const days = intInput('days', 30);
    const method = select('method', [['averageDailyBalance', t('Average daily balance')], ['dailyCompound', t('Daily compounding')]], 'averageDailyBalance');
    const purchase = moneyInput('purchase');
    const purchaseDay = intInput('purchaseDay', undefined, t('Day #'));
    const payment = moneyInput('payment');
    const paymentDay = intInput('paymentDay', undefined, t('Day #'));
    const grace = h('input', { type: 'checkbox', name: 'grace' });
    const out = h('section', { class: 'card' });

    pick.addEventListener('change', () => {
      const c = cards.find((x) => x.id === pick.value);
      if (c) { balance.value = moneyValue(c.balance); apr.value = c.apr === undefined ? '' : String(c.apr); }
    });

    const form = h('form', { class: 'form card', novalidate: true },
      cards.length ? field(t('Card'), pick) : null,
      h('div', { class: 'row2' }, field(t('Balance at start of cycle'), balance), field(t('APR %'), apr)),
      h('div', { class: 'row2' }, field(t('Days in billing cycle'), days), field(t('Method'), method, t('Your card agreement says which one.'))),
      h('p', { class: 'calc-section-title' }, t('During the cycle (optional)')),
      h('div', { class: 'row2' }, field(t('New purchases'), purchase), field(t('On day'), purchaseDay)),
      h('div', { class: 'row2' }, field(t('Payment'), payment), field(t('On day'), paymentDay)),
      h('label', { class: 'switch' }, grace, h('span', {}, t('I paid last statement in full and will pay this one in full')),
        h('small', { class: 'hint' }, t('Then the grace period applies and purchases are not charged interest.'))),
    );

    const compute = () => {
      const bal = readMoney(balance), rate = readPercent(apr, null), d = readInt(days, 1, 62, 30);
      const p = readMoney(purchase), pd = readInt(purchaseDay, 1, 62, 1);
      const pay = readMoney(payment), payd = readInt(paymentDay, 1, 62, 1);
      if (bal === null || rate === null || rate > 100 || d === null || p === null || pay === null || pd === null || payd === null) {
        fill(out, h('p', { class: 'muted' }, t('Enter a balance and an APR to see the interest.')));
        return;
      }
      const txns = [];
      if (p) txns.push({ day: Math.min(pd, d) - 1, amount: p });
      if (pay) txns.push({ day: Math.min(payd, d) - 1, amount: -pay });
      const r = interestForCycle({ startingBalance: bal, apr: rate, cycleDays: d, transactions: txns, method: method.value as AccrualMethod, gracePeriodApplies: grace.checked });
      const yearly = interestForCycle({ startingBalance: bal, apr: rate, cycleDays: 30, method: method.value as AccrualMethod }).interest * 12;
      fill(out,
        h('h2', {}, t('This cycle')),
        h('div', { class: 'stats' },
          stat(t('Interest charged'), ctx.money(r.interest, cur), undefined, r.interest ? 'neg' : ''),
          stat(t('Average daily balance'), ctx.money(r.averageDailyBalance, cur)),
          stat(t('New balance'), ctx.money(r.endingBalance, cur))),
        h('ul', { class: 'calc-list', style: 'margin-top:12px' },
          h('li', {}, h('span', {}, t('Daily rate')), h('strong', {}, `${(r.dailyPeriodicRate * 100).toLocaleString(locale(), { minimumFractionDigits: 5, maximumFractionDigits: 5 })}%`)),
          h('li', {}, h('span', {}, t('If this balance sits for a year')), h('strong', { class: 'neg' }, t('about {amount} in interest', { amount: ctx.money(yearly, cur) })))),
        grace.checked ? note(t('No interest because the grace period applies. Carrying any balance past the due date ends it.')) : null,
      );
    };
    live(form, compute);
    pick.addEventListener('change', compute);
    compute();

    fill(root,
      h('header', { class: 'page-head' }, h('h1', {}, t('Card interest'))),
      h('p', { class: 'muted' }, t('See how much interest a credit card charges in one billing cycle.')),
      form, out);
  },
};
