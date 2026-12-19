import type { FeatureModule } from '../../lib/module';
import { fill, h, field, moneyInput } from '../../lib/dom';
import { isCurrentIncome, monthlyTakeHome, normalizeDecimal, PERIODS_PER_YEAR } from '../../lib/money';
import { locale, t, tn } from '../../lib/i18n';
import { todayLocal } from '../../lib/id';
import { leaseCost, rentAffordability, rentAfterIncreases, splitRent, type SplitMethod } from './engine';
import { rentRuleText } from './engineText';
import { intInput, live, moneyValue, note, percentInput, readInt, readMoney, readPercent, segmented, stat } from './ui';

export const rentView: FeatureModule = {
  id: 'rent',
  get title() { return t('Rent calculator'); },
  icon: '🏠',
  placement: 'more',
  async render(root, ctx) {
    const settings = await ctx.db.settings();
    const cur = settings.baseCurrency;
    const incomes = (await ctx.db.all('incomes')).filter((i) => i.currency === cur && isCurrentIncome(i, todayLocal()));
    const yearly = (basis: 'gross' | 'net') => incomes.filter((i) => i.basis === basis).reduce((s, i) => s + i.amount * PERIODS_PER_YEAR[i.frequency], 0);
    const cards = (await ctx.db.all('accounts')).filter((a) => (a.type === 'credit_card' || a.type === 'loan') && !a.archived && a.currency === cur && a.balance > 0);
    const minPayments = cards.reduce((s, a) => s + (a.minPayment ?? 0), 0);

    // ---- Affordability ----
    const gross = moneyInput('gross', moneyValue(yearly('gross')));
    const net = moneyInput('net', moneyValue(incomes.reduce((s, i) => s + monthlyTakeHome(i), 0)));
    const debt = moneyInput('debt', moneyValue(minPayments));
    const extras = moneyInput('extras');
    const affordOut = h('div', {});
    const affordForm = h('form', { class: 'form card', novalidate: true },
      h('h2', {}, t('How much rent can I afford?')),
      field(t('Yearly income before tax'), gross, incomes.length ? t('Filled in from your income. Change it if needed.') : undefined),
      h('div', { class: 'row2', style: 'grid-template-columns:1fr 1fr' }, field(t('Monthly take-home (optional)'), net), field(t('Monthly debt payments'), debt)),
      field(t('Utilities + renter’s insurance per month (optional)'), extras),
      affordOut);
    live(affordForm, () => {
      const g = readMoney(gross, null), nm = readMoney(net, null), d = readMoney(debt), x = readMoney(extras);
      if (g === null || g <= 0 || d === null || x === null) { fill(affordOut, h('p', { class: 'muted' }, t('Enter your yearly income before tax.'))); return; }
      const r = rentAffordability({ grossAnnualIncome: g, netMonthlyIncome: nm && nm > 0 ? nm : undefined, monthlyDebtPayments: d, monthlyHousingExtras: x });
      fill(affordOut,
        h('div', { class: 'stats' }, stat(t('Comfortable max rent'), ctx.money(r.recommendedMax, cur), t('the most cautious rule below'), 'pos')),
        h('ul', { class: 'calc-list', style: 'margin-top:12px' }, r.rules.map((rule) => {
          const text = rentRuleText(rule.id, rule.label, rule.explanation);
          return h('li', {}, h('span', {}, h('strong', {}, text.label), h('br', {}), h('small', { class: 'muted' }, text.explanation)), h('span', { class: 'amount' }, ctx.money(rule.maxRent, cur)));
        })),
        r.recommendedMax <= 0 ? note(t('Debt payments use up the room these rules leave for rent. Paying down debt first would help.'), 'danger') : null);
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
      h('h2', {}, t('What does this lease really cost?')),
      h('div', { class: 'row2', style: 'grid-template-columns:1fr 1fr' }, field(t('Monthly rent'), rent), field(t('Lease length (months)'), months)),
      h('div', { class: 'row2', style: 'grid-template-columns:1fr 1fr' }, field(t('Free months'), free), field(t('Monthly extras'), monthly, t('Parking, pet rent, utilities'))),
      h('div', { class: 'row2', style: 'grid-template-columns:1fr 1fr' }, field(t('One-time fees'), oneTime, t('Broker, application, move-in')), field(t('Security deposit'), deposit)),
      field(t('Expected yearly rent increase % (optional)'), raise),
      leaseOut);
    live(leaseForm, () => {
      const r = readMoney(rent, null), m = readInt(months, 1, 60, 12), f = readInt(free, 0, 60, 0);
      const me = readMoney(monthly), ot = readMoney(oneTime), dep = readMoney(deposit), inc = readPercent(raise, 0);
      if (r === null || r <= 0 || m === null || f === null || f > m || me === null || ot === null || dep === null || inc === null || inc > 100) {
        fill(leaseOut, h('p', { class: 'muted' }, t('Enter the monthly rent and lease length.'))); return;
      }
      const c = leaseCost({ monthlyRent: r, leaseMonths: m, freeMonths: f, monthlyExtras: me, oneTimeCosts: ot, securityDeposit: dep });
      fill(leaseOut,
        h('div', { class: 'stats' },
          stat(t('True monthly cost'), ctx.money(c.trueMonthlyCost, cur), t('rent + extras + fees, spread out'), 'big'),
          stat(t('Net effective rent'), ctx.money(c.netEffectiveRent, cur), f ? t('after free months') : undefined),
          stat(t('Cash to move in'), ctx.money(c.upfrontCash, cur), t('first month + deposit + fees'))),
        h('ul', { class: 'calc-list', style: 'margin-top:12px' },
          h('li', {}, h('span', {}, t('Total over the lease')), h('strong', {}, ctx.money(c.totalLeaseCost, cur))),
          inc > 0 ? [1, 2, 3].map((y) => h('li', {}, h('span', {}, tn(y, 'Rent after {n} year at +{pct}%', 'Rent after {n} years at +{pct}%', { pct: inc.toLocaleString(locale()) })), h('strong', {}, ctx.money(rentAfterIncreases(r, inc, y), cur)))) : null));
    });

    // ---- Split ----
    const total = moneyInput('total');
    const how = segmented('how', [['equal', t('Equally')], ['income', t('By income')], ['roomSize', t('By room size')]], 'equal');
    const people = h('div', { class: 'form' });
    const peopleRows: { name: HTMLInputElement; weight: HTMLInputElement }[] = [];
    const addPerson = () => {
      const i = peopleRows.length + 1;
      const row = { name: h('input', { name: `p${i}`, value: t('Person {n}', { n: i }), autocomplete: 'off' }), weight: h('input', { name: `w${i}`, inputmode: 'decimal', placeholder: '' }) };
      peopleRows.push(row);
      people.append(h('div', { class: 'row2', style: 'grid-template-columns:1fr 1fr' }, field(t('Name'), row.name), field(t('Income or room size'), row.weight)));
    };
    addPerson(); addPerson();
    const splitOut = h('div', {});
    const splitForm = h('form', { class: 'form card', novalidate: true },
      h('h2', {}, t('Split rent with roommates')),
      field(t('Total monthly rent'), total), field(t('Split'), how), people,
      h('div', { class: 'actions' }, h('button', { type: 'button', class: 'btn', onclick: () => { addPerson(); computeSplit(); } }, t('+ Add person'))),
      splitOut);
    const computeSplit = () => {
      const totalRent = readMoney(total, null);
      const kind = how.value as SplitMethod['kind'];
      people.querySelectorAll<HTMLElement>('.field:nth-child(2)').forEach((el) => { el.hidden = kind === 'equal'; });
      if (totalRent === null || totalRent <= 0) { fill(splitOut, h('p', { class: 'muted' }, t('Enter the total rent.'))); return; }
      const weights = peopleRows.map((p) => Number(normalizeDecimal(p.weight.value)) || 0);
      if (kind !== 'equal' && weights.every((w) => w <= 0)) { fill(splitOut, h('p', { class: 'muted' }, kind === 'income' ? t('Enter each person’s income.') : t('Enter each room’s size.'))); return; }
      const method: SplitMethod = kind === 'equal' ? { kind, people: peopleRows.length } : kind === 'income' ? { kind, incomes: weights } : { kind, squareFeet: weights };
      const shares = splitRent(totalRent, method);
      fill(splitOut, h('ul', { class: 'calc-list' }, peopleRows.map((p, i) =>
        h('li', {}, h('span', {}, p.name.value || t('Person {n}', { n: i + 1 })), h('strong', { class: 'amount' }, ctx.money(shares[i] ?? 0, cur))))));
    };
    live(splitForm, computeSplit);

    affordForm.dispatchEvent(new Event('input'));
    leaseForm.dispatchEvent(new Event('input'));
    computeSplit();

    fill(root,
      h('header', { class: 'page-head' }, h('h1', {}, t('Rent calculator'))),
      affordForm, leaseForm, splitForm,
      h('p', { class: 'hint' }, t('These are common rules of thumb, not lending rules. Landlords and cities set their own requirements.')));
  },
};
