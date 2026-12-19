/**
 * Trends: net worth over time, cash flow per month, spending by day of the week, card utilization
 * and each category's monthly trend. Everything is worked out on the device from data already saved.
 * Charts with amounts follow "Hide balances": hidden until tapped.
 */
import './trends.css';
import type { AppContext, FeatureModule } from '../../lib/module';
import type { Account, Category, Transaction } from '../../lib/types';
import { fill, h } from '../../lib/dom';
import { locale, t, tn } from '../../lib/i18n';
import { todayLocal } from '../../lib/id';
import { budgetMonthOf, resolveWeekStart } from '../../lib/period';
import { compactMoney, gauge, heatGrid, lineChart, pairedColumns, sparkline, type HeatRow } from '../../lib/charts';
import { hideBalances, secret, secretBlock } from '../../lib/privacy';
import { loadNetWorth } from '../../lib/netWorthStore';
import { addMonths, monthChange, type NetWorthHistory } from '../../lib/netWorth';
import { RATES_CACHE_KEY, type RateTable } from '../calculators/engine/currency';
import { ensureCategories, repoFromDb } from '../import-budget/repo';
import { localizeCategories } from '../import-budget/categoryNames';
import { categoryColors, categoryLabel } from '../import-budget/categoryLook';
import { UNCATEGORIZED_ID } from '../import-budget/categorize';
import { startMonth } from '../import-budget/budgetChecks';
import { budgetAlertAt } from '../import-budget/budgetSummary';
import { last12Months } from '../import-budget/yearSummary';
import { cardUtilization, cashFlow, categoryTrends, dayHeatmap, heatLevel, utilizationLevel } from './trendMath';

type Range = '6' | '12' | '24' | 'all';

export function monthLabel(month: string, style: 'long' | 'short' | 'narrow' | 'shortYear' = 'short'): string {
  const [y, m] = month.split('-').map(Number) as [number, number];
  const opts: Intl.DateTimeFormatOptions = style === 'long' ? { month: 'long', year: 'numeric' }
    : style === 'shortYear' ? { month: 'short', year: '2-digit' } : { month: style };
  return new Date(y, m - 1, 1).toLocaleDateString(locale(), opts);
}
const dayDate = (d: string, opts: Intl.DateTimeFormatOptions) => new Date(+d.slice(0, 4), +d.slice(5, 7) - 1, +d.slice(8, 10)).toLocaleDateString(locale(), opts);
/** Weekday name for a JavaScript weekday number (0 = Sunday). 2023-01-01 was a Sunday. */
const weekdayName = (wd: number, style: 'long' | 'short' | 'narrow') => new Date(2023, 0, 1 + wd).toLocaleDateString(locale(), { weekday: style });

export const trendsModule: FeatureModule = {
  id: 'trends',
  get title() { return t('Trends'); },
  icon: '📈',
  placement: 'more',
  async render(root, ctx) {
    const repo = repoFromDb(ctx.db);
    await ensureCategories(repo);
    const settings = await ctx.db.settings();
    const base = settings.baseCurrency;
    const today = todayLocal();
    const [accounts, allTx, saved, rates, nearAt] = await Promise.all([
      ctx.db.all('accounts'), ctx.db.all('transactions'), repo.categories(), ctx.db.getSetting<RateTable | null>(RATES_CACHE_KEY, null), budgetAlertAt(ctx.db)]);
    const categories = localizeCategories(saved);
    const curOf = new Map(accounts.map((a) => [a.id, a.currency]));
    const currencies = [...new Set(allTx.map((x) => curOf.get(x.accountId) ?? base))].sort();
    const state = { range: '12' as Range, currency: currencies.includes(base) || !currencies.length ? base : currencies[0]! };
    const history = await loadNetWorth(ctx.db, accounts, base, today);

    const nwSlot = h('div', {});
    const spendSlot = h('div', {});
    const drawNetWorth = () => fill(nwSlot, netWorthCard(ctx, history, base, state.range, (r) => { state.range = r; drawNetWorth(); }));
    const drawSpending = () => {
      const tx = allTx.filter((x) => (curOf.get(x.accountId) ?? base) === state.currency);
      const cx: AppContext = { ...ctx, money: (c, cur) => ctx.money(c, cur ?? state.currency) };
      const picker = currencies.length > 1
        ? h('label', { class: 'tr-cur' }, h('span', { class: 'muted small' }, t('Spending charts in')),
            (() => {
              const sel = h('select', { 'aria-label': t('Currency') }, ...currencies.map((c) => h('option', { value: c, selected: c === state.currency }, c)));
              sel.addEventListener('change', () => { state.currency = sel.value; drawSpending(); });
              return sel;
            })())
        : null;
      fill(spendSlot, picker,
        cashFlowCard(cx, tx, categories, today),
        heatmapCard(cx, tx, categories, today, resolveWeekStart(settings.weekStart)),
        categoryTrendsCard(cx, tx, categories, today));
    };
    drawNetWorth();
    drawSpending();

    fill(root,
      h('header', { class: 'page-head' }, h('h1', {}, t('Trends'))),
      accounts.length ? null : h('section', { class: 'card' }, h('p', {}, t('Add an account or import a statement to see your trends.')),
        h('div', { class: 'actions' }, h('button', { class: 'btn primary', onclick: () => ctx.go('import') }, t('Import a statement')))),
      accounts.length ? nwSlot : null,
      utilizationCard(ctx, accounts, base, rates, nearAt),
      accounts.length ? spendSlot : null,
      h('p', { class: 'muted small tr-foot' }, t('Worked out on this device from your saved accounts and transactions. Nothing is sent anywhere.')));
  },
};

