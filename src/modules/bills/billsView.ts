/**
 * Bills & subscriptions screen (under More): repeating charges found in the transactions, the bills
 * the user saved, and a calendar of what is due, card payments included.
 * Bills are kept in the synced settings store (BILLS_KEY), so they travel with backups and device sync.
 */
import './bills.css';
import type { AppContext, FeatureModule } from '../../lib/module';
import type { Account, Category, Transaction } from '../../lib/types';
import { field, fill, h, moneyInput, select, sheet } from '../../lib/dom';
import { locale, t, tn } from '../../lib/i18n';
import { newId, nowISO, todayLocal } from '../../lib/id';
import { CURRENCIES } from '../../lib/currencies';
import { centsToInput, parseMoney } from '../../lib/money';
import { resolveWeekStart } from '../../lib/period';
import { secret } from '../../lib/privacy';
import { localizeCategories } from '../import-budget/categoryNames';
import { categoryLabel } from '../import-budget/categoryLook';
import {
  addDays, BILLS_KEY, billCalendar, billFromFound, CADENCES, daysBetween, DISMISSED_KEY, findRecurring, monthGrid, monthlyCost,
  nextDue, shiftMonth, totalsByCurrency, type Bill, type Cadence, type DueItem, type RecurringFound,
} from './engine';

export function cadenceName(c: Cadence): string {
  switch (c) {
    case 'weekly': return t('Every week');
    case 'biweekly': return t('Every 2 weeks');
    case 'monthly': return t('Every month');
    case 'quarterly': return t('Every 3 months');
    case 'yearly': return t('Every year');
  }
}

export const loadBills = (ctx: AppContext) => ctx.db.getSetting<Bill[]>(BILLS_KEY, []);
const loadDismissed = (ctx: AppContext) => ctx.db.getSetting<string[]>(DISMISSED_KEY, []);

async function saveBill(ctx: AppContext, bill: Bill): Promise<void> {
  const list = await loadBills(ctx);
  const i = list.findIndex((b) => b.id === bill.id);
  if (i >= 0) list[i] = bill; else list.push(bill);
  await ctx.db.setSetting(BILLS_KEY, list);
}

const dateOf = (d: string) => new Date(+d.slice(0, 4), +d.slice(5, 7) - 1, +d.slice(8, 10));
export const shortDate = (d: string) => dateOf(d).toLocaleDateString(locale(), { month: 'short', day: 'numeric' });
const longDate = (d: string) => dateOf(d).toLocaleDateString(locale(), { weekday: 'long', month: 'long', day: 'numeric' });
const monthTitle = (m: string) => { const s = dateOf(`${m}-01`).toLocaleDateString(locale(), { month: 'long', year: 'numeric' }); return s[0]!.toUpperCase() + s.slice(1); };

/** Charges found in the transactions that are not saved or dismissed yet. */
export function suggestions(bills: Bill[], dismissed: string[], transactions: Transaction[], accounts: Account[], categories: Category[]): RecurringFound[] {
  const skip = new Set([...bills.map((b) => b.match).filter((m): m is string => !!m), ...dismissed]);
  return findRecurring(transactions, accounts, categories, { skip });
}

