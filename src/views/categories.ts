/**
 * Settings > Category icons, colors & names: pick an icon and color for each category, rename it,
 * and hide it or bring a hidden one back. Budgets and types stay on the Budget screen's editor.
 */
import type { AppContext, FeatureModule } from '../lib/module';
import type { Category } from '../lib/types';
import { fill, h, sheet } from '../lib/dom';
import { t } from '../lib/i18n';
import { ensureCategories, repoFromDb } from '../modules/import-budget/repo';
import { localizeCategories } from '../modules/import-budget/categoryNames';
import { UNCATEGORIZED_ID } from '../modules/import-budget/categorize';
import { CATEGORY_COLORS, DEFAULT_ICONS, ICON_CHOICES, categoryIcon, cleanIcon, isColor } from '../modules/import-budget/categoryLook';

const KINDS: Category['kind'][] = ['fixed', 'variable', 'transfer', 'income'];

function kindTitle(k: Category['kind']): string {
  return { fixed: t('Fixed costs'), variable: t('Variable costs'), transfer: t('Transfers'), income: t('Income') }[k];
}

function iconTile(c: Category): HTMLElement {
  const tile = h('span', { class: 'cat-icon', 'aria-hidden': 'true' }, categoryIcon(c) || '·');
  if (c.color && isColor(c.color)) tile.style.setProperty('--c', c.color);
  return tile;
}

export const categoriesView: FeatureModule = {
  id: 'categories',
  get title() { return t('Categories'); },
  icon: '🎨',
  placement: 'more',
  async render(root, ctx) {
    const repo = repoFromDb(ctx.db);
    await ensureCategories(repo);
    const draw = async () => {
      const cats = localizeCategories(await repo.categories());
      const row = (c: Category) => h('li', {},
        h('button', { class: `row cat-look${c.archived ? ' hidden-cat' : ''}`, onclick: () => edit(ctx, c, async (next) => { await repo.putCategories([next]); await draw(); }) },
          iconTile(c),
          h('span', { class: 'row-main' }, h('strong', {}, c.name), c.archived ? h('small', { class: 'muted' }, t('Hidden')) : null),
          h('span', { class: 'chev' }, '›')));
      const shown = cats.filter((c) => !c.archived), hidden = cats.filter((c) => c.archived);
      fill(root,
        h('header', { class: 'page-head' },
          h('button', { class: 'icon-btn', 'aria-label': t('Back'), onclick: () => (history.length > 1 ? history.back() : ctx.go('settings')) }, '‹'),
          h('h1', {}, t('Categories'))),
        h('p', { class: 'small muted' }, t('Tap a category to change its icon, color or name, or to hide it. Set budgets on the Budget screen.')),
        ...KINDS.map((k) => {
          const list = shown.filter((c) => c.kind === k);
          return list.length ? h('section', { class: 'card' }, h('h2', {}, kindTitle(k)), h('ul', { class: 'list' }, list.map(row))) : null;
        }),
        hidden.length ? h('section', { class: 'card' }, h('h2', {}, t('Hidden categories')),
          h('p', { class: 'small muted' }, t('Hidden categories are left out of category lists and budgets. Spending already in them still counts.')),
          h('ul', { class: 'list' }, hidden.map(row))) : null,
      );
    };
    await draw();
  },
};