// ---------- Net worth ----------

function netWorthCard(ctx: AppContext, hist: NetWorthHistory, cur: string, range: Range, setRange: (r: Range) => void): HTMLElement {
  const all = hist.points;
  const n = range === 'all' ? all.length : Number(range);
  const points = all.slice(-Math.max(1, n));
  const last = all[all.length - 1]!;
  const m = (c: number) => ctx.money(c, cur);
  const change = monthChange(all);
  const first = points[0]!;
  const seg = h('div', { class: 'seg tr-range', role: 'group', 'aria-label': t('Period') },
    ...([['6', t('6M')], ['12', t('1Y')], ['24', t('2Y')], ['all', t('All')]] as [Range, string][]).map(([r, label]) =>
      h('button', { type: 'button', 'aria-pressed': String(r === range), onclick: () => setRange(r) }, label)));
  const notes: (HTMLElement | null)[] = [];
  const estimatedFrom = points.some((p) => p.estimated) ? (hist.firstSnapshot && hist.firstSnapshot > first.month ? hist.firstSnapshot : null) : null;
  if (points.some((p) => p.estimated)) {
    notes.push(h('p', { class: 'muted small' }, estimatedFrom
      ? t('Months before {month} are estimated from your transactions and statements. From then on the app saves your balances each month.', { month: monthLabel(estimatedFrom, 'long') })
      : t('Past months are estimated from your transactions and statements. The app now saves your balances each month, so the line gets more exact over time.')));
  }
  if (hist.skipped) notes.push(h('p', { class: 'muted small' }, tn(hist.skipped, '{n} account in another currency is left out: download exchange rates in the Currency converter to include it.', '{n} accounts in other currencies are left out: download exchange rates in the Currency converter to include them.')));
  return h('section', { class: 'card' },
    h('div', { class: 'row-between' }, h('h2', {}, t('Net worth over time')), seg),
    h('p', { class: 'small muted tr-sub' }, t('What you own minus what you owe, at the end of each month.')),
    h('div', { class: 'tr-head' },
      secret(m(last.net), `big ${last.net < 0 ? 'neg' : ''}`),
      change && change.change !== 0 ? secret(change.change > 0
        ? t('▲ {amount} since {month}', { amount: m(change.change), month: monthLabel(change.from, 'long') })
        : t('▼ {amount} since {month}', { amount: m(-change.change), month: monthLabel(change.from, 'long') }), `small ${change.change > 0 ? 'pos' : 'neg'}`) : null),
    secretBlock(() => points.length < 2
      ? h('p', { class: 'muted small' }, t('The line starts once there is more than one month of balances or transactions.'))
      : lineChart({
          series: [
            { name: t('Net worth'), values: points.map((p) => p.net), slot: 1 },
            { name: t('Owned'), values: points.map((p) => p.assets), slot: 3 },
            { name: t('Owed'), values: points.map((p) => -p.debts), slot: 2 },
          ],
          labels: points.map((p) => monthLabel(p.month, 'shortYear') + (p.estimated ? '*' : '')),
          format: m, formatAxis: (v) => compactMoney(v, cur),
          label: t('Net worth from {from} to {to}: {start} to {end}', { from: monthLabel(first.month, 'long'), to: monthLabel(last.month, 'long'), start: m(first.net), end: m(last.net) }),
          height: 210,
        })),
    points.length >= 2 && points.some((p) => p.estimated) ? h('p', { class: 'muted small' }, t('* estimated')) : null,
    ...notes);
}

