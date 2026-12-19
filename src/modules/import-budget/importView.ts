/**
 * "Import statement" screen: pick PDF(s) -> review (account found or added from the statement) -> save.
 * All on the device.
 */
import { categoryLabel } from './categoryLook';
import type { AppContext, FeatureModule } from '../../lib/module';
import type { Account, Category, DocumentType } from '../../lib/types';
import { detectDocumentType, documentScores } from './documentType';
import { renderInvestmentReview } from './investmentReview';
import { renderPayslipReview } from './payslipReview';
import { batchDetail, batchName } from './statementsView';
import { repeatedImports } from './budgetChecks';
import { NEW, showLayoutCheck, type ReviewResult } from './reviewShared';
import type { OcrTextLine } from './ocr/ocrLines';
import { decideBalanceUpdate, type BalanceDecision } from './accountBalance';
import { parseStatement, type ParsedStatement, type StatementRegion } from './parseStatement';
import { detectAccount, fillBlanks, matchAccount, newAccountFromStatement, suggestAccountName, type DetectedAccount } from './detectAccount';
import { saveImport, undoImport, undoRemovesAccount } from './saveImport';
import { guardedSave } from './guardedSave';
import { holdUpdates } from '../../lib/updates';
import type { TextLine } from './extractText';
import { TYPE_LABELS } from '../../views/accounts';
import { buildImport, type ImportPreview } from './importStatement';
import { readStatementFile, readStatementImages, NeedsPasswordError, type ReadProgress, type ReadResult } from './loadPdf';
import { flagUncertainRows } from './ocr/ocrLines';
import { isImageFile, photoPicker } from './ocr/photoPicker';
import { PdfHasNoTextError } from './extractText';
import { ensureCategories, repoFromDb, type StatementsRepo } from './repo';
import { h } from '../../lib/dom';
import { newId, todayLocal } from '../../lib/id';
import { locale, t, tn } from '../../lib/i18n';
import { localizeCategories } from './categoryNames';
import { suggestRuleText } from './categorize';
import { CURRENCIES } from '../../lib/currencies';
import { isCsvFile, parseCsvStatement } from './csv';
import './statements.css';

export const importModule: FeatureModule = {
  id: 'import',
  get title() { return t('Import'); },
  icon: '📄',
  placement: 'more',
  async render(root, ctx) {
    const repo = repoFromDb(ctx.db);
    await renderPicker(root, ctx, repo);
  },
};

