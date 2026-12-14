/**
 * "Import statement" screen: pick account -> pick PDF(s) -> review -> save. All on the device.
 */
import type { AppContext, FeatureModule } from '../../lib/module';
import type { Account, Category, ImportBatch } from '../../lib/types';
import { decideBalanceUpdate, undoBalance, type BalanceDecision } from './accountBalance';
import { parseStatement, type StatementRegion } from './parseStatement';
import { buildImport, type ImportPreview } from './importStatement';
import { readStatementFile, readStatementImages, NeedsPasswordError, type ReadProgress, type ReadResult } from './loadPdf';
import { flagUncertainRows } from './ocr/ocrLines';
import { isImageFile, photoPicker } from './ocr/photoPicker';
import { PdfHasNoTextError } from './extractText';
import { ensureCategories, repoFromDb, type StatementsRepo } from './repo';
import { h } from '../../lib/dom';
import { newId } from '../../lib/id';
import { t, tn } from '../../lib/i18n';
import { localizeCategories } from './categoryNames';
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
  );
  if (!accounts.length) {
    wrap.append(h('div', { class: 'st-card' }, h('p', {}, t('Add an account first, so we know where these transactions belong.')),
      h('button', { type: 'button', onclick: () => ctx.go('accounts') }, t('Add an account'))));
    return;
  }
  const select = h('select', { 'aria-label': t('Account') },
    ...accounts.map((a) => h('option', { value: a.id }, `${a.name}${a.last4 ? ` ••${a.last4}` : ''}`)));
  // Statement format. Auto works for most; forcing it helps when a statement has too few clues.
  const formatSel = h('select', { 'aria-label': t('Statement format') },
    h('option', { value: 'auto' }, t('Detect automatically')),
    h('option', { value: 'us' }, t('United States (11/25/2026, 1,234.56)')),
    h('option', { value: 'es' }, 'España (25/11/2026, 1.234,56 €)'),
    h('option', { value: 'mx' }, 'México (25/11/2026, $1,234.56)'));
  const file = h('input', { type: 'file', accept: 'application/pdf,.pdf,image/*', multiple: true, 'aria-label': t('Statement PDF') });
  const status = h('p', { class: 'st-muted', role: 'status' });
  const region = () => formatSel.value === 'auto' ? undefined : (formatSel.value as StatementRegion);
  const account = () => accounts.find((a) => a.id === select.value)!;
  let busy = false;
  /** Each PDF is one statement; pictures picked together are the pages of one statement. */
  const importSources = async (sources: StatementSource[]) => {
    if (busy || !sources.length) return;
    busy = true;
    try {
      for (const src of sources) {
        const preview = await readAndPreview(src, account(), repo, status, region());
        if (!preview) continue;
        const saved = await renderReview(root, ctx, repo, account(), preview, sources.length > 1);
        if (!saved) break;
      }
    } finally {
      busy = false;
    }
    await renderPicker(root, ctx, repo);
  };
  file.addEventListener('change', () => {
    const files = [...(file.files ?? [])];
    const pdfs = files.filter((f) => !isImageFile(f)).map((f): StatementSource => ({ kind: 'pdf', file: f }));
    const pics = files.filter(isImageFile);
    void importSources(pics.length ? [...pdfs, { kind: 'photos', files: pics }] : pdfs);
  });
  const photos = photoPicker((files) => importSources([{ kind: 'photos', files }]));
  wrap.append(h('div', { class: 'st-card' }, h('label', {}, `${t('Account')} `, select), h('p', {}), h('label', {}, `${t('Format')} `, formatSel), h('p', {}),
    h('h3', {}, t('PDF statements')), file, h('p', {}), photos, status));
  wrap.append(await recentImports(ctx, repo, accounts, () => renderPicker(root, ctx, repo)));
}

type StatementSource = { kind: 'pdf'; file: File } | { kind: 'photos'; files: File[] };

function sourceName(src: StatementSource): string {
  if (src.kind === 'pdf') return src.file.name;
  const d = new Date();
  const date = `${d.getFullYear()}-${String(d.getMonth() + 1).padStart(2, '0')}-${String(d.getDate()).padStart(2, '0')}`;
  return tn(src.files.length, 'Photo of statement ({date})', 'Photos of statement, {n} pages ({date})', { date });
}

