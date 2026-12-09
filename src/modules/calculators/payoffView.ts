import type { AppContext, FeatureModule } from '../../lib/module';
import { fill, h, field, moneyInput } from '../../lib/dom';
import { planMultipleCards, type CardInput, type MultiPlanResult, type Strategy } from './engine';
import { duration, intInput, live, monthLabel, moneyValue, note, percentInput, readInt, readMoney, readPercent, segmented, stat, table } from './ui';

/** Saved in the settings store so the forecast can use the same plan. */
export const PAYOFF_PLAN_KEY = 'calc.payoffPlan';
export interface SavedPayoffPlan { monthlyBudget: number; strategy: Strategy }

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

interface Row { id: string; name: HTMLInputElement; balance: HTMLInputElement; apr: HTMLInputElement; el: HTMLElement }

export const payoffView: FeatureModule = {
  id: 'card-payoff',
  title: 'Card payoff plan',
  icon: '🎯',
  placement: 'more',
  async render(root, ctx: AppContext) {
    const settings = await ctx.db.settings();
    const cur = settings.baseCurrency;
    const accounts = (await ctx.db.all('accounts')).filter((a) => a.type === 'credit_card' && !a.archived && a.balance > 0 && a.currency === cur);
    const saved = await ctx.db.getSetting<SavedPayoffPlan | null>(PAYOFF_PLAN_KEY, null);

    const rows: Row[] = [];
    const list = h('div', {});
    const addRow = (id: string, name: string, balance?: number, apr?: number) => {
      const r: Row = {
        id,
        name: h('input', { name: `name-${id}`, value: name, placeholder: 'Card name', autocomplete: 'off' }),
        balance: moneyInput(`bal-${id}`, moneyValue(balance)),
        apr: percentInput(`apr-${id}`, apr, '24.99'),
        el: h('div', {}),
      };
      const remove = h('button', { type: 'button', class: 'icon-btn calc-remove', 'aria-label': 'Remove card', onclick: () => { rows.splice(rows.indexOf(r), 1); r.el.remove(); compute(); } }, '✕');
      fill(r.el, h('div', { class: 'row3', style: 'grid-template-columns: 1.3fr 1fr .8fr auto; align-items:end' },
        field('Card', r.name), field('Balance', r.balance), field('APR %', r.apr), remove));
      rows.push(r);
      list.append(r.el);
    };
    for (const a of accounts) addRow(a.id, a.name, a.balance, a.apr);
    if (!rows.length) addRow('manual-1', 'Card 1');
    let n = rows.length;

    const budget = moneyInput('budget', moneyValue(saved?.monthlyBudget));
    const strategy = segmented('strategy', [['avalanche', 'Highest APR first'], ['snowball', 'Smallest balance first']], saved?.strategy ?? 'avalanche');
    const target = intInput('target', undefined, 'e.g. 24');
    const out = h('div', {});

    const form = h('form', { class: 'form', novalidate: true },
      h('section', { class: 'card' }, h('h2', {}, 'Your cards'), list,
        h('div', { class: 'actions' }, h('button', { type: 'button', class: 'btn', onclick: () => { addRow(`manual-${++n}`, `Card ${n}`); compute(); } }, '+ Add a card')),
        accounts.length ? h('small', { class: 'hint' }, 'Filled in from your accounts. Changes here are only for this plan.') : null),
      h('section', { class: 'card form' },
        field('How much can you put toward cards each month?', budget, 'Every card gets its minimum. Anything extra goes to one card at a time.'),
        field('Pay extra to', strategy),
        field('Or: be debt-free in how many months?', target)),
    );

    const readCards = (): CardInput[] | string => {
      const cards: CardInput[] = [];
      for (const r of rows) {
        const b = readMoney(r.balance, null), a = readPercent(r.apr, null);
        if (b === null && a === null) continue;
        if (b === null || b <= 0) return `Enter a balance for ${r.name.value || 'each card'}.`;
        if (a === null || a > 100) return `Enter the APR for ${r.name.value || 'each card'}, e.g. 24.99`;
        cards.push({ id: r.id, name: r.name.value.trim() || 'Card', balance: b, apr: a });
      }
      return cards.length ? cards : 'Add at least one card balance and APR.';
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
        parts.push(h('section', { class: 'card' }, h('h2', {}, `Debt-free in ${duration(tMonths)}`),
          needed === null ? h('p', {}, 'That is not possible even paying everything at once.')
            : h('p', {}, 'Pay about ', h('strong', {}, ctx.money(needed, cur)), ' a month in total (highest APR first).',
              h('button', { type: 'button', class: 'btn', style: 'margin-left:8px', onclick: () => { budget.value = moneyValue(needed); compute(); } }, 'Use this'))));
      }

      if (b === null || b <= 0) {
        parts.push(h('section', { class: 'card' }, h('p', {}, `Minimum payments this month add up to about ${ctx.money(firstMin, cur)}.`),
          h('p', { class: 'muted' }, 'Enter a monthly amount above to see your plan.')));
        fill(out, ...parts);
        return;
      }

      const strat = strategy.value as Strategy;
      const plan = planMultipleCards(cards, b, strat);
      const other = planMultipleCards(cards, b, strat === 'avalanche' ? 'snowball' : 'avalanche');
      const resultCard = (p: MultiPlanResult) => p.paidOff
        ? h('div', { class: 'stats' },
            stat('Debt-free', monthLabel(p.months), `in ${duration(p.months)}`, 'pos'),
            stat('Interest you will pay', ctx.money(p.totalInterest, cur), undefined, 'neg'),
            stat('Total paid', ctx.money(p.totalPaid, cur)))
        : note(p.warning ?? 'This plan does not pay off the cards.', 'danger');

      parts.push(h('section', { class: 'card' }, h('h2', {}, 'Your plan'), resultCard(plan),
        plan.warning && plan.paidOff ? note(`Your minimums this month are about ${ctx.money(firstMin, cur)}, which is more than ${ctx.money(b, cur)}. The plan pays the minimums anyway.`, 'danger') : null,
        h('div', { class: 'actions' }, h('button', { type: 'button', class: 'btn primary', onclick: async () => {
          await ctx.db.setSetting(PAYOFF_PLAN_KEY, { monthlyBudget: b, strategy: strat } satisfies SavedPayoffPlan);
          ctx.toast('Plan saved. The forecast will use it.');
        } }, 'Save plan for forecast'))));

      parts.push(h('section', { class: 'card' }, h('h2', {}, 'Compare'),
        h('ul', { class: 'calc-list' },
          [[strat === 'avalanche' ? 'Highest APR first' : 'Smallest balance first', plan], [strat === 'avalanche' ? 'Smallest balance first' : 'Highest APR first', other], ['Minimum payments only', minOnly]].map(([label, p]) => {
            const r = p as MultiPlanResult;
            return h('li', {}, h('span', {}, label as string),
              h('span', { class: 'amount' }, r.paidOff ? `${duration(r.months)} · ${ctx.money(r.totalInterest, cur)} interest` : 'never paid off'));
          })),
        minOnly.paidOff && plan.paidOff && minOnly.totalInterest > plan.totalInterest
          ? note(`Your plan saves ${ctx.money(minOnly.totalInterest - plan.totalInterest, cur)} in interest compared with paying only the minimums.`) : null,
        h('small', { class: 'hint' }, 'Minimums are estimated as 1% of the balance plus interest, at least $35. Your statement may differ.')));

      if (plan.paidOff) {
        parts.push(h('section', { class: 'card' }, h('h2', {}, 'Payoff order'),
          h('ul', { class: 'calc-list' }, plan.order.map((id) => {
            const c = plan.cards.find((x) => x.id === id)!;
            return h('li', {}, h('span', {}, name(id)), h('span', { class: 'amount' }, `${monthLabel(c.paidOffMonth ?? c.months)} · ${ctx.money(c.totalInterest, cur)} interest`));
          }))));
        parts.push(h('section', { class: 'card' }, h('h2', {}, 'Month by month'),
          table(['Month', 'Paid', 'Interest', 'Left'], plan.monthlyPayments.map((p, i) => [
            monthLabel(i + 1), ctx.money(p, cur),
            ctx.money(plan.cards.reduce((s, c) => s + (c.schedule.find((r) => r.month === i + 1)?.interest ?? 0), 0), cur),
            ctx.money(plan.monthlyBalances[i] ?? 0, cur)]))));
      }
      fill(out, ...parts);
    };
    live(form, compute);
    compute();

    fill(root,
      h('header', { class: 'page-head' }, h('h1', {}, 'Card payoff plan')),
      h('p', { class: 'muted' }, 'Pick a monthly amount and see when your cards are paid off and how much interest you pay.'),
      form, out);
  },
};
