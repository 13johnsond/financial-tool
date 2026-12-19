/** "Customize Home": choose which cards the Home screen shows and put them in order. */
import { h, sheet } from '../lib/dom';
import { t } from '../lib/i18n';
import type { AppContext } from '../lib/module';
import { HOME_LAYOUT_KEY, moveCard, normalizeLayout, setCardShown, type HomeCardId, type HomeLayout, DEFAULT_HOME_LAYOUT } from '../lib/homeLayout';

export function homeCardName(id: HomeCardId): string {
  switch (id) {
    case 'totals': return t('Net worth and totals');
    case 'netWorth': return t('Net worth over time');
    case 'budget': return t('Budget left this month');
    case 'goals': return t('Savings goals');
    case 'cardPayments': return t('Upcoming card payments');
    case 'bills': return t('Upcoming bills');
    case 'week': return t('Spending this week');
    case 'tips': return t('Tips');
  }
}

export async function loadHomeLayout(ctx: AppContext): Promise<HomeLayout> {
  return normalizeLayout(await ctx.db.getSetting<unknown>(HOME_LAYOUT_KEY, DEFAULT_HOME_LAYOUT));
}

/** Opens the editor sheet. `onChange` runs after every change (e.g. to redraw Home behind it). */
export async function openHomeEditor(ctx: AppContext, onChange?: () => void): Promise<void> {
  let layout = await loadHomeLayout(ctx);
  const list = h('ul', { class: 'list home-edit' });
  const save = async (next: HomeLayout, focus?: string) => {
    layout = next;
    await ctx.db.setSetting(HOME_LAYOUT_KEY, layout);
    draw();
    if (focus) (list.querySelector(`[data-focus="${focus}"]`) as HTMLElement | null)?.focus();
    onChange?.();
  };
  const draw = () => {
    list.replaceChildren(...layout.order.map((id, i) => {
      const name = homeCardName(id);
      const shown = h('input', { type: 'checkbox', checked: !layout.hidden.includes(id), 'aria-label': t('Show {card}', { card: name }) });
      shown.addEventListener('change', () => void save(setCardShown(layout, id, shown.checked)));
      return h('li', { class: 'home-edit-row' },
        h('label', { class: 'home-edit-name' }, shown, h('span', {}, name)),
        h('button', { class: 'icon-btn', 'data-focus': `${id}-up`, disabled: i === 0, 'aria-label': t('Move {card} up', { card: name }),
          onclick: () => void save(moveCard(layout, id, -1), `${id}-up`) }, '↑'),
        h('button', { class: 'icon-btn', 'data-focus': `${id}-down`, disabled: i === layout.order.length - 1, 'aria-label': t('Move {card} down', { card: name }),
          onclick: () => void save(moveCard(layout, id, 1), `${id}-down`) }, '↓'));
    }));
  };
  draw();
  sheet(t('Customize Home'), h('div', {},
    h('p', { class: 'small muted' }, t('Tick the cards to show and use the arrows to change their order. Backup reminders and the welcome card always show.')),
    list,
    h('div', { class: 'actions' }, h('button', { class: 'btn', onclick: () => void save({ ...DEFAULT_HOME_LAYOUT, order: [...DEFAULT_HOME_LAYOUT.order] }) }, t('Reset to default')))));
}