async function readAndPreview(src: StatementSource, account: Account, repo: StatementsRepo, status: HTMLElement, region?: StatementRegion): Promise<ImportPreview | null> {
  const name = sourceName(src);
  status.textContent = t('Reading {file}…', { file: name });
  const onProgress: ReadProgress = ({ page, pages, fraction, stage }) => {
    status.textContent = stage === 'loading-ocr'
      ? t('Getting the scan reader ready… {percent}% (only slow the first time)', { percent: Math.round(fraction * 100) })
      : t('Reading page {page} of {pages} with the scan reader… {percent}%', { page, pages, percent: Math.round(fraction * 100) });
  };
  let password: string | undefined;
  for (let attempt = 0; attempt < 3; attempt++) {
    try {
      const read: ReadResult = src.kind === 'pdf' ? await readStatementFile(src.file, password, onProgress) : await readStatementImages(src.files, onProgress);
      const parsed = parseStatement(read.lines, { region });
      if (read.ocrLines.length) {
        flagUncertainRows(parsed.transactions, read.ocrLines);
        parsed.warnings.unshift(t('This statement was read from a scan or photo. Check the dates and amounts against the paper, especially highlighted rows.'));
      }
      if (parsed.currency && parsed.currency !== account.currency) {
        parsed.warnings.unshift(t('This statement looks like it is in {currency}, but the account “{account}” is set to {accountCurrency}. Check you picked the right account.', { currency: parsed.currency, account: account.name, accountCurrency: account.currency }));
      }
      const [existing, rules, categories] = await Promise.all([repo.transactions(), repo.rules(), ensureCategories(repo)]);
      return buildImport({ parsed, accountId: account.id, fileName: name, existing, rules, categories, newId });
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

/** Resolves true when saved, false when cancelled. */
function renderReview(root: HTMLElement, ctx: AppContext, repo: StatementsRepo, account: Account, p: ImportPreview, more: boolean): Promise<boolean> {
  return new Promise(async (resolve) => {
    const categories = localizeCategories((await repo.categories()).filter((c) => !c.archived));
    const include = new Map(p.rows.map((r) => [r.tx.id, !r.duplicate]));
    const touched = new Set<string>();
    root.replaceChildren();
    const wrap = h('div', { class: 'st-wrap' });
    root.append(wrap);

    wrap.append(h('h2', {}, t('Review {file}', { file: p.batch.fileName })), h('p', { class: 'st-muted' },
      `${account.name} · ${t('{start} to {end}', { start: p.batch.periodStart ?? '?', end: p.batch.periodEnd ?? '?' })} · ${tn(p.rows.length, '{n} transaction found', '{n} transactions found')}`));

    // Live check: the statement's opening and closing balances vs. the rows (re-checked when a sign is flipped).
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

    // Account balance from the statement's closing balance (newer statements only).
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
      const canApply = decision.kind === 'update' || decision.kind === 'check-first';
      balBox.hidden = !canApply;
      if (!userTouchedBal) balBox.checked = decision.kind === 'update';
      if (decision.kind === 'update' || decision.kind === 'check-first') {
        const amount = ctx.money(decision.balance, account.currency);
        balText.textContent = (owed
          ? t('Update the amount owed on {account} to {amount} as of {date}', { account: account.name, amount, date: decision.asOf })
          : t('Update the balance of {account} to {amount} as of {date}', { account: account.name, amount, date: decision.asOf }))
          + (decision.kind === 'check-first' ? ` ${t('(the totals do not match yet, so check before ticking this)')}` : '');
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

    const list = h('div', { class: 'st-card' });
    list.append(h('p', { class: 'st-muted' }, t('Tap an amount to switch money in / money out. Highlighted rows were hard to read.')));
    for (const r of p.rows) {
      const box = h('input', { type: 'checkbox', checked: include.get(r.tx.id), 'aria-label': t('Include') });
      box.addEventListener('change', () => include.set(r.tx.id, box.checked));
      const amt = h('button', { class: `st-amt ${r.tx.amount > 0 ? 'st-in' : ''}`, type: 'button', title: t('Switch money in / out') }, ctx.money(r.tx.amount, account.currency));
      amt.addEventListener('click', () => {
        r.tx.amount = -r.tx.amount;
        amt.textContent = ctx.money(r.tx.amount, account.currency);
        amt.classList.toggle('st-in', r.tx.amount > 0);
        updateRecon();
        updateBalance();
      });
      const sel = categorySelect(categories, r.tx.categoryId);
      sel.addEventListener('change', () => { r.tx.categoryId = sel.value; touched.add(r.tx.id); });
      list.append(h('div', { class: `st-tx ${r.parsed.confidence === 'low' ? 'low' : ''} ${r.duplicate ? 'dupe' : ''}` },
        box,
        h('div', { class: 'desc' }, h('div', {}, r.tx.description), h('div', { class: 'st-muted' }, `${r.tx.date}${r.duplicate ? ` · ${t('already imported')}` : ''}`)),
        amt,
        h('span', {}), sel, h('span', {}),
      ));
    }
    wrap.append(list);

    const save = h('button', { type: 'button' }, t('Save transactions'));
    const cancel = h('button', { type: 'button' }, more ? t('Stop importing') : t('Cancel'));
    save.addEventListener('click', async () => {
      save.disabled = true;
      const txs = p.rows.filter((r) => include.get(r.tx.id)).map((r) => r.tx);
      const batch: ImportBatch = { ...p.batch, transactionCount: txs.length };
      await repo.putBatch(batch);
      await repo.putTransactions(txs);
      if (touched.size) {
        const m = await repo.manualIds();
        for (const id of touched) if (include.get(id)) m.add(id);
        await repo.setManualIds(m);
      }
      if (balBox.checked && !balBox.hidden && (decision.kind === 'update' || decision.kind === 'check-first')) {
        // Re-read the account so nothing edited meanwhile is lost.
        const fresh = (await repo.accounts()).find((a) => a.id === account.id);
        if (fresh) {
          await repo.setBalanceUndo(batch.id, { accountId: fresh.id, previousBalance: fresh.balance, previousAsOf: fresh.balanceAsOf,
            appliedBalance: decision.balance, appliedAsOf: decision.asOf });
          await repo.putAccount({ ...fresh, balance: decision.balance, balanceAsOf: decision.asOf, updatedAt: new Date().toISOString() });
        }
      }
      ctx.toast(tn(txs.length, 'Saved {n} transaction', 'Saved {n} transactions'));
      resolve(true);
    });
    cancel.addEventListener('click', () => resolve(false));
    wrap.append(h('div', { class: 'st-row' }, cancel, save));
  });
}

export function categorySelect(categories: Category[], value?: string): HTMLSelectElement {
  const groups: [string, Category['kind']][] = [[t('Fixed'), 'fixed'], [t('Variable'), 'variable'], [t('Income'), 'income'], [t('Transfers'), 'transfer']];
  const sel = h('select', { 'aria-label': t('Category') });
  for (const [label, kind] of groups) {
    const g = h('optgroup', { label });
    for (const c of categories.filter((c) => c.kind === kind)) g.append(h('option', { value: c.id, selected: c.id === value }, c.name));
    if (g.childElementCount) sel.append(g);
  }
  return sel;
}

async function recentImports(ctx: AppContext, repo: StatementsRepo, accounts: Account[], refresh: () => void): Promise<HTMLElement> {
  const batches = (await repo.batches()).sort((a, b) => b.importedAt.localeCompare(a.importedAt)).slice(0, 10);
  const card = h('div', { class: 'st-card' }, h('h3', {}, t('Recent imports')));
  if (!batches.length) { card.append(h('p', { class: 'st-muted' }, t('None yet.'))); return card; }
  for (const b of batches) {
    const undo = h('button', { type: 'button' }, t('Undo'));
    undo.addEventListener('click', async () => {
      if (!window.confirm(tn(b.transactionCount, 'Remove the {n} transaction imported from {file}?', 'Remove the {n} transactions imported from {file}?', { file: b.fileName }))) return;
      const ids = (await repo.transactions()).filter((t) => t.importBatchId === b.id).map((t) => t.id);
      await repo.deleteTransactions(ids);
      await repo.deleteBatch(b.id);
      const u = await repo.balanceUndo(b.id);
      if (u) {
        const acct = (await repo.accounts()).find((a) => a.id === u.accountId);
        const back = acct ? undoBalance(acct, u) : null;
        if (acct && back) await repo.putAccount({ ...acct, ...back, updatedAt: new Date().toISOString() });
        await repo.setBalanceUndo(b.id, null);
      }
      ctx.toast(tn(ids.length, 'Removed {n} transaction', 'Removed {n} transactions'));
      refresh();
    });
    const acct = accounts.find((a) => a.id === b.accountId)?.name ?? t('Account');
    card.append(h('div', { class: 'st-row' },
      h('div', {}, h('div', {}, b.fileName), h('div', { class: 'st-muted' }, `${acct} · ${tn(b.transactionCount, '{n} transaction', '{n} transactions')} · ${b.importedAt.slice(0, 10)}`)),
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
