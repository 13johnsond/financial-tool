import './home.css';
import type { FeatureModule } from '../lib/module';
import { field, fill, h, select } from '../lib/dom';
import { CURRENCIES } from '../lib/currencies';
import { computeTotals, isCurrentIncome, monthlyTakeHome } from '../lib/money';
import { installHint } from '../lib/install';
import { locale, t, tn } from '../lib/i18n';
import { APP_NAME } from '../lib/brand';
import { backupReminderDue, reminderDays, SNOOZE_MS } from '../lib/lock';
import { hideBalances, secret, setHideBalances } from '../lib/privacy';
import { todayLocal } from '../lib/id';
import { budgetAlertAt, summarizeMonth } from '../modules/import-budget/budgetSummary';
import { UNCATEGORIZED_ID } from '../modules/import-budget/categorize';
import { budgetMonthOf, budgetMonthRange, resolveWeekStart } from '../lib/period';
import { upcomingCardPayments, visibleCards, weekSpending, type HomeCardId } from '../lib/homeLayout';
import { loadHomeLayout, openHomeEditor } from './homeEditor';
import type { Account, Category, Transaction } from '../lib/types';
import { loadNetWorth, recordNetWorth } from '../lib/netWorthStore';
import { monthChange, type NetWorthHistory } from '../lib/netWorth';
import { sparkline } from '../lib/charts';
import { goalForm, goalStatus, loadGoals, type SavingsGoal } from '../modules/calculators/goals';
import { monthLabel } from '../modules/trends/trendsView';
import { homeBillsCard } from '../modules/bills';

