/**
 * Budget screen charts: the month's spending as a donut, this month next to the usual month, and
 * the Year view (totals and monthly averages over the last 12 months or one calendar year).
 * Everything is worked out on the device from transactions already saved; nothing is sent anywhere.
 */
import { categoryColors } from './categoryLook';
import type { AppContext } from '../../lib/module';
import type { Category, Transaction } from '../../lib/types';
import { h } from '../../lib/dom';
import { todayLocal } from '../../lib/id';
import { budgetMonthOf } from '../../lib/period';
import { locale, t, tn } from '../../lib/i18n';
import { donutChart, monthColumns, topParts, type Part } from '../../lib/charts';
import { percentLabel } from '../../lib/chartMath';
import type { MonthSummary } from './budgetSummary';
import { UNCATEGORIZED_ID } from './categorize';
import { compareWithAverage, last12Months, summarizePeriod, yearMonths, yearsWithData, type PeriodSummary } from './yearSummary';
import './budgetCharts.css';

/** Named slices before the rest are folded into one. 6 matches the chart palette. */
const SLICES = 5;
/** "Other" is also one of the user's own categories, so the folded slice needs a different name. */
const smallerLabel = () => t('Smaller categories');

function monthName(month: string, style: 'long' | 'short' | 'narrow' | 'shortYear' = 'long'): string {
  const [y, m] = month.split('-').map(Number) as [number, number];
  const opts: Intl.DateTimeFormatOptions = style === 'long' ? { month: 'long', year: 'numeric' }
    : style === 'shortYear' ? { month: 'short', year: 'numeric' } : { month: style };
  return new Date(y, m - 1, 1).toLocaleDateString(locale(), opts);
}

/** Month / Year switch at the top of the Budget screen. */
export function modeSwitch(mode: 'month' | 'year', onChange: (m: 'month' | 'year') => void): HTMLElement {
  const make = (m: 'month' | 'year', label: string) => {
    const b = h('button', { type: 'button', 'aria-pressed': String(mode === m) }, label);
    b.addEventListener('click', () => { if (m !== mode) onChange(m); });
    return b;
  };
  return h('div', { class: 'bc-switch', role: 'group', 'aria-label': t('Show') }, make('month', t('Month')), make('year', t('Year')));
}

// ---------- Month view ----------

/** Donut of the month's spending by category. Picking a slice also shows that category's usual month. */
export function monthDonut(ctx: AppContext, s: MonthSummary, averages: Map<string, number>, colors = new Map<string, string>()): HTMLElement | null {
  const parts = topParts(s.lines.map((l) => ({ key: l.categoryId, label: l.name, value: l.spent, color: colors.get(l.categoryId) })), SLICES, smallerLabel());
  if (!parts.length) return null;
  const detail = (p: Part) => {
    const avg = p.members ? p.members.reduce((a, m) => a + (averages.get(m.key) ?? 0), 0) : averages.get(p.key);
    return avg ? t('Usually {amount} a month', { amount: ctx.money(avg) }) : null;
  };
  return h('div', { class: 'st-card' }, h('h3', {}, t('Where your money went')),
    donutChart({
      parts, format: (v) => ctx.money(v), centerLabel: t('Spent'), detail, includesLabel: t('Includes'),
      label: t('Spending by category, {total} in total', { total: ctx.money(s.spending) }),
    }),
    h('p', { class: 'st-muted bc-hint' }, t('Tap a slice or a row to see it on its own.')));
}

/** Monthly average per category over the 12 months before `month`, for the donut readout. */
export function averagesBefore(month: string, transactions: Transaction[], categories: Category[]): ReturnType<typeof compareWithAverage> {
  return compareWithAverage({ month, transactions, categories, uncategorizedId: UNCATEGORIZED_ID });
}