/** Bottom sheet to edit one category's look, name and hidden state. */
function edit(ctx: AppContext, c: Category, save: (c: Category) => Promise<void>): void {
  const draft: Category = { ...c };
  const preview = h('div', { class: 'cat-look' });
  const drawPreview = () => preview.replaceChildren(iconTile(draft), h('strong', {}, draft.name.trim() || t('Untitled')));

  const name = h('input', { value: c.name, 'aria-label': t('Category name'), maxlength: 40, autocomplete: 'off' });
  name.addEventListener('input', () => { draft.name = name.value; drawPreview(); });

  const icons = h('div', { class: 'icon-grid', role: 'group', 'aria-label': t('Icon') });
  const custom = h('input', { placeholder: t('Or type any emoji'), 'aria-label': t('Or type any emoji'), autocomplete: 'off', maxlength: 12 });
  const drawIcons = () => {
    const now = categoryIcon(draft);
    const choices = now && !ICON_CHOICES.includes(now) ? [now, ...ICON_CHOICES] : ICON_CHOICES;
    icons.replaceChildren(
      ...choices.map((i) => {
        const b = h('button', { type: 'button', 'aria-pressed': String(i === now), 'aria-label': i }, i);
        b.addEventListener('click', () => { draft.icon = i; drawIcons(); drawPreview(); });
        return b;
      }),
      (() => {
        const b = h('button', { type: 'button', 'aria-pressed': String(now === ''), 'aria-label': t('No icon') }, '∅');
        b.addEventListener('click', () => { draft.icon = ''; drawIcons(); drawPreview(); });
        return b;
      })());
  };
  custom.addEventListener('input', () => {
    const v = cleanIcon(custom.value);
    if (!v) return;
    draft.icon = v; drawIcons(); drawPreview();
  });

  const colors = h('div', { class: 'swatches', role: 'group', 'aria-label': t('Color') });
  const drawColors = () => {
    const auto = h('button', { type: 'button', class: 'swatch auto', 'aria-pressed': String(!draft.color), 'aria-label': t('Automatic'), title: t('Automatic') }, !draft.color ? '✓' : '');
    auto.addEventListener('click', () => { delete draft.color; drawColors(); drawPreview(); });
    colors.replaceChildren(auto, ...CATEGORY_COLORS.map((col) => {
      const on = draft.color === col;
      const b = h('button', { type: 'button', class: 'swatch', 'aria-pressed': String(on), 'aria-label': col }, on ? '✓' : '');
      b.style.setProperty('--sw', col);
      b.addEventListener('click', () => { draft.color = col; drawColors(); drawPreview(); });
      return b;
    }));
  };

  // "Other" catches everything the app cannot sort, so it always stays visible.
  const canHide = c.id !== UNCATEGORIZED_ID;
  const hide = h('input', { type: 'checkbox', checked: !!c.archived, disabled: !canHide });
  hide.addEventListener('change', () => { draft.archived = hide.checked || undefined; });

  const reset = h('button', { type: 'button', class: 'btn' }, t('Reset icon and color'));
  reset.addEventListener('click', () => { delete draft.icon; delete draft.color; custom.value = ''; drawIcons(); drawColors(); drawPreview(); });
  reset.hidden = !(c.id in DEFAULT_ICONS) && !c.icon && !c.color;

  const saveBtn = h('button', { type: 'button', class: 'btn primary' }, t('Save'));
  const cancel = h('button', { type: 'button', class: 'btn' }, t('Cancel'));

  drawPreview(); drawIcons(); drawColors();
  const body = h('div', { class: 'form' },
    preview,
    h('label', { class: 'field' }, h('span', { class: 'field-label' }, t('Name')), name),
    h('div', { class: 'field' }, h('span', { class: 'field-label' }, t('Icon')), icons, custom),
    h('div', { class: 'field' }, h('span', { class: 'field-label' }, t('Color')), colors,
      h('small', { class: 'hint' }, t('Used for this category in charts. Automatic picks a color by its place in the chart.'))),
    h('label', { class: 'switch' }, hide, h('span', {}, t('Hide this category')),
      h('small', { class: 'hint' }, canHide ? t('Left out of category lists and budgets. Spending already in it still counts.') : t('“Other” holds whatever the app cannot sort, so it cannot be hidden.'))),
    h('div', { class: 'actions' }, reset, cancel, saveBtn));
  const s = sheet(c.name, body);
  cancel.addEventListener('click', s.close);
  saveBtn.addEventListener('click', async () => {
    saveBtn.disabled = true;
    const next: Category = { ...draft, name: draft.name.trim() || t('Untitled') };
    if (!next.archived) delete next.archived;
    await save(next);
    s.close();
    ctx.toast(t('Category saved'));
  });
}
