/** Split expenses: split one bill, or keep a running tab for a group or trip. Everything stays on this device. */
import type { FeatureModule } from '../../lib/module';
import { fill, h } from '../../lib/dom';
import { t } from '../../lib/i18n';
import { billCard } from './splitBill';
import { groupDetail, groupsList } from './splitGroups';
import { loadGroups } from './splitStore';
import { segmented } from './ui';
import './split.css';

let tab: 'bill' | 'groups' = 'bill';
let openGroup: string | null = null;

export const splitView: FeatureModule = {
  id: 'split',
  get title() { return t('Split expenses'); },
  icon: '👥',
  placement: 'more',
  async render(root, ctx) {
    const base = (await ctx.db.settings()).baseCurrency;
    const draw = async (): Promise<void> => {
      const groups = await loadGroups(ctx.db);
      const g = openGroup ? groups.find((x) => x.id === openGroup) : undefined;
      if (g) { fill(root, ...groupDetail(ctx, g, base, () => { openGroup = null; void draw(); }, () => void draw())); window.scrollTo(0, 0); return; }
      openGroup = null;
      const switcher = segmented('splitTab', [['bill', t('Split a bill')], ['groups', t('Groups & trips')]], tab);
      switcher.addEventListener('change', () => { tab = switcher.value as typeof tab; void draw(); });
      const open = (id: string) => { openGroup = id; tab = 'groups'; void draw(); };
      fill(root,
        h('header', { class: 'page-head' }, h('h1', {}, t('Split expenses'))),
        h('div', { class: 'split-tabs' }, switcher),
        tab === 'bill' ? billCard(ctx, groups, base, open) : groupsList(ctx, groups, base, open, () => void draw()),
        h('p', { class: 'hint' }, t('Names and amounts here stay on this device. They are only shared if you tap Share summary.')));
    };
    await draw();
  },
};