// ---------- Cash flow ----------

function cashFlowCard(ctx: AppContext, tx: Transaction[], categories: Category[], today: string): HTMLElement | null {
  if (!tx.length) return null;
  const end = startMonth(tx, today);
  const flow = cashFlow(last12Months(end), tx, categories, UNCATEGORIZED_ID);
  const firstData = flow.findIndex((f) => f.income || f.spending);
  const shown = flow.slice(Math.max(0, Math.min(firstData, flow.length - 6)));
  const withData = shown.filter((f) => f.income || f.spending);
  const avgNet = withData.length ? Math.round(withData.reduce((a, f) => a + f.net, 0) / withData.length) : 0;
  const noIncome = shown.every((f) => !f.income);
  return h('section', { class: 'card' },
    h('h2', {}, t('Cash flow')),
    h('p', { class: 'small muted tr-sub' }, t('Money in next to spending, each month. Transfers and card payments are not counted.')),
    withData.length > 1 ? secret(avgNet >= 0 ? t('On average {amount} left over a month', { amount: ctx.money(avgNet) }) : t('On average {amount} overspent a month', { amount: ctx.money(-avgNet) }), `small ${avgNet >= 0 ? 'pos' : 'neg'} tr-line`) : null,
    secretBlock(() => pairedColumns(shown.map((f) => ({ label: monthLabel(f.month, 'narrow'), longLabel: monthLabel(f.month, 'long'), income: f.income, spending: f.spending })),
      (v) => ctx.money(v), { income: t('Money in'), spending: t('Spent'), left: t('Left over'), over: t('Overspent') })),
    noIncome ? h('p', { class: 'muted small' }, t('No money in yet: import a bank statement with your pay, or put pay deposits in an income category.')) : null,
    end === budgetMonthOf(today) ? h('p', { class: 'muted small' }, t('This month is not over yet, so these numbers will still go up.')) : null);
}

// ---------- Day of the week ----------

function heatmapCard(ctx: AppContext, tx: Transaction[], categories: Category[], today: string, firstDay: number): HTMLElement | null {
  if (!tx.length) return null;
  // End on the latest transaction: statements stop in the past, and empty weeks after them would mislead.
  const latest = tx.reduce((a, x) => (x.date > a && x.date <= today ? x.date : a), '');
  if (!latest) return null;
  const hm = dayHeatmap(tx, categories, latest, firstDay, 12);
  const columns = hm.weekdays.map((wd) => weekdayName(wd, 'narrow'));
  const rows: HeatRow[] = hm.weeks.map((w, i) => ({
    label: i % 2 === 0 || i === hm.weeks.length - 1 ? dayDate(w.start, { month: 'short', day: 'numeric' }) : '',
    cells: w.days.map((d) => d.spent === null ? null : {
      level: heatLevel(d.spent, hm.max),
      label: t('{day}: {amount} spent', { day: dayDate(d.date, { weekday: 'long', month: 'short', day: 'numeric' }), amount: ctx.money(d.spent) }),
    }),
  }));
  const avgMax = Math.max(...hm.weekdayAverage);
  rows.push({ label: t('Avg'), footer: true, cells: hm.weekdayAverage.map((v, i) => ({
    level: heatLevel(v, avgMax), label: t('{day}: {amount} on average', { day: weekdayName(hm.weekdays[i]!, 'long'), amount: ctx.money(v) }) })) });
  const busiest = hm.busiest >= 0 ? hm.weekdays[hm.busiest]! : -1;
  return h('section', { class: 'card' },
    h('h2', {}, t('Spending by day of the week')),
    h('p', { class: 'small muted tr-sub' }, t('Day-to-day spending for the 12 weeks to {date}, without fixed bills like rent. Darker squares mean more spent that day.', { date: dayDate(latest, { month: 'short', day: 'numeric', year: 'numeric' }) })),
    busiest >= 0 ? secret(t('Your biggest spending day: {day}, {amount} on average.', { day: weekdayName(busiest, 'long'), amount: ctx.money(hm.weekdayAverage[hm.busiest]!) }), 'small tr-line') : null,
    secretBlock(() => heatGrid({ columns, rows, label: t('Spending per day for the last 12 weeks'), scale: { less: t('Less'), more: t('More') }, hint: t('Tap a square to see that day.') })));
}

// ---------- Card utilization ----------