async function renderPicker(root: HTMLElement, ctx: AppContext, repo: StatementsRepo): Promise<void> {
  const accounts = (await repo.accounts()).filter((a) => !a.archived);
  root.replaceChildren();
  const wrap = h('div', { class: 'st-wrap' });
  root.append(wrap);
  wrap.append(
    h('h2', {}, t('Import a statement')),
    h('p', { class: 'st-muted' },
      t('Your statement is read on this device only. Nothing is uploaded. A PDF downloaded from your bank\'s website or app works best. Scanned PDFs and photos of paper statements work too.')),
    h('p', { class: 'st-muted' }, t('Bank, credit card and investment statements and pay stubs (nóminas, recibos de nómina) are each read in their own way. The app tells which kind it is, and you can change it.')),
  );
  // Default: work out the account from the statement (and add it if it is new).
  const select = h('select', { 'aria-label': t('Account') },
    h('option', { value: '' }, t('Find it from the statement')),
    ...accounts.map((a) => h('option', { value: a.id }, `${a.name}${a.last4 ? ` ••${a.last4}` : ''}`)));
  // Statement format. Auto works for most; forcing it helps when a statement has too few clues.
  const formatSel = h('select', { 'aria-label': t('Statement format') },
    h('option', { value: 'auto' }, t('Detect automatically')),
    h('option', { value: 'us' }, t('United States (11/25/2026, 1,234.56)')),
    h('option', { value: 'es' }, 'España (25/11/2026, 1.234,56 €)'),
    h('option', { value: 'mx' }, 'México (25/11/2026, $1,234.56)'));
  const file = h('input', { type: 'file', accept: 'application/pdf,.pdf,image/*,.csv,text/csv,.tsv,.txt', multiple: true, 'aria-label': t('Statement PDF or CSV file') });
  const status = h('p', { class: 'st-muted', role: 'status' });
  const region = () => formatSel.value === 'auto' ? undefined : (formatSel.value as StatementRegion);
  let busy = false;
  /** Each PDF is one statement; pictures picked together are the pages of one statement. */
  const importSources = async (sources: StatementSource[]) => {
    if (busy || !sources.length) return;
    busy = true;
    const release = holdUpdates(); // no reload for an app update while a statement is being reviewed
    try {
      for (const src of sources) {
        const read = await readStatement(src, status, region());
        if (!read) continue;
        const saved = await renderDocument(root, ctx, repo, { ...read, source: src, chosenAccountId: select.value || undefined}, sources.length > 1);
        if (!saved) break;
      }
    } finally {
      busy = false;
      release();
    }
    await renderPicker(root, ctx, repo);
  };
  file.addEventListener('change', () => {
    const files = [...(file.files ?? [])];
    const pdfs = files.filter((f) => !isImageFile(f)).map((f): StatementSource => (isCsvFile(f) ? { kind: 'csv', file: f } : { kind: 'pdf', file: f }));
    const pics = files.filter(isImageFile);
    void importSources(pics.length ? [...pdfs, { kind: 'photos', files: pics }] : pdfs);
  });
  const photos = photoPicker((files) => importSources([{ kind: 'photos', files }]));
  wrap.append(h('div', { class: 'st-card' },
    h('label', {}, `${t('Account')} `, select),
    h('p', { class: 'st-muted' }, t('New accounts are added for you. You can check them before saving.')),
    h('label', {}, `${t('Format')} `, formatSel), h('p', {}),
    h('h3', {}, t('PDF statements and CSV files')), file,
    h('p', { class: 'st-muted' }, t('No PDF? Most banks can download your transactions as a CSV file (sometimes called “Export” or “Download to Excel”). Spreadsheets saved as CSV work too.')),
    h('p', {}), photos, status));
  wrap.append(await recentImports(ctx, repo, accounts, () => renderPicker(root, ctx, repo)));
  wrap.append(h('button', { type: 'button', onclick: () => ctx.go('statements') }, t('See all statements')));
}

interface ReadStatement {
  lines: TextLine[];
  parsed: ParsedStatement;
  name: string;
  /** Format picked on the Import screen, if any. */
  region?: StatementRegion;
  /** Lines read by the scan reader (photos, scans), to highlight rows that were hard to read. */
  ocrLines: OcrTextLine[];
  /** What kind of document it is: found automatically, changed by the user on the review screen. */
  docType: DocumentType;
  autoType: DocumentType;
  /** CSV files: the file's text, to read again as a bank or card file. */
  csvText?: string;
}

type StatementSource = { kind: 'pdf'; file: File } | { kind: 'csv'; file: File } | { kind: 'photos'; files: File[] };

function sourceName(src: StatementSource): string {
  if (src.kind !== 'photos') return src.file.name;
  const date = todayLocal();
  return tn(src.files.length, 'Photo of statement ({date})', 'Photos of statement, {n} pages ({date})', { date });
}

