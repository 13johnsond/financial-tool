/** Transactions with a category picker. Changing one offers to move similar ones and remember. Used by Budget and Transactions. */
import type { AppContext } from '../../lib/module';
import type { Category, Transaction } from '../../lib/types';
import { h } from '../../lib/dom';
import { newId } from '../../lib/id';
import { t } from '../../lib/i18n';
import { normalizeMerchant, recategorize, suggestRuleText } from './categorize';
import { categorySelect } from './importView';
import type { StatementsRepo } from './repo';

export function txList(
  ctx: AppContext, repo: StatementsRepo, shown: Transaction[], all: Transaction[], categories: Category[], redraw: () => Promise<void>,
  opts: { empty?: string; fullDate?: boolean; currencyOf?: (accountId: string) => string | undefined; detail?: (tx: Transaction) => string } = {},
): HTMLElement {
  const box = h('div', {});
  for (const tx of [...shown].sort((a, b) => b.date.localeCompare(a.date))) {
    // Hidden categories are left out of the picker, except the one this transaction is in:
    // without it the picker would show the first category in the list as if it were picked.
    const sel = categorySelect(categories.filter((c) => !c.archived || c.id === tx.categoryId), tx.categoryId);
    const extra = opts.detail?.(tx);
    const row = h('div', { class: 'st-tx' },
      h('span', { class: 'st-muted' }, opts.fullDate ? tx.date : tx.date.slice(5)),
      h('div', { class: 'desc' }, tx.description, extra ? h('div', { class: 'st-muted' }, extra) : null),
      h('span', { class: `st-amt ${tx.amount > 0 ? 'st-in' : ''}` }, ctx.money(tx.amount, opts.currencyOf?.(tx.accountId))),
      h('span', {}), sel, h('span', {}));
    const ask = h('div', {});
    sel.addEventListener('change', async () => {
      const newCat = sel.value;
      const matchText = suggestRuleText(tx.description);
      const similar = all.filter((o) => o.id !== tx.id && matchText && normalizeMerchant(o.description).includes(matchText));
      const [rules, manual] = await Promise.all([repo.rules(), repo.manualIds()]);
      const apply = async (toSimilar: boolean) => {
        const res = recategorize(all, tx.id, newCat, { applyToSimilar: toSimilar, remember: toSimilar, matchText, existingRules: rules, manuallySet: manual, newId });
        await repo.putTransactions(res.changed);
        if (res.rule) await repo.putRule(res.rule);
        manual.add(tx.id);
        await repo.setManualIds(manual);
        ctx.toast(toSimilar ? t('Moved {n} and will remember “{text}”', { n: res.changed.length, text: matchText }) : t('Category changed'));
        await redraw();
      };
      if (!matchText) return apply(false);
      const one = h('button', { type: 'button' }, t('Just this one'));
      const many = h('button', { type: 'button' }, similar.length ? t('All {n} + future', { n: similar.length + 1 }) : t('This + future ones'));
      one.addEventListener('click', () => void apply(false));
      many.addEventListener('click', () => void apply(true));
      ask.replaceChildren(h('div', { class: 'st-card' },
        h('p', {}, t('Also move other “{text}” transactions and remember this for future imports?', { text: matchText })),
        h('div', { class: 'st-row' }, one, many)));
    });
    box.append(row, ask);
  }
  if (!shown.length) box.append(h('p', { class: 'st-muted' }, opts.empty ?? t('No transactions this month.')));
  return box;
}
