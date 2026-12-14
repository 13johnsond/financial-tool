/**
 * Sync devices: move new statements and changes from one device to another with an encrypted file
 * (AirDrop, iCloud Drive, Files...). The receiving device MERGES it: nothing is replaced wholesale.
 * No server and no third party is involved; see lib/sync.ts for the merge rules.
 */
import type { AppContext, FeatureModule } from '../lib/module';
import { fill, h, sheet } from '../lib/dom';
import { locale, t } from '../lib/i18n';
import { saveFile } from '../lib/backup';
import { todayLocal } from '../lib/id';
import { planIsEmpty, type Counts, type MergePlan, type SyncStore } from '../lib/sync';
import { makeSyncFile, MIN_PASSPHRASE, planFromFile, readSyncFile, rememberedPassphrase, rememberPassphrase } from '../lib/syncFile';
import type { BackupFile } from '../lib/db';

const SENT_KEY = 'sync.lastSentAt';
const RECEIVED_KEY = 'sync.lastReceivedAt';

function storeLabel(s: SyncStore): string {
  switch (s) {
    case 'accounts': return t('Accounts');
    case 'transactions': return t('Transactions');
    case 'importBatches': return t('Statements');
    case 'incomes': return t('Income');
    case 'categories': return t('Categories');
    case 'categoryRules': return t('Category rules');
    case 'settings': return t('Goals, plans and settings');
  }
}
const LIST_ORDER: SyncStore[] = ['accounts', 'transactions', 'importBatches', 'incomes', 'categories', 'categoryRules', 'settings'];

/** "Accounts: 2 added, 1 updated" lines. */
export function summaryLines(c: Counts): string[] {
  return LIST_ORDER.flatMap((s) => {
    const x = c[s];
    const parts = [x.added ? t('{n} added', { n: x.added }) : '', x.updated ? t('{n} updated', { n: x.updated }) : '', x.removed ? t('{n} removed', { n: x.removed }) : ''].filter(Boolean);
    return parts.length ? [`${storeLabel(s)}: ${parts.join(', ')}`] : [];
  });
}

const when = (iso: string | null) => (iso ? new Date(iso).toLocaleString(locale(), { dateStyle: 'medium', timeStyle: 'short' }) : null);

/** Show what the file would change and ask before merging. */
function confirmMerge(file: BackupFile, plan: MergePlan): Promise<boolean> {
  return new Promise((resolve) => {
    let answered = false;
    const answer = (v: boolean) => { if (!answered) { answered = true; resolve(v); } s.close(); };
    const body = h('div', { class: 'sync-preview' },
      h('p', { class: 'small muted' }, t('Saved on the other device: {date}', { date: when(file.exportedAt) ?? '' })),
      h('ul', { class: 'bullets' }, summaryLines(plan.counts).map((l) => h('li', {}, l))),
      h('p', { class: 'small' }, t('Nothing else on this device changes. Where the same thing was changed on both devices, the newest change is kept.')),
      h('div', { class: 'actions' },
        h('button', { class: 'btn primary', onclick: () => answer(true) }, t('Add these changes')),
        h('button', { class: 'btn', onclick: () => answer(false) }, t('Cancel'))));
    const s = sheet(t('Bring in changes?'), body);
    // Closed with ✕, the backdrop or Escape: treat as cancel.
    const obs = new MutationObserver(() => { if (!s.el.isConnected) { obs.disconnect(); if (!answered) { answered = true; resolve(false); } } });
    obs.observe(document.body, { childList: true });
  });
}