async function readStatement(src: StatementSource, status: HTMLElement, region?: StatementRegion): Promise<ReadStatement | null> {
  const name = sourceName(src);
  status.textContent = t('Reading {file}…', { file: name });
  const onProgress: ReadProgress = ({ page, pages, fraction, stage }) => {
    status.textContent = stage === 'loading-ocr'
      ? t('Getting the scan reader ready… {percent}% (only slow the first time)', { percent: Math.round(fraction * 100) })
      : t('Reading page {page} of {pages} with the scan reader… {percent}%', { page, pages, percent: Math.round(fraction * 100) });
  };
  if (src.kind === 'csv') {
    try {
      const csvText = await src.file.text();
      const csv = parseCsvStatement(csvText, { region });
      const docType: DocumentType = csv.parsed.kind === 'credit-card' ? 'credit-card' : 'bank';
      return { lines: csv.lines, parsed: csv.parsed, name, region, ocrLines: [], docType, autoType: docType, csvText };
    } catch (e) {
      console.error(e);
      status.textContent = t('Could not read {file}. Is it a CSV file?', { file: name });
      return null;
    }
  }
  let password: string | undefined;
  for (let attempt = 0; attempt < 3; attempt++) {
    try {
      const read: ReadResult = src.kind === 'pdf' ? await readStatementFile(src.file, password, onProgress) : await readStatementImages(src.files, onProgress);
      const parsed = parseBankOrCard(read.lines, read.ocrLines, region);
      const docType = detectDocumentType(read.lines, parsed.kind, !!parsed.reconciliation?.ok).type;
      return { lines: read.lines, parsed, name, region, ocrLines: read.ocrLines, docType, autoType: docType };
    } catch (e) {
      if (e instanceof NeedsPasswordError) {
        // window.prompt is plain but works everywhere, including iOS home-screen apps.
        const p = window.prompt(e.wrong ? t('{file} is password protected (that password did not work). Enter its password:', { file: name }) : t('{file} is password protected. Enter its password:', { file: name }));
        if (p === null) { status.textContent = t('Skipped {file}.', { file: name }); return null; }
        password = p;
        continue;
      }
      status.textContent = e instanceof PdfHasNoTextError
        ? t('No text could be read from {file}. If it is a photo, try again in good light, with the whole page flat and in focus.', { file: name })
        : src.kind === 'photos'
          ? t('Could not read the photos. Try again in good light, with the whole page flat and in focus.')
          : t('Could not read {file}. Is it a PDF statement?', { file: name });
      console.error(e);
      return null;
    }
  }
  status.textContent = t('Skipped {file}: wrong password.', { file: name });
  return null;
}

function parseBankOrCard(lines: TextLine[], ocrLines: OcrTextLine[], region?: StatementRegion, kind?: 'bank' | 'credit-card'): ParsedStatement {
  const parsed = parseStatement(lines, { region, kind });
  if (ocrLines.length) {
    flagUncertainRows(parsed.transactions, ocrLines);
    parsed.warnings.unshift(t('This statement was read from a scan or photo. Check the dates and amounts against the paper, especially highlighted rows.'));
  }
  return parsed;
}


/** Show the review screen for the kind of document, switching when the user says it is another kind. */
async function renderDocument(root: HTMLElement, ctx: AppContext, repo: StatementsRepo, input: ReviewInput, more: boolean): Promise<boolean> {
  for (;;) {
    const r = input.docType === 'investment' ? await renderInvestmentReview(root, ctx, repo, input, more, docTypePicker(input))
      : input.docType === 'income' ? await renderPayslipReview(root, ctx, repo, input, more, docTypePicker(input))
      : await renderReview(root, ctx, repo, input, more);
    if (typeof r === 'boolean') return r;
    input.docType = r.switchTo;
    if (r.switchTo === 'bank' || r.switchTo === 'credit-card') {
      input.parsed = input.csvText !== undefined ? parseCsvStatement(input.csvText, { region: input.region, kind: r.switchTo }).parsed
        : parseBankOrCard(input.lines, input.ocrLines, input.region, r.switchTo);
    }
  }
}

/** "This is: [Bank statement ▾]". Picking another kind re-reads the document that way. */
export function docTypePicker(input: Pick<ReadStatement, 'docType' | 'autoType' | 'csvText'>): (onPick: (t: DocumentType) => void) => HTMLElement {
  return (onPick) => {
    const labels: [DocumentType, string][] = [
      ['bank', t('Bank statement')], ['credit-card', t('Credit card statement')],
      // CSV files are lists of transactions: bank or card only.
      ...(input.csvText !== undefined ? [] : [['investment', t('Investment or retirement statement')], ['income', t('Pay stub or payslip')]] as [DocumentType, string][]),
    ];
    const sel = h('select', { 'aria-label': t('What kind of document is this?') }, ...labels.map(([v, l]) => h('option', { value: v, selected: v === input.docType }, l)));
    sel.addEventListener('change', () => onPick(sel.value as DocumentType));
    return h('div', { class: 'st-card' }, h('label', {}, `${t('This is a')} `, sel),
      h('p', { class: 'st-muted' }, input.docType === input.autoType
        ? t('Found automatically. If it is wrong, pick the right kind: each kind is read differently.')
        : t('You picked this. The document was read again as this kind.')));
  };
}

