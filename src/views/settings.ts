import type { FeatureModule } from '../lib/module';
import { fill, h, field, select } from '../lib/dom';
import { CURRENCIES } from '../lib/currencies';
import { decryptBackup, encryptBackup, isEncrypted, saveFile } from '../lib/backup';
import { validateBackup } from '../lib/db';
import { repoFromDb } from '../modules/import-budget/repo';
import { runPrivacyCleanup } from '../modules/import-budget/privacyCleanup';
import { todayLocal } from '../lib/id';
import { isStandalone, requestPersistence } from '../lib/install';
import { lockSettingsCard } from './lockSettings';
import { formatSettingsCards } from './formatSettings';
import { APP_NAME } from '../lib/brand';
import { langPref, locale, setLangPref, t, type LangPref } from '../lib/i18n';
import { setThemePref, themePref, type ThemePref } from '../lib/theme';

export const settingsView: FeatureModule = {
  id: 'settings',
  get title() { return t('Settings & backup'); },
  icon: '⚙️',
  placement: 'more',
  async render(root, ctx) {
    const s = await ctx.db.settings();
    const cur = select('currency', CURRENCIES.map((c) => [c, c]), s.baseCurrency);
    cur.addEventListener('change', async () => { await ctx.db.saveSettings({ baseCurrency: cur.value }); ctx.toast(t('Main currency saved')); });
    const langSel = select('lang', [['auto', t('Automatic (phone language)')], ['en', 'English'], ['es', 'Español']], langPref());
    langSel.addEventListener('change', () => { setLangPref(langSel.value as LangPref); location.reload(); });
    const themeSel = select('theme', [['dark', t('Dark (futuristic)')], ['light', t('Light')], ['auto', t('Match phone')]], themePref());
    themeSel.addEventListener('change', () => setThemePref(themeSel.value as ThemePref));
    const rates = h('input', { type: 'checkbox', checked: s.allowRateDownloads });
    rates.addEventListener('change', async () => { await ctx.db.saveSettings({ allowRateDownloads: rates.checked }); ctx.toast(rates.checked ? t('Exchange rate downloads on') : t('Exchange rate downloads off')); });

    // Backup
    const pass = h('input', { type: 'password', placeholder: t('Passphrase (recommended)'), autocomplete: 'new-password' });
    const exportBtn = h('button', { class: 'btn primary', onclick: async () => {
      exportBtn.disabled = true;
      try {
        const data = await ctx.db.exportAll();
        const p = pass.value;
        const body = p ? await encryptBackup(data, p) : data;
        const r = await saveFile(`${t('finances-backup')}-${todayLocal()}${p ? `-${t('encrypted')}` : ''}.json`, JSON.stringify(body));
        if (r !== 'cancelled') { await ctx.db.setSetting('lastBackupAt', new Date().toISOString()); ctx.toast(t('Backup saved')); }
        pass.value = '';
      } catch (e) { ctx.toast(t('Backup failed: {error}', { error: (e as Error).message })); }
      finally { exportBtn.disabled = false; }
    } }, t('Save backup file'));

    const fileIn = h('input', { type: 'file', accept: '.json,application/json', hidden: true });
    fileIn.addEventListener('change', async () => {
      const f = fileIn.files?.[0];
      fileIn.value = '';
      if (!f) return;
      try {
        let parsed: unknown = JSON.parse(await f.text());
        if (isEncrypted(parsed)) {
          const p = prompt(t('This backup is encrypted. Enter its passphrase:'));
          if (!p) return;
          parsed = await decryptBackup(parsed, p);
        }
        validateBackup(parsed);
        const n = parsed.data.accounts?.length ?? 0, tx = parsed.data.transactions?.length ?? 0;
        if (!confirm(t('Restore this backup from {date}?\n\n{accounts} accounts, {transactions} transactions.\n\nThis REPLACES everything currently in the app.', { date: new Date(parsed.exportedAt).toLocaleString(locale()), accounts: n, transactions: tx }))) return;
        await ctx.db.importAll(parsed);
        await runPrivacyCleanup(repoFromDb(ctx.db));
        ctx.toast(t('Backup restored'));
        ctx.go('home');
      } catch (e) {
        ctx.toast(e instanceof SyntaxError ? t('That file is not a valid backup.') : (e as Error).message);
      }
    });

    const lastBackup = await ctx.db.getSetting<string | null>('lastBackupAt', null);
    const reminder = h('input', { type: 'checkbox', checked: await ctx.db.getSetting<boolean>('backupReminder', true) });
    reminder.addEventListener('change', async () => { await ctx.db.setSetting('backupReminder', reminder.checked); ctx.toast(t('Saved')); });
    const lockCard = await lockSettingsCard(ctx, () => ctx.go('settings'));
    const formatCards = await formatSettingsCards(ctx);
    const persisted = navigator.storage?.persisted ? await navigator.storage.persisted() : null;
    const est = navigator.storage?.estimate ? await navigator.storage.estimate() : null;

    fill(root, 
      h('header', { class: 'page-head' }, h('button', { class: 'icon-btn', 'aria-label': t('Back'), onclick: () => ctx.go('more') }, '‹'), h('h1', {}, t('Settings'))),
      h('section', { class: 'card' }, h('h2', {}, t('Your privacy')),
        h('ul', { class: 'bullets' },
          h('li', {}, t('All your data is stored only in this app on this device.')),
          h('li', {}, t('There is no account, no server, no ads and no analytics. The app is blocked from sending data anywhere.')),
          h('li', {}, t('PDF statements are read on this device and never uploaded.')),
          h('li', {}, t('From statements, the app keeps only the transactions, totals and dates, and the last 4 digits of account and card numbers. Names, addresses, ID numbers and the statement files themselves are not kept.')),
          h('li', {}, t('The only thing the app can download is public currency exchange rates, and only if you turn that on below. Those requests contain no personal information.')),
          h('li', {}, t('Because nothing is stored online, backups are your job. Save one now and then.')))),
      h('section', { class: 'card' }, h('h2', {}, t('General')),
        field(t('Language'), langSel),
        field(t('Appearance'), themeSel),
        field(t('Main currency'), cur, t('Totals are shown in this currency.')),
        h('label', { class: 'switch' }, rates, h('span', {}, t('Allow downloading exchange rates')), h('small', { class: 'hint' }, t('Off: you type rates in yourself.')))),
      ...formatCards,
      h('section', { class: 'card' }, h('h2', {}, t('Backup')),
        h('p', { class: 'small muted' }, lastBackup ? t('Last backup: {date}', { date: new Date(lastBackup).toLocaleDateString(locale()) }) : t('No backup saved yet.')),
        h('p', { class: 'small' }, t('Use a backup to move your data to a new phone or computer, or to keep it safe. Add a passphrase so the file is unreadable without it (if you forget the passphrase, the backup cannot be opened).')),
        h('p', { class: 'small' }, t('Using the app on more than one device? “Restore” replaces everything; to add one device’s changes to another, use Sync devices.')),
        h('div', { class: 'actions' }, h('button', { class: 'btn', onclick: () => ctx.go('sync') }, t('Open Sync devices'))),
        pass, h('div', { class: 'actions' }, exportBtn, h('button', { class: 'btn', onclick: () => fileIn.click() }, t('Restore from file')), fileIn),
        h('label', { class: 'switch' }, reminder, h('span', {}, t('Remind me to save a backup every month')), h('small', { class: 'hint' }, t('Shown on the Overview screen. The app cannot send notifications.')))),
      lockCard,
      h('section', { class: 'card' }, h('h2', {}, t('Storage')),
        h('p', { class: 'small' }, isStandalone() ? t('Installed as an app ✓') : t('Not installed. Install it to your Home Screen to keep data from being cleared.')),
        h('p', { class: 'small' }, persisted ? t('Storage is protected from automatic clean-up ✓') : t('Storage may be cleared by the browser if the device runs low on space.')),
        est?.usage !== undefined ? h('p', { class: 'small muted' }, t('Using {mb} MB', { mb: (est.usage / 1024 / 1024).toLocaleString(locale(), { minimumFractionDigits: 1, maximumFractionDigits: 1 }) })) : null,
        !persisted ? h('button', { class: 'btn', onclick: async () => { const ok = await requestPersistence(); ctx.toast(ok ? t('Storage protected') : t('The browser said no. Installing the app helps.')); ctx.go('settings'); } }, t('Protect storage')) : null),
      h('section', { class: 'card danger' }, h('h2', {}, t('Erase everything')),
        h('p', { class: 'small' }, t('Deletes all accounts, income, transactions and settings from this device.')),
        h('button', { class: 'btn danger-outline', onclick: async () => {
          if (!confirm(t('Erase ALL data from this device? This cannot be undone. Save a backup first if you might need it.'))) return;
          const word = t('ERASE');
          if (prompt(t('Type {word} to confirm', { word }))?.trim().toUpperCase() !== word) return;
          await ctx.db.eraseAll(); const keepLang = langPref(); localStorage.clear(); setLangPref(keepLang); ctx.toast(t('All data erased')); ctx.go('home');
        } }, t('Erase all data'))),
      h('p', { class: 'muted small center' }, `${APP_NAME} v${__APP_VERSION__} (${__APP_BUILD__})`),
    );
  },
};
