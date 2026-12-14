import type { AppContext, FeatureModule } from '../../lib/module';
import { compactMoney, lineChart } from '../../lib/charts';
import { fill, h, field, moneyInput } from '../../lib/dom';
import { planMultipleCards, type CardInput, type MultiPlanResult, type PromoRate, type Strategy } from './engine';
import { t } from '../../lib/i18n';
import type { MinimumPaymentRule } from '../../lib/types';
import { describeMinimumRule, ruleFor } from '../../lib/minimumRule';
import { engineText } from './engineText';
import { duration, intInput, live, monthLabel, moneyValue, note, percentInput, readInt, readMoney, readPercent, segmented, stat, table } from './ui';

/** Saved in the settings store so the forecast can use the same plan. */
export const PAYOFF_PLAN_KEY = 'calc.payoffPlan';
/** promos: intro rates the user entered here, by account id, so the forecast can use them too. */
export interface SavedPayoffPlan { monthlyBudget: number; strategy: Strategy; promos?: Record<string, PromoRate>; savedMonth?: string }

const thisMonth = (d = new Date()) => `${d.getFullYear()}-${String(d.getMonth() + 1).padStart(2, '0')}`;

/** Saved intro rates with the months that have passed since saving taken off (expired ones dropped). */
export function currentPromos(plan: SavedPayoffPlan | null, now = new Date()): Record<string, PromoRate> {
  if (!plan?.promos) return {};
  const [y, m] = (plan.savedMonth ?? thisMonth(now)).split('-').map(Number);
  const passed = (now.getFullYear() * 12 + now.getMonth() + 1) - (y! * 12 + m!);
  const out: Record<string, PromoRate> = {};
  for (const [id, p] of Object.entries(plan.promos)) if (p.months - passed > 0) out[id] = { apr: p.apr, months: p.months - passed };
  return out;
}

/** Smallest monthly budget (to the dollar) that clears every card within `months`. */
export function budgetForMonths(cards: CardInput[], months: number): number | null {
  let lo = 0, hi = cards.reduce((s, c) => s + c.balance, 0) + 100;
  if (planMultipleCards(cards, hi, 'avalanche').months > months) return null;
  while (hi - lo > 100) {
    const mid = Math.floor((lo + hi) / 2);
    if (planMultipleCards(cards, mid, 'avalanche').months <= months) hi = mid; else lo = mid;
  }
  return Math.ceil(hi / 100) * 100;
}

interface Row { id: string; rule: MinimumPaymentRule; fromAccount: boolean; name: HTMLInputElement; balance: HTMLInputElement; apr: HTMLInputElement; promoApr: HTMLInputElement; promoMonths: HTMLInputElement; el: HTMLElement }

