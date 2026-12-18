import type { FeatureModule } from '../lib/module';
import { field, fill, h, select } from '../lib/dom';
import { CURRENCIES } from '../lib/currencies';
import { computeTotals, monthlyTakeHome } from '../lib/money';
import { installHint } from '../lib/install';
import { locale, t, tn } from '../lib/i18n';
import { APP_NAME } from '../lib/brand';
import { backupReminderDue, reminderDays, SNOOZE_MS } from '../lib/lock';
import { hideBalances, secret, setHideBalances } from '../lib/privacy';

export const homeView: FeatureModule = {
  id: 'home',
  get title() { return t('Home'); },
  icon: '🏠',
  placement: 'tab',
  async render(root, ctx) {
    const [settings, accounts, incomes] = await Promise.all([ctx.db.settings(), ctx.db.all('accounts'), ctx.db.all('incomes')]);
    const cur = settings.baseCurrency;
    const oldCopies = (await ctx.db.keys('statementFiles')).length;
    const tot = computeTotals(accounts, cur);
    const monthlyNet = incomes.filter((i) => i.currency === cur).reduce((s, i) => s + monthlyTakeHome(i), 0);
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
        : h('section', { class: 'card stats' },
            stat(t('Net worth'), m(tot.netWorth), tot.netWorth < 0 ? 'neg' : ''),
            stat(t('Cash'), m(tot.cash)),
            stat(t('Investments'), m(tot.investments)),
            stat(t('Credit card debt'), m(tot.cardDebt), tot.cardDebt > 0 ? 'neg' : '',
              tot.utilization !== null ? t('{pct}% of limits used', { pct: Math.round(tot.utilization * 100) }) : undefined),
            tot.otherDebt ? stat(t('Loans'), m(tot.otherDebt), 'neg') : null,
            monthlyNet ? stat(t('Monthly take-home'), m(monthlyNet)) : null,
            tot.monthlyInterest ? stat(t('Interest per month (est.)'), m(tot.monthlyInterest), 'neg', t('At current balances and APRs')) : null),
      tot.skipped ? h('p', { class: 'muted small' }, tn(tot.skipped, '{n} account in another currency is not in these totals.', '{n} accounts in other currencies are not in these totals.')) : null,
      tot.utilization !== null && tot.utilization > 0.3
        ? h('section', { class: 'card tip' }, h('strong', {}, t('Tip:') + ' '), t('Your cards are {pct}% used. Keeping this under 30% usually helps credit scores.', { pct: Math.round(tot.utilization * 100) }))
        : null,
    );
  },
};
