/**
 * Review screen for an income report (pay stub, nómina, recibo de nómina): gross pay, taxes and the
 * real tax rate, other deductions and net pay, then which income on the Income screen it updates.
 * Its lines are not added to the budget: the pay shows up as a deposit on the bank statement.
 */
import type { AppContext } from '../../lib/module';
import type { DocumentType, IncomeFrequency, IncomeSource } from '../../lib/types';
import { h } from '../../lib/dom';
import { newId } from '../../lib/id';
import { locale, t } from '../../lib/i18n';
import { CURRENCIES } from '../../lib/currencies';
import { monthlyTakeHome } from '../../lib/money';
import { FREQ_LABELS } from '../../views/income';
import type { ReviewInput } from './importView';
import { parsePayslip } from './parsePayslip';
import type { StatementsRepo } from './repo';
import { NEW, showLayoutCheck, storedFile, type ReviewResult } from './reviewShared';
import { incomeFromPayslip, isOlderPayslip, matchIncome, payslipDate, savePayslip } from './saveIncome';
import type { StoredFileInput } from './saveImport';

const pctText = (n: number) => `${n.toLocaleString(locale(), { maximumFractionDigits: 2 })}%`;

export async function renderPayslipReview(root: HTMLElement, ctx: AppContext, repo: StatementsRepo, input: ReviewInput, more: boolean,
  typePicker: (onPick: (t: DocumentType) => void) => HTMLElement): Promise<ReviewResult> {
  const ps = parsePayslip(input.lines, { region: input.region });
  const [incomes, baseCurrency] = await Promise.all([repo.incomes(), repo.baseCurrency()]);
  let currency = ps.currency ?? baseCurrency;
  let targetId = matchIncome({ ...ps, currency }, incomes)?.id ?? NEW;
  let name = ps.employer ?? t('Salary');
  let frequency: IncomeFrequency = ps.frequency ?? incomes.find((i) => i.id === targetId)?.frequency ?? 'monthly';
  let basis: 'gross' | 'net' = ps.gross !== undefined ? 'gross' : 'net';
  let applyTouched = false;
  let apply = true;

  return new Promise((resolve) => {
    const draw = () => {
      const existing = incomes.find((i) => i.id === targetId);
      const isNew = !existing;
      const older = isOlderPayslip(existing, ps);
      if (!applyTouched) apply = !older;
      const money = (c: number) => ctx.money(c, currency);

      root.replaceChildren();
      const wrap = h('div', { class: 'st-wrap' });
      root.append(wrap);
      const when = [ps.payDate ? t('Paid on {date}', { date: ps.payDate }) : null,
        ps.periodStart || ps.periodEnd ? t('Pay period {start} to {end}', { start: ps.periodStart ?? '?', end: ps.periodEnd ?? '?' }) : null].filter(Boolean).join(' · ');
      wrap.append(h('h2', {}, t('Review {file}', { file: input.name })));
      if (when) wrap.append(h('p', { class: 'st-muted' }, when));
      wrap.append(typePicker((switchTo) => resolve({ switchTo })));

      // ---- The pay
      const row = (label: string, value: string, cls = '') => h('div', { class: `st-kv ${cls}` }, h('span', {}, label), h('span', { class: 'st-amt' }, value));
      const pay = h('div', { class: 'st-card' }, h('h3', {}, ps.employer ? t('Pay from {employer}', { employer: ps.employer }) : t('Pay')));
      pay.append(row(t('Gross pay (before tax)'), ps.gross !== undefined ? money(ps.gross) : '?'));
      if (ps.taxes !== undefined) {
        pay.append(row(ps.taxPercent !== undefined ? t('Taxes ({pct} of gross pay)', { pct: pctText(ps.taxPercent) }) : t('Taxes'), money(-ps.taxes), 'st-bad'));
        for (const it of ps.items) pay.append(row(it.label, money(-it.amount), 'st-sub'));
      }
      if (ps.totalDeductions !== undefined) {
        const other = ps.taxes !== undefined ? ps.totalDeductions - ps.taxes : undefined;
        if (other) pay.append(row(ps.deductionsPercent !== undefined ? t('Other deductions ({pct} of gross pay)', { pct: pctText(ps.deductionsPercent) }) : t('Other deductions'), money(-other), 'st-bad'));
        if (ps.taxes === undefined) pay.append(row(t('Taxes and deductions'), money(-ps.totalDeductions), 'st-bad'));
      }
      pay.append(row(t('Net pay (take-home)'), ps.net !== undefined ? money(ps.net) : '?', 'st-total'));
      if (ps.check) {
        pay.append(h('p', { class: ps.check.ok ? 'st-ok' : 'st-warn' }, ps.check.ok
          ? t('✓ Gross pay minus deductions equals the net pay printed on the stub.')
          : t('Gross pay minus deductions is off by {amount} from the net pay printed on the stub. Please check the amounts.', { amount: money(Math.abs(ps.check.difference)) })));
      }
      if (ps.taxPercent !== undefined) {
        pay.append(h('p', { class: 'st-muted' }, t('Your real tax rate on this pay is {pct}: income tax plus social security and similar taxes. Other deductions (retirement plan, health insurance and so on) are kept apart.', { pct: pctText(ps.taxPercent) })));
      }
      for (const w of ps.warnings) pay.append(h('p', { class: 'st-muted' }, payslipWarning(w)));
      if (input.ocrLines.length) pay.append(h('p', { class: 'st-muted' }, t('This pay stub was read from a scan or photo. Check the amounts against the paper.')));
      wrap.append(pay);

      // ---- Income screen
      const inc = h('div', { class: 'st-card' }, h('h3', {}, t('Income')));
      const sel = h('select', { 'aria-label': t('Income') },
        h('option', { value: NEW, selected: isNew }, t('New income')),
        ...incomes.map((i) => h('option', { value: i.id, selected: i.id === targetId }, `${i.name} (${i.currency})`)));
      sel.addEventListener('change', () => { targetId = sel.value; const e = incomes.find((i) => i.id === targetId); if (e && !ps.frequency) frequency = e.frequency; draw(); });
      inc.append(sel);
      if (isNew) {
        const nameIn = h('input', { value: name, 'aria-label': t('Name'), autocomplete: 'off' });
        nameIn.addEventListener('input', () => { name = nameIn.value; });
        inc.append(h('label', {}, `${t('Name')} `, nameIn));
      }
      const freqSel = h('select', { 'aria-label': t('How often') },
        ...(Object.entries(FREQ_LABELS) as [IncomeFrequency, string][]).filter(([f]) => f !== 'once').map(([f, l]) => h('option', { value: f, selected: f === frequency }, l)));
      freqSel.addEventListener('change', () => { frequency = freqSel.value as IncomeFrequency; draw(); });
      inc.append(h('label', {}, `${t('How often')} `, freqSel));
      if (ps.frequencyBasis === 'period') inc.append(h('p', { class: 'st-muted' }, t('Worked out from the length of the pay period. Change it if it is wrong.')));
      const curSel = h('select', { 'aria-label': t('Currency') }, ...[...new Set([currency, ...CURRENCIES])].map((c) => h('option', { value: c, selected: c === currency }, c)));
      curSel.addEventListener('change', () => { currency = curSel.value; draw(); });
      inc.append(h('label', {}, `${t('Currency')} `, curSel));
      if (ps.gross !== undefined && ps.net !== undefined) {
        const basisSel = h('select', { 'aria-label': t('Save as') },
          h('option', { value: 'gross', selected: basis === 'gross' }, t('Before-tax pay, with the real tax rate')),
          h('option', { value: 'net', selected: basis === 'net' }, t('Take-home pay only')));
        basisSel.addEventListener('change', () => { basis = basisSel.value as 'gross' | 'net'; draw(); });
        inc.append(h('label', {}, `${t('Save as')} `, basisSel));
      }
      const preview = incomeFromPayslip(ps, { existing, id: newId(), name: existing?.name ?? (name.trim() || t('Salary')), frequency, basis, currency, now: new Date().toISOString() });
      const usable = preview.amount > 0;
      if (usable) {
        const parts = [`${money(preview.amount)} ${FREQ_LABELS[frequency].toLowerCase()}`,
          preview.basis === 'gross' ? t('{tax} tax + {ded} other deductions', { tax: pctText(preview.taxPercent ?? 0), ded: pctText(preview.deductionsPercent ?? 0) }) : t('take-home'),
          t('about {amount} a month take-home', { amount: money(monthlyTakeHome(preview)) })];
        inc.append(h('p', { class: 'st-muted' }, parts.join(' · ')));
      } else {
        inc.append(h('p', { class: 'st-warn' }, t('The pay amounts could not be read, so the Income screen cannot be updated from this document.')));
      }
      if (ps.region === 'es' && frequency === 'monthly') {
        inc.append(h('p', { class: 'st-muted' }, t('If you get extra payments (pagas extra) that are not spread over your monthly nóminas, add them as a separate yearly income.')));
      }
      const applyBox = h('input', { type: 'checkbox', checked: apply && usable, disabled: !usable, 'aria-label': t('Update the Income screen') });
      applyBox.addEventListener('change', () => { applyTouched = true; apply = applyBox.checked; });
      const applyText = isNew ? t('Add this income to the Income screen')
        : older ? t('This pay stub is older than the one “{name}” was last updated from ({date}). Tick to use it anyway.', { name: existing!.name, date: existing!.fromPayslip! })
          : t('Update “{name}” on the Income screen', { name: existing!.name });
      inc.append(h('label', { class: 'st-row' }, h('span', {}, applyText), applyBox));
      wrap.append(inc);

      // ---- Save
      const save = h('button', { type: 'button', class: 'st-primary' }, t('Save pay stub'));
      const cancel = h('button', { type: 'button' }, more ? t('Stop importing') : t('Cancel'));
      save.addEventListener('click', async () => {
        if (isNew && applyBox.checked && !name.trim()) { window.alert(t('Enter a name.')); return; }
        save.disabled = true;
        const now = new Date().toISOString();
        let file: StoredFileInput | undefined;
        if (input.keepFile) { try { file = await storedFile(input); } catch (e) { console.error(e); } }
        const income: IncomeSource | null = applyBox.checked && usable ? { ...preview, name: existing?.name ?? name.trim(), updatedAt: now } : null;
        await savePayslip(repo, {
          batch: {
            id: newId(), accountId: '', fileName: input.name, importedAt: now, periodStart: ps.periodStart, periodEnd: ps.periodEnd ?? payslipDate(ps),
            transactionCount: 0, docType: 'income', summary: { gross: ps.gross, net: ps.net, currency },
          },
          income, previous: existing, file, now,
        });
        ctx.toast(!income ? t('Pay stub saved') : isNew ? t('Income added') : t('Income updated'));
        resolve(true);
      });
      cancel.addEventListener('click', () => resolve(false));
      wrap.append(h('div', { class: 'st-row' }, cancel, save));
      const check = h('button', { type: 'button', class: 'st-linkbtn' }, t('Something read wrong? Make a layout check to share'));
      check.addEventListener('click', () => showLayoutCheck(input.lines, input.parsed));
      wrap.append(check);
    };
    draw();
  });
}

/** The reader reports warnings in English. Show them in the app language. */
function payslipWarning(w: string): string {
  const known: Record<string, string> = {
    'The taxes found add up to more than the total deductions. Please check the tax rate.': t('The taxes found add up to more than the total deductions. Please check the tax rate.'),
    'Gross pay minus deductions does not equal net pay on this pay stub. Please check the amounts.': t('Gross pay minus deductions does not equal net pay on this pay stub. Please check the amounts.'),
    'Could not find the gross pay (before tax).': t('Could not find the gross pay (before tax).'),
    'Could not find the net pay (take-home).': t('Could not find the net pay (take-home).'),
    'Could not find the taxes, so the tax rate is unknown.': t('Could not find the taxes, so the tax rate is unknown.'),
    'Could not tell how often you are paid. Please pick it.': t('Could not tell how often you are paid. Please pick it.'),
  };
  return known[w] ?? w;
}
