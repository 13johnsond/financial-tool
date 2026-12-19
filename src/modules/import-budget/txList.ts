/** Transactions with a category picker. Changing one offers to move similar ones and remember. Used by Budget and Transactions. */
import type { AppContext } from '../../lib/module';
import type { Category, Transaction } from '../../lib/types';
import { h } from '../../lib/dom';
import { newId } from '../../lib/id';
import { t } from '../../lib/i18n';
import { normalizeMerchant, recategorize, suggestRuleText } from './categorize';
import { categorySelect } from './importView';
import type { StatementsRepo } from './repo';
import { isSplit, type SpendingTx } from '../../lib/txExtras';
import { openTxEditor } from './txEditor';

export function txList(
  ctx: AppContext, repo: StatementsRepo, shown: Transaction[], all: Transaction[], categories: Category[], redraw: () => Promise<void>,
  opts: {
    empty?: string; fullDate?: boolean; currencyOf?: (accountId: string) => string | undefined; detail?: (tx: Transaction) => string;
    /** Show in the given order (the Transactions screen sorts itself). */
    keepOrder?: boolean;
  } = {},
): HTMLElement {
  const box = h('div', {});
  // "Move similar ones" never touches split transactions: their parts were shared out by hand.
  const movable = all.filter((o) => !isSplit(o));
  const order = opts.keepOrder ? shown : [...shown].sort((a, b) => b.date.localeCompare(a.date));
  for (const tx of order as SpendingTx[]) {
    const cur = opts.currencyOf?.(tx.accountId);
    const original = all.find((o) => o.id === tx.id) ?? tx;
    const edit = () => openTxEditor(ctx, repo, original, categories, all, redraw, { currency: cur, accountName: opts.detail?.(tx) });
    const split = isSplit(original);
    // Hidden categories are left out of the picker, except the one this transaction is in:
    // without it the picker would show the first category in the list as if it were picked.
    const sel = categorySelect(categories.filter((c) => !c.archived || c.id === tx.categoryId), tx.categoryId);
    const picker = split
      ? h('button', { type: 'button', class: 'st-split', onclick: edit }, tx.part
        ? t('✂️ Part {n} of {count}, of {amount}', { n: tx.part.index + 1, count: tx.part.count, amount: ctx.money(tx.part.total, cur) })
        : t('✂️ Split across {n} categories', { n: original.splits!.length }))
      : sel;
    const extra = opts.detail?.(tx);
    const tags = original.tags?.length ? original.tags.map((x) => `#${x}`).join(' ') : '';
    const note = tx.notes ? `📝 ${tx.notes.length > 80 ? `${tx.notes.slice(0, 80)}…` : tx.notes}` : '';
    const row = h('div', { class: 'st-tx' },
      h('span', { class: 'st-muted' }, opts.fullDate ? tx.date : tx.date.slice(5)),
      h('div', { class: 'desc' }, tx.description,
        extra ? h('div', { class: 'st-muted' }, extra) : null,
        note ? h('div', { class: 'st-muted st-note' }, note) : null,
        tags ? h('div', { class: 'st-tags' }, tags) : null),
      h('span', { class: `st-amt ${tx.amount > 0 ? 'st-in' : ''}` }, ctx.money(tx.amount, cur)),
      h('span', {}), picker,
      h('button', { type: 'button', class: 'st-edit', onclick: edit, 'aria-label': t('Details, split, notes and tags for {description}', { description: tx.description }), title: t('Details') }, '✎'));
    const ask = h('div', {});
    sel.addEventListener('change', async () => {
      const newCat = sel.value;
      const matchText = suggestRuleText(tx.description);
      const similar = movable.filter((o) => o.id !== tx.id && matchText && normalizeMerchant(o.description).includes(matchText));
      const [rules, manual] = await Promise.all([repo.rules(), repo.manualIds()]);
      const apply = async (toSimilar: boolean) => {
        const res = recategorize(movable, tx.id, newCat, { applyToSimilar: toSimilar, remember: toSimilar, matchText, existingRules: rules, manuallySet: manual, newId });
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