/** This month's spending per category next to the monthly average of the 12 months before. */
export function vsAverageCard(ctx: AppContext, month: string, cmp: ReturnType<typeof compareWithAverage>): HTMLElement | null {
  if (!cmp.basis || !cmp.rows.length) return null;
  const card = h('div', { class: 'st-card' }, h('h3', {}, t('This month vs. your average')),
    h('p', { class: 'st-muted bc-note' }, tn(cmp.basis, 'Average of the {n} month with transactions in the year before {month}.', 'Average of the {n} months with transactions in the year before {month}.', { month: monthName(month) })));
  if (month === budgetMonthOf(todayLocal())) card.append(h('p', { class: 'st-muted bc-note' }, t('This month is not over yet, so these numbers will still go up.')));
  const totalDiff = cmp.total.thisMonth - cmp.total.average;
  card.append(h('div', { class: 'bc-total' },
    h('span', {}, t('Spent {amount}', { amount: ctx.money(cmp.total.thisMonth) })),
    h('span', { class: 'st-muted' }, t('usually {amount}', { amount: ctx.money(cmp.total.average) })),
    diffBadge(ctx, totalDiff)));

  const max = Math.max(1, ...cmp.rows.map((r) => Math.max(r.thisMonth, r.average)));
  const list = h('ul', { class: 'vs-avg' });
  const SHOW = 6;
  cmp.rows.forEach((r, i) => {
    const fill = h('i', { class: `bva-fill${r.diff > 0 ? ' up' : ''}` });
    fill.style.width = `${(r.thisMonth / max) * 100}%`;
    fill.style.setProperty('--d', `${i * 40}ms`);
    const tick = h('b', { class: 'bva-budget' });
    tick.style.left = `${(r.average / max) * 100}%`;
    const li = h('li', {},
      h('span', { class: 'vs-name' }, r.name), diffBadge(ctx, r.diff),
      h('div', { class: 'bva-track' }, fill, ...(r.average > 0 ? [tick] : [])),
      h('span', { class: 'vs-sub' }, t('{spent} this month · average {average}', { spent: ctx.money(r.thisMonth), average: ctx.money(r.average) })));
    if (i >= SHOW) li.hidden = true;
    list.append(li);
  });
  card.append(h('figure', { class: 'chart' },
    h('div', { class: 'chart-legend' }, h('span', {}, h('i', { class: 'key-box bva-key' }), t('This month')),
      h('span', {}, h('i', { class: 'key-tick' }), t('Monthly average'))),
    list));
  if (cmp.rows.length > SHOW) {
    const more = h('button', { type: 'button', class: 'st-linkbtn' }, t('Show all {n} categories', { n: cmp.rows.length }));
    more.addEventListener('click', () => { list.querySelectorAll('li').forEach((li) => { li.hidden = false; }); more.remove(); });
    card.append(more);
  }
  return card;
}

function diffBadge(ctx: AppContext, diff: number): HTMLElement {
  if (diff === 0) return h('span', { class: 'vs-diff' }, t('same'));
  // Arrow and words as well as color, so it reads without color too.
  return h('span', { class: `vs-diff ${diff > 0 ? 'up' : 'down'}` },
    diff > 0 ? t('▲ {amount} more', { amount: ctx.money(diff) }) : t('▼ {amount} less', { amount: ctx.money(-diff) }));
}

// ---------- Year view ----------

export interface YearState { period: string } // 'last12' or 'YYYY'

export function yearView(ctx: AppContext, state: YearState, endMonth: string, transactions: Transaction[], categories: Category[], redraw: () => void, openMonth: (m: string) => void): HTMLElement[] {
  const years = yearsWithData(transactions);
  if (state.period !== 'last12' && !years.includes(state.period)) state.period = 'last12';
  const months = state.period === 'last12' ? last12Months(endMonth) : yearMonths(state.period);
  const p = summarizePeriod({ months, transactions, categories, uncategorizedId: UNCATEGORIZED_ID });

  const sel = h('select', { 'aria-label': t('Period') },
    h('option', { value: 'last12', selected: state.period === 'last12' }, t('12 months to {month}', { month: monthName(endMonth, 'shortYear') })),
    ...years.map((y) => h('option', { value: y, selected: state.period === y }, y)));
  sel.addEventListener('change', () => { state.period = sel.value; redraw(); });
  const out: HTMLElement[] = [h('div', { class: 'st-row' }, h('span', { class: 'st-muted' }, t('Period')), sel)];

  if (!p.monthsWithData.length) {
    out.push(h('div', { class: 'st-card' }, h('p', {}, t('No transactions in this period yet.'))));
    return out;
  }
  out.push(yearTotals(ctx, p), yearDonut(ctx, p, categoryColors(categories)));
  // 12 columns on a phone leave room for one letter per month; the picked month is named underneath.
  const cols = p.monthly.map((s) => ({ label: monthName(s.month, 'narrow'), fixed: s.fixedSpent, variable: s.variableSpent, income: s.income }));
  const last = Math.max(0, p.months.lastIndexOf(p.monthsWithData[p.monthsWithData.length - 1]!));
  const open = h('button', { type: 'button' }, t('Open this month'));
  let picked = last;
  const chart = monthColumns(cols, (v) => ctx.money(v), { fixed: t('Fixed costs'), variable: t('Variable'), income: t('Money in'), spent: t('Spent') }, last);
  chart.querySelectorAll<HTMLButtonElement>('.col').forEach((b, i) => b.addEventListener('click', () => { picked = i; }));
  open.addEventListener('click', () => openMonth(p.months[picked]!));
  out.push(h('div', { class: 'st-card' }, h('h3', {}, t('Month by month')), chart, h('div', { class: 'st-row bc-open' }, open)));
  out.push(averagesCard(ctx, p, categories));
  return out;
}

