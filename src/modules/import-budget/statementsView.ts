/**
 * "Statements" screen: every imported statement, by account and month, with its dates and totals.
 * Statement files are not kept; copies saved by older versions can be looked at, saved elsewhere
 * or deleted here. Everything stays on the device.
 */
import type { AppContext, FeatureModule } from '../../lib/module';
import type { ImportBatch } from '../../lib/types';
import { h, sheet } from '../../lib/dom';
import { locale, t, tn } from '../../lib/i18n';
import { saveFile } from '../../lib/backup';
import { NeedsPasswordError, renderPdf } from './loadPdf';
import { repoFromDb, type StatementsRepo } from './repo';
import { groupStatements } from './statementHistory';
import { switchedImport } from './budgetChecks';
import { openTransactions } from './transactionsView';
import './statements.css';

export const statementsModule: FeatureModule = {
  id: 'statements',
  get title() { return t('Statements'); },
  icon: '🗂️',
  placement: 'more',
  async render(root, ctx) {
    await draw(root, ctx, repoFromDb(ctx.db));
  },
};

function monthLabel(ym: string): string {
  const [y, m] = ym.split('-').map(Number);
  const s = new Intl.DateTimeFormat(locale(), { month: 'long', year: 'numeric' }).format(new Date(y!, m! - 1, 1));
  return s.charAt(0).toUpperCase() + s.slice(1);
}

async function draw(root: HTMLElement, ctx: AppContext, repo: StatementsRepo): Promise<void> {
  const [batches, accounts, incomes, stored, txs] = await Promise.all([repo.batches(), repo.accounts(), repo.incomes(), repo.statementFileIds(), repo.transactions()]);
  const totals = batchTotals(txs);
  root.replaceChildren();
  const wrap = h('div', { class: 'st-wrap' });
  root.append(wrap);
  wrap.append(h('h2', {}, t('Statements')),
    h('p', { class: 'st-muted' }, t('Every statement you imported, by account and month: its dates and totals. The statement files themselves are not kept, and neither are names, addresses or full account numbers (only the last 4 digits).')));
  if (stored.size) wrap.append(oldCopiesCard(ctx, repo, stored.size, () => draw(root, ctx, repo)));
  const groups = groupStatements(batches, accounts, incomes, t('Pay stubs'));
  if (!groups.length) {
    wrap.append(h('div', { class: 'st-card' }, h('p', {}, t('No statements yet.')),
      h('button', { type: 'button', onclick: () => ctx.go('import') }, t('Import a statement'))));
    return;
  }
  for (const g of groups) {
    const card = h('div', { class: 'st-card' }, h('h3', {}, g.title));
    for (const m of g.months) {
      card.append(h('div', { class: 'st-muted st-month' }, monthLabel(m.month)));
      for (const b of m.batches) {
        const actions = h('div', { class: 'st-actions' });
        // Copies saved by an older version of the app, until the user deletes them.
        if (stored.has(b.id)) {
          actions.append(
            h('button', { type: 'button', onclick: () => viewFile(repo, b) }, t('View')),
            h('button', { type: 'button', onclick: async () => {
              const f = await repo.statementFile(b.id);
              if (!f) return;
              const all = [{ mimeType: f.mimeType, data: f.data }, ...(f.pages ?? [])];
              for (const [i, p] of all.entries()) {
                const ext = p.mimeType.split('/')[1]?.replace('jpeg', 'jpg') ?? 'bin';
                const name = all.length > 1 || !/\.\w+$/.test(f.fileName) ? `${f.fileName.replace(/[\\/:*?"<>|]/g, '-')}${all.length > 1 ? ` (${i + 1})` : ''}.${ext}` : f.fileName;
                if (await saveFile(name, new Blob([p.data], { type: p.mimeType }), p.mimeType) === 'cancelled') break;
              }
            } }, t('Save a copy')),
            h('button', { type: 'button', class: 'st-link', onclick: async () => {
              if (!window.confirm(t('Delete the stored copy of {file}? Its transactions stay.', { file: batchName(b) }))) return;
              await repo.deleteStatementFile(b.id);
              ctx.toast(t('Copy deleted'));
              await draw(root, ctx, repo);
            } }, t('Delete copy')));
        }
        if ((b.docType === 'bank' || b.docType === 'credit-card' || !b.docType) && b.transactionCount) {
          actions.append(h('button', { type: 'button', onclick: () => openTransactions(ctx, { batchId: b.id }) }, t('Transactions')));
          actions.append(h('button', { type: 'button', class: 'st-link', onclick: async () => {
            if (!window.confirm(t('Switch money in and out for every transaction from this statement? Use this if purchases show as money in.'))) return;
            const switched = switchedImport(txs, b.id, new Date().toISOString());
            await repo.putTransactions(switched);
            ctx.toast(tn(switched.length, 'Switched {n} transaction', 'Switched {n} transactions'));
            await draw(root, ctx, repo);
          } }, t('Switch money in / out')));
        }
        const tot = totals.get(b.id);
        const cur = accounts.find((a) => a.id === b.accountId)?.currency ?? b.summary?.currency ?? 'USD';
        const money = tot && (b.docType === 'bank' || b.docType === 'credit-card' || !b.docType)
          ? t('Money out {out} · Money in {in}', { out: ctx.money(tot.out, cur), in: ctx.money(tot.in, cur) })
          : null;
        card.append(h('div', { class: 'st-stmt' },
          h('div', {}, h('div', {}, batchName(b)), h('div', { class: 'st-muted' },
            `${t('{start} to {end}', { start: b.periodStart ?? '?', end: b.periodEnd ?? '?' })} · ${batchDetail(ctx, b)}`),
            money ? h('div', { class: 'st-muted' }, money) : null),
          actions));
      }
    }
    wrap.append(card);
  }
}