function utilizationCard(ctx: AppContext, accounts: Account[], base: string, rates: RateTable | null, nearAt: number): HTMLElement | null {
  const u = cardUtilization(accounts, base, rates);
  if (!u.cards.length) return null;
  const pct = (r: number) => `${Math.round(r * 100)}%`;
  const overall = u.overall;
  return h('section', { class: 'card' },
    h('h2', {}, t('Card utilization')),
    h('p', { class: 'small muted tr-sub' }, t('How much of each credit limit is in use. Under 30% usually helps credit scores. The tick marks 30%.')),
    overall !== null && u.cards.length > 1 ? h('div', { class: 'tr-gauge-all' },
      gauge({ ratio: overall, level: utilizationLevel(overall, nearAt), text: pct(overall), mark: 0.3, size: 'big', label: t('All cards: {pct} of limits used', { pct: pct(overall) }) }),
      h('p', { class: 'small center' }, t('All cards together'))) : null,
    h('ul', { class: 'tr-gauges' }, u.cards.map((c) => {
      const lvl = utilizationLevel(c.ratio, nearAt);
      const name = c.account.name + (c.account.last4 ? ` ·${c.account.last4}` : '');
      return h('li', {},
        gauge({ ratio: c.ratio, level: lvl, text: pct(c.ratio), mark: 0.3, label: t('{card}: {pct} of the limit used', { card: name, pct: pct(c.ratio) }) }),
        h('strong', { class: 'tr-gname' }, name),
        secret(t('{balance} of {limit}', { balance: ctx.money(c.balance, c.account.currency), limit: ctx.money(c.limit, c.account.currency) }), 'small muted'),
        lvl !== 'good' ? h('small', { class: lvl === 'near' ? 'neg' : 'warn' }, lvl === 'near' ? t('⚠︎ Near the limit') : t('Above 30%')) : null);
    })),
    u.skipped && u.cards.length > 1 ? h('p', { class: 'muted small' }, tn(u.skipped, '{n} card in another currency is left out of the total.', '{n} cards in other currencies are left out of the total.')) : null);
}

// ---------- Category sparklines ----------

function categoryTrendsCard(ctx: AppContext, tx: Transaction[], categories: Category[], today: string): HTMLElement | null {
  if (!tx.length) return null;
  // A month still in progress would make nearly every category look lower than usual, so end on the last full month.
  const latest = startMonth(tx, today);
  const end = latest === budgetMonthOf(today) ? addMonths(latest, -1) : latest;
  const months = last12Months(end);
  const trends = categoryTrends(months, tx, categories, UNCATEGORIZED_ID);
  if (!trends.length) return null;
  const colors = categoryColors(categories);
  const byId = new Map(categories.map((c) => [c.id, c]));
  const SHOW = 8;
  const list = h('ul', { class: 'tr-sparks' });
  trends.forEach((tr, i) => {
    const cat = byId.get(tr.categoryId);
    const diff = tr.averageBefore ? tr.last - tr.averageBefore : 0;
    const big = tr.averageBefore > 0 && Math.abs(diff) >= Math.max(1000, tr.averageBefore * 0.15);
    const li = h('li', {},
      h('span', { class: 'tr-spark-name' }, cat ? categoryLabel(cat) : tr.name),
      sparkline(tr.values, { color: colors.get(tr.categoryId) ?? undefined, width: 72, height: 28 }),
      h('span', { class: 'tr-spark-val' }, secret(ctx.money(tr.last), 'strong'),
        big ? h('small', { class: diff > 0 ? 'neg' : 'pos' }, diff > 0 ? t('▲ {amount} vs. usual', { amount: ctx.money(diff) }) : t('▼ {amount} vs. usual', { amount: ctx.money(-diff) }))
          : h('small', { class: 'muted' }, tr.averageBefore ? t('usually {amount}', { amount: ctx.money(tr.averageBefore) }) : '')));
    if (i >= SHOW) li.hidden = true;
    list.append(li);
  });
  const card = h('section', { class: 'card' },
    h('h2', {}, t('Category trends')),
    h('p', { class: 'small muted tr-sub' }, t('Each category over the 12 months to {month}, with that month’s spending next to its usual month.', { month: monthLabel(end, 'long') })),
    secretBlock(() => list));
  if (trends.length > SHOW) {
    const more = h('button', { type: 'button', class: 'btn small' }, t('Show all {n} categories', { n: trends.length }));
    more.addEventListener('click', () => { list.querySelectorAll('li').forEach((li) => { li.hidden = false; }); more.remove(); });
    if (!hideBalances()) card.append(h('div', { class: 'actions' }, more));
    else list.querySelectorAll('li').forEach((li) => { li.hidden = false; });
  }
  return card;
}