export interface ReviewInput extends ReadStatement {
  source: StatementSource;
  /** Account picked on the first screen; otherwise it is found (or made) from the statement. */
  chosenAccountId?: string;
}


/** Bank and card statements. Resolves true when saved, false when cancelled. */
async function renderReview(root: HTMLElement, ctx: AppContext, repo: StatementsRepo, input: ReviewInput, more: boolean): Promise<ReviewResult> {
  const [accountsAll, rules, existing, baseCurrency, priorBatches] = await Promise.all([repo.accounts(), repo.rules(), repo.transactions(), repo.baseCurrency(), repo.batches()]);
  await ensureCategories(repo);
  const categories = localizeCategories((await repo.categories()).filter((c) => !c.archived));
  const accounts = accountsAll.filter((a) => !a.archived);
  const detected = detectAccount(input.lines, input.parsed);
  let match = matchAccount(detected, accounts);
  let userPickedAccount = false;
  const suggested = suggestAccountName(detected);
  const fresh = newAccountFromStatement(detected, { id: newId(), name: suggested, baseCurrency, now: new Date().toISOString(), today: todayLocal() });
  const chosen = accounts.find((a) => a.id === input.chosenAccountId && a.type !== 'investment' && a.type !== 'retirement');
  let targetId = chosen?.id ?? match.account?.id ?? NEW;
  let newName = suggested;

  // What the user changed, by row number, so it survives switching accounts.
  const flipped = new Set<number>();
  const picked = new Map<number, string>();
  const included = new Map<number, boolean>();
  /** Merchant text -> category the user picked, saved as rules for future imports. */
  const learned = new Map<string, string>();

  return new Promise((resolve) => {
    const draw = () => {
      const isNew = targetId === NEW;
      const account = isNew ? { ...fresh, name: newName } : accounts.find((a) => a.id === targetId)!;
      const p: ImportPreview = buildImport({ parsed: input.parsed, accountId: account.id, fileName: input.name, existing, rules, categories, newId, accountType: account.type });
      p.rows.forEach((r, i) => {
        if (flipped.has(i)) r.tx.amount = -r.tx.amount;
        const c = picked.get(i);
        if (c) r.tx.categoryId = c;
      });
      const include = (i: number) => included.get(i) ?? !p.rows[i]!.duplicate;

      root.replaceChildren();
      const wrap = h('div', { class: 'st-wrap' });
      root.append(wrap);
      wrap.append(h('h2', {}, t('Review {file}', { file: p.batch.fileName })), h('p', { class: 'st-muted' },
        `${t('{start} to {end}', { start: p.batch.periodStart ?? '?', end: p.batch.periodEnd ?? '?' })} · ${tn(p.rows.length, '{n} transaction found', '{n} transactions found')}`));
      wrap.append(docTypePicker(input)((switchTo) => resolve({ switchTo })));

      // ---- Which account
      const acctCard = h('div', { class: 'st-card' }, h('h3', {}, t('Account')));
      const found = [detected.institution, TYPE_LABELS[detected.type], detected.last4 ? `••${detected.last4}` : null, detected.currency].filter(Boolean).join(' · ');
      acctCard.append(h('p', { class: 'st-muted' }, t('Found on the statement: {details}', { details: found })));
      const acctSel = h('select', { 'aria-label': t('Account') },
        h('option', { value: NEW, selected: isNew }, t('New account')),
        ...accounts.map((a) => h('option', { value: a.id, selected: a.id === targetId }, `${a.name}${a.last4 ? ` ••${a.last4}` : ''} (${a.currency})`)));
      acctSel.addEventListener('change', () => { targetId = acctSel.value; userPickedAccount = true; draw(); });
      acctCard.append(acctSel);
      // The currency is a guess too: let the user correct it (this also re-checks which account it is).
      const curSel = h('select', { 'aria-label': t('Statement currency') },
        ...[...new Set([input.parsed.currency ?? account.currency, ...CURRENCIES])].map((c) => h('option', { value: c, selected: c === (input.parsed.currency ?? account.currency) }, c)));
      curSel.addEventListener('change', () => {
        input.parsed.currency = curSel.value;
        detected.currency = curSel.value;
        fresh.currency = curSel.value;
        if (!userPickedAccount && !input.chosenAccountId) {
          match = matchAccount(detected, accounts);
          targetId = match.account?.id ?? NEW;
        }
        draw();
      });
      acctCard.append(h('label', {}, `${t('Statement currency')} `, curSel));
      if (isNew) {
        const name = h('input', { value: newName, 'aria-label': t('Name'), autocomplete: 'off' });
        name.addEventListener('input', () => { newName = name.value; });
        const cur = account.currency;
        acctCard.append(h('label', {}, `${t('Name')} `, name),
          h('p', { class: 'st-muted' }, t('A new {type} account in {currency} will be added when you save.', { type: TYPE_LABELS[account.type].toLowerCase(), currency: cur })));
        const extras = cardExtras(ctx, detected, cur);
        if (extras) acctCard.append(h('p', { class: 'st-muted' }, extras));
      } else if (!input.chosenAccountId && match.account?.id === targetId) {
        acctCard.append(h('p', { class: match.confidence === 'exact' ? 'st-ok' : 'st-muted' }, match.confidence === 'exact'
          ? t('✓ Matched by the last 4 digits.')
          : t('Matched by bank and account type. Check this is the right account.')));
      }
      if (!isNew) {
        const patch = fillBlanks(account, detected);
        if (patch) acctCard.append(h('p', { class: 'st-muted' }, t('Details missing from this account will be filled in from the statement: {details}', { details: patchLabels(patch).join(', ') })));
      }
      if (input.parsed.currency && input.parsed.currency !== account.currency) {
        acctCard.append(h('p', { class: 'st-warn' }, t('This statement looks like it is in {currency}, but the account “{account}” is set to {accountCurrency}. Check you picked the right account.', { currency: input.parsed.currency, account: account.name, accountCurrency: account.currency })));
      }
      wrap.append(acctCard);
      // Already imported for these dates? Then the transactions would be counted twice (or cancel out).
      const repeat = isNew ? undefined : repeatedImports([...priorBatches, { ...p.batch, importedAt: '9999' }], accounts).find((x) => x.newer.id === p.batch.id);
      if (repeat) {
        wrap.append(h('p', { class: 'st-warn' }, t('A statement for these dates was already imported into this account on {date}. If it was read wrong, undo it under Recent imports first, or its transactions and these will be counted together.', { date: repeat.older.importedAt.slice(0, 10) })));
      }

      // ---- Live check: the statement's opening and closing balances vs. the rows (re-checked when a sign is flipped).
      const banner = h('div', { class: 'st-card' });
      const reconLine = h('strong', {});
      const updateRecon = () => {
        const r = p.reconciliation;
        if (!r) { reconLine.className = 'st-warn'; reconLine.textContent = t('Could not find the statement balances to double check totals. Please look over the list.'); return; }
        const net = p.rows.reduce((s, row) => s + row.tx.amount, 0);
        const diff = r.expectedNet - net;
        reconLine.className = diff === 0 ? 'st-ok' : 'st-warn';
        reconLine.textContent = diff === 0
          ? t('✓ Every amount matches the statement\'s opening and closing balances.')
          : t('Totals are off by {amount} compared with the statement. A line may be missing or have the wrong sign.', { amount: ctx.money(Math.abs(diff), account.currency) });
      };
      updateRecon();
      banner.append(reconLine);
      for (const w of p.warnings.filter((w) => !/do not add up|opening and closing balances/.test(w))) banner.append(h('p', { class: 'st-muted' }, statementWarning(w)));
      wrap.append(banner);

      // ---- Account balance from the statement's closing balance (newer statements only).
      const balBox = h('input', { type: 'checkbox', 'aria-label': t('Update the account balance') });
      const balText = h('span', {});
      const balCard = h('div', { class: 'st-card' }, h('label', { class: 'st-row' }, balText, balBox));
      let decision: BalanceDecision = { kind: 'no-balance' };
      let userTouchedBal = false;
      balBox.addEventListener('change', () => { userTouchedBal = true; });
      const owed = account.type === 'credit_card' || account.type === 'loan';
      const updateBalance = () => {
        const r = p.reconciliation;
        const net = p.rows.reduce((s, row) => s + row.tx.amount, 0);
        decision = decideBalanceUpdate({
          account, closing: r?.closing, periodEnd: p.batch.periodEnd, statementCurrency: p.statementCurrency,
          totalsMatch: !!r && r.expectedNet === net,
        });
        const d = decision;
        const canApply = d.kind === 'update' || d.kind === 'check-first';
        balBox.hidden = !canApply;
        if (!userTouchedBal) balBox.checked = d.kind === 'update';
        const checkFirst = d.kind === 'check-first' ? ` ${t('(the totals do not match yet, so check before ticking this)')}` : '';
        if ((d.kind === 'update' || d.kind === 'check-first') && isNew) {
          const amount = ctx.money(d.balance, account.currency);
          balText.textContent = (owed
            ? t('Start the new account with {amount} owed as of {date}', { amount, date: d.asOf })
            : t('Start the new account with a balance of {amount} as of {date}', { amount, date: d.asOf })) + checkFirst;
        } else if (d.kind === 'update' || d.kind === 'check-first') {
          const amount = ctx.money(d.balance, account.currency);
          balText.textContent = (owed
            ? t('Update the amount owed on {account} to {amount} as of {date}', { account: account.name, amount, date: d.asOf })
            : t('Update the balance of {account} to {amount} as of {date}', { account: account.name, amount, date: d.asOf })) + checkFirst;
        } else if (isNew) {
          balText.textContent = t('No closing balance was found, so the new account starts at 0. You can change it in Accounts.');
        } else if (decision.kind === 'older') {
          balText.textContent = t('The account balance stays as it is: this statement is older than the balance you have ({date}).', { date: account.balanceAsOf });
        } else if (decision.kind === 'same') {
          balText.textContent = t('The account balance already matches this statement.');
        } else if (decision.kind === 'currency') {
          balText.textContent = t('The account balance stays as it is: the statement is in a different currency.');
        } else {
          balText.textContent = t('The account balance stays as it is: no closing balance was found on this statement.');
        }
      };
      updateBalance();
      wrap.append(balCard);

      // ---- Transactions
      const list = h('div', { class: 'st-card' });
      list.append(h('p', { class: 'st-muted' }, t('Tap an amount to switch money in / money out. Highlighted rows were hard to read.')));
      const flipAll = h('button', { type: 'button' }, t('Switch money in / out for every row'));
      flipAll.addEventListener('click', () => {
        p.rows.forEach((_, i) => { if (flipped.has(i)) flipped.delete(i); else flipped.add(i); });
        draw();
      });
      const totals = h('p', { class: 'st-muted' });
      const updateTotals = () => {
        const spent = p.rows.filter((r) => r.tx.amount < 0).reduce((s, r) => s - r.tx.amount, 0);
        const received = p.rows.filter((r) => r.tx.amount > 0).reduce((s, r) => s + r.tx.amount, 0);
        totals.textContent = t('Money out {out} · Money in {in}', { out: ctx.money(spent, account.currency), in: ctx.money(received, account.currency) });
      };
      updateTotals();
      list.append(totals, flipAll);
      const selects: HTMLSelectElement[] = [];
      p.rows.forEach((r, i) => {
        const box = h('input', { type: 'checkbox', checked: include(i), 'aria-label': t('Include') });
        box.addEventListener('change', () => included.set(i, box.checked));
        const amt = h('button', { class: `st-amt ${r.tx.amount > 0 ? 'st-in' : ''}`, type: 'button', title: t('Switch money in / out') }, ctx.money(r.tx.amount, account.currency));
        amt.addEventListener('click', () => {
          r.tx.amount = -r.tx.amount;
          if (flipped.has(i)) flipped.delete(i); else flipped.add(i);
          amt.textContent = ctx.money(r.tx.amount, account.currency);
          amt.classList.toggle('st-in', r.tx.amount > 0);
          updateRecon();
          updateBalance();
          updateTotals();
        });
        const sel = categorySelect(categories, r.tx.categoryId);
        selects[i] = sel;
        sel.addEventListener('change', () => {
          r.tx.categoryId = sel.value;
          picked.set(i, sel.value);
          // Learn: the same merchant elsewhere on this statement (not picked by hand) moves too,
          // and future imports remember it.
          const key = suggestRuleText(r.tx.description);
          if (!key) return;
          learned.set(key, sel.value);
          let moved = 0;
          p.rows.forEach((o, j) => {
            if (j === i || picked.has(j) || suggestRuleText(o.tx.description) !== key) return;
            o.tx.categoryId = sel.value; picked.set(j, sel.value); selects[j]!.value = sel.value; moved++;
          });
          ctx.toast(moved
            ? t('Similar rows moved too: {n}. “{text}” will be remembered.', { n: moved, text: key })
            : t('Will remember “{text}” next time', { text: key }));
        });
        list.append(h('div', { class: `st-tx ${r.parsed.confidence === 'low' ? 'low' : ''} ${r.duplicate ? 'dupe' : ''}` },
          box,
          h('div', { class: 'desc' }, h('div', {}, r.tx.description), h('div', { class: 'st-muted' }, `${r.tx.date}${r.duplicate ? ` · ${t('already imported')}` : ''}`)),
          amt,
          h('span', {}), sel, h('span', {}),
        ));
      });
      wrap.append(list);

      const save = h('button', { type: 'button' }, t('Save transactions'));
      const cancel = h('button', { type: 'button' }, more ? t('Stop importing') : t('Cancel'));
      save.addEventListener('click', guardedSave(ctx, save, async () => {
        if (isNew && !newName.trim()) { window.alert(t('Enter a name.')); return; }
        save.disabled = true;
        const rows = p.rows.map((r, i) => ({ r, i })).filter(({ i }) => include(i));
        const now = new Date().toISOString();
        await saveImport(repo, {
          batch: { ...p.batch, docType: account.type === 'credit_card' ? 'credit-card' : 'bank' }, transactions: rows.map(({ r }) => r.tx),
          account: isNew ? { ...account, name: newName.trim() } : account, isNew, detected,
          decision, applyBalance: balBox.checked && !balBox.hidden, today: todayLocal(), now,
        });
        if (learned.size) {
          const existingRules = await repo.rules();
          for (const [match, categoryId] of learned) {
            const old = existingRules.find((x) => x.match.toLowerCase().trim() === match);
            await repo.putRule(old ? { ...old, categoryId } : { id: newId(), match, categoryId });
          }
        }
        if (picked.size) {
          const m = await repo.manualIds();
          for (const { r, i } of rows) if (picked.has(i)) m.add(r.tx.id);
          await repo.setManualIds(m);
        }
        ctx.toast(isNew
          ? tn(rows.length, 'Added “{account}” and saved {n} transaction', 'Added “{account}” and saved {n} transactions', { account: newName.trim() })
          : tn(rows.length, 'Saved {n} transaction', 'Saved {n} transactions'));
        resolve(true);
      }));
      cancel.addEventListener('click', () => resolve(false));
      wrap.append(h('div', { class: 'st-row' }, cancel, save));
      const check = h('button', { type: 'button', class: 'st-linkbtn' }, t('Something read wrong? Make a layout check to share'));
      check.addEventListener('click', () => showLayoutCheck(input.lines, input.parsed, [`document=${input.docType} auto=${input.autoType} ${documentScores(input.lines)}`]));
      wrap.append(check);
    };
    draw();
  });
}

