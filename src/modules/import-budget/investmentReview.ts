/**
 * Review screen for an investment statement: which account it is, the value and what it holds,
 * the period's contributions, dividends and fees, and whether to update the account's value.
 * Nothing here is added to the budget. All on the device.
 */
import { guardedSave } from './guardedSave';
import type { AppContext } from '../../lib/module';
import type { Account, DocumentType } from '../../lib/types';
import { h, moneyInput } from '../../lib/dom';
import { centsToInput, parseMoney } from '../../lib/money';
import { newId, todayLocal } from '../../lib/id';
import { locale, t } from '../../lib/i18n';
import { CURRENCIES } from '../../lib/currencies';
import { TYPE_LABELS } from '../../views/accounts';
import { decideBalanceUpdate, type BalanceDecision } from './accountBalance';
import { detectInstitution, detectLast4, matchAccount, newAccountFromStatement, suggestAccountName, type DetectedAccount } from './detectAccount';
import type { ReviewInput } from './importView';
import { isCashHolding, parseInvestment } from './parseInvestment';
import { documentScores } from './documentType';
import type { StatementsRepo } from './repo';
import { NEW, showLayoutCheck, type ReviewResult } from './reviewShared';
import { saveImport } from './saveImport';

const INVEST = (a: Account) => a.type === 'investment' || a.type === 'retirement';

