/** Settings cards: how numbers look, when weeks and budget months start, and the Home screen layout. */
import { field, h, select } from '../lib/dom';
import { t } from '../lib/i18n';
import type { AppContext } from '../lib/module';
import { formatMoney } from '../lib/money';
import { numberStyle, setNumberStyle, setShowCents, showCents, type NumberStyle } from '../lib/format';
import { MAX_START_DAY, regionWeekStart } from '../lib/period';
import { openHomeEditor } from './homeEditor';

const DAY_NAMES = (): Record<0 | 1 | 6, string> => ({ 0: t('Sunday'), 1: t('Monday'), 6: t('Saturday') });

export async function formatSettingsCards(ctx: AppContext): Promise<HTMLElement[]> {
  const s = await ctx.db.settings();
  const sample = h('p', { class: 'small muted' });
  const showSample = () => { sample.textContent = t('Example: {amount}', { amount: formatMoney(123456789, s.baseCurrency) }); };

  const styleSel = select('numberFormat', [
    ['auto', t('Match language')], ['comma-dot', '1,234.56'], ['dot-comma', '1.234,56'], ['space-comma', '1 234,56'],
  ], numberStyle());
  styleSel.addEventListener('change', () => { setNumberStyle(styleSel.value as NumberStyle); showSample(); ctx.toast(t('Saved')); });
  const cents = h('input', { type: 'checkbox', checked: showCents() });
  cents.addEventListener('change', () => { setShowCents(cents.checked); showSample(); ctx.toast(t('Saved')); });
  showSample();

  const days = DAY_NAMES();
  const weekSel = select('weekStart', [
    ['auto', t('Automatic ({day})', { day: days[regionWeekStart()] })], ['1', days[1]], ['0', days[0]], ['6', days[6]],
  ], s.weekStart === undefined ? 'auto' : String(s.weekStart));
  weekSel.addEventListener('change', async () => {
    await ctx.db.saveSettings({ weekStart: weekSel.value === 'auto' ? undefined : (Number(weekSel.value) as 0 | 1 | 6) });
    ctx.toast(t('Saved'));
  });

  const startSel = select('budgetMonthStart', Array.from({ length: MAX_START_DAY }, (_, i) =>
    [String(i + 1), i === 0 ? t('1st (calendar month)') : t('Day {n}', { n: i + 1 })] as [string, string]), String(s.budgetMonthStartDay ?? 1));
  startSel.addEventListener('change', async () => {
    const day = Number(startSel.value);
    await ctx.db.saveSettings({ budgetMonthStartDay: day > 1 ? day : undefined });
    ctx.toast(t('Saved'));
  });

  return [
    h('section', { class: 'card' }, h('h2', {}, t('Numbers and dates')),
      field(t('Number format'), styleSel),
      h('label', { class: 'switch' }, cents, h('span', {}, t('Show cents')), h('small', { class: 'hint' }, t('Off: amounts are rounded to whole units on screen. Math still uses exact amounts.'))),
      sample,
      field(t('Week starts on'), weekSel, t('Used for “Spending this week” on Home.')),
      field(t('Budget month starts on'), startSel, t('Pick your payday to budget from one paycheck to the next. Starting after the 15th, a period is named after the next month (25 Dec – 24 Jan is January).'))),
    h('section', { class: 'card' }, h('h2', {}, t('Home screen')),
      h('p', { class: 'small' }, t('Choose which cards Home shows and in what order.')),
      h('div', { class: 'actions' }, h('button', { class: 'btn', onclick: () => void openHomeEditor(ctx) }, t('Customize Home')))),
  ];
}