/** Add or edit a bill. `draft` prefills a new bill (e.g. from a suggestion). */
export function billForm(ctx: AppContext, opts: { existing?: Bill; draft?: Partial<Bill>; accounts: Account[]; categories: Category[]; baseCurrency: string; onSaved: () => void }): void {
  const b = opts.existing ?? opts.draft ?? {};
  const today = todayLocal();
  const name = h('input', { name: 'billName', value: b.name ?? '', placeholder: t('e.g. Rent, Netflix, Phone'), autocomplete: 'off' });
  const amount = moneyInput('billAmount', b.amount ? centsToInput(b.amount) : '');
  const currency = select('billCurrency', CURRENCIES.map((c) => [c, c]), b.currency ?? opts.baseCurrency);
  const cadence = select('billCadence', CADENCES.map((c) => [c, cadenceName(c)]), b.cadence ?? 'monthly');
  const due = h('input', { name: 'billDue', type: 'date', value: b.anchor && b.cadence ? nextDue(b as Bill, today) ?? b.anchor : today });
  const usable = opts.accounts.filter((a) => !a.archived || a.id === b.accountId);
  const account = select('billAccount', [['', t('Not set')], ...usable.map((a) => [a.id, a.name + (a.last4 ? ` ·${a.last4}` : '')] as [string, string])], b.accountId ?? '');
  const cats = opts.categories.filter((c) => (c.kind === 'fixed' || c.kind === 'variable') && (!c.archived || c.id === b.categoryId));
  const category = select('billCategory', [['', t('Not set')], ...cats.map((c) => [c.id, categoryLabel(c)] as [string, string])], b.categoryId ?? '');
  const varies = h('input', { type: 'checkbox', name: 'billVaries', checked: !!b.varies });
  const err = h('p', { class: 'error', role: 'alert' });
  // Picking an account sets the currency to the account's.
  account.addEventListener('change', () => { const a = usable.find((x) => x.id === account.value); if (a) currency.value = a.currency; });

  const existing = opts.existing;
  const form = h('form', { class: 'form', novalidate: true },
    field(t('Name'), name),
    h('div', { class: 'row2', style: 'grid-template-columns:2fr 1fr' }, field(t('Amount'), amount), field(t('Currency'), currency)),
    h('label', { class: 'switch' }, varies, h('span', {}, t('The amount changes each time (use a typical amount)'))),
    h('div', { class: 'row2', style: 'grid-template-columns:1fr 1fr' }, field(t('How often'), cadence), field(t('Next due'), due)),
    field(t('Paid from'), account, t('Optional')),
    field(t('Category'), category, t('Optional')),
    err,
    h('div', { class: 'actions' },
      existing ? h('button', { type: 'button', class: 'btn danger-outline', onclick: async () => {
        if (!confirm(t('Delete "{name}"?', { name: existing.name }))) return;
        await ctx.db.setSetting(BILLS_KEY, (await loadBills(ctx)).filter((x) => x.id !== existing.id));
        s.close(); ctx.toast(t('Bill deleted')); opts.onSaved();
      } }, t('Delete')) : null,
      h('button', { type: 'submit', class: 'btn primary' }, existing ? t('Save') : t('Add bill'))));

  form.addEventListener('submit', async (e) => {
    e.preventDefault();
    const amt = parseMoney(amount.value);
    const problems: string[] = [];
    if (!name.value.trim()) problems.push(t('Enter a name.'));
    if (amt === null || amt <= 0) problems.push(t('Enter an amount above zero, e.g. 15.99'));
    if (!/^\d{4}-\d{2}-\d{2}$/.test(due.value)) problems.push(t('Pick a date.'));
    if (problems.length) { err.textContent = problems.join(' '); return; }
    const now = nowISO();
    const bill: Bill = {
      id: existing?.id ?? newId(), name: name.value.trim(), amount: amt!, currency: currency.value, cadence: cadence.value as Cadence,
      anchor: due.value, accountId: account.value || undefined, categoryId: category.value || undefined, match: b.match,
      varies: varies.checked || undefined, endDate: existing?.endDate, createdAt: existing?.createdAt ?? now, updatedAt: now,
    };
    await saveBill(ctx, bill);
    s.close(); ctx.toast(existing ? t('Saved') : t('Bill added')); opts.onSaved();
  });
  const s = sheet(existing ? t('Edit bill') : t('Add a bill'), form);
}

