/** "Split a bill": one restaurant bill or purchase, split evenly, by shares, percent, exact amounts or by item. */
import type { AppContext } from '../../lib/module';
import { fill, h, field, moneyInput, select, sheet as sheetOpen } from '../../lib/dom';
import { normalizeDecimal } from '../../lib/money';
import { newId, todayLocal } from '../../lib/id';
import { t } from '../../lib/i18n';
import { roundUpShares, splitBill, type BillResult, type BillSplit } from './engine';
import { live, note, percentInput, readMoney, readPercent, segmented, stat } from './ui';
import { saveGroup, type SplitGroup } from './splitStore';
import { shareText } from './splitShare';

type Mode = 'even' | 'shares' | 'percent' | 'amounts' | 'items';

interface PersonRow { id: string; name: HTMLInputElement; value: HTMLInputElement; el: HTMLElement }
interface ItemRow { name: HTMLInputElement; price: HTMLInputElement; who: Set<string>; chips: HTMLElement; el: HTMLElement }

export function billCard(ctx: AppContext, groups: SplitGroup[], baseCurrency: string, onSaved: (groupId: string) => void): HTMLElement {
  let group: SplitGroup | undefined;
  let cur = baseCurrency;
  let last: { result: BillResult; names: string[]; ids: string[] } | null = null;

  const groupSel = select('billGroup', [['', t('Just this bill')], ...groups.map((g) => [g.id, g.name] as [string, string])], '');
  const subtotal = moneyInput('billSubtotal');
  const subtotalField = field(t('Bill before tax and tip'), subtotal);
  const tax = percentInput('billTax');
  const taxUnit = select('billTaxUnit', [['pct', '%'], ['amt', cur]], 'pct');
  const tip = percentInput('billTip', undefined, '0');
  const tipUnit = select('billTipUnit', [['pct', '%'], ['amt', cur]], 'pct');
  const tipOnTax = h('input', { type: 'checkbox', name: 'tipOnTax' });
  const tipOnTaxRow = h('label', { class: 'switch' }, tipOnTax, h('span', {}, t('Tip on the total with tax')));
  const quickTips = h('div', { class: 'split-chips' }, [10, 15, 18, 20, 25].map((p) =>
    h('button', { type: 'button', class: 'chip', onclick: () => { tipUnit.value = 'pct'; tip.value = String(p); syncUnits(); compute(); } }, `${p}%`)));
  const mode = segmented('billMode', [['even', t('Even')], ['shares', t('Shares')], ['percent', '%'], ['amounts', t('Exact')], ['items', t('Items')]], 'even');
  const modeHint = h('small', { class: 'hint' });
  const peopleBox = h('div', { class: 'split-people' });
  const itemsBox = h('div', { class: 'split-items' });
  const addItemBtn = h('button', { type: 'button', class: 'btn', onclick: () => { addItem(); compute(); } }, t('+ Add item'));
  const addItemRow = h('div', { class: 'actions' }, addItemBtn);
  const addPersonBtn = h('button', { type: 'button', class: 'btn', onclick: () => { addPerson(); compute(); } }, t('+ Add person'));
  const roundUp = h('input', { type: 'checkbox', name: 'roundUp' });
  const out = h('div', { class: 'split-out' });
  const actions = h('div', { class: 'actions' });
  const people: PersonRow[] = [];
  const items: ItemRow[] = [];

  const syncUnits = () => {
    for (const s of [taxUnit, tipUnit]) (s.options[1] as HTMLOptionElement).textContent = cur;
    tax.placeholder = taxUnit.value === 'pct' ? '0' : '0.00';
    tip.placeholder = tipUnit.value === 'pct' ? '0' : '0.00';
    tipOnTaxRow.hidden = tipUnit.value !== 'pct';
  };

  const personLabel = (i: number) => people[i]?.name.value.trim() || t('Person {n}', { n: i + 1 });

  function addPerson(name = '', id = newId()): void {
    const row: PersonRow = {
      id,
      name: h('input', { name: `pn-${id}`, value: name, placeholder: t('Person {n}', { n: people.length + 1 }), autocomplete: 'off', 'aria-label': t('Name') }),
      value: h('input', { name: `pv-${id}`, inputmode: 'decimal', autocomplete: 'off', class: 'split-value' }),
      el: h('div', { class: 'split-person' }),
    };
    const remove = h('button', { type: 'button', class: 'icon-btn', 'aria-label': t('Remove'), onclick: () => {
      if (people.length <= 1) return;
      people.splice(people.indexOf(row), 1); row.el.remove();
      for (const it of items) it.who.delete(row.id);
      compute();
    } }, '✕');
    row.el.append(row.name, row.value, remove);
    people.push(row);
    peopleBox.append(row.el);
  }

  function addItem(): void {
    const row: ItemRow = {
      name: h('input', { name: 'itemName', placeholder: t('Item (optional)'), autocomplete: 'off', 'aria-label': t('Item') }),
      price: moneyInput('itemPrice'),
      who: new Set(),
      chips: h('div', { class: 'split-chips' }),
      el: h('div', { class: 'split-item' }),
    };
    row.price.setAttribute('aria-label', t('Price'));
    const remove = h('button', { type: 'button', class: 'icon-btn', 'aria-label': t('Remove'), onclick: () => { items.splice(items.indexOf(row), 1); row.el.remove(); compute(); } }, '✕');
    row.el.append(h('div', { class: 'split-item-top' }, row.name, row.price, remove), row.chips);
    items.push(row);
    itemsBox.append(row.el);
  }

  /** Item chips show the current names; tapping one toggles that person on the item. */
  function drawChips(): void {
    for (const it of items) {
      fill(it.chips, ...people.map((p, i) => h('button', { type: 'button', class: 'chip', 'aria-pressed': String(it.who.has(p.id)), onclick: () => {
        if (it.who.has(p.id)) it.who.delete(p.id); else it.who.add(p.id);
        compute();
      } }, personLabel(i))),
      h('small', { class: 'muted' }, it.who.size ? '' : t('Shared by everyone')));
    }
  }

  function setPeopleFromGroup(): void {
    group = groups.find((g) => g.id === groupSel.value);
    cur = group?.currency ?? baseCurrency;
    people.splice(0).forEach((p) => p.el.remove());
    for (const it of items) it.who.clear();
    if (group) group.members.forEach((m) => addPerson(m.name, m.id));
    else { addPerson(); addPerson(); }
    syncUnits();
  }

  function compute(): void {
    const m = mode.value as Mode;
    syncUnits();
    subtotalField.hidden = m === 'amounts' || m === 'items';
    itemsBox.hidden = addItemRow.hidden = m !== 'items';
    if (m === 'items' && items.length === 0) addItem();
    const valueLabel = m === 'shares' ? t('Shares') : m === 'percent' ? '%' : m === 'amounts' ? t('Their part') : '';
    for (const p of people) {
      p.value.hidden = m === 'even' || m === 'items';
      p.value.placeholder = m === 'shares' ? '1' : m === 'percent' ? '0' : '0.00';
      p.value.setAttribute('aria-label', valueLabel);
    }
    modeHint.textContent = m === 'even' ? t('Everyone pays the same.')
      : m === 'shares' ? t('e.g. 2 for someone paying for two people, 1 for everyone else. Empty counts as 1.')
      : m === 'percent' ? t('Percentages must add up to 100.')
      : m === 'amounts' ? t('Enter what each person ordered before tax and tip. Tax and tip are shared in proportion.')
      : t('Add each item and tap who shared it. Tax and tip are shared in proportion.');
    drawChips();
    fill(actions);
    last = null;

    const problems: string[] = [];
    const sub = readMoney(subtotal, null);
    const vals = people.map((p) => p.value.value.trim());
    let split: BillSplit;
    if (m === 'even') split = { kind: 'even' };
    else if (m === 'shares') split = { kind: 'shares', shares: vals.map((v) => (v ? Number(normalizeDecimal(v)) : 1)) };
    else if (m === 'percent') split = { kind: 'percent', percents: vals.map((v) => (v ? Number(normalizeDecimal(v)) : 0)) };
    else if (m === 'amounts') split = { kind: 'amounts', amounts: people.map((p) => readMoney(p.value) ?? NaN) };
    else split = { kind: 'items', items: items.map((it) => ({ price: readMoney(it.price) ?? NaN, people: people.flatMap((p, i) => (it.who.has(p.id) ? [i] : [])) })) };

    if ((m === 'even' || m === 'shares' || m === 'percent') && (sub === null || sub <= 0)) problems.push(t('Enter the bill before tax and tip.'));
    if (split.kind === 'shares' && (split.shares.some((s) => !(s >= 0)) || split.shares.every((s) => s === 0))) problems.push(t('Shares must be numbers, like 1 or 2.'));
    if (split.kind === 'percent') {
      const total = split.percents.reduce((a, b) => a + b, 0);
      if (split.percents.some((s) => !(s >= 0))) problems.push(t('Check the percentages.'));
      else if (Math.abs(total - 100) > 0.001) problems.push(t('The percentages add up to {pct}%, not 100%.', { pct: Math.round(total * 100) / 100 }));
    }
    if (split.kind === 'amounts' && split.amounts.some((a) => Number.isNaN(a))) problems.push(t('Check the amounts.'));
    if (split.kind === 'items' && split.items.some((i) => Number.isNaN(i.price))) problems.push(t('Check the prices.'));
    const taxV = taxUnit.value === 'pct' ? readPercent(tax) : readMoney(tax);
    const tipV = tipUnit.value === 'pct' ? readPercent(tip) : readMoney(tip);
    if (taxV === null || taxV < 0 || (taxUnit.value === 'pct' && taxV > 100)) problems.push(t('Check the tax.'));
    if (tipV === null || tipV < 0 || (tipUnit.value === 'pct' && tipV > 100)) problems.push(t('Check the tip.'));
    if (problems.length) { fill(out, h('p', { class: 'muted' }, problems.join(' '))); return; }

    let r: BillResult;
    try {
      r = splitBill({
        people: people.length, subtotal: sub ?? 0, split,
        tax: taxUnit.value === 'pct' ? { kind: 'percent', percent: taxV! } : { kind: 'amount', amount: taxV! },
        tip: tipUnit.value === 'pct' ? { kind: 'percent', percent: tipV!, onTotalWithTax: tipOnTax.checked } : { kind: 'amount', amount: tipV! },
      });
    } catch (e) { fill(out, h('p', { class: 'muted' }, (e as Error).message)); return; }
    if (r.total <= 0) { fill(out, h('p', { class: 'muted' }, m === 'items' ? t('Add the items on the bill.') : t('Enter what each person ordered.'))); return; }

    const names = people.map((_, i) => personLabel(i));
    last = { result: r, names, ids: people.map((p) => p.id) };
    const rounded = roundUp.checked ? roundUpShares(r.people.map((p) => p.total)) : null;
    const money = (c: number) => ctx.money(c, cur);
    fill(out,
      h('div', { class: 'stats' },
        stat(t('Total'), money(r.total), [r.tax ? t('{amount} tax', { amount: money(r.tax) }) : '', r.tip ? t('{amount} tip', { amount: money(r.tip) }) : ''].filter(Boolean).join(' · ') || undefined, 'pos'),
        m === 'even' ? stat(t('Each'), money(r.people[0]!.total), r.people.some((p) => p.total !== r.people[0]!.total) ? t('a cent more for some, so it adds up') : undefined) : null),
      h('ul', { class: 'calc-list', style: 'margin-top:12px' }, r.people.map((p, i) =>
        h('li', {}, h('span', {}, h('strong', {}, names[i]!), h('br', {}),
          h('small', { class: 'muted' }, [money(p.subtotal), p.tax ? t('+ {amount} tax', { amount: money(p.tax) }) : '', p.tip ? t('+ {amount} tip', { amount: money(p.tip) }) : ''].filter(Boolean).join(' '))),
          h('strong', { class: 'amount' }, money(rounded ? rounded.totals[i]! : p.total))))),
      rounded && rounded.extra > 0 ? note(t('Rounding up collects {amount} more than the bill. Leave it as extra tip, or give it back.', { amount: money(rounded.extra) })) : null);

    fill(actions,
      h('button', { type: 'button', class: 'btn', onclick: () => void shareText(ctx, billSummary(names, r, rounded?.totals, money)) }, t('Share summary')),
      group ? h('button', { type: 'button', class: 'btn primary', onclick: () => saveToGroup() }, t('Save to {group}', { group: group.name })) : null);
  }

  function saveToGroup(): void {
    if (!group || !last) return;
    const g = group, res = last;
    const desc = h('input', { name: 'billDesc', placeholder: t('e.g. Dinner'), autocomplete: 'off' });
    const payer = select('billPayer', g.members.map((m) => [m.id, m.name]), g.members[0]?.id);
    const date = h('input', { type: 'date', name: 'billDate', value: todayLocal() });
    const form = h('form', { class: 'form', novalidate: true },
      field(t('What was it?'), desc), field(t('Paid by'), payer), field(t('Date'), date),
      h('p', { class: 'small muted' }, t('Adds {amount} to {group}, with each person’s share from this bill.', { amount: ctx.money(res.result.total, g.currency), group: g.name })),
      h('div', { class: 'actions' }, h('button', { type: 'submit', class: 'btn primary' }, t('Save'))));
    form.addEventListener('submit', async (e) => {
      e.preventDefault();
      const shares: Record<string, number> = {};
      res.ids.forEach((id, i) => { const c = res.result.people[i]!.total; if (c) shares[id] = (shares[id] ?? 0) + c; });
      g.expenses.push({ id: newId(), date: /^\d{4}-\d{2}-\d{2}$/.test(date.value) ? date.value : todayLocal(), description: desc.value.trim() || t('Bill'),
        amount: res.result.total, paidBy: payer.value, shares, how: 'bill' });
      await saveGroup(ctx.db, g);
      s.close(); ctx.toast(t('Added to {group}', { group: g.name })); onSaved(g.id);
    });
    const s = sheetOpen(t('Save to {group}', { group: g.name }), form);
  }

  groupSel.addEventListener('change', () => { setPeopleFromGroup(); compute(); });
  setPeopleFromGroup();

  const form = h('form', { class: 'form card', novalidate: true },
    h('h2', {}, t('Split a bill')),
    groups.length ? field(t('People from'), groupSel, t('Pick a group to use its people and save the bill to it.')) : null,
    subtotalField,
    h('div', { class: 'row2', style: 'grid-template-columns:1fr 1fr' },
      field(t('Tax'), h('div', { class: 'split-unit' }, tax, taxUnit)),
      field(t('Tip'), h('div', { class: 'split-unit' }, tip, tipUnit))),
    quickTips, tipOnTaxRow,
    field(t('Split'), h('div', {}, mode, modeHint)),
    itemsBox, addItemRow,
    h('h3', { class: 'calc-section-title' }, t('People')),
    peopleBox, h('div', { class: 'actions' }, addPersonBtn),
    h('label', { class: 'switch' }, roundUp, h('span', {}, t('Round each share up to a whole amount'))),
    out, actions);
  live(form, compute);
  compute();
  return form;
}

export function billSummary(names: string[], r: BillResult, rounded: number[] | undefined, money: (c: number) => string): string {
  return [
    t('Bill: {total}', { total: money(r.total) }) + (r.tax || r.tip ? ` (${[r.tax ? t('{amount} tax', { amount: money(r.tax) }) : '', r.tip ? t('{amount} tip', { amount: money(r.tip) }) : ''].filter(Boolean).join(', ')})` : ''),
    ...r.people.map((p, i) => `• ${names[i]}: ${money(rounded ? rounded[i]! : p.total)}`),
  ].join('\n');
}
