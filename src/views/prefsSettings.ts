import type { AppContext } from '../lib/module';
import { field, h, select } from '../lib/dom';
import { t } from '../lib/i18n';
import { hideBalances, setHideBalances } from '../lib/privacy';
import { REMINDER_CHOICES, reminderDays } from '../lib/lock';
import { ALERT_CHOICES, ALERT_KEY, budgetAlertAt } from '../modules/import-budget/budgetSummary';

/** The "Privacy & alerts" card in Settings: hide balances and the budget warning level. */
export async function privacyAlertsCard(ctx: AppContext): Promise<HTMLElement> {
  const hide = h('input', { type: 'checkbox', checked: hideBalances() });
  hide.addEventListener('change', () => { setHideBalances(hide.checked); ctx.toast(hide.checked ? t('Balances hidden') : t('Balances shown')); });

  const current = Math.round((await budgetAlertAt(ctx.db)) * 100);
  const choices = ALERT_CHOICES.includes(current) ? ALERT_CHOICES : [...ALERT_CHOICES, current].sort((a, b) => a - b);
  const alert = select('budgetAlert', choices.map((p) => [String(p), t('At {pct}% of the budget', { pct: p })]), String(current));
  alert.addEventListener('change', async () => { await ctx.db.setSetting(ALERT_KEY, Number(alert.value)); ctx.toast(t('Saved')); });

  return h('section', { class: 'card' }, h('h2', {}, t('Privacy & alerts')),
    h('label', { class: 'switch' }, hide, h('span', {}, t('Hide balances until tapped')),
      h('small', { class: 'hint' }, t('Amounts on the Overview, Accounts and Trends screens show as •••• until you tap them. Handy when checking the app in public. Only on this device.'))),
    field(t('Budget warning'), alert, t('A category’s bar turns to the warning color once this much of its budget is spent. Applies to variable spending.')));
}

/** "Remind me to save a backup" frequency picker for the Backup card. */
export async function backupReminderField(ctx: AppContext): Promise<HTMLElement> {
  const label = (d: number) => d === 0 ? t('Never') : d === 7 ? t('Every week') : d === 14 ? t('Every 2 weeks') : d === 30 ? t('Every month') : t('Every 3 months');
  const days = await reminderDays(ctx.db);
  const choices = REMINDER_CHOICES.includes(days) ? REMINDER_CHOICES : [...REMINDER_CHOICES, days].sort((a, b) => a - b);
  const sel = select('backupReminderDays', choices.map((d) => [String(d), REMINDER_CHOICES.includes(d) ? label(d) : t('Every {n} days', { n: d })]), String(days));
  sel.addEventListener('change', async () => {
    const d = Number(sel.value);
    await ctx.db.setSetting('backupReminderDays', d);
    await ctx.db.setSetting('backupReminder', d > 0);
    ctx.toast(t('Saved'));
  });
  return field(t('Remind me to save a backup'), sel, t('Shown on the Overview screen. The app cannot send notifications.'));
}