/** "Credit limit $5,000.00 · Minimum payment $35.00 · Due on day 10 · 24.99% APR" for a new card. */
function cardExtras(ctx: AppContext, d: DetectedAccount, currency: string): string | null {
  if (d.type !== 'credit_card') return null;
  const parts = [
    d.creditLimit !== undefined ? `${t('Credit limit')} ${ctx.money(d.creditLimit, currency)}` : null,
    d.minPayment !== undefined ? `${t('Minimum payment')} ${ctx.money(d.minPayment, currency)}` : null,
    d.dueDate ? t('Due on day {day}', { day: Number(d.dueDate.slice(8, 10)) }) : null,
    d.apr !== undefined ? t('{rate}% APR', { rate: d.apr.toLocaleString(locale()) }) : null,
  ].filter(Boolean);
  return parts.length ? parts.join(' · ') : null;
}

function patchLabels(p: Partial<Account>): string[] {
  const out: string[] = [];
  if (p.institution) out.push(t('Institution'));
  if (p.last4) out.push(t('Last 4 digits'));
  if (p.apr !== undefined) out.push(t('APR %'));
  if (p.creditLimit !== undefined) out.push(t('Credit limit'));
  if (p.minPayment !== undefined) out.push(t('Minimum payment'));
  if (p.dueDay !== undefined) out.push(t('Payment due day of month'));
  return out;
}

