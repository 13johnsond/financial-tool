import type { FeatureModule } from '../lib/module';
import { fill, h, field, select } from '../lib/dom';
import { CURRENCIES } from '../lib/currencies';
import { decryptBackup, encryptBackup, isEncrypted, saveFile } from '../lib/backup';
import { validateBackup } from '../lib/db';
import { todayLocal } from '../lib/id';
import { isStandalone, requestPersistence } from '../lib/install';

export const settingsView: FeatureModule = {
  id: 'settings',
  title: 'Settings & backup',
  icon: '⚙️',
  placement: 'more',
  async render(root, ctx) {
    const s = await ctx.db.settings();
    const cur = select('currency', CURRENCIES.map((c) => [c, c]), s.baseCurrency);
    cur.addEventListener('change', async () => { await ctx.db.saveSettings({ baseCurrency: cur.value }); ctx.toast('Main currency saved'); });
    const rates = h('input', { type: 'checkbox', checked: s.allowRateDownloads });
    rates.addEventListener('change', async () => { await ctx.db.saveSettings({ allowRateDownloads: rates.checked }); ctx.toast(rates.checked ? 'Exchange rate downloads on' : 'Exchange rate downloads off'); });

    // Backup
    const pass = h('input', { type: 'password', placeholder: 'Passphrase (recommended)', autocomplete: 'new-password' });
    const exportBtn = h('button', { class: 'btn primary', onclick: async () => {
      exportBtn.disabled = true;
      try {
        const data = await ctx.db.exportAll();
        const p = pass.value;
        const body = p ? await encryptBackup(data, p) : data;
        const r = await saveFile(`finances-backup-${todayLocal()}${p ? '-encrypted' : ''}.json`, JSON.stringify(body));
        if (r !== 'cancelled') { await ctx.db.setSetting('lastBackupAt', new Date().toISOString()); ctx.toast('Backup saved'); }
        pass.value = '';
      } catch (e) { ctx.toast(`Backup failed: ${(e as Error).message}`); }
      finally { exportBtn.disabled = false; }
    } }, 'Save backup file');

    const fileIn = h('input', { type: 'file', accept: '.json,application/json', hidden: true });
    fileIn.addEventListener('change', async () => {
      const f = fileIn.files?.[0];
      fileIn.value = '';
      if (!f) return;
      try {
        let parsed: unknown = JSON.parse(await f.text());
        if (isEncrypted(parsed)) {
          const p = prompt('This backup is encrypted. Enter its passphrase:');
          if (!p) return;
          parsed = await decryptBackup(parsed, p);
        }
        validateBackup(parsed);
        const n = parsed.data.accounts?.length ?? 0, tx = parsed.data.transactions?.length ?? 0;
        if (!confirm(`Restore this backup from ${new Date(parsed.exportedAt).toLocaleString()}?\n\n${n} accounts, ${tx} transactions.\n\nThis REPLACES everything currently in the app.`)) return;
        await ctx.db.importAll(parsed);
        ctx.toast('Backup restored');
        ctx.go('home');
      } catch (e) {
        ctx.toast(e instanceof SyntaxError ? 'That file is not a valid backup.' : (e as Error).message);
      }
    });

    const lastBackup = await ctx.db.getSetting<string | null>('lastBackupAt', null);
    const persisted = navigator.storage?.persisted ? await navigator.storage.persisted() : null;
    const est = navigator.storage?.estimate ? await navigator.storage.estimate() : null;

    fill(root, 
      h('header', { class: 'page-head' }, h('button', { class: 'icon-btn', 'aria-label': 'Back', onclick: () => ctx.go('more') }, '‹'), h('h1', {}, 'Settings')),
      h('section', { class: 'card' }, h('h2', {}, 'Your privacy'),
        h('ul', { class: 'bullets' },
          h('li', {}, 'All your data is stored only in this app on this device.'),
          h('li', {}, 'There is no account, no server, no ads and no analytics. The app is blocked from sending data anywhere.'),
          h('li', {}, 'PDF statements are read on this device and never uploaded.'),
          h('li', {}, 'The only thing the app can download is public currency exchange rates, and only if you turn that on below. Those requests contain no personal information.'),
          h('li', {}, 'Because nothing is stored online, backups are your job. Save one now and then.'))),
      h('section', { class: 'card' }, h('h2', {}, 'General'),
        field('Main currency', cur, 'Totals are shown in this currency.'),
        h('label', { class: 'switch' }, rates, h('span', {}, 'Allow downloading exchange rates'), h('small', { class: 'hint' }, 'Off: you type rates in yourself.'))),
      h('section', { class: 'card' }, h('h2', {}, 'Backup'),
        h('p', { class: 'small muted' }, lastBackup ? `Last backup: ${new Date(lastBackup).toLocaleDateString()}` : 'No backup saved yet.'),
        h('p', { class: 'small' }, 'Use a backup to move your data to a new phone or computer, or to keep it safe. Add a passphrase so the file is unreadable without it (if you forget the passphrase, the backup cannot be opened).'),
        pass, h('div', { class: 'actions' }, exportBtn, h('button', { class: 'btn', onclick: () => fileIn.click() }, 'Restore from file'), fileIn)),
      h('section', { class: 'card' }, h('h2', {}, 'Storage'),
        h('p', { class: 'small' }, isStandalone() ? 'Installed as an app ✓' : 'Not installed. Install it to your Home Screen to keep data from being cleared.'),
        h('p', { class: 'small' }, persisted ? 'Storage is protected from automatic clean-up ✓' : 'Storage may be cleared by the browser if the device runs low on space.'),
        est?.usage !== undefined ? h('p', { class: 'small muted' }, `Using ${(est.usage / 1024 / 1024).toFixed(1)} MB`) : null,
        !persisted ? h('button', { class: 'btn', onclick: async () => { const ok = await requestPersistence(); ctx.toast(ok ? 'Storage protected' : 'The browser said no. Installing the app helps.'); ctx.go('settings'); } }, 'Protect storage') : null),
      h('section', { class: 'card danger' }, h('h2', {}, 'Erase everything'),
        h('p', { class: 'small' }, 'Deletes all accounts, income, transactions and settings from this device.'),
        h('button', { class: 'btn danger-outline', onclick: async () => {
          if (!confirm('Erase ALL data from this device? This cannot be undone. Save a backup first if you might need it.')) return;
          if (prompt('Type ERASE to confirm') !== 'ERASE') return;
          await ctx.db.eraseAll(); localStorage.clear(); ctx.toast('All data erased'); ctx.go('home');
        } }, 'Erase all data')),
      h('p', { class: 'muted small center' }, `Financial Tool v${__APP_VERSION__}`),
    );
  },
};
