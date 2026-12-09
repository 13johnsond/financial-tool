/** Savings goals: stored in the settings store, shown and edited on the Forecast screen. */
import type { AppContext } from '../../lib/module';
import type { Account } from '../../lib/types';
import { fill, h, field, moneyInput, select, sheet } from '../../lib/dom';
import { locale, t } from '../../lib/i18n';
import { newId } from '../../lib/id';
import { monthlyForGoal, monthsUntil } from './engine';
import { moneyValue, readMoney } from './ui';

export const GOALS_KEY = 'calc.goals';

export interface SavingsGoal {
  id: string;
  name: string;
  /** Cents. */
  target: number;
  /** 'YYYY-MM-DD'. */
  targetDate: string;
  /** Savings/investment account the money goes into. Its balance counts as saved so far, and it grows at its rate. */
  accountId?: string;
  /** Saved so far, when no account is linked. Cents. */
  saved?: number;
}

export interface GoalStatus {
  current: number;
  /** Monthly savings left until the target month (0 or less means the date has passed). */
  months: number;
  /** Needed each month to reach the target on time; null when the date has passed. */
  monthly: number | null;
  apy: number;
  reached: boolean;
  linked: boolean;
}

const GROWTH_TYPES = ['savings', 'investment', 'retirement'];

export function goalStatus(goal: SavingsGoal, accounts: Pick<Account, 'id' | 'type' | 'balance' | 'apr'>[], startMonth: string): GoalStatus {
  const acct = goal.accountId ? accounts.find((a) => a.id === goal.accountId && GROWTH_TYPES.includes(a.type)) : undefined;
  const current = acct ? acct.balance : goal.saved ?? 0;
  const apy = acct ? Math.min(100, Math.max(0, acct.apr ?? 0)) : 0;
  const months = monthsUntil(startMonth, goal.targetDate);
  const reached = current >= goal.target;
  return { current, months, apy, reached, linked: !!acct, monthly: reached ? 0 : months >= 1 ? monthlyForGoal(goal.target, current, months, apy) : null };
}

export async function loadGoals(ctx: AppContext): Promise<SavingsGoal[]> {
  return ctx.db.getSetting<SavingsGoal[]>(GOALS_KEY, []);
}

export function goalForm(ctx: AppContext, accounts: Account[], existing: SavingsGoal | undefined, onSaved: () => void): void {
  const g = existing;
  const growth = accounts.filter((a) => GROWTH_TYPES.includes(a.type) && !a.archived);
  const nextYear = new Date(); nextYear.setFullYear(nextYear.getFullYear() + 1);
  const name = h('input', { name: 'goalName', value: g?.name ?? '', placeholder: t('e.g. Emergency fund, Trip, New car'), autocomplete: 'off' });
  const target = moneyInput('goalTarget', moneyValue(g?.target));
  const date = h('input', { name: 'goalDate', type: 'date', value: g?.targetDate ?? nextYear.toISOString().slice(0, 10) });
  const acct = select('goalAccount', [['', t('Not linked to an account')], ...growth.map((a) => [a.id, a.name] as [string, string])], g?.accountId ?? '');
  const saved = moneyInput('goalSaved', moneyValue(g?.saved));
  const savedField = field(t('Saved so far'), saved);
  const syncSaved = () => { savedField.hidden = !!acct.value; };
  acct.addEventListener('change', syncSaved); syncSaved();
  const err = h('p', { class: 'error', role: 'alert' });

  const form = h('form', { class: 'form', novalidate: true },
    field(t('Goal'), name),
    h('div', { class: 'row2', style: 'grid-template-columns:1fr 1fr' }, field(t('Amount'), target), field(t('By'), date)),
    field(t('Saving into'), acct, t('Link a savings account to count its balance and interest, and to include the goal in the forecast.')),
    savedField,
    err,
    h('div', { class: 'actions' },
      g ? h('button', { type: 'button', class: 'btn danger-outline', onclick: async () => {
        if (!confirm(t('Delete "{name}"?', { name: g.name }))) return;
        await ctx.db.setSetting(GOALS_KEY, (await loadGoals(ctx)).filter((x) => x.id !== g.id));
        s.close(); ctx.toast(t('Goal deleted')); onSaved();
      } }, t('Delete')) : null,
      h('button', { type: 'submit', class: 'btn primary' }, g ? t('Save') : t('Add goal'))));

  form.addEventListener('submit', async (e) => {
    e.preventDefault();
    const tg = readMoney(target, null), sv = readMoney(saved);
    const problems: string[] = [];
    if (!name.value.trim()) problems.push(t('Enter a name.'));
    if (tg === null || tg <= 0) problems.push(t('Enter an amount above zero, e.g. 2400.00'));
    if (!/^\d{4}-\d{2}-\d{2}$/.test(date.value)) problems.push(t('Pick a date.'));
    if (sv === null || sv < 0) problems.push(t('Check the amount saved so far.'));
    if (problems.length) { err.textContent = problems.join(' '); return; }
    const goal: SavingsGoal = { id: g?.id ?? newId(), name: name.value.trim(), target: tg!, targetDate: date.value, accountId: acct.value || undefined, saved: acct.value ? undefined : sv! };
    const list = await loadGoals(ctx);
    const i = list.findIndex((x) => x.id === goal.id);
    if (i >= 0) list[i] = goal; else list.push(goal);
    await ctx.db.setSetting(GOALS_KEY, list);
    s.close(); ctx.toast(g ? t('Saved') : t('Goal added')); onSaved();
  });
  const s = sheet(g ? t('Edit goal') : t('Add a savings goal'), form);
}

/** One line per goal for the forecast screen. */
export function goalRow(ctx: AppContext, goal: SavingsGoal, st: GoalStatus, cur: string, onTap: () => void): HTMLElement {
  const by = new Date(`${goal.targetDate}T00:00:00`).toLocaleDateString(locale(), { month: 'short', year: 'numeric' });
  const detail = st.reached ? t('Reached. {saved} saved.', { saved: ctx.money(st.current, cur) })
    : st.monthly === null ? t('The date has passed. {saved} of {target} saved.', { saved: ctx.money(st.current, cur), target: ctx.money(goal.target, cur) })
    : t('Save {monthly} a month to reach {target} by {date}.', { monthly: ctx.money(st.monthly, cur), target: ctx.money(goal.target, cur), date: by });
  const pct = Math.max(0, Math.min(100, Math.round((st.current / goal.target) * 100)));
  const row = h('button', { type: 'button', class: 'row', onclick: onTap },
    h('span', { class: 'row-main' }, h('strong', {}, goal.name), h('small', { class: 'muted', style: 'white-space:normal' }, detail),
      h('span', { class: 'calc-progress', role: 'progressbar', 'aria-valuenow': pct, 'aria-valuemin': 0, 'aria-valuemax': 100 }, h('span', { style: `width:${pct}%` }))),
    h('span', { class: 'amount' }, `${pct}%`));
  return h('li', {}, row);
}

export function emptyGoals(onAdd: () => void): HTMLElement {
  const el = h('div', {});
  fill(el, h('p', { class: 'muted' }, t('Set a goal like an emergency fund or a trip, with a date, and see how much to save each month.')),
    h('div', { class: 'actions' }, h('button', { type: 'button', class: 'btn', onclick: onAdd }, t('+ Add a goal'))));
  return el;
}