export const homeView: FeatureModule = {
  id: 'home',
  get title() { return t('Home'); },
  icon: '🏠',
  placement: 'tab',
  async render(root, ctx) {
    const [settings, accounts, incomes, layout] = await Promise.all([ctx.db.settings(), ctx.db.all('accounts'), ctx.db.all('incomes'), loadHomeLayout(ctx)]);
    const shown = visibleCards(layout);
    const needTx = shown.includes('budget') || shown.includes('week') || shown.includes('bills');
    const [transactions, categories]: [Transaction[], Category[]] = needTx && accounts.length
      ? await Promise.all([ctx.db.all('transactions'), ctx.db.all('categories')]) : [[], []];
    const alertAt = await budgetAlertAt(ctx.db);
    const today = todayLocal();
    // Save this month's balances for "Net worth over time", even when that card is hidden.
    const history = shown.includes('netWorth') && accounts.length ? await loadNetWorth(ctx.db, accounts, settings.baseCurrency, today)
      : (await recordNetWorth(ctx.db, accounts, today), null);
    const goals = shown.includes('goals') ? await loadGoals(ctx) : [];
    const cur = settings.baseCurrency;
    const oldCopies = (await ctx.db.keys('statementFiles')).length;
    const tot = computeTotals(accounts, cur);
    const monthlyNet = incomes.filter((i) => i.currency === cur && isCurrentIncome(i, todayLocal())).reduce((s, i) => s + monthlyTakeHome(i), 0);
    const m = (c: number) => ctx.money(c, cur);
    const ts = (v: string | null) => (v ? Date.parse(v) || null : null);
    const [remDays, firstUse, lastBackup, snoozed] = await Promise.all([
      reminderDays(ctx.db), ctx.db.getSetting<string | null>('firstUseAt', null),
      ctx.db.getSetting<string | null>('lastBackupAt', null), ctx.db.getSetting<string | null>('backupReminderSnoozedUntil', null)]);
    const reminderCard = backupReminderDue({ now: Date.now(), hasData: accounts.length + incomes.length > 0, intervalDays: remDays,
        firstUseAt: ts(firstUse), lastBackupAt: ts(lastBackup), snoozedUntil: ts(snoozed) })
      ? h('section', { class: 'card tip backup-reminder' },
          h('strong', {}, t('Time to save a backup')),
          h('p', { class: 'small' }, lastBackup
            ? t('Your last backup was on {date}. Your data lives only on this device, so a backup is the only way to get it back if the phone is lost or replaced.', { date: new Date(lastBackup).toLocaleDateString(locale()) })
            : t('You have not saved a backup yet. Your data lives only on this device, so a backup is the only way to get it back if the phone is lost or replaced.')),
          h('div', { class: 'actions' },
            h('button', { class: 'btn primary', onclick: () => ctx.go('settings') }, t('Save a backup')),
            h('button', { class: 'btn', onclick: async (e: Event) => {
              await ctx.db.setSetting('backupReminderSnoozedUntil', new Date(Date.now() + SNOOZE_MS).toISOString());
              (e.target as HTMLElement).closest('section')?.remove();
            } }, t('Remind me later'))))
      : null;
    // First launch: pick the main currency up front. Not guessed from the region (people abroad often keep their home currency).
    const baseCurrencyPicker = () => {
      const sel = select('baseCurrency', CURRENCIES.map((c) => [c, c]), cur);
      sel.addEventListener('change', async () => { await ctx.db.saveSettings({ baseCurrency: sel.value }); ctx.toast(t('Main currency saved')); });
      return field(t('Main currency'), sel, t('Totals and budgets use this currency. You can change it any time in Settings.'));
    };
    const stat = (label: string, value: string, cls = '', sub?: string) =>
      h('div', { class: 'stat' }, h('small', { class: 'muted' }, label), secret(value, `big ${cls}`), sub ? h('small', { class: 'muted' }, sub) : null);

    const billsCard = shown.includes('bills') && accounts.length ? await homeBillsCard(ctx, accounts, transactions, categories, today) : null;
    const cards: Record<HomeCardId, () => HTMLElement | null> = {
      totals: () => h('div', {},
        h('section', { class: 'card stats' },
          stat(t('Net worth'), m(tot.netWorth), tot.netWorth < 0 ? 'neg' : ''),
          stat(t('Cash'), m(tot.cash)),
          stat(t('Investments'), m(tot.investments)),
          stat(t('Credit card debt'), m(tot.cardDebt), tot.cardDebt > 0 ? 'neg' : '',
            tot.utilization !== null ? t('{pct}% of limits used', { pct: Math.round(tot.utilization * 100) }) : undefined),
          tot.otherDebt ? stat(t('Loans'), m(tot.otherDebt), 'neg') : null,
          monthlyNet ? stat(t('Monthly take-home'), m(monthlyNet)) : null,
          tot.monthlyInterest ? stat(t('Interest per month (est.)'), m(tot.monthlyInterest), 'neg', t('At current balances and APRs')) : null),
        tot.skipped ? h('p', { class: 'muted small' }, tn(tot.skipped, '{n} account in another currency is not in these totals.', '{n} accounts in other currencies are not in these totals.')) : null),
      netWorth: () => (history ? netWorthCard(ctx, history, cur) : null),
      goals: () => goalsCard(ctx, goals, accounts, cur),
      budget: () => budgetCard(ctx, accounts, transactions, categories, cur, today, alertAt),
      cardPayments: () => cardPaymentsCard(ctx, accounts, today),
      bills: () => billsCard,
      week: () => weekCard(ctx, accounts, transactions, categories, cur, today, resolveWeekStart(settings.weekStart)),
      tips: () => tot.utilization !== null && tot.utilization > 0.3
        ? h('section', { class: 'card tip' }, h('strong', {}, t('Tip:') + ' '), t('Your cards are {pct}% used. Keeping this under 30% usually helps credit scores.', { pct: Math.round(tot.utilization * 100) }))
        : null,
    };

    fill(root, 
      h('header', { class: 'page-head' }, h('h1', {}, t('Overview')),
        accounts.length ? h('button', { class: 'icon-btn eye-btn', 'aria-pressed': String(hideBalances()), 'aria-label': hideBalances() ? t('Show balances') : t('Hide balances'),
          title: hideBalances() ? t('Show balances') : t('Hide balances'),
          onclick: () => { setHideBalances(!hideBalances()); ctx.go('home'); } }, hideBalances() ? '🙈' : '👁') : null),
      installHint(),
      reminderCard,
      oldCopies
        ? h('section', { class: 'card tip' },
            h('p', {}, tn(oldCopies, 'An earlier version kept a copy of {n} statement on this device. Statement files are no longer kept.', 'An earlier version kept copies of {n} statements on this device. Statement files are no longer kept.')),
            h('div', { class: 'actions' }, h('button', { class: 'btn', onclick: () => ctx.go('statements') }, t('Review and delete them'))))
        : null,
      accounts.length === 0
        ? h('section', { class: 'card welcome' },
            h('h2', {}, t('Welcome to {app}', { app: APP_NAME })),
            h('p', {}, t('Everything you enter is saved only on this device. Nothing is uploaded, and there are no accounts, ads or tracking.')),
            baseCurrencyPicker(),
            h('p', { class: 'muted' }, t('Importing a statement adds its account for you.')),
            h('div', { class: 'actions' },
              h('button', { class: 'btn primary', onclick: () => ctx.go('import') }, t('Import a statement')),
              h('button', { class: 'btn', onclick: () => ctx.go('accounts') }, t('Add an account')),
              h('button', { class: 'btn', onclick: () => ctx.go('income') }, t('Add income')),
              h('button', { class: 'btn', onclick: () => ctx.go('help') }, t('How it works'))))
        : null,
      ...(accounts.length ? shown.map((id) => cards[id]()) : []),
      accounts.length ? h('div', { class: 'actions center home-customize' }, h('button', { class: 'btn small', onclick: () => void openHomeEditor(ctx, () => ctx.go('home')) }, t('Customize Home'))) : null,
    );
  },
};

