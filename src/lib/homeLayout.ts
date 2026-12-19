/**
 * Which cards the Home screen shows, in what order, plus the pure math behind the new cards.
 * The layout is a device setting (phone and computer can differ), saved in DB settings 'homeLayout'.
 */
import type { Account, Category, Cents, ISODate, Transaction } from './types';
import { estimateMinimum, ruleFor } from './minimumRule';
import { addDays, weekStartOf } from './period';
import { expandSplits } from './txExtras';

export const HOME_CARDS = ['totals', 'netWorth', 'budget', 'goals', 'cardPayments', 'bills', 'week', 'tips'] as const;
export type HomeCardId = (typeof HOME_CARDS)[number];
export const HOME_LAYOUT_KEY = 'homeLayout';

export interface HomeLayout { order: HomeCardId[]; hidden: HomeCardId[] }
export const DEFAULT_HOME_LAYOUT: HomeLayout = { order: [...HOME_CARDS], hidden: [] };

const isCard = (v: unknown): v is HomeCardId => (HOME_CARDS as readonly string[]).includes(v as string);

/** Drops unknown ids and adds cards from newer versions at the end, so old saved layouts keep working. */
export function normalizeLayout(raw: unknown): HomeLayout {
  const r = (raw ?? {}) as Partial<HomeLayout>;
  const order = [...new Set((Array.isArray(r.order) ? r.order : []).filter(isCard))];
  for (const c of HOME_CARDS) if (!order.includes(c)) order.push(c);
  const hidden = [...new Set((Array.isArray(r.hidden) ? r.hidden : []).filter(isCard))];
  return { order, hidden };
}

export function moveCard(l: HomeLayout, id: HomeCardId, by: -1 | 1): HomeLayout {
  const order = [...l.order];
  const i = order.indexOf(id), j = i + by;
  if (i < 0 || j < 0 || j >= order.length) return l;
  [order[i], order[j]] = [order[j]!, order[i]!];
  return { ...l, order };
}

export function setCardShown(l: HomeLayout, id: HomeCardId, shown: boolean): HomeLayout {
  const hidden = l.hidden.filter((x) => x !== id);
  if (!shown) hidden.push(id);
  return { ...l, hidden };
}

export const visibleCards = (l: HomeLayout): HomeCardId[] => l.order.filter((c) => !l.hidden.includes(c));

// ---- Upcoming card payments ----

/** Next date (today or later) that falls on day `dueDay` of a month; day 31 means the last day in short months. */
export function nextDueDate(dueDay: number, today: ISODate): ISODate {
  const y = Number(today.slice(0, 4)), m = Number(today.slice(5, 7));
  const on = (yy: number, mm: number) => {
    const last = new Date(yy, mm, 0).getDate();
    const d = new Date(yy, mm - 1, Math.min(dueDay, last));
    return `${d.getFullYear()}-${String(d.getMonth() + 1).padStart(2, '0')}-${String(d.getDate()).padStart(2, '0')}`;
  };
  const here = on(y, m);
  return here >= today ? here : on(m === 12 ? y + 1 : y, m === 12 ? 1 : m + 1);
}

export interface CardPayment { account: Account; due?: ISODate; minimum: Cents }

/** Cards with a balance, soonest due first (cards with no due day set come last). */
export function upcomingCardPayments(accounts: Account[], today: ISODate): CardPayment[] {
  return accounts
    .filter((a) => a.type === 'credit_card' && !a.archived && a.balance > 0)
    .map((a) => ({
      account: a,
      due: a.dueDay ? nextDueDate(a.dueDay, today) : undefined,
      minimum: Math.min(a.balance, a.minPayment ?? estimateMinimum(a.balance, a.apr ?? 0, ruleFor(a))),
    }))
    .sort((x, y) => (x.due ?? '9999').localeCompare(y.due ?? '9999') || y.account.balance - x.account.balance);
}

// ---- This week's spending ----

/** Spending (fixed + variable, less refunds) from the start of this week to today, and in all of last week. */
export function weekSpending(
  transactions: Transaction[], categories: Category[], today: ISODate, firstDay: number, accountIds?: Set<string>,
): { start: ISODate; thisWeek: Cents; lastWeek: Cents } {
  const start = weekStartOf(today, firstDay);
  const lastStart = addDays(start, -7);
  const kind = new Map(categories.map((c) => [c.id, c.kind]));
  let thisWeek = 0, lastWeek = 0;
  for (const t of expandSplits(transactions)) {
    if (accountIds && !accountIds.has(t.accountId)) continue;
    const k = t.categoryId ? kind.get(t.categoryId) ?? 'variable' : 'variable';
    if (k === 'income' || k === 'transfer') continue;
    if (t.date >= start && t.date <= today) thisWeek -= t.amount;
    else if (t.date >= lastStart && t.date < start) lastWeek -= t.amount;
  }
  return { start, thisWeek: Math.max(0, thisWeek), lastWeek: Math.max(0, lastWeek) };
}
