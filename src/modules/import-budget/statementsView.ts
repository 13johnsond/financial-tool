/**
 * "Statements" screen: every imported statement, by account and month, with the original file
 * (when a copy was kept) to look at or save again. Everything stays on the device.
 */
import type { AppContext, FeatureModule } from '../../lib/module';
import type { ImportBatch } from '../../lib/types';
import { h, sheet } from '../../lib/dom';
import { locale, t, tn } from '../../lib/i18n';
import { saveFile } from '../../lib/backup';
import { NeedsPasswordError, renderPdf } from './loadPdf';
import { repoFromDb, type StatementsRepo } from './repo';
import { groupStatements } from './statementHistory';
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
  const [batches, accounts, incomes, stored] = await Promise.all([repo.batches(), repo.accounts(), repo.incomes(), repo.statementFileIds()]);
  root.replaceChildren();
  const wrap = h('div', { class: 'st-wrap' });
  root.append(wrap);
  wrap.append(h('h2', {}, t('Statements')),
    h('p', { class: 'st-muted' }, t('Every statement you imported, by account and month. Copies are kept on this device only, and are included in your backups.')));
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
        const has = stored.has(b.id);
        const actions = h('div', { class: 'st-actions' });
        if (has) {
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
              if (!window.confirm(t('Delete the stored copy of {file}? Its transactions stay.', { file: b.fileName }))) return;
              await repo.deleteStatementFile(b.id);
              ctx.toast(t('Copy deleted'));
              await draw(root, ctx, repo);
            } }, t('Delete copy')));
        } else {
          actions.append(h('span', { class: 'st-muted' }, t('Original not kept')));
        }
        card.append(h('div', { class: 'st-stmt' },
          h('div', {}, h('div', {}, b.fileName), h('div', { class: 'st-muted' },
            `${t('{start} to {end}', { start: b.periodStart ?? '?', end: b.periodEnd ?? '?' })} · ${batchDetail(ctx, b)}`)),
          actions));
      }
    }
    wrap.append(card);
  }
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