const baseIds = (accounts: Account[], cur: string) => new Set(accounts.filter((a) => a.currency === cur).map((a) => a.id));
const shortDate = (d: string) => new Date(Number(d.slice(0, 4)), Number(d.slice(5, 7)) - 1, Number(d.slice(8, 10))).toLocaleDateString(locale(), { month: 'short', day: 'numeric' });
const daysBetween = (a: string, b: string) => Math.round((Date.UTC(+b.slice(0, 4), +b.slice(5, 7) - 1, +b.slice(8, 10)) - Date.UTC(+a.slice(0, 4), +a.slice(5, 7) - 1, +a.slice(8, 10))) / 86400000);

/** How much of this budget month's budget is left. */
function budgetCard(ctx: Parameters<typeof homeView.render>[1], accounts: Account[], transactions: Transaction[], categories: Category[], cur: string, today: string, alertAt: number): HTMLElement | null {
  if (!categories.length) return null;
  const month = budgetMonthOf(today);
  const ids = baseIds(accounts, cur);
  const s = summarizeMonth({ month, transactions: transactions.filter((x) => ids.has(x.accountId)), categories, today, uncategorizedId: UNCATEGORIZED_ID, nearLimit: alertAt });
  const budget = s.fixedBudget + s.variableBudget;
  const head = h('div', { class: 'row-between' }, h('h2', {}, t('Budget left this month')), h('button', { class: 'link', onclick: () => ctx.go('budget') }, t('Open')));
  const daysLeft = daysBetween(today, budgetMonthRange(month).end) + 1;
  if (budget <= 0) {
    return h('section', { class: 'card' }, head,
      h('p', { class: 'small' }, secret(t('Spent {amount} so far. Set monthly budgets to see what is left.', { amount: ctx.money(s.spending, cur) }))),
      h('div', { class: 'actions' }, h('button', { class: 'btn', onclick: () => ctx.go('budget') }, t('Set budgets'))));
  }
  const left = budget - s.spending;
  const bar = h('i', {});
  bar.style.width = `${Math.min(100, (s.spending / budget) * 100)}%`;
  return h('section', { class: 'card' }, head,
    secret(left < 0 ? t('{amount} over', { amount: ctx.money(-left, cur) }) : ctx.money(left, cur), `big ${left < 0 ? 'neg' : ''}`),
    h('div', { class: `home-bar ${left < 0 ? 'over' : s.spending / budget >= alertAt ? 'near' : ''}` }, bar),
    h('p', { class: 'small muted' }, secret(tn(daysLeft, '{spent} of {budget} spent · {n} day left', '{spent} of {budget} spent · {n} days left', { spent: ctx.money(s.spending, cur), budget: ctx.money(budget, cur) }))),
    s.over.length ? h('p', { class: 'small neg' }, tn(s.over.length, '{n} category is over budget: {list}', '{n} categories are over budget: {list}', { list: s.over.slice(0, 3).map((l) => l.name).join(', ') })) : null);
}

/** Cards with a balance, soonest payment first. */
function cardPaymentsCard(ctx: Parameters<typeof homeView.render>[1], accounts: Account[], today: string): HTMLElement | null {
  const list = upcomingCardPayments(accounts, today);
  if (!list.length) return null;
  return h('section', { class: 'card' },
    h('div', { class: 'row-between' }, h('h2', {}, t('Upcoming card payments')), h('button', { class: 'link', onclick: () => ctx.go('accounts') }, t('Cards'))),
    h('ul', { class: 'home-list' }, list.slice(0, 4).map((p) => {
      const days = p.due ? daysBetween(today, p.due) : null;
      const when = p.due === undefined ? t('No due date set')
        : days === 0 ? t('Due today') : days === 1 ? t('Due tomorrow') : t('Due {date} · in {n} days', { date: shortDate(p.due), n: days! });
      return h('li', {},
        h('span', {}, h('strong', {}, p.account.name + (p.account.last4 ? ` ·${p.account.last4}` : '')), h('small', { class: `muted ${days !== null && days <= 3 ? 'neg' : ''}` }, when)),
        h('span', { class: 'right' }, secret(ctx.money(p.minimum, p.account.currency), 'strong'), h('small', { class: 'muted' }, t('minimum'))));
    })));
}

/** Spending since the first day of this week, next to last week. */
function weekCard(ctx: Parameters<typeof homeView.render>[1], accounts: Account[], transactions: Transaction[], categories: Category[], cur: string, today: string, firstDay: number): HTMLElement | null {
  if (!transactions.length) return null;
  const w = weekSpending(transactions, categories, today, firstDay, baseIds(accounts, cur));
  return h('section', { class: 'card' },
    h('h2', {}, t('Spending this week')),
    secret(ctx.money(w.thisWeek, cur), 'big'),
    h('p', { class: 'small muted' }, secret(t('Since {date} · last week {amount}', { date: shortDate(w.start), amount: ctx.money(w.lastWeek, cur) }))));
}

