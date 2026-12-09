import type { FeatureModule } from '../../lib/module';
import { compactMoney, lineChart } from '../../lib/charts';
import { fill, h, field, moneyInput, select } from '../../lib/dom';
import { forecast, planMultipleCards, type CardInput, type ForecastAccountType, type MultiPlanResult } from './engine';
import { PAYOFF_PLAN_KEY, currentPromos, type SavedPayoffPlan } from './payoffView';
import { t } from '../../lib/i18n';
import { engineText } from './engineText';
import { emptyGoals, goalForm, goalRow, goalStatus, loadGoals } from './goals';
import { duration, live, monthLabel, moneyValue, note, percentInput, readMoney, readPercent, segmented, stat, table } from './ui';

export const forecastView: FeatureModule = {
  id: 'forecast',
  get title() { return t('Forecast'); },
  icon: '📈',
  placement: 'more',
  async render(root, ctx) {
    const settings = await ctx.db.settings();
    const cur = settings.baseCurrency;
    const allAccounts = (await ctx.db.all('accounts')).filter((a) => !a.archived);
    const accounts = allAccounts.filter((a) => a.currency === cur);
    const incomes = (await ctx.db.all('incomes')).filter((i) => i.currency === cur);
    const categories = (await ctx.db.all('categories')).filter((c) => !c.archived);
    const plan = await ctx.db.getSetting<SavedPayoffPlan | null>(PAYOFF_PLAN_KEY, null);
    const promos = currentPromos(plan);
    const goals = await loadGoals(ctx);
    const rerender = () => ctx.go('forecast');
    const editGoal = (g?: Parameters<typeof goalForm>[2]) => goalForm(ctx, accounts, g, rerender);
    const budgetSum = (kind: 'fixed' | 'variable') => categories.filter((c) => c.kind === kind).reduce((s, c) => s + (c.monthlyBudget || 0), 0);

    const horizon = segmented('horizon', [['12', t('1 year')], ['24', t('2 years')], ['60', t('5 years')]], '12');
    const bills = moneyInput('bills', moneyValue(budgetSum('fixed')));
    const spending = moneyInput('spending', moneyValue(budgetSum('variable')));
    const tax = percentInput('tax', 25);
    const growthAccts = accounts.filter((a) => a.type === 'savings' || a.type === 'investment' || a.type === 'retirement');
    const saveTo = select('saveTo', [['', t('Not saving monthly')], ...growthAccts.map((a) => [a.id, a.name] as [string, string])], growthAccts[0]?.id ?? '');
    const saveAmt = moneyInput('saveAmt');
    const hasGross = incomes.some((i) => i.basis === 'gross');
    const includeGoals = h('input', { type: 'checkbox', name: 'includeGoals', checked: true });
    const out = h('div', {});

    const form = h('form', { class: 'form card', novalidate: true },
      field(t('Look ahead'), horizon),
      h('div', { class: 'row2', style: 'grid-template-columns:1fr 1fr' },
        field(t('Monthly bills'), bills, t('Rent, phone, insurance, loan payments')),
        field(t('Monthly everyday spending'), spending, t('Groceries, eating out, fun'))),
      categories.length ? h('small', { class: 'hint' }, t('Filled in from your budget. Change them to try “what if”.')) : null,
      hasGross ? field(t('Tax taken from before-tax income %'), tax, t('A guess. Entering take-home pay on the Income tab is more accurate.')) : null,
      growthAccts.length ? h('div', { class: 'row2', style: 'grid-template-columns:1fr 1fr' }, field(t('Save each month into'), saveTo), field(t('Amount'), saveAmt)) : null,
      goals.length ? h('label', { class: 'switch' }, includeGoals, h('span', {}, t('Count goal savings in the forecast')),
        h('small', { class: 'hint' }, t('Goals linked to an account get their monthly amount until the goal date.'))) : null,
    );

    const compute = () => {
      const months = Number(horizon.value);
      const b = readMoney(bills), s = readMoney(spending), taxPct = readPercent(tax, 25), sv = readMoney(saveAmt);
      if (b === null || s === null || taxPct === null || taxPct > 100 || sv === null || b < 0 || s < 0 || sv < 0) {
        fill(out, h('section', { class: 'card' }, h('p', { class: 'muted' }, t('Check the amounts above.')))); return;
      }
      const now = new Date();
      const start = new Date(now.getFullYear(), now.getMonth() + 1, 1);
      const startMonth = `${start.getFullYear()}-${String(start.getMonth() + 1).padStart(2, '0')}`;

      const cards: CardInput[] = accounts.filter((a) => a.type === 'credit_card' && a.balance > 0)
        .map((a) => ({ id: a.id, name: a.name, balance: a.balance, apr: Math.min(100, Math.max(0, a.apr ?? 0)), promo: promos[a.id] }));
      let debtPlan: MultiPlanResult | undefined;
      if (cards.length) debtPlan = planMultipleCards(cards, plan?.monthlyBudget ?? 0, plan?.strategy ?? 'avalanche');

      const statuses = goals.map((g) => goalStatus(g, accounts, startMonth));
      const goalContribs = includeGoals.checked
        ? goals.flatMap((g, i) => { const st = statuses[i]!; return st.linked && st.monthly && st.months >= 1 ? [{ accountId: g.accountId!, monthly: st.monthly, months: st.months }] : []; })
        : [];
      const input = {
        startMonth, months,
        accounts: accounts.map((a) => ({ id: a.id, type: a.type as ForecastAccountType, balance: a.balance, apr: a.apr })),
        incomes: incomes.map((i) => ({ amount: i.amount, frequency: i.frequency, basis: i.basis, startDate: i.startDate, endDate: i.endDate })),
        expenses: b ? [{ name: 'Bills', amount: b, frequency: 'monthly', startDate: `${startMonth}-01` }] : [],
        monthlyVariableSpending: s,
        grossIncomeTaxPercent: hasGross ? taxPct : undefined,
        contributions: saveTo.value && sv ? [{ accountId: saveTo.value, monthly: sv }] : [],
        debtPlan,
      } satisfies Parameters<typeof forecast>[0];
      const f = forecast({ ...input, contributions: [...input.contributions, ...goalContribs] });
      const before = goalContribs.length ? forecast(input) : f;
      const leftBeforeGoals = Math.round(before.rows.reduce((sum, r) => sum + r.netCashFlow, 0) / before.rows.length);
      const goalsNeed = statuses.reduce((sum, st) => sum + (st.monthly && st.months >= 1 ? st.monthly : 0), 0);
      const rows = f.rows;
      const last = rows[rows.length - 1]!;
      const startNet = accounts.reduce((sum, a) => sum + (a.type === 'credit_card' || a.type === 'loan' ? -a.balance : a.balance), 0);
      const low = rows.reduce((m, r) => (r.cash < m.cash ? r : m), rows[0]!);
      const debtFree = debtPlan?.paidOff ? debtPlan.months : null;
      const avgNet = Math.round(rows.reduce((sum, r) => sum + r.netCashFlow, 0) / rows.length);

      const warnings = f.warnings.filter((w) => !w.startsWith('Gross income'));
      fill(out,
        h('section', { class: 'card' },
          h('div', { class: 'stats' },
            stat(t('Net worth by {month}', { month: monthLabel(months) }), ctx.money(last.netWorth, cur), t('{change} from today', { change: `${last.netWorth >= startNet ? '+' : ''}${ctx.money(last.netWorth - startNet, cur)}` }), last.netWorth >= startNet ? 'pos' : 'neg'),
            stat(t('Left over each month'), ctx.money(avgNet, cur), t('on average, after spending and card payments'), avgNet >= 0 ? 'pos' : 'neg'),
            stat(t('Lowest cash'), ctx.money(low.cash, cur), monthLabel(rows.indexOf(low) + 1), low.cash < 0 ? 'neg' : ''),
            cards.length ? stat(t('Cards paid off'), debtFree ? monthLabel(debtFree) : t('not in this plan'), plan ? t('using your saved payoff plan') : t('paying minimums only'), debtFree ? 'pos' : 'neg') : null),
          ...warnings.map((w) => note(engineText(w), w.includes('below zero') ? 'danger' : 'tip')),
          cards.length && !plan ? h('div', { class: 'actions' }, h('button', { type: 'button', class: 'btn', onclick: () => ctx.go('card-payoff') }, t('Make a card payoff plan'))) : null,
          allAccounts.length > accounts.length ? h('small', { class: 'hint' }, t('Accounts in currencies other than {currency} are left out.', { currency: cur })) : null),
        h('section', { class: 'card' }, h('h2', {}, t('Over time')),
          lineChart({
            series: [
              { name: t('Net worth'), values: rows.map((r) => r.netWorth), slot: 1 },
              { name: t('Cash'), values: rows.map((r) => r.cash), slot: 3 },
              ...(rows.some((r) => r.debt > 0) ? [{ name: t('Debt'), values: rows.map((r) => r.debt), slot: 2 }] : []),
            ],
            labels: rows.map((_, i) => monthLabel(i + 1)),
            format: (v) => ctx.money(v, cur), formatAxis: (v) => compactMoney(v, cur),
            markers: debtFree && debtFree <= rows.length ? [{ index: debtFree - 1, label: t('Cards paid off {month}', { month: monthLabel(debtFree) }) }] : [],
            label: t('Net worth, cash and debt from {from} to {to}', { from: monthLabel(1), to: monthLabel(months) }),
            height: 220,
          }),
          h('small', { class: 'hint' }, t('Tap or drag across the chart to see each month.'))),
        h('section', { class: 'card' }, h('div', { class: 'page-head', style: 'margin:0 0 6px' }, h('h2', { style: 'margin:0' }, t('Savings goals')),
            goals.length ? h('button', { type: 'button', class: 'btn', onclick: () => editGoal() }, t('+ Add')) : null),
          goals.length ? h('ul', { class: 'list' }, goals.map((g, i) => goalRow(ctx, g, statuses[i]!, cur, () => editGoal(g)))) : emptyGoals(() => editGoal()),
          goalsNeed > 0 ? note(t('Your goals need {need} a month. You have about {left} left over each month before goals.', { need: ctx.money(goalsNeed, cur), left: ctx.money(leftBeforeGoals, cur) }), goalsNeed > leftBeforeGoals ? 'danger' : 'tip') : null),
        debtPlan ? h('section', { class: 'card' }, h('h2', {}, t('Debt-free dates')),
          h('ul', { class: 'calc-list' }, [...debtPlan.cards].sort((x, y) => (x.paidOffMonth ?? 9999) - (y.paidOffMonth ?? 9999)).map((c) =>
            h('li', {}, h('span', {}, cards.find((k) => k.id === c.id)?.name ?? ''), h('strong', { class: c.paidOff ? 'pos' : 'neg' }, c.paidOff ? monthLabel(c.paidOffMonth ?? c.months) : t('never paid off')))),
            h('li', {}, h('strong', {}, t('All cards')), h('strong', { class: debtFree ? 'pos' : 'neg' }, debtFree ? `${monthLabel(debtFree)} · ${duration(debtFree)}` : t('never paid off')))),
          h('small', { class: 'hint' }, plan ? t('Using your saved payoff plan.') : t('Paying minimums only. Make a payoff plan to see faster dates.'))) : null,
        h('section', { class: 'card' }, h('h2', {}, t('Month by month')),
          table([t('Month'), t('Income'), t('Spending'), t('Card payments'), t('Cash'), t('Debt'), t('Net worth')], rows.map((r, i) => [
            monthLabel(i + 1), ctx.money(r.income, cur), ctx.money(r.expenses, cur), ctx.money(r.debtPayments, cur),
            ctx.money(r.cash, cur), ctx.money(r.debt, cur), ctx.money(r.netWorth, cur)]))),
        h('p', { class: 'hint' }, t('Savings grow at each account’s APY and investments at the yearly return you entered on the account. Loans stay flat; add their payments to bills.')),
      );
    };
    live(form, compute);

    if (!accounts.length && !incomes.length) {
      fill(root, h('header', { class: 'page-head' }, h('h1', {}, t('Forecast'))),
        h('div', { class: 'empty' }, h('p', {}, t('Add your accounts and income first, then come back to see where your money is heading.')),
          h('div', { class: 'actions', style: 'justify-content:center' },
            h('button', { class: 'btn primary', onclick: () => ctx.go('accounts') }, t('Add accounts')),
            h('button', { class: 'btn', onclick: () => ctx.go('income') }, t('Add income')))));
      return;
    }
    compute();
    fill(root, h('header', { class: 'page-head' }, h('h1', {}, t('Forecast'))),
      h('p', { class: 'muted' }, t('Where your money is heading if things stay the same, starting from today’s balances.')),
      form, out);
  },
};