async function render(root: HTMLElement, ctx: AppContext, banner?: HTMLElement): Promise<void> {
  const [lastSent, lastReceived] = await Promise.all([ctx.db.getSetting<string | null>(SENT_KEY, null), ctx.db.getSetting<string | null>(RECEIVED_KEY, null)]);
  const remembered = rememberedPassphrase();
  const pass = h('input', { type: 'password', placeholder: t('Sync passphrase'), autocomplete: 'new-password', value: remembered, 'aria-label': t('Sync passphrase') });
  const remember = h('input', { type: 'checkbox', checked: !!remembered || !localStorage.getItem('sync.asked') });
  remember.addEventListener('change', () => { localStorage.setItem('sync.asked', '1'); if (!remember.checked) rememberPassphrase(null); else if (pass.value) rememberPassphrase(pass.value); });
  const keep = (p: string) => { localStorage.setItem('sync.asked', '1'); rememberPassphrase(remember.checked ? p : null); };
  const result = h('div', {}, banner);

  const sendBtn = h('button', { class: 'btn primary', onclick: async () => {
    const p = pass.value;
    if (p.length < MIN_PASSPHRASE) { ctx.toast(t('Use a passphrase of at least {n} characters.', { n: MIN_PASSPHRASE })); pass.focus(); return; }
    sendBtn.disabled = true;
    try {
      const file = await makeSyncFile(ctx.db, p);
      const stamp = new Date().toTimeString().slice(0, 5).replace(':', '');
      const r = await saveFile(`${t('finances-sync')}-${todayLocal()}-${stamp}.json`, JSON.stringify(file));
      if (r === 'cancelled') return;
      keep(p);
      const now = new Date().toISOString();
      // A sync file holds everything, so it also counts as a backup.
      await ctx.db.setSetting(SENT_KEY, now);
      await ctx.db.setSetting('lastBackupAt', now);
      ctx.toast(t('Sync file saved'));
      ctx.go('sync');
    } catch (e) { ctx.toast(t('Could not save the sync file: {error}', { error: (e as Error).message })); }
    finally { sendBtn.disabled = false; }
  } }, t('Save sync file'));

  const fileIn = h('input', { type: 'file', accept: '.json,application/json', hidden: true });
  fileIn.addEventListener('change', async () => {
    const f = fileIn.files?.[0];
    fileIn.value = '';
    if (!f) return;
    try {
      let used = '';
      const file = await readSyncFile(await f.text(), (wrong) => {
        if (!wrong && pass.value) return (used = pass.value);
        used = prompt(wrong ? t('Wrong passphrase. Enter the passphrase used on the other device:') : t('Enter the passphrase used on the other device:')) ?? '';
        return used;
      });
      if (!file) return;
      if (used) keep(used);
      const plan = await planFromFile(ctx.db, file);
      if (planIsEmpty(plan)) {
        await ctx.db.setSetting(RECEIVED_KEY, new Date().toISOString());
        fill(result, h('section', { class: 'card' }, h('h2', {}, t('Already up to date')), h('p', { class: 'small' }, t('This device already has everything in that file.'))));
        return;
      }
      if (!(await confirmMerge(file, plan))) return;
      await ctx.db.applyMerge(plan);
      await ctx.db.setSetting(RECEIVED_KEY, new Date().toISOString());
      ctx.toast(t('Changes added'));
      await render(root, ctx, h('section', { class: 'card sync-done' }, h('h2', {}, t('Sync done ✓')),
        h('ul', { class: 'bullets' }, summaryLines(plan.counts).map((l) => h('li', {}, l))),
        h('p', { class: 'small' }, t('To send this device’s changes back, tap “Save sync file” here and open it on the other device.'))));
    } catch (e) {
      ctx.toast((e as Error).message);
    }
  });

  fill(root,
    h('header', { class: 'page-head' }, h('button', { class: 'icon-btn', 'aria-label': t('Back'), onclick: () => ctx.go('more') }, '‹'), h('h1', {}, t('Sync devices'))),
    result,
    h('section', { class: 'card' },
      h('p', { class: 'small' }, t('Each phone or computer keeps its own copy of your data. To bring new statements and changes from one device to another, save a sync file on one and open it on the other.')),
      h('p', { class: 'small muted' }, t('The file is locked with your passphrase, so only someone who knows it can open it. Use the same passphrase on all your devices.'))),
    h('section', { class: 'card' }, h('h2', {}, t('Sync passphrase')),
      pass,
      h('label', { class: 'switch' }, remember, h('span', {}, t('Remember it on this device')))),
    h('section', { class: 'card' }, h('h2', {}, t('1. Send from this device')),
      h('p', { class: 'small' }, t('On iPhone, choose AirDrop to send it to your other device, or “Save to Files” and pick iCloud Drive. On a computer, the file goes to your Downloads folder.')),
      h('div', { class: 'actions' }, sendBtn),
      lastSent ? h('p', { class: 'small muted' }, t('Last sent: {date}', { date: when(lastSent)! })) : null),
    h('section', { class: 'card' }, h('h2', {}, t('2. Open on the other device')),
      h('p', { class: 'small' }, t('Tap “Open sync file” and pick the file (on iPhone, look in Downloads or iCloud Drive in the Files picker). New statements, accounts and changes are added; nothing is replaced wholesale and nothing is counted twice.')),
      h('div', { class: 'actions' }, h('button', { class: 'btn primary', onclick: () => fileIn.click() }, t('Open sync file')), fileIn),
      lastReceived ? h('p', { class: 'small muted' }, t('Last brought in: {date}', { date: when(lastReceived)! })) : null),
  );
}

export const syncView: FeatureModule = {
  id: 'sync',
  get title() { return t('Sync devices'); },
  icon: '🔄',
  placement: 'more',
  render: (root, ctx) => render(root, ctx),
};
