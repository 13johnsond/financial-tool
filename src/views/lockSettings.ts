import type { AppContext } from '../lib/module';
import { h, field, select } from '../lib/dom';
import { t } from '../lib/i18n';
import { APP_NAME } from '../lib/brand';
import { AUTO_LOCK_CHOICES, biometricName, biometricsAvailable, checkPin, loadLock, makeLockConfig, registerBiometrics, saveLock } from '../lib/lock';
import { askPin } from './lock';

/** Ask for a new passcode twice. */
async function newPin(): Promise<string | null> {
  const a = await askPin(t('Choose a passcode'), t('4 to 8 numbers. If you forget it, the only way back in is to erase the app and restore a backup.'));
  if (!a) return null;
  const b = await askPin(t('Enter it again'), t('Type the same passcode to confirm.'));
  if (b === null) return null;
  if (a !== b) { alert(t('The passcodes did not match. Nothing was changed.')); return null; }
  return a;
}

async function confirmCurrent(): Promise<boolean> {
  const cfg = loadLock();
  if (!cfg) return true;
  const p = await askPin(t('Enter current passcode'), t('To change the lock, enter your current passcode.'));
  if (!p) return false;
  if (await checkPin(cfg, p)) return true;
  alert(t('Wrong passcode.'));
  return false;
}

/** The "App lock" card in Settings. */
export async function lockSettingsCard(ctx: AppContext, redraw: () => void): Promise<HTMLElement> {
  const cfg = loadLock();
  const bioOk = await biometricsAvailable();
  const method = biometricName();
  const card = h('section', { class: 'card' }, h('h2', {}, t('App lock')));

  if (!cfg) {
    card.append(
      h('p', { class: 'small' }, t('Ask for a passcode (or {method}) every time the app opens, so someone holding your unlocked phone cannot see your finances.', { method })),
      h('button', { class: 'btn primary', onclick: async () => {
        const pin = await newPin();
        if (!pin) return;
        saveLock(await makeLockConfig(pin));
        ctx.toast(t('Passcode lock on'));
        redraw();
      } }, t('Turn on passcode lock')));
    return card;
  }

  const bio = h('input', { type: 'checkbox', checked: !!cfg.credId, disabled: !bioOk });
  bio.addEventListener('change', async () => {
    const cur = loadLock();
    if (!cur) return;
    if (bio.checked) {
      try {
        const credId = await registerBiometrics(APP_NAME);
        saveLock({ ...cur, credId });
        ctx.toast(t('{method} unlock on', { method }));
      } catch {
        bio.checked = false;
        ctx.toast(t('{method} was not set up.', { method }));
      }
    } else {
      saveLock({ ...cur, credId: undefined });
      ctx.toast(t('{method} unlock off', { method }));
    }
  });

  const auto = select('autoLock', AUTO_LOCK_CHOICES.map((m) => [String(m), m === 0 ? t('Immediately') : t('After {n} min in the background', { n: m })]), String(cfg.autoLockMinutes));
  auto.addEventListener('change', () => { const cur = loadLock(); if (cur) { saveLock({ ...cur, autoLockMinutes: Number(auto.value) }); ctx.toast(t('Saved')); } });

  card.append(
    h('p', { class: 'small' }, t('Passcode lock is on ✓')),
    h('label', { class: 'switch' }, bio, h('span', {}, t('Unlock with {method}', { method })),
      h('small', { class: 'hint' }, bioOk ? t('Your phone checks your face or finger. The app never sees it.') : t('Not available on this device or browser.'))),
    field(t('Lock again'), auto),
    h('p', { class: 'small muted' }, t('The lock stops other people opening the app. Your data is still stored on this device as before, so keep your phone itself protected with a passcode too.')),
    h('div', { class: 'actions' },
      h('button', { class: 'btn', onclick: async () => {
        if (!(await confirmCurrent())) return;
        const pin = await newPin();
        if (!pin) return;
        saveLock(await makeLockConfig(pin, loadLock() ?? undefined));
        ctx.toast(t('Passcode changed'));
      } }, t('Change passcode')),
      h('button', { class: 'btn danger-outline', onclick: async () => {
        if (!(await confirmCurrent())) return;
        saveLock(null);
        ctx.toast(t('Passcode lock off'));
        redraw();
      } }, t('Turn off lock'))));
  return card;
}