function yearTotals(ctx: AppContext, p: PeriodSummary): HTMLElement {
  const tile = (label: string, value: string, sub: string, cls = '') =>
    h('div', { class: 'bc-tile' }, h('span', { class: 'bc-tile-label' }, label), h('strong', { class: `bc-tile-value ${cls}` }, value), h('span', { class: 'bc-tile-sub' }, sub));
  const n = p.monthsWithData.length;
  const card = h('div', { class: 'st-card' }, h('h3', {}, t('Monthly averages')),
    h('div', { class: 'bc-tiles' },
      tile(t('Spent'), ctx.money(p.averageSpending), t('{amount} in total', { amount: ctx.money(p.spending) })),
      tile(t('Money in'), ctx.money(p.averageIncome), t('{amount} in total', { amount: ctx.money(p.income) }), 'st-in'),
      tile(p.averageNet >= 0 ? t('Left over') : t('Overspent'), ctx.money(Math.abs(p.averageNet)),
        p.income > 0 ? t('{pct}% of money in', { pct: percentLabel(Math.abs(p.income - p.spending), p.income) }) : '', p.averageNet >= 0 ? 'st-ok' : 'st-bad')),
    h('p', { class: 'st-muted bc-note' }, tn(n, 'Averages use the {n} month that has transactions.', 'Averages use the {n} months that have transactions.')));
  if (p.biggestMonth && n > 1) {
    card.append(h('p', { class: 'st-muted bc-note' }, t('Biggest month: {month}, {amount}.', { month: monthName(p.biggestMonth.month), amount: ctx.money(p.biggestMonth.spending) })));
  }
  return card;
}

function yearDonut(ctx: AppContext, p: PeriodSummary, colors: Map<string, string>): HTMLElement {
  const avg = new Map(p.categories.map((c) => [c.categoryId, c.average]));
  const n = p.monthsWithData.length;
  const parts = topParts(p.categories.map((c) => ({ key: c.categoryId, label: c.name, value: c.total, color: colors.get(c.categoryId) })), SLICES, smallerLabel());
  return h('div', { class: 'st-card' }, h('h3', {}, t('Where your money went')),
    donutChart({
      parts, format: (v) => ctx.money(v), centerLabel: t('Spent'), includesLabel: t('Includes'),
      label: t('Spending by category, {total} in total', { total: ctx.money(p.spending) }),
      detail: (pt) => {
        const a = pt.members ? (n ? Math.round(pt.value / n) : 0) : avg.get(pt.key) ?? 0;
        return a ? t('{amount} a month on average', { amount: ctx.money(a) }) : null;
      },
    }),
    h('p', { class: 'st-muted bc-hint' }, t('Tap a slice or a row to see it on its own.')));
}

/** Every category's monthly average, as bars on one scale, with its budget when one is set. */
function averagesCard(ctx: AppContext, p: PeriodSummary, categories: Category[]): HTMLElement {
  const budget = new Map(categories.map((c) => [c.id, c.monthlyBudget ?? 0]));
  const max = Math.max(1, ...p.categories.map((c) => Math.max(c.average, budget.get(c.categoryId) ?? 0)));
  const list = h('ul', { class: 'vs-avg' });
  p.categories.forEach((c, i) => {
    const b = budget.get(c.categoryId) ?? 0;
    const over = b > 0 && c.average > b;
    const fill = h('i', { class: `bva-fill${over ? ' up' : ''}` });
    fill.style.width = `${(c.average / max) * 100}%`;
    fill.style.setProperty('--d', `${i * 30}ms`);
    const track = h('div', { class: 'bva-track' }, fill);
    if (b > 0) {
      const tick = h('b', { class: 'bva-budget' });
      tick.style.left = `${(b / max) * 100}%`;
      track.append(tick);
    }
    const sub = [t('{amount} in total', { amount: ctx.money(c.total) }), `${percentLabel(c.total, p.spending)}%`];
    if (b > 0) sub.push(over ? t('⚠︎ over budget of {amount}', { amount: ctx.money(b) }) : t('budget {amount}', { amount: ctx.money(b) }));
    list.append(h('li', {},
      h('span', { class: 'vs-name' }, c.kind === 'fixed' ? `${c.name} · ${t('fixed')}` : c.name),
      h('span', { class: `vs-diff${over ? ' up' : ''}` }, t('{amount}/mo', { amount: ctx.money(c.average) })),
      track, h('span', { class: 'vs-sub' }, sub.join(' · '))));
  });
  return h('div', { class: 'st-card' }, h('h3', {}, t('Average month by category')),
    h('figure', { class: 'chart' },
      h('div', { class: 'chart-legend' }, h('span', {}, h('i', { class: 'key-box bva-key' }), t('Monthly average')),
        h('span', {}, h('i', { class: 'key-tick' }), t('Budget'))),
      list));
}