/** Money in and out of each import, from its saved transactions. */
export function batchTotals(txs: { importBatchId?: string; amount: number }[]): Map<string, { in: number; out: number }> {
  const m = new Map<string, { in: number; out: number }>();
  for (const x of txs) {
    if (!x.importBatchId) continue;
    const v = m.get(x.importBatchId) ?? { in: 0, out: 0 };
    if (x.amount >= 0) v.in += x.amount; else v.out -= x.amount;
    m.set(x.importBatchId, v);
  }
  return m;
}

/** Older versions kept the original files. Ask before deleting them; never delete them silently. */
function oldCopiesCard(ctx: AppContext, repo: StatementsRepo, n: number, redraw: () => Promise<void>): HTMLElement {
  return h('div', { class: 'st-card st-notice' },
    h('h3', {}, t('Old statement copies')),
    h('p', {}, tn(n, 'An earlier version of the app kept a copy of {n} statement on this device. The app no longer keeps statement files or puts them in backups.', 'An earlier version of the app kept copies of {n} statements on this device. The app no longer keeps statement files or puts them in backups.')),
    h('p', { class: 'st-muted' }, t('If you want any of them, use “Save a copy” below first. Your transactions stay either way.')),
    h('button', { type: 'button', onclick: async () => {
      if (!window.confirm(tn(n, 'Delete the {n} stored statement copy from this device?', 'Delete all {n} stored statement copies from this device?'))) return;
      for (const id of await repo.statementFileIds()) await repo.deleteStatementFile(id);
      ctx.toast(t('Copies deleted'));
      await redraw();
    } }, tn(n, 'Delete the stored copy', 'Delete all {n} stored copies')));
}

/** What to call an import in lists. File names are not kept (they can hold a name or an account number). */
export function batchName(b: ImportBatch): string {
  if (b.fileName) return b.fileName;
  const month = (b.periodEnd ?? b.importedAt).slice(0, 7);
  const when = monthLabel(month);
  if (b.docType === 'income') return t('Pay stub, {month}', { month: when });
  if (b.docType === 'investment') return t('Investment statement, {month}', { month: when });
  if (b.docType === 'credit-card') return t('Card statement, {month}', { month: when });
  return t('Statement, {month}', { month: when });
}

/** "12 transactions", or an investment's value, or a pay stub's net pay. */
export function batchDetail(ctx: Pick<AppContext, 'money'>, b: ImportBatch): string {
  const cur = b.summary?.currency ?? 'USD';
  if (b.docType === 'investment') return b.summary?.value !== undefined ? t('Investment statement · value {amount}', { amount: ctx.money(b.summary.value, cur) }) : t('Investment statement');
  if (b.docType === 'income') return b.summary?.net !== undefined ? t('Pay stub · net pay {amount}', { amount: ctx.money(b.summary.net, cur) }) : t('Pay stub');
  return tn(b.transactionCount, '{n} transaction', '{n} transactions');
}

async function viewFile(repo: StatementsRepo, b: ImportBatch): Promise<void> {
  const f = await repo.statementFile(b.id);
  if (!f) return;
  const body = h('div', { class: 'st-viewer' });
  const s = sheet(f.fileName, body);
  if (f.mimeType.startsWith('image/')) {
    for (const [i, p] of [{ mimeType: f.mimeType, data: f.data }, ...(f.pages ?? [])].entries()) {
      const url = URL.createObjectURL(new Blob([p.data], { type: p.mimeType }));
      const img = h('img', { src: url, alt: t('Page {n}', { n: i + 1 }), class: 'st-pdfpage' });
      img.addEventListener('load', () => URL.revokeObjectURL(url));
      body.append(img);
    }
    return;
  }
  const status = h('p', { class: 'st-muted' }, t('Loading…'));
  body.append(status);
  const width = Math.min(body.clientWidth || window.innerWidth - 32, 900);
  let password: string | undefined;
  for (let attempt = 0; attempt < 3; attempt++) {
    try {
      await renderPdf(f.data, body, width, password);
      status.remove();
      return;
    } catch (e) {
      if (e instanceof NeedsPasswordError) {
        const p = window.prompt(e.wrong ? t('{file} is password protected (that password did not work). Enter its password:', { file: f.fileName }) : t('{file} is password protected. Enter its password:', { file: f.fileName }));
        if (p === null) { s.close(); return; }
        password = p;
        continue;
      }
      console.error(e);
      status.textContent = t('Could not show this file.');
      return;
    }
  }
  s.close();
}