export const payoffView: FeatureModule = {
  id: 'card-payoff',
  get title() { return t('Card payoff plan'); },
  icon: '🎯',
  placement: 'more',
  async render(root, ctx: AppContext) {
    const settings = await ctx.db.settings();
    const cur = settings.baseCurrency;
    const accounts = (await ctx.db.all('accounts')).filter((a) => a.type === 'credit_card' && !a.archived && a.balance > 0 && a.currency === cur);
    const saved = await ctx.db.getSetting<SavedPayoffPlan | null>(PAYOFF_PLAN_KEY, null);

    const rows: Row[] = [];
    const list = h('div', {});
    const addRow = (id: string, name: string, balance?: number, apr?: number, rule?: MinimumPaymentRule) => {
      const r: Row = {
        id, rule: rule ?? ruleFor(undefined), fromAccount: !!rule,
        name: h('input', { name: `name-${id}`, value: name, placeholder: t('Card name'), autocomplete: 'off' }),
        balance: moneyInput(`bal-${id}`, moneyValue(balance)),
        apr: percentInput(`apr-${id}`, apr, '24.99'),
        promoApr: percentInput(`promoApr-${id}`, undefined, '0'),
        promoMonths: intInput(`promoMonths-${id}`, undefined, t('e.g. 12')),
        el: h('div', { class: 'calc-card-row' }),
      };
      const remove = h('button', { type: 'button', class: 'icon-btn calc-remove', 'aria-label': t('Remove card'), onclick: () => { rows.splice(rows.indexOf(r), 1); r.el.remove(); compute(); } }, '✕');
      fill(r.el, h('div', { class: 'row3', style: 'grid-template-columns: 1fr 1.1fr .9fr auto; gap:8px; align-items:end' },
        field(t('Card'), r.name), field(t('Balance'), r.balance), field(t('APR %'), r.apr), remove),
        h('details', { class: 'calc-promo' }, h('summary', {}, t('Has a 0% or intro rate?')),
          h('div', { class: 'row2', style: 'grid-template-columns:1fr 1fr' },
            field(t('Intro APR %'), r.promoApr), field(t('Months left at that rate'), r.promoMonths))),
        h('small', { class: 'hint' }, t('Minimum: {rule}', { rule: describeMinimumRule(r.rule, (c) => ctx.money(c, cur)) }),
          r.fromAccount ? ` · ${t('change it on the card in Accounts')}` : ` · ${t('a common rule; your card may differ')}`));
      rows.push(r);
      list.append(r.el);
    };
    const savedPromos = currentPromos(saved);
    for (const a of accounts) {
      addRow(a.id, a.name, a.balance, a.apr, ruleFor(a));
      const p = savedPromos[a.id], r = rows[rows.length - 1]!;
      if (p) { r.promoApr.value = String(p.apr); r.promoMonths.value = String(p.months); r.el.querySelector('details')!.open = true; }
    }
    if (!rows.length) addRow('manual-1', t('Card {n}', { n: 1 }));
    let n = rows.length;

    const budget = moneyInput('budget', moneyValue(saved?.monthlyBudget));
    const strategy = segmented('strategy', [['avalanche', t('Highest APR first')], ['snowball', t('Smallest balance first')]], saved?.strategy ?? 'avalanche');
    const target = intInput('target', undefined, t('e.g. 24'));
    const out = h('div', {});

    // "What if I pay more?" lives outside the results so dragging the slider never rebuilds it.
    const extra = h('input', { type: 'range', name: 'extra', min: 0, max: 50000, step: 1000, value: 5000, 'aria-label': t('Extra each month') });
    const extraOut = h('div', {});
    const whatIf = h('section', { class: 'card' }, h('h2', {}, t('What if I pay more?')), extra, extraOut);
    let last: { cards: CardInput[]; budget: number; strategy: Strategy; plan: MultiPlanResult } | null = null;
    const updateWhatIf = () => {
      if (!last) return;
      const more = Number(extra.value);
      const alt = planMultipleCards(last.cards, last.budget + more, last.strategy);
      const base = last.plan;
      fill(extraOut,
        h('p', {}, t('Paying {amount} more each month ({total} in total):', { amount: ctx.money(more, cur), total: ctx.money(last.budget + more, cur) })),
        more === 0 ? h('p', { class: 'muted' }, t('Slide to see what a little extra does.'))
          : !alt.paidOff ? note(alt.warning ? engineText(alt.warning) : t('This plan does not pay off the cards.'), 'danger')
          : h('div', { class: 'stats' },
              stat(t('Debt-free'), monthLabel(alt.months), base.paidOff && base.months > alt.months ? t('{time} sooner', { time: duration(base.months - alt.months) }) : t('in {time}', { time: duration(alt.months) }), 'pos'),
              stat(t('Interest saved'), ctx.money(base.paidOff ? Math.max(0, base.totalInterest - alt.totalInterest) : 0, cur), t('{amount} interest', { amount: ctx.money(alt.totalInterest, cur) }), 'pos')),
        h('div', { class: 'actions' }, more ? h('button', { type: 'button', class: 'btn', onclick: () => { budget.value = moneyValue(last!.budget + more); extra.value = '0'; compute(); } }, t('Use {amount} a month', { amount: ctx.money(last.budget + more, cur) })) : null));
    };
    extra.addEventListener('input', updateWhatIf);

    const form = h('form', { class: 'form', novalidate: true },
      h('section', { class: 'card' }, h('h2', {}, t('Your cards')), list,
        h('div', { class: 'actions' }, h('button', { type: 'button', class: 'btn', onclick: () => { addRow(`manual-${++n}`, t('Card {n}', { n })); compute(); } }, t('+ Add a card'))),
        accounts.length ? h('small', { class: 'hint' }, t('Filled in from your accounts. Changes here are only for this plan.')) : null),
      h('section', { class: 'card form' },
        field(t('How much can you put toward cards each month?'), budget, t('Every card gets its minimum. Anything extra goes to one card at a time.')),
        field(t('Pay extra to'), strategy),
        field(t('Or: be debt-free in how many months?'), target)),
    );

    const readCards = (): CardInput[] | string => {
      const cards: CardInput[] = [];
      for (const r of rows) {
        const b = readMoney(r.balance, null), a = readPercent(r.apr, null);
        if (b === null && a === null) continue;
        if (b === null || b <= 0) return r.name.value ? t('Enter a balance for {card}.', { card: r.name.value }) : t('Enter a balance for each card.');
        if (a === null || a > 100) return r.name.value ? t('Enter the APR for {card}, e.g. 24.99', { card: r.name.value }) : t('Enter the APR for each card, e.g. 24.99');
        const pa = readPercent(r.promoApr, 0), pm = readInt(r.promoMonths, 0, 60, 0);
        if (pa === null || pa > 100 || pm === null) return t('Check the intro rate for {card}.', { card: r.name.value || t('Card') });
        cards.push({ id: r.id, name: r.name.value.trim() || t('Card'), balance: b, apr: a, promo: pm > 0 ? { apr: pa, months: pm } : undefined, minimumRule: r.rule });
      }
      return cards.length ? cards : t('Add at least one card balance and APR.');
    };

    const compute = () => {
      const cards = readCards();
      if (typeof cards === 'string') { fill(out, h('section', { class: 'card' }, h('p', { class: 'muted' }, cards))); return; }
      const name = (id: string) => cards.find((c) => c.id === id)?.name ?? id;
      const minOnly = planMultipleCards(cards, 0, 'avalanche');
      const firstMin = minOnly.monthlyPayments[0] ?? 0;
      const tMonths = readInt(target, 1, 600);
      const needed = tMonths ? budgetForMonths(cards, tMonths) : null;
      const b = readMoney(budget, null);
      const parts: (Node | null)[] = [];

      if (tMonths) {
        parts.push(h('section', { class: 'card' }, h('h2', {}, t('Debt-free in {time}', { time: duration(tMonths) })),
          needed === null ? h('p', {}, t('That is not possible even paying everything at once.'))
            : h('p', {}, t('Pay about'), ' ', h('strong', {}, ctx.money(needed, cur)), ' ', t('a month in total (highest APR first).'),
              h('button', { type: 'button', class: 'btn', style: 'margin-left:8px', onclick: () => { budget.value = moneyValue(needed); compute(); } }, t('Use this')))));
      }

      if (b === null || b <= 0) {
        parts.push(h('section', { class: 'card' }, h('p', {}, t('Minimum payments this month add up to about {amount}.', { amount: ctx.money(firstMin, cur) })),
          h('p', { class: 'muted' }, t('Enter a monthly amount above to see your plan.'))));
        fill(out, ...parts);
        return;
      }

      const strat = strategy.value as Strategy;
      const plan = planMultipleCards(cards, b, strat);
      const other = planMultipleCards(cards, b, strat === 'avalanche' ? 'snowball' : 'avalanche');
      last = { cards, budget: b, strategy: strat, plan };
      extra.max = String(Math.max(50000, Math.ceil(b / 2 / 1000) * 1000));
      const resultCard = (p: MultiPlanResult) => p.paidOff
        ? h('div', { class: 'stats' },
            stat(t('Debt-free'), monthLabel(p.months), t('in {time}', { time: duration(p.months) }), 'pos'),
            stat(t('Interest you will pay'), ctx.money(p.totalInterest, cur), undefined, 'neg'),
            stat(t('Total paid'), ctx.money(p.totalPaid, cur)))
        : note(p.warning ? engineText(p.warning) : t('This plan does not pay off the cards.'), 'danger');

      parts.push(h('section', { class: 'card' }, h('h2', {}, t('Your plan')), resultCard(plan),
        plan.warning && plan.paidOff ? note(t('Your minimums this month are about {min}, which is more than {amount}. The plan pays the minimums anyway.', { min: ctx.money(firstMin, cur), amount: ctx.money(b, cur) }), 'danger') : null,
        h('div', { class: 'actions' }, h('button', { type: 'button', class: 'btn primary', onclick: async () => {
          const promos = Object.fromEntries(cards.filter((c) => c.promo).map((c) => [c.id, c.promo!]));
          await ctx.db.setSetting(PAYOFF_PLAN_KEY, { monthlyBudget: b, strategy: strat, promos, savedMonth: thisMonth() } satisfies SavedPayoffPlan);
          ctx.toast(t('Plan saved. The forecast will use it.'));
        } }, t('Save plan for forecast')))));

      updateWhatIf();
      parts.push(whatIf);
      parts.push(h('section', { class: 'card' }, h('h2', {}, t('Compare')),
        h('ul', { class: 'calc-list' },
          [[strat === 'avalanche' ? t('Highest APR first') : t('Smallest balance first'), plan], [strat === 'avalanche' ? t('Smallest balance first') : t('Highest APR first'), other], [t('Minimum payments only'), minOnly]].map(([label, p]) => {
            const r = p as MultiPlanResult;
            return h('li', {}, h('span', {}, label as string),
              h('span', { class: 'amount' }, r.paidOff ? `${duration(r.months)} · ${t('{amount} interest', { amount: ctx.money(r.totalInterest, cur) })}` : t('never paid off')));
          })),
        minOnly.paidOff && plan.paidOff && minOnly.totalInterest > plan.totalInterest
          ? note(t('Your plan saves {amount} in interest compared with paying only the minimums.', { amount: ctx.money(minOnly.totalInterest - plan.totalInterest, cur) })) : null,
        h('small', { class: 'hint' }, t('Minimums follow each card’s rule, shown under the card above. Set the rule for your cards in Accounts.'))));

      if (plan.paidOff) {
        // Balance left over time: your plan vs. minimums only, over the months your plan takes.
        const start = cards.reduce((sum, c) => sum + c.balance, 0);
        const span = plan.months;
        const yourLine = [start, ...plan.monthlyBalances.slice(0, span)];
        const minLine = [start, ...Array.from({ length: span }, (_, i) => minOnly.monthlyBalances[i] ?? 0)];
        const stillOwed = minLine[minLine.length - 1] ?? 0;
        parts.push(h('section', { class: 'card' }, h('h2', {}, t('Balance over time')),
          lineChart({
            series: [{ name: t('Your plan'), values: yourLine, slot: 1 }, { name: t('Minimum payments only'), values: minLine, slot: 2 }],
            labels: yourLine.map((_, i) => monthLabel(i)),
            format: (v) => ctx.money(v, cur), formatAxis: (v) => compactMoney(v, cur),
            markers: [{ index: span, label: t('Debt-free {month}', { month: monthLabel(span) }) }],
            label: t('Card balances falling to zero by {month}', { month: monthLabel(span) }),
          }),
          stillOwed > 0 ? h('p', { class: 'small muted' }, t('Paying only the minimums, you would still owe {amount} then.', { amount: ctx.money(stillOwed, cur) })) : null));
        parts.push(h('section', { class: 'card' }, h('h2', {}, t('Payoff order')),
          h('ul', { class: 'calc-list' }, [...plan.order].sort((x, y) => (plan.cards.find((c) => c.id === x)!.paidOffMonth ?? 0) - (plan.cards.find((c) => c.id === y)!.paidOffMonth ?? 0)).map((id) => {
            const c = plan.cards.find((x) => x.id === id)!;
            return h('li', {}, h('span', {}, name(id)), h('span', { class: 'amount' }, `${monthLabel(c.paidOffMonth ?? c.months)} · ${t('{amount} interest', { amount: ctx.money(c.totalInterest, cur) })}`));
          }))));
        parts.push(h('section', { class: 'card' }, h('h2', {}, t('Month by month')),
          table([t('Month'), t('Paid'), t('Interest'), t('Left')], plan.monthlyPayments.map((p, i) => [
            monthLabel(i + 1), ctx.money(p, cur),
            ctx.money(plan.cards.reduce((s, c) => s + (c.schedule.find((r) => r.month === i + 1)?.interest ?? 0), 0), cur),
            ctx.money(plan.monthlyBalances[i] ?? 0, cur)]))));
      }
      fill(out, ...parts);
    };
    live(form, compute);
    compute();

    fill(root,
      h('header', { class: 'page-head' }, h('h1', {}, t('Card payoff plan'))),
      h('p', { class: 'muted' }, t('Pick a monthly amount and see when your cards are paid off and how much interest you pay.')),
      form, out);
  },
};
