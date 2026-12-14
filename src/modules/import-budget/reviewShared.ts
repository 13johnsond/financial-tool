/** Pieces shared by the review screens of each kind of document. */
import type { DocumentType } from '../../lib/types';
import { h, sheet } from '../../lib/dom';
import { t } from '../../lib/i18n';
import type { TextLine } from './extractText';
import type { ParsedStatement } from './parseStatement';
import { layoutReport } from './layoutReport';

/** Value of the account / income picker meaning "add a new one". */
export const NEW = '__new__';

/** A review screen resolves true when saved, false when cancelled, or names another kind of document to read it as. */
export type ReviewResult = boolean | { switchTo: DocumentType };

/** Shows the masked layout check and lets the user copy it. Nothing is sent anywhere by the app. */
export function showLayoutCheck(lines: TextLine[], parsed: ParsedStatement, extra: string[] = []): void {
  const text = layoutReport(lines, parsed, extra);
  const area = h('textarea', { readonly: true, rows: 14, class: 'st-report' }, text);
  const copy = h('button', { type: 'button', class: 'btn primary' }, t('Copy'));
  copy.addEventListener('click', async () => {
    try { await navigator.clipboard.writeText(text); copy.textContent = t('Copied'); }
    catch { area.select(); }
  });
  sheet(t('Layout check'), h('div', { class: 'form' },
    h('p', { class: 'muted' }, t('This shows how the statement is laid out and how each line was read. Names, numbers, dates and amounts are replaced with placeholders. Read it first, then share it if you are comfortable.')),
    area, copy));
}