export function categorySelect(categories: Category[], value?: string): HTMLSelectElement {
  const groups: [string, Category['kind']][] = [[t('Fixed'), 'fixed'], [t('Variable'), 'variable'], [t('Income'), 'income'], [t('Transfers'), 'transfer']];
  const sel = h('select', { 'aria-label': t('Category') });
  for (const [label, kind] of groups) {
    const g = h('optgroup', { label });
    for (const c of categories.filter((c) => c.kind === kind)) g.append(h('option', { value: c.id, selected: c.id === value }, categoryLabel(c)));
    if (g.childElementCount) sel.append(g);
  }
  return sel;
}

async function recentImports(ctx: AppContext, repo: StatementsRepo, accounts: Account[], refresh: () => void): Promise<HTMLElement> {
  const incomes = await repo.incomes();
  const batches = (await repo.batches()).sort((a, b) => b.importedAt.localeCompare(a.importedAt)).slice(0, 10);
  const card = h('div', { class: 'st-card' }, h('h3', {}, t('Recent imports')));
  if (!batches.length) { card.append(h('p', { class: 'st-muted' }, t('None yet.'))); return card; }
  for (const b of batches) {
    const undo = h('button', { type: 'button' }, t('Undo'));
    undo.addEventListener('click', async () => {
      const acctName = accounts.find((a) => a.id === b.accountId)?.name ?? t('Account');
      let msg = b.docType === 'income'
        ? t('Remove the pay stub {file}? The income it updated goes back to how it was before.', { file: batchName(b) })
        : b.docType === 'investment'
          ? t('Remove the investment statement {file}? The account value goes back to how it was before.', { file: batchName(b) })
          : tn(b.transactionCount, 'Remove the {n} transaction imported from {file}?', 'Remove the {n} transactions imported from {file}?', { file: batchName(b) });
      if (await undoRemovesAccount(repo, b)) msg += ` ${t('The account “{account}” added by this import will be removed too.', { account: acctName })}`;
      if (!window.confirm(msg)) return;
      const r = await undoImport(repo, b, new Date().toISOString());
      ctx.toast(b.docType === 'income' || b.docType === 'investment' ? t('Import undone') : tn(r.removed, 'Removed {n} transaction', 'Removed {n} transactions'));
      refresh();
    });
    const acct = b.docType === 'income'
      ? incomes.find((i) => i.id === b.incomeId)?.name ?? t('Pay stubs')
      : accounts.find((a) => a.id === b.accountId)?.name ?? t('Account');
    card.append(h('div', { class: 'st-row' },
      h('div', {}, h('div', {}, batchName(b)), h('div', { class: 'st-muted' }, `${acct} · ${batchDetail(ctx, b)} · ${b.importedAt.slice(0, 10)}`)),
      undo));
  }
  return card;
}

/** The statement reader reports warnings in English. Show them in the app language. */
function statementWarning(w: string): string {
  let m: RegExpMatchArray | null;
  if ((m = w.match(/^(\d+) transaction\(s\) look already imported and will be skipped\.$/))) {
    return tn(Number(m[1]), '{n} transaction looks already imported and will be skipped.', '{n} transactions look already imported and will be skipped.');
  }
  const exact: Record<string, string> = {
    'Could not find the statement dates, so years on transactions are a guess. Please check them.': t('Could not find the statement dates, so years on transactions are a guess. Please check them.'),
    'No transactions were recognized in this PDF.': t('No transactions were recognized in this PDF.'),
    'Some amounts could be money in or money out. They are marked for you to check.': t('Some amounts could be money in or money out. They are marked for you to check.'),
  };
  return exact[w] ?? w;
}
