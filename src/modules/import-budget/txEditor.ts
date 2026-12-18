/**
 * A transaction's details sheet: category, split across categories, notes and tags.
 * Opened from any transaction list (Budget, Transactions). Saves through the repo so it syncs.
 */
import type { AppContext } from '../../lib/module';
import type { Category, Transaction, TxSplit } from '../../lib/types';
import { field, h, sheet } from '../../lib/dom';
import { t } from '../../lib/i18n';
import { parseMoney, centsToInput } from '../../lib/money';
import { allTags, checkSplits, evenParts, isSplit, parseTags, withNotesAndTags, withSplits } from '../../lib/txExtras';
import { categorySelect } from './importView';
import type { StatementsRepo } from './repo';

interface PartRow { categoryId: string; amount: number; note?: string }

export function openTxEditor(
  ctx: AppContext, repo: StatementsRepo, tx: Transaction, categories: Category[], all: Transaction[], onSaved: () => void | Promise<void>,
  opts: { currency?: string; accountName?: string } = {},
): void {
  const active = categories.filter((c) => !c.archived || c.id === tx.categoryId || tx.splits?.some((s) => s.categoryId === c.id));
  const money = (c: number) => ctx.money(c, opts.currency);
  const sign = tx.amount < 0 ? -1 : 1;
  const total = Math.abs(tx.amount);

  // ---- Category, or parts when split
  let parts: PartRow[] = isSplit(tx) ? tx.splits.map((s) => ({ ...s, amount: Math.abs(s.amount) })) : [];
  /** The last part takes what is left until the user types into it. */
  let lastTouched = parts.length > 0;
  const catSel = categorySelect(active, tx.categoryId);
  const catField = field(t('Category'), catSel);
  const partsBox = h('div', { class: 'tx-parts' });
  const status = h('p', { class: 'st-muted', role: 'status' });
  const splitBtn = h('button', { type: 'button', class: 'btn' }, t('Split across categories'));
  const addBtn = h('button', { type: 'button', class: 'btn' }, t('Add a part'));
  const evenBtn = h('button', { type: 'button', class: 'btn' }, t('Split evenly'));
  const unsplitBtn = h('button', { type: 'button', class: 'btn' }, t('Don’t split'));
  const splitActions = h('div', { class: 'tx-row-actions' }, addBtn, evenBtn, unsplitBtn);
  const save = h('button', { type: 'button', class: 'btn primary' }, t('Save'));

  const refreshStatus = () => {
    if (parts.length < 2) { status.textContent = ''; save.disabled = false; return; }
    const c = checkSplits(tx.amount, parts.map((p) => ({ ...p, amount: sign * p.amount })));
    save.disabled = !c.ok;
    status.className = c.ok ? 'st-ok' : 'st-warn';
    status.textContent = c.ok ? t('✓ The parts add up to {amount}.', { amount: money(total) })
      : c.problem === 'empty-part' ? t('Each part needs an amount.')
      : c.problem === 'wrong-sign' ? t('Amounts must be more than zero.')
      : c.remaining * sign > 0 ? t('{amount} still to share out.', { amount: money(Math.abs(c.remaining)) })
      : t('The parts add up to {amount} more than the total.', { amount: money(Math.abs(c.remaining)) });
  };

  const fillLast = () => {
    if (lastTouched || parts.length < 2) return;
    const others = parts.slice(0, -1).reduce((a, p) => a + p.amount, 0);
    parts[parts.length - 1]!.amount = Math.max(0, total - others);
  };

  const drawParts = () => {
    const splitting = parts.length >= 2;
    catField.hidden = splitting;
    splitBtn.hidden = splitting;
    splitActions.hidden = !splitting;
    partsBox.replaceChildren();
    if (!splitting) { refreshStatus(); return; }
    parts.forEach((p, i) => {
      const sel = categorySelect(active, p.categoryId);
      sel.addEventListener('change', () => { p.categoryId = sel.value; refreshStatus(); });
      const amt = h('input', { inputmode: 'decimal', autocomplete: 'off', value: centsToInput(p.amount), 'aria-label': t('Amount of part {n}', { n: i + 1 }) });
      amt.addEventListener('input', () => {
        const v = parseMoney(amt.value);
        p.amount = v === null ? 0 : Math.abs(v);
        if (i === parts.length - 1) lastTouched = true;
        else if (!lastTouched) {
          fillLast();
          const lastInput = partsBox.querySelectorAll<HTMLInputElement>('input')[parts.length - 1];
          if (lastInput) lastInput.value = centsToInput(parts[parts.length - 1]!.amount);
        }
        refreshStatus();
      });
      const del = h('button', { type: 'button', class: 'icon-btn', 'aria-label': t('Remove part {n}', { n: i + 1 }) }, '✕');
      del.addEventListener('click', () => {
        parts.splice(i, 1);
        if (parts.length === 1) { catSel.value = parts[0]!.categoryId; parts = []; }
        else { lastTouched = false; fillLast(); }
        drawParts();
      });
      partsBox.append(h('div', { class: 'tx-part' }, sel, amt, del));
    });
    refreshStatus();
  };

  splitBtn.addEventListener('click', () => {
    // Start with the current category for the whole amount, and an empty second part to fill in.
    // Second part: "Other" until the user picks (a neutral starting point), else the first variable category.
    const other = (catSel.value !== 'cat-other' && active.some((c) => c.id === 'cat-other') ? 'cat-other' : undefined)
      ?? active.find((c) => c.id !== catSel.value && c.kind === 'variable')?.id ?? catSel.value;
    parts = [{ categoryId: catSel.value, amount: total }, { categoryId: other, amount: 0 }];
    lastTouched = true; // the first part holds the total; the user moves some of it to the second
    drawParts();
    partsBox.querySelectorAll<HTMLInputElement>('input')[0]?.select();
  });
  addBtn.addEventListener('click', () => {
    parts.push({ categoryId: active.find((c) => c.kind === 'variable')?.id ?? catSel.value, amount: 0 });
    lastTouched = false;
    fillLast();
    drawParts();
  });
  evenBtn.addEventListener('click', () => {
    evenParts(total, parts.length).forEach((v, i) => { parts[i]!.amount = v; });
    lastTouched = true;
    drawParts();
  });
  unsplitBtn.addEventListener('click', () => {
    const biggest = parts.reduce((a, b) => (b.amount > a.amount ? b : a));
    catSel.value = biggest.categoryId;
    parts = [];
    drawParts();
  });

  // ---- Notes and tags
  const notes = h('textarea', { rows: 3, maxlength: 1000, placeholder: t('Anything to remember about this one') });
  notes.value = tx.notes ?? '';
  const tags = h('input', { autocomplete: 'off', value: (tx.tags ?? []).join(', '), placeholder: t('For example: vacation, work trip') });
  const known = allTags(all).slice(0, 12);
  const chips = h('div', { class: 'tx-chips' }, ...known.map(({ tag }) => {
    const b = h('button', { type: 'button', class: 'tx-chip' }, `#${tag}`);
    b.addEventListener('click', () => {
      const cur = parseTags(tags.value);
      tags.value = (cur.includes(tag) ? cur.filter((x) => x !== tag) : [...cur, tag]).join(', ');
    });
    return b;
  }));

  const cancel = h('button', { type: 'button', class: 'btn' }, t('Cancel'));
  const body = h('div', { class: 'form' },
    h('div', {},
      h('strong', {}, tx.description),
      h('p', { class: 'st-muted' }, [tx.date, opts.accountName, money(tx.amount)].filter(Boolean).join(' · '))),
    catField, splitBtn, partsBox, status, splitActions,
    h('p', { class: 'st-muted' }, t('Splitting counts each part in its own budget, for example a Costco trip that is part groceries, part household.')),
    field(t('Notes'), notes),
    field(t('Tags'), tags, t('Separate tags with commas. Search for them on the Transactions screen.')),
    known.length ? chips : null,
    h('div', { class: 'actions st-row' }, cancel, save));
  const s = sheet(t('Transaction details'), body);
  cancel.addEventListener('click', s.close);
  drawParts();

  save.addEventListener('click', async () => {
    const now = new Date().toISOString();
    let next: Transaction;
    try {
      next = parts.length >= 2
        ? withSplits(tx, parts.map((p): TxSplit => ({ categoryId: p.categoryId, amount: sign * p.amount, note: p.note })), now)
        : withSplits(tx, [{ categoryId: catSel.value, amount: tx.amount }], now);
    } catch { refreshStatus(); return; }
    next = withNotesAndTags(next, notes.value, parseTags(tags.value), now);
    save.disabled = true;
    await repo.putTransactions([next]);
    // Picked by hand: "move similar ones" and new rules leave it alone from now on.
    if (next.categoryId !== tx.categoryId || next.splits) {
      const m = await repo.manualIds();
      m.add(tx.id);
      await repo.setManualIds(m);
    }
    s.close();
    ctx.toast(t('Saved'));
    await onSaved();
  });
}
