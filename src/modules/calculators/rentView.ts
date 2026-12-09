import type { FeatureModule } from '../../lib/module';
import { fill, h, field, moneyInput } from '../../lib/dom';
import { PERIODS_PER_YEAR } from '../../lib/money';
import { leaseCost, rentAffordability, rentAfterIncreases, splitRent, type SplitMethod } from './engine';
import { intInput, live, moneyValue, note, percentInput, readInt, readMoney, readPercent, segmented, stat } from './ui';

export const rentView: FeatureModule = {
  id: 'rent',
  title: 'Rent calculator',
  icon: '🏠',
  placement: 'more',
  async render(root, ctx) {
    const settings = await ctx.db.settings();
    const cur = settings.baseCurrency;
    const incomes = (await ctx.db.all('incomes')).filter((i) => i.currency === cur);
    const yearly = (basis: 'gross' | 'net') => incomes.filter((i) => i.basis === basis).reduce((s, i) => s + i.amount * PERIODS_PER_YEAR[i.frequency], 0);
    const cards = (await ctx.db.all('accounts')).filter((a) => (a.type === 'credit_card' || a.type === 'loan') && !a.archived && a.currency === cur);
    const minPayments = cards.reduce((s, a) => s + (a.minPayment ?? 0), 0);

    // ---- Affordability ----
    const gross = moneyInput('gross', moneyValue(yearly('gross')));
    const net = moneyInput('net', moneyValue(Math.round(yearly('net') / 12)));
    const debt = moneyInput('debt', moneyValue(minPayments));
    const extras = moneyInput('extras');
    const affordOut = h('div', {});
    const affordForm = h('form', { class: 'form card', novalidate: true },
      h('h2', {}, 'How much rent can I afford?'),
      field('Yearly income before tax', gross, incomes.length ? 'Filled in from your income. Change it if needed.' : undefined),
      h('div', { class: 'row2', style: 'grid-template-columns:1fr 1fr' }, field('Monthly take-home (optional)', net), field('Monthly debt payments', debt)),
      field('Utilities + renter’s insurance per month (optional)', extras),
      affordOut);
    live(affordForm, () => {
      const g = readMoney(gross, null), nm = readMoney(net, null), d = readMoney(debt), x = readMoney(extras);
      if (g === null || g <= 0 || d === null || x === null) { fill(affordOut, h('p', { class: 'muted' }, 'Enter your yearly income before tax.')); return; }
      const r = rentAffordability({ grossAnnualIncome: g, netMonthlyIncome: nm && nm > 0 ? nm : undefined, monthlyDebtPayments: d, monthlyHousingExtras: x });
      fill(affordOut,
        h('div', { class: 'stats' }, stat('Comfortable max rent', ctx.money(r.recommendedMax, cur), 'the most cautious rule below', 'pos')),
        h('ul', { class: 'calc-list', style: 'margin-top:12px' }, r.rules.map((rule) =>
          h('li', {}, h('span', {}, h('strong', {}, rule.label), h('br', {}), h('small', { class: 'muted' }, rule.explanation)), h('span', { class: 'amount' }, ctx.money(rule.maxRent, cur))))),
        r.recommendedMax <= 0 ? note('Debt payments use up the room these rules leave for rent. Paying down debt first would help.', 'danger') : null);
    });

    // ---- Lease cost ----
    const rent = moneyInput('rent');
    const months = intInput('months', 12);
    const free = intInput('free', 0);
    const monthly = moneyInput('monthlyExtras');
    const oneTime = moneyInput('oneTime');
    const deposit = moneyInput('deposit');
    const raise = percentInput('raise', undefined, '3');
    const leaseOut = h('div', {});
    const leaseForm = h('form', { class: 'form card', novalidate: true },
      h('h2', {}, 'What does this lease really cost?'),
      h('div', { class: 'row2', style: 'grid-template-columns:1fr 1fr' }, field('Monthly rent', rent), field('Lease length (months)', months)),
      h('div', { class: 'row2', style: 'grid-template-columns:1fr 1fr' }, field('Free months', free), field('Monthly extras', monthly, 'Parking, pet rent, utilities')),
      h('div', { class: 'row2', style: 'grid-template-columns:1fr 1fr' }, field('One-time fees', oneTime, 'Broker, application, move-in'), field('Security deposit', deposit)),
      field('Expected yearly rent increase % (optional)', raise),
      leaseOut);
    live(leaseForm, () => {
      const r = readMoney(rent, null), m = readInt(months, 1, 60, 12), f = readInt(free, 0, 60, 0);
      const me = readMoney(monthly), ot = readMoney(oneTime), dep = readMoney(deposit), inc = readPercent(raise, 0);
      if (r === null || r <= 0 || m === null || f === null || f > m || me === null || ot === null || dep === null || inc === null || inc > 100) {
        fill(leaseOut, h('p', { class: 'muted' }, 'Enter the monthly rent and lease length.')); return;
      }
      const c = leaseCost({ monthlyRent: r, leaseMonths: m, freeMonths: f, monthlyExtras: me, oneTimeCosts: ot, securityDeposit: dep });
      fill(leaseOut,
        h('div', { class: 'stats' },
          stat('True monthly cost', ctx.money(c.trueMonthlyCost, cur), 'rent + extras + fees, spread out', 'big'),
          stat('Net effective rent', ctx.money(c.netEffectiveRent, cur), f ? 'after free months' : undefined),
          stat('Cash to move in', ctx.money(c.upfrontCash, cur), 'first month + deposit + fees')),
        h('ul', { class: 'calc-list', style: 'margin-top:12px' },
          h('li', {}, h('span', {}, 'Total over the lease'), h('strong', {}, ctx.money(c.totalLeaseCost, cur))),
          inc > 0 ? [1, 2, 3].map((y) => h('li', {}, h('span', {}, `Rent after ${y} year${y > 1 ? 's' : ''} at +${inc}%`), h('strong', {}, ctx.money(rentAfterIncreases(r, inc, y), cur)))) : null));
    });

    // ---- Split ----
    const total = moneyInput('total');
    const how = segmented('how', [['equal', 'Equally'], ['income', 'By income'], ['roomSize', 'By room size']], 'equal');
    const people = h('div', { class: 'form' });
    const peopleRows: { name: HTMLInputElement; weight: HTMLInputElement }[] = [];
    const addPerson = () => {
      const i = peopleRows.length + 1;
      const row = { name: h('input', { name: `p${i}`, value: `Person ${i}`, autocomplete: 'off' }), weight: h('input', { name: `w${i}`, inputmode: 'decimal', placeholder: '' }) };
      peopleRows.push(row);
      people.append(h('div', { class: 'row2', style: 'grid-template-columns:1fr 1fr' }, field('Name', row.name), field('Income or room size', row.weight)));
    };
    addPerson(); addPerson();
    const splitOut = h('div', {});
    const splitForm = h('form', { class: 'form card', novalidate: true },
      h('h2', {}, 'Split rent with roommates'),
      field('Total monthly rent', total), field('Split', how), people,
      h('div', { class: 'actions' }, h('button', { type: 'button', class: 'btn', onclick: () => { addPerson(); computeSplit(); } }, '+ Add person')),
      splitOut);
    const computeSplit = () => {
      const t = readMoney(total, null);
      const kind = how.value as SplitMethod['kind'];
      people.querySelectorAll<HTMLElement>('.field:nth-child(2)').forEach((el) => { el.hidden = kind === 'equal'; });
      if (t === null || t <= 0) { fill(splitOut, h('p', { class: 'muted' }, 'Enter the total rent.')); return; }
      const weights = peopleRows.map((p) => Number(p.weight.value.replace(/[$,\s]/g, '')) || 0);
      if (kind !== 'equal' && weights.every((w) => w <= 0)) { fill(splitOut, h('p', { class: 'muted' }, kind === 'income' ? 'Enter each person’s income.' : 'Enter each room’s size.')); return; }
      const method: SplitMethod = kind === 'equal' ? { kind, people: peopleRows.length } : kind === 'income' ? { kind, incomes: weights } : { kind, squareFeet: weights };
      const shares = splitRent(t, method);
      fill(splitOut, h('ul', { class: 'calc-list' }, peopleRows.map((p, i) =>
        h('li', {}, h('span', {}, p.name.value || `Person ${i + 1}`), h('strong', { class: 'amount' }, ctx.money(shares[i] ?? 0, cur))))));
    };
    live(splitForm, computeSplit);

    affordForm.dispatchEvent(new Event('input'));
    leaseForm.dispatchEvent(new Event('input'));
    computeSplit();

    fill(root,
      h('header', { class: 'page-head' }, h('h1', {}, 'Rent calculator')),
      affordForm, leaseForm, splitForm,
      h('p', { class: 'hint' }, 'These are common rules of thumb, not lending rules. Landlords and cities set their own requirements.'));
  },
};