/** Net worth now, the change since last month and a small line of the last 12 months. */
function netWorthCard(ctx: Parameters<typeof homeView.render>[1], hist: NetWorthHistory, cur: string): HTMLElement | null {
  const pts = hist.points.slice(-12);
  const last = pts[pts.length - 1];
  if (!last) return null;
  const change = monthChange(hist.points);
  return h('section', { class: 'card' },
    h('div', { class: 'row-between' }, h('h2', {}, t('Net worth over time')), h('button', { class: 'link', onclick: () => ctx.go('trends') }, t('Trends'))),
    h('div', { class: 'home-nw' },
      h('div', {},
        secret(ctx.money(last.net, cur), `big ${last.net < 0 ? 'neg' : ''}`),
        change && change.change !== 0
          ? secret(change.change > 0 ? t('▲ {amount} since {month}', { amount: ctx.money(change.change, cur), month: monthLabel(change.from, 'long') })
            : t('▼ {amount} since {month}', { amount: ctx.money(-change.change, cur), month: monthLabel(change.from, 'long') }), `small ${change.change > 0 ? 'pos' : 'neg'}`)
          : h('small', { class: 'muted' }, pts.length < 2 ? t('The trend builds up month by month.') : t('Same as last month'))),
      // The line has no numbers on it, but its shape still says how balances moved, so it hides with them.
      pts.length > 1 && !hideBalances() ? sparkline(pts.map((p) => p.net), { width: 110, height: 40 }) : null));
}

/** Each savings goal's progress, without opening the Forecast screen. Tap one to edit it. */
function goalsCard(ctx: Parameters<typeof homeView.render>[1], goals: SavingsGoal[], accounts: Account[], cur: string): HTMLElement {
  const redraw = () => ctx.go('home');
  const head = h('div', { class: 'row-between' }, h('h2', {}, t('Savings goals')), h('button', { class: 'link', onclick: () => ctx.go('forecast') }, t('Forecast')));
  if (!goals.length) {
    return h('section', { class: 'card' }, head,
      h('p', { class: 'small muted' }, t('Set a goal like an emergency fund or a trip, with a date, and see how much to save each month.')),
      h('div', { class: 'actions' }, h('button', { class: 'btn', onclick: () => goalForm(ctx, accounts, undefined, redraw) }, t('+ Add a goal'))));
  }
  const now = new Date();
  const next = new Date(now.getFullYear(), now.getMonth() + 1, 1);
  const startMonth = `${next.getFullYear()}-${String(next.getMonth() + 1).padStart(2, '0')}`;
  const SHOW = 4;
  return h('section', { class: 'card' }, head,
    h('ul', { class: 'home-list home-goals' }, goals.slice(0, SHOW).map((g) => {
      const st = goalStatus(g, accounts, startMonth);
      const pct = g.target > 0 ? Math.max(0, Math.min(100, Math.round((st.current / g.target) * 100))) : 0;
      const by = new Date(`${g.targetDate}T00:00:00`).toLocaleDateString(locale(), { month: 'short', year: 'numeric' });
      const sub = st.reached ? t('Reached')
        : st.monthly === null ? t('The date has passed')
        : t('{amount} a month until {date}', { amount: ctx.money(st.monthly, cur), date: by });
      const bar = h('span', { style: `width:${pct}%` });
      return h('li', {}, h('button', { type: 'button', class: 'home-goal', onclick: () => goalForm(ctx, accounts, g, redraw) },
        h('span', { class: 'home-goal-top' }, h('strong', {}, g.name), h('span', { class: `home-goal-pct ${st.reached ? 'pos' : ''}` }, `${pct}%`)),
        h('span', { class: 'home-goal-bar', role: 'progressbar', 'aria-valuenow': pct, 'aria-valuemin': 0, 'aria-valuemax': 100, 'aria-label': t('{goal}: {pct}% saved', { goal: g.name, pct }) }, bar),
        h('span', { class: 'home-goal-sub' }, secret(t('{saved} of {target}', { saved: ctx.money(st.current, cur), target: ctx.money(g.target, cur) }), 'small muted'),
          h('small', { class: st.monthly === null && !st.reached ? 'neg' : 'muted' }, sub))));
    })),
    goals.length > SHOW ? h('p', { class: 'small muted' }, tn(goals.length - SHOW, 'And {n} more on the Forecast screen.', 'And {n} more on the Forecast screen.')) : null,
    h('div', { class: 'actions' }, h('button', { class: 'btn small', onclick: () => goalForm(ctx, accounts, undefined, redraw) }, t('+ Add a goal'))));
}