export const billsModule: FeatureModule = {
  id: 'bills',
  get title() { return t('Bills & subscriptions'); },
  icon: '🗓️',
  placement: 'more',
  async render(root, ctx) {
    const [settings, accounts, transactions, saved] = await Promise.all([ctx.db.settings(), ctx.db.all('accounts'), ctx.db.all('transactions'), ctx.db.all('categories')]);
    const categories = localizeCategories(saved);
    const cur = settings.baseCurrency;
    const firstDay = resolveWeekStart(settings.weekStart);
    const today = todayLocal();
    let month = today.slice(0, 7);
    let picked: string | null = null;
    let bills: Bill[] = [];
    let dismissed: string[] = [];

    const reload = async () => { [bills, dismissed] = await Promise.all([loadBills(ctx), loadDismissed(ctx)]); draw(); };
    const edit = (existing?: Bill, draft?: Partial<Bill>) => billForm(ctx, { existing, draft, accounts, categories, baseCurrency: cur, onSaved: () => void reload() });
    const catName = new Map(categories.map((c) => [c.id, categoryLabel(c)]));

    const summaryCard = () => {
      const active = bills.filter((b) => !b.endDate || b.endDate >= today);
      const mine = active.filter((b) => b.currency === cur);
      const perMonth = mine.reduce((s, b) => s + monthlyCost(b), 0);
      const subs = mine.filter((b) => b.categoryId === 'cat-subscriptions');
      const subsMonth = subs.reduce((s, b) => s + monthlyCost(b), 0);
      const next30 = billCalendar(active, accounts, transactions, today, addDays(today, 29)).filter((i) => !i.paid && i.currency === cur);
      const next30Total = next30.reduce((s, i) => s + i.amount, 0);
      return h('section', { class: 'card stats' },
        h('div', { class: 'stat' }, h('small', { class: 'muted' }, t('Bills per month')), secret(ctx.money(perMonth, cur), 'big'),
          h('small', { class: 'muted' }, tn(mine.length, '{n} bill', '{n} bills'))),
        h('div', { class: 'stat' }, h('small', { class: 'muted' }, t('Due in the next 30 days')), secret(ctx.money(next30Total, cur), 'big'),
          h('small', { class: 'muted' }, tn(next30.length, '{n} payment, card minimums included', '{n} payments, card minimums included'))),
        subs.length ? h('div', { class: 'stat' }, h('small', { class: 'muted' }, t('Subscriptions')), secret(ctx.money(subsMonth, cur), 'big'),
          h('small', { class: 'muted' }, secret(t('{amount} a year', { amount: ctx.money(subsMonth * 12, cur) })))) : null,
        active.length > mine.length ? h('p', { class: 'muted small', style: 'grid-column:1/-1' }, t('Bills in other currencies are not in these totals.')) : null);
    };

    const suggestionsCard = () => {
      const found = suggestions(bills, dismissed, transactions, accounts, categories);
      if (!found.length) return null;
      const acctName = new Map(accounts.map((a) => [a.id, a.name]));
      return h('section', { class: 'card' },
        h('h2', {}, tn(found.length, 'Found {n} repeating charge', 'Found {n} repeating charges')),
        h('p', { class: 'muted small' }, t('These charges came back on a regular schedule in your transactions. Add the ones that are bills or subscriptions. Tap one to check the details first.')),
        h('ul', { class: 'list bill-found' }, found.map((f) => {
          const draft = billFromFound(f, '', '');
          const detail = [
            cadenceName(f.cadence),
            f.varies ? t('about {amount}', { amount: ctx.money(f.amount, f.currency) }) : ctx.money(f.amount, f.currency),
            tn(f.dates.length, 'seen {n} time', 'seen {n} times'),
            t('last on {date}', { date: shortDate(f.lastDate) }),
          ].join(' · ');
          return h('li', {},
            h('button', { type: 'button', class: 'row', onclick: () => edit(undefined, draft) },
              h('span', { class: 'row-main' }, h('strong', {}, f.name), h('small', { class: 'muted', style: 'white-space:normal' }, detail),
                h('small', { class: 'muted' }, [acctName.get(f.accountId), f.categoryId ? catName.get(f.categoryId) : null].filter(Boolean).join(' · ')))),
            h('div', { class: 'bill-found-actions' },
              h('button', { type: 'button', class: 'btn small primary', onclick: async () => {
                await saveBill(ctx, billFromFound(f, newId(), nowISO()));
                ctx.toast(t('Bill added')); await reload();
              } }, t('Add')),
              h('button', { type: 'button', class: 'btn small', onclick: async () => {
                await ctx.db.setSetting(DISMISSED_KEY, [...new Set([...dismissed, f.key])]);
                ctx.toast(t('Hidden. It will not be suggested again.')); await reload();
              } }, t('Not a bill'))));
        })),
        found.length > 1 ? h('div', { class: 'actions' }, h('button', { type: 'button', class: 'btn', onclick: async () => {
          const now = nowISO();
          await ctx.db.setSetting(BILLS_KEY, [...bills, ...found.map((f) => billFromFound(f, newId(), now))]);
          ctx.toast(tn(found.length, '{n} bill added', '{n} bills added')); await reload();
        } }, t('Add all'))) : null);
    };

    const itemRow = (i: DueItem, showDate: boolean) => {
      const bill = i.kind === 'bill' ? bills.find((b) => b.id === i.id) : undefined;
      const late = !i.paid && i.canCheck && i.date < today;
      const status = i.paid ? t('Paid') : late ? t('Not paid yet?') : i.date === today ? t('Due today') : '';
      const sub = [showDate ? shortDate(i.date) : null, i.kind === 'card' ? t('Card minimum') : bill ? cadenceName(bill.cadence) : null, status].filter(Boolean).join(' · ');
      return h('li', { class: i.paid ? 'bill-paid' : '' },
        h('button', { type: 'button', class: 'row', onclick: () => (bill ? edit(bill) : ctx.go('accounts')) },
          h('span', { class: `bill-dot k-${i.kind}` }),
          h('span', { class: 'row-main' }, h('strong', {}, i.name), h('small', { class: `muted ${late ? 'neg' : ''}` }, sub)),
          h('span', { class: 'amount' }, secret((i.varies ? '~' : '') + ctx.money(i.amount, i.currency)))));
    };

    const calendarCard = () => {
      const range = { from: `${month}-01`, to: addDays(`${shiftMonth(month, 1)}-01`, -1) };
      const items = billCalendar(bills, accounts, transactions, range.from, range.to);
      const byDay = new Map<string, DueItem[]>();
      for (const i of items) (byDay.get(i.date) ?? byDay.set(i.date, []).get(i.date)!).push(i);
      const weekdays = Array.from({ length: 7 }, (_, k) => dateOf(addDays('2026-11-29', firstDay + k)).toLocaleDateString(locale(), { weekday: 'narrow' }));
      const grid = h('div', { class: 'bill-cal', role: 'grid', 'aria-label': monthTitle(month) },
        weekdays.map((w) => h('span', { class: 'bill-wd', 'aria-hidden': 'true' }, w)),
        monthGrid(month, firstDay).flat().map((d) => {
          if (!d) return h('span', {});
          const its = byDay.get(d) ?? [];
          const label = [longDate(d), its.length ? tn(its.length, '{n} payment due', '{n} payments due') : ''].filter(Boolean).join(', ');
          return h('button', {
            type: 'button', class: `bill-day${d === today ? ' today' : ''}${d === picked ? ' picked' : ''}${its.length ? ' has' : ''}`,
            'aria-label': label, 'aria-pressed': String(d === picked),
            onclick: () => { picked = picked === d ? null : d; draw(); },
          }, h('span', {}, String(+d.slice(8))),
          h('span', { class: 'bill-dots' }, its.slice(0, 3).map((i) => h('i', { class: `k-${i.kind}${i.paid ? ' paid' : ''}` }))));
        }));
      const shown = picked ? byDay.get(picked) ?? [] : items;
      const totals = [...totalsByCurrency(items)].map(([c, v]) => ctx.money(v, c)).join(' + ');
      return h('section', { class: 'card' },
        h('div', { class: 'row-between bill-cal-head' },
          h('button', { type: 'button', class: 'icon-btn', 'aria-label': t('Previous month'), onclick: () => { month = shiftMonth(month, -1); picked = null; draw(); } }, '‹'),
          h('h2', {}, monthTitle(month)),
          h('button', { type: 'button', class: 'icon-btn', 'aria-label': t('Next month'), onclick: () => { month = shiftMonth(month, 1); picked = null; draw(); } }, '›')),
        grid,
        h('p', { class: 'muted small bill-legend' }, h('span', { class: 'bill-dot k-bill' }), t('Bill'), ' ', h('span', { class: 'bill-dot k-card' }), t('Card payment'),
          month !== today.slice(0, 7) ? h('button', { type: 'button', class: 'link', onclick: () => { month = today.slice(0, 7); picked = null; draw(); } }, t('Today')) : null),
        items.length ? h('p', { class: 'small' }, secret(t('Due this month: {amount}', { amount: totals }))) : null,
        picked ? h('div', { class: 'row-between' }, h('strong', {}, longDate(picked)), h('button', { type: 'button', class: 'link', onclick: () => { picked = null; draw(); } }, t('Whole month'))) : null,
        shown.length ? h('ul', { class: 'list' }, shown.map((i) => itemRow(i, !picked)))
          : h('p', { class: 'muted' }, picked ? t('Nothing due on this day.') : bills.length || accounts.some((a) => a.dueDay) ? t('Nothing due this month.') : t('Add your bills, or a due day on your cards, to see them here.')));
    };

    const billsCard = () => {
      const sorted = [...bills].sort((a, b) => (nextDue(a, today) ?? '9999').localeCompare(nextDue(b, today) ?? '9999'));
      return h('section', { class: 'card' },
        h('h2', {}, t('Your bills')),
        sorted.length ? h('ul', { class: 'list' }, sorted.map((b) => {
          const next = nextDue(b, today);
          const days = next ? daysBetween(today, next) : null;
          const when = !next ? t('Ended') : days === 0 ? t('Due today') : days === 1 ? t('Due tomorrow') : t('Next {date}', { date: shortDate(next) });
          return h('li', {}, h('button', { type: 'button', class: 'row', onclick: () => edit(b) },
            h('span', { class: 'row-main' }, h('strong', {}, b.name), h('small', { class: 'muted' }, `${cadenceName(b.cadence)} · ${when}`)),
            h('span', { class: 'amount' }, secret((b.varies ? '~' : '') + ctx.money(b.amount, b.currency)))));
        })) : h('p', { class: 'muted' }, t('No bills yet. Add rent, phone, insurance and subscriptions to see what is coming up.')),
        h('div', { class: 'actions' }, h('button', { type: 'button', class: 'btn primary', onclick: () => edit() }, t('+ Add a bill'))));
    };

    const draw = () => fill(root,
      h('header', { class: 'page-head' }, h('h1', {}, t('Bills & subscriptions'))),
      summaryCard(),
      suggestionsCard(),
      calendarCard(),
      billsCard(),
      !transactions.length ? h('p', { class: 'muted small' }, t('Import a few months of statements and repeating charges like subscriptions are found for you.')) : null);
    await reload();
  },
};

