import type { FeatureModule } from '../../lib/module';
import { fill, h, field, moneyInput, select } from '../../lib/dom';
import { t } from '../../lib/i18n';
import { compactMoney, lineChart } from '../../lib/charts';
import { balanceTransfer } from './engine';
import { duration, intInput, live, monthLabel, moneyValue, note, percentInput, readInt, readMoney, readPercent, stat } from './ui';

export const transferView: FeatureModule = {
  id: 'balance-transfer',
  get title() { return t('Balance transfer'); },
  icon: '🔁',
  placement: 'more',
  async render(root, ctx) {
    const settings = await ctx.db.settings();
    const cur = settings.baseCurrency;
    const cards = (await ctx.db.all('accounts'))
      .filter((a) => a.type === 'credit_card' && !a.archived && a.balance > 0 && a.currency === cur)
      .sort((a, b) => (b.apr ?? 0) - (a.apr ?? 0));
    const first = cards[0];

    const pick = select('card', [['', t('Type my own numbers')], ...cards.map((c) => [c.id, c.name] as [string, string])], first?.id ?? '');
    const balance = moneyInput('balance', moneyValue(first?.balance));
    const apr = percentInput('apr', first?.apr, '24.99');
    const fee = percentInput('fee', 3);
    const minFee = moneyInput('minFee', '', '0.00');
    const promoApr = percentInput('promoApr', 0);
    const promoMonths = intInput('promoMonths', 18);
    const goTo = percentInput('goTo', first?.apr, '24.99');
    const pay = moneyInput('pay', first ? moneyValue(Math.ceil(first.balance / 18 / 100) * 100) : '');
    const out = h('div', {});

    pick.addEventListener('change', () => {
      const c = cards.find((x) => x.id === pick.value);
      if (c) { balance.value = moneyValue(c.balance); apr.value = c.apr === undefined ? '' : String(c.apr); }
    });

    const form = h('form', { class: 'form', novalidate: true },
      h('section', { class: 'card form' }, h('h2', {}, t('The card you have now')),
        cards.length ? field(t('Card'), pick) : null,
        h('div', { class: 'row2', style: 'grid-template-columns:1fr 1fr' }, field(t('Balance to move'), balance), field(t('APR %'), apr))),
      h('section', { class: 'card form' }, h('h2', {}, t('The transfer offer')),
        h('div', { class: 'row2', style: 'grid-template-columns:1fr 1fr' },
          field(t('Transfer fee %'), fee, t('Usually 3% to 5%')), field(t('Smallest fee'), minFee, t('Optional. Some offers charge at least $5 or $10.'))),
        field(t('Intro APR %'), promoApr),
        h('div', { class: 'row2', style: 'grid-template-columns:1fr 1fr' },
          field(t('Intro months'), promoMonths), field(t('APR after the intro'), goTo))),
      h('section', { class: 'card form' }, field(t('What you will pay each month'), pay, t('The same amount is used for both choices.'))),
    );

    const compute = () => {
      const b = readMoney(balance, null), a = readPercent(apr, null), f = readPercent(fee, 0), mf = readMoney(minFee), pa = readPercent(promoApr, 0);
      const pm = readInt(promoMonths, 1, 60), g = readPercent(goTo, null), p = readMoney(pay, null);
      if (b === null || b <= 0 || a === null || a > 100 || f === null || f > 100 || mf === null || mf < 0 || pa === null || pa > 100 || pm === null || g === null || g > 100 || p === null || p <= 0) {
        fill(out, h('section', { class: 'card' }, h('p', { class: 'muted' }, t('Fill in the balance, both APRs, the intro months and a monthly payment.'))));
        return;
      }
      const r = balanceTransfer({ balance: b, currentApr: a, feePercent: f, minimumFee: mf, promoApr: pa, promoMonths: pm, goToApr: g, monthlyPayment: p });
      const stayCost = r.stay.totalInterest, moveCost = r.transfer.totalInterest + r.fee;
      const verdict = !r.transfer.paidOff
        ? note(t('At this payment the transferred balance is never paid off. Pay more each month.'), 'danger')
        : !r.stay.paidOff || r.saves > 0
          ? h('div', { class: 'stats' }, stat(t('The transfer saves you'), r.stay.paidOff ? ctx.money(r.saves, cur) : t('a lot'), t('after the {fee} fee', { fee: ctx.money(r.fee, cur) }), 'pos'))
          : h('div', { class: 'stats' }, stat(t('The transfer costs you more'), ctx.money(-r.saves, cur), t('the {fee} fee is more than the interest it saves', { fee: ctx.money(r.fee, cur) }), 'neg'));
      fill(out,
        h('section', { class: 'card' }, h('h2', {}, t('Is it worth it?')), verdict,
          r.balanceWhenPromoEnds > 0
            ? note(t('You would still owe {amount} when the intro rate ends, and that starts charging {apr}%. Pay {pay} a month to clear it in time.', { amount: ctx.money(r.balanceWhenPromoEnds, cur), apr: g, pay: ctx.money(r.paymentToClearDuringPromo, cur) }), 'danger')
            : note(t('You clear it before the intro rate ends ({month}).', { month: monthLabel(pm) }))),
        h('section', { class: 'card' }, h('h2', {}, t('Compare')),
          h('ul', { class: 'calc-list' },
            h('li', {}, h('span', {}, t('Keep it where it is')), h('span', { class: 'amount' }, r.stay.paidOff ? `${duration(r.stay.months)} · ${t('{amount} interest', { amount: ctx.money(stayCost, cur) })}` : t('never paid off'))),
            h('li', {}, h('span', {}, t('Transfer it')), h('span', { class: 'amount' }, r.transfer.paidOff ? `${duration(r.transfer.months)} · ${t('{amount} interest + fee', { amount: ctx.money(moveCost, cur) })}` : t('never paid off'))),
            h('li', {}, h('span', {}, t('To be done before the intro ends')), h('span', { class: 'amount' }, t('{amount} a month', { amount: ctx.money(r.paymentToClearDuringPromo, cur) })))),
          h('small', { class: 'hint' }, t('Check the offer’s terms. New purchases on the new card may not get the intro rate, and store-card “no interest if paid in full” deals can charge all the back interest if anything is left.'))),
        balanceChart());

      function balanceChart(): HTMLElement {
        // Balance left each month for both choices, up to 10 years.
        const span = Math.min(120, Math.max(r.stay.months, r.transfer.months));
        const line = (start: number, rows: { month: number; endingBalance: number }[]) =>
          [start, ...Array.from({ length: span }, (_, i) => Math.max(0, rows.find((x) => x.month === i + 1)?.endingBalance ?? 0))];
        return h('section', { class: 'card' }, h('h2', {}, t('Balance over time')),
          lineChart({
            series: [{ name: t('Transfer it'), values: line(r.transferredBalance, r.transfer.schedule), slot: 1 },
              { name: t('Keep it where it is'), values: line(b!, r.stay.schedule), slot: 2 }],
            labels: Array.from({ length: span + 1 }, (_, i) => monthLabel(i)),
            format: (v) => ctx.money(v, cur), formatAxis: (v) => compactMoney(v, cur),
            markers: pm! <= span ? [{ index: pm!, label: t('Intro rate ends {month}', { month: monthLabel(pm!) }) }] : [],
            label: t('Balance left each month, transferring or keeping the card'),
          }));
      }
    };
    live(form, compute);
    compute();

    fill(root,
      h('header', { class: 'page-head' }, h('h1', {}, t('Balance transfer'))),
      h('p', { class: 'muted' }, t('See if moving a card balance to a 0% intro offer is worth the fee.')),
      form, out);
  },
};