export async function renderInvestmentReview(root: HTMLElement, ctx: AppContext, repo: StatementsRepo, input: ReviewInput, more: boolean,
  typePicker: (onPick: (t: DocumentType) => void) => HTMLElement): Promise<ReviewResult> {
  const inv = parseInvestment(input.lines, { region: input.region });
  const [accountsAll, baseCurrency] = await Promise.all([repo.accounts(), repo.baseCurrency()]);
  const accounts = accountsAll.filter((a) => !a.archived && INVEST(a));
  const detected: DetectedAccount = { type: inv.accountType, institution: detectInstitution(input.lines, { topOnly: true }), last4: detectLast4(input.lines), currency: inv.currency };
  let match = matchAccount(detected, accounts);
  const fresh = newAccountFromStatement(detected, { id: newId(), name: suggestAccountName(detected), baseCurrency, now: new Date().toISOString(), today: todayLocal() });
  let targetId = accounts.find((a) => a.id === input.chosenAccountId)?.id ?? match.account?.id ?? NEW;
  let userPicked = false;
  let userTouchedBal = false;
  /** The account value was not found on the statement, so the user types it. */
  const typed = inv.closingValue === undefined;
  /** What the reader found, before anything typed (for the layout check). */
  const read0 = { ...inv };
  let balTicked = false;

  return new Promise((resolve) => {
    const draw = () => {
      const isNew = targetId === NEW;
      const account = isNew ? fresh : accounts.find((a) => a.id === targetId)!;
      const cur = inv.currency ?? account.currency;
      const money = (c: number) => ctx.money(c, cur);

      root.replaceChildren();
      const wrap = h('div', { class: 'st-wrap' });
      root.append(wrap);
      wrap.append(h('h2', {}, t('Review {file}', { file: input.name })),
        h('p', { class: 'st-muted' }, t('{start} to {end}', { start: inv.periodStart ?? '?', end: inv.periodEnd ?? '?' })));
      wrap.append(typePicker((switchTo) => resolve({ switchTo })));

      // ---- Account
      const acctCard = h('div', { class: 'st-card' }, h('h3', {}, t('Account')));
      const found = [detected.institution, TYPE_LABELS[detected.type], detected.last4 ? `••${detected.last4}` : null, detected.currency].filter(Boolean).join(' · ');
      acctCard.append(h('p', { class: 'st-muted' }, t('Found on the statement: {details}', { details: found })));
      const acctSel = h('select', { 'aria-label': t('Account') },
        h('option', { value: NEW, selected: isNew }, t('New account')),
        ...accounts.map((a) => h('option', { value: a.id, selected: a.id === targetId }, `${a.name}${a.last4 ? ` ••${a.last4}` : ''} (${a.currency})`)));
      acctSel.addEventListener('change', () => { targetId = acctSel.value; userPicked = true; draw(); });
      acctCard.append(acctSel);
      const curSel = h('select', { 'aria-label': t('Statement currency') },
        ...[...new Set([cur, ...CURRENCIES])].map((c) => h('option', { value: c, selected: c === cur }, c)));
      curSel.addEventListener('change', () => {
        inv.currency = curSel.value; detected.currency = curSel.value; fresh.currency = curSel.value;
        if (!userPicked) { match = matchAccount(detected, accounts); targetId = match.account?.id ?? NEW; }
        draw();
      });
      acctCard.append(h('label', {}, `${t('Statement currency')} `, curSel));
      if (isNew) {
        const name = h('input', { value: fresh.name, 'aria-label': t('Name'), autocomplete: 'off' });
        name.addEventListener('input', () => { fresh.name = name.value; });
        const typeSel = h('select', { 'aria-label': t('Type') },
          ...(['investment', 'retirement'] as const).map((ty) => h('option', { value: ty, selected: fresh.type === ty }, TYPE_LABELS[ty])));
        typeSel.addEventListener('change', () => { fresh.type = typeSel.value as Account['type']; });
        acctCard.append(h('label', {}, `${t('Name')} `, name), h('label', {}, `${t('Type')} `, typeSel),
          h('p', { class: 'st-muted' }, t('A new investment account in {currency} will be added when you save.', { currency: fresh.currency })));
      } else if (match.account?.id === targetId && !userPicked) {
        acctCard.append(h('p', { class: match.confidence === 'exact' ? 'st-ok' : 'st-muted' }, match.confidence === 'exact'
          ? t('✓ Matched by the last 4 digits.')
          : t('Matched by bank and account type. Check this is the right account.')));
      }
      if (!isNew && inv.currency && inv.currency !== account.currency) {
        acctCard.append(h('p', { class: 'st-warn' }, t('This statement looks like it is in {currency}, but the account “{account}” is set to {accountCurrency}. Check you picked the right account.', { currency: inv.currency, account: account.name, accountCurrency: account.currency })));
      }
      wrap.append(acctCard);

      // ---- This period
      const row = (label: string, value: string, cls = '') => h('div', { class: `st-kv ${cls}` }, h('span', {}, label), h('span', { class: 'st-amt' }, value));
      const sumCard = h('div', { class: 'st-card' }, h('h3', {}, t('This period')));
      const lines: [string, number | undefined, string?][] = [
        [t('Value at the start'), inv.openingValue],
        [t('Money put in (contributions)'), inv.contributions],
        [t('Money taken out'), inv.withdrawals],
        [t('Dividends'), inv.dividends],
        [t('Interest'), inv.interest],
        [t('Fees'), inv.fees !== undefined ? -inv.fees : undefined, 'st-bad'],
        [t('Market gain or loss'), inv.marketChange, inv.marketChange !== undefined && inv.marketChange < 0 ? 'st-bad' : 'st-ok'],
      ];
      for (const [label, v, cls] of lines) if (v !== undefined && (v !== 0 || label === t('Value at the start'))) sumCard.append(row(label, money(v), cls));
      sumCard.append(row(t('Value at the end'), inv.closingValue !== undefined ? money(inv.closingValue) : '?', 'st-total'));
      if (inv.fees && inv.closingValue) {
        sumCard.append(h('p', { class: 'st-muted' }, t('Fees this period were {pct}% of the account value.', { pct: (Math.round((inv.fees / inv.closingValue) * 10000) / 100).toLocaleString(locale()) })));
      }
      sumCard.append(h('p', { class: 'st-muted' }, t('None of this is added to your budget: money you put in already shows on your bank statement as a transfer, and dividends that stay invested are not spending money.')));
      wrap.append(sumCard);

      // ---- Holdings
      const hold = h('div', { class: 'st-card' }, h('h3', {}, t('Holdings')));
      if (inv.check) {
        hold.append(h('p', { class: inv.check.ok ? 'st-ok' : 'st-warn' }, inv.check.ok
          ? t('✓ The holdings add up to the account value.')
          : t('The holdings add up to {sum}, not the account value of {value}. A line may be missing.', { sum: money(inv.check.holdingsTotal), value: money(inv.check.value) })));
      }
      if (!inv.holdings.length) hold.append(h('p', { class: 'st-muted' }, t('No holdings were found on this statement.')));
      for (const x of inv.holdings) {
        const detail = [x.symbol, x.quantity !== undefined ? t('{n} units', { n: x.quantity.toLocaleString(locale(), { maximumFractionDigits: 4 }) }) : null, isCashHolding(x) ? t('Cash') : null].filter(Boolean).join(' · ');
        hold.append(h('div', { class: 'st-kv' }, h('span', {}, h('div', {}, x.name), detail ? h('div', { class: 'st-muted' }, detail) : null), h('span', { class: 'st-amt' }, money(x.value))));
      }
      wrap.append(hold);
      if (inv.warnings.length || input.ocrLines.length) {
        const w = h('div', { class: 'st-card' });
        if (input.ocrLines.length) w.append(h('p', { class: 'st-muted' }, t('This statement was read from a scan or photo. Check the amounts against the paper.')));
        for (const x of inv.warnings.filter((x) => !(typed && /account value on this statement/.test(x)))) w.append(h('p', { class: 'st-muted' }, investmentWarning(x)));
        wrap.append(w);
      }

      // ---- Account value typed by the user, when the statement's could not be read.
      if (typed) {
        const amount = moneyInput('value', centsToInput(inv.closingValue));
        const date = h('input', { type: 'date', value: inv.periodEnd ?? todayLocal(), 'aria-label': t('As of') });
        const msg = h('p', { class: 'st-muted', role: 'status' });
        const use = h('button', { type: 'button' }, t('Use this value'));
        use.addEventListener('click', () => {
          const v = parseMoney(amount.value);
          if (v === null || v < 0) { msg.textContent = t('Enter the amount, e.g. 10812.40'); return; }
          inv.closingValue = v;
          inv.periodEnd = date.value || todayLocal();
          userTouchedBal = true; balTicked = true;
          draw();
        });
        wrap.append(h('div', { class: 'st-card' }, h('h3', {}, t('Account value')),
          h('p', { class: inv.closingValue === undefined ? 'st-warn' : 'st-muted' }, inv.closingValue === undefined
            ? t('The account value could not be read on this statement. Type it here: it is usually called “Portfolio Value”, “Account Value” or “Ending Value” (this period’s, not last period’s).')
            : t('Typed by you. You can change it.')),
          h('label', {}, `${t('Account value')} `, amount), h('label', {}, `${t('As of')} `, date), use, msg));
      }

      // ---- Account value
      const decision: BalanceDecision = decideBalanceUpdate({ account, closing: inv.closingValue, periodEnd: inv.periodEnd, statementCurrency: inv.currency, totalsMatch: inv.check?.ok ?? true });
      const canApply = decision.kind === 'update' || decision.kind === 'check-first';
      const balBox = h('input', { type: 'checkbox', checked: userTouchedBal ? balTicked : decision.kind === 'update', 'aria-label': t('Update the account balance') });
      balBox.addEventListener('change', () => { userTouchedBal = true; balTicked = balBox.checked; });
      balBox.hidden = !canApply;
      let balText: string;
      if (canApply) {
        const amount = money(decision.balance);
        balText = (isNew ? t('Start the new account with a value of {amount} as of {date}', { amount, date: decision.asOf })
          : t('Update the value of {account} to {amount} as of {date}', { account: account.name, amount, date: decision.asOf }))
          + (decision.kind === 'check-first' ? ` ${t('(the holdings do not add up yet, so check before ticking this)')}` : '');
      } else if (decision.kind === 'older') balText = t('The account value stays as it is: this statement is older than the value you have ({date}).', { date: account.balanceAsOf });
      else if (decision.kind === 'same') balText = t('The account value already matches this statement.');
      else if (decision.kind === 'currency') balText = t('The account value stays as it is: the statement is in a different currency.');
      else balText = isNew ? t('No account value was found, so the new account starts at 0. You can change it in Accounts.') : t('The account value stays as it is: no value was found on this statement.');
      wrap.append(h('div', { class: 'st-card' }, h('label', { class: 'st-row' }, h('span', {}, balText), balBox)));

      // ---- Save
      const save = h('button', { type: 'button', class: 'st-primary' }, t('Save statement'));
      const cancel = h('button', { type: 'button' }, more ? t('Stop importing') : t('Cancel'));
      save.addEventListener('click', guardedSave(ctx, save, async () => {
        if (isNew && !fresh.name.trim()) { window.alert(t('Enter a name.')); return; }
        save.disabled = true;
        const now = new Date().toISOString();
        const asOf = inv.periodEnd ?? todayLocal();
        const newerHoldings = inv.holdings.length > 0 && (!account.holdingsAsOf || asOf >= account.holdingsAsOf);
        const acct = isNew ? { ...fresh, name: fresh.name.trim() } : account;
        await saveImport(repo, {
          batch: {
            id: newId(), accountId: acct.id, fileName: input.name, importedAt: now, periodStart: inv.periodStart, periodEnd: inv.periodEnd,
            transactionCount: 0, docType: 'investment', summary: { value: inv.closingValue, currency: cur },
          },
          transactions: [], account: acct, isNew, detected,
          accountPatch: newerHoldings ? { holdings: inv.holdings, holdingsAsOf: asOf } : undefined,
          decision, applyBalance: balBox.checked && canApply, today: todayLocal(), now,
        });
        ctx.toast(isNew ? t('Added “{account}”', { account: acct.name }) : t('Saved'));
        resolve(true);
      }));
      cancel.addEventListener('click', () => resolve(false));
      wrap.append(h('div', { class: 'st-row' }, cancel, save));
      const check = h('button', { type: 'button', class: 'st-linkbtn' }, t('Something read wrong? Make a layout check to share'));
      check.addEventListener('click', () => showLayoutCheck(input.lines, input.parsed, [
        `document=investment auto=${input.autoType} ${documentScores(input.lines)}`,
        `value start=${read0.openingValue ? 'found' : '-'} end=${read0.closingValue ? (typed ? 'typed' : 'found') : '-'} holdings=${inv.holdings.length} holdingsCheck=${inv.check ? (inv.check.ok ? 'match' : 'differ') : '?'}`,
        `contributions=${read0.contributions !== undefined ? 'found' : '-'} dividends=${read0.dividends !== undefined ? 'found' : '-'} fees=${read0.fees !== undefined ? 'found' : '-'} change=${read0.marketChange !== undefined ? 'found' : '-'}`,
      ]));
      wrap.append(check);
    };
    draw();
  });
}

/** The reader reports warnings in English. Show them in the app language. */
function investmentWarning(w: string): string {
  const known: Record<string, string> = {
    'The holdings found do not add up to the account value. Some may be missing.': t('The holdings found do not add up to the account value. Some may be missing.'),
    'No holdings were found, so the account value could not be double checked.': t('No holdings were found, so the account value could not be double checked.'),
    'Could not find the account value on this statement.': t('Could not find the account value on this statement.'),
    'Could not find the statement dates. Please check them.': t('Could not find the statement dates. Please check them.'),
  };
  return known[w] ?? w;
}