/** Home card: bills due in the next two weeks, or a nudge when repeating charges were found but no bills saved yet. */
export async function homeBillsCard(ctx: AppContext, accounts: Account[], transactions: Transaction[], categories: Category[], today: string): Promise<HTMLElement | null> {
  const [bills, dismissed] = await Promise.all([loadBills(ctx), loadDismissed(ctx)]);
  const head = (title: string) => h('div', { class: 'row-between' }, h('h2', {}, title), h('button', { class: 'link', onclick: () => ctx.go('bills') }, t('Calendar')));
  if (!bills.length) {
    const found = suggestions(bills, dismissed, transactions, accounts, categories);
    if (!found.length) return null;
    return h('section', { class: 'card tip' }, head(t('Upcoming bills')),
      h('p', { class: 'small' }, tn(found.length, 'Found {n} charge that repeats, like {name}. Add it to see when it is due next.', 'Found {n} charges that repeat, like {name}. Add them to see when they are due next.', { name: found[0]!.name })),
      h('div', { class: 'actions' }, h('button', { class: 'btn', onclick: () => ctx.go('bills') }, t('Review'))));
  }
  const items = billCalendar(bills, [], transactions, today, addDays(today, 13)).filter((i) => !i.paid);
  return h('section', { class: 'card' }, head(t('Upcoming bills')),
    items.length ? h('ul', { class: 'home-list' }, items.slice(0, 4).map((i) => {
      const days = daysBetween(today, i.date);
      const when = days === 0 ? t('Due today') : days === 1 ? t('Due tomorrow') : t('Due {date} · in {n} days', { date: shortDate(i.date), n: days });
      return h('li', {},
        h('span', {}, h('strong', {}, i.name), h('small', { class: `muted ${days <= 2 ? 'neg' : ''}` }, when)),
        h('span', { class: 'right' }, secret((i.varies ? '~' : '') + ctx.money(i.amount, i.currency), 'strong')));
    })) : h('p', { class: 'small muted' }, t('Nothing due in the next two weeks.')),
    items.length > 4 ? h('p', { class: 'small muted' }, tn(items.length - 4, '+{n} more', '+{n} more')) : null);
}
