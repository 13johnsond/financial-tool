import { h } from './dom';
import { t } from './i18n';

export function isStandalone(): boolean {
  return matchMedia('(display-mode: standalone)').matches || (navigator as Navigator & { standalone?: boolean }).standalone === true;
}
export function isIOS(): boolean {
  return /iPad|iPhone|iPod/.test(navigator.userAgent) || (navigator.platform === 'MacIntel' && navigator.maxTouchPoints > 1);
}

let deferredPrompt: (Event & { prompt(): Promise<void> }) | null = null;
window.addEventListener('beforeinstallprompt', (e) => { e.preventDefault(); deferredPrompt = e as typeof deferredPrompt; });

/** A card explaining how to install, or null when already installed / dismissed. */
export function installHint(): HTMLElement | null {
  if (isStandalone() || localStorage.getItem('installHintDismissed')) return null;
  const card = h('section', { class: 'card tip install' });
  const dismiss = h('button', { class: 'icon-btn', 'aria-label': t('Dismiss'), onclick: () => { localStorage.setItem('installHintDismissed', '1'); card.remove(); } }, '✕');
  if (isIOS()) {
    card.append(dismiss, h('strong', {}, t('Install on your iPhone')),
      h('ol', {}, h('li', {}, t('Open this page in Safari.')), h('li', {}, t('Tap the Share button (square with an arrow).')), h('li', {}, t('Choose “Add to Home Screen”, then Add.'))),
      h('p', { class: 'muted small' }, t('Installing keeps your data safer: iPhone can clear data for websites you have not opened in a while, but not for apps on your Home Screen.')));
  } else if (deferredPrompt) {
    card.append(dismiss, h('strong', {}, t('Install this app')), h('p', {}, t('Get an app icon and use it offline.')),
      h('button', { class: 'btn primary', onclick: async () => { await deferredPrompt?.prompt(); deferredPrompt = null; card.remove(); } }, t('Install')));
  } else {
    card.append(dismiss, h('strong', {}, t('Install this app')),
      h('p', { class: 'small' }, t('In Chrome or Edge, use the install icon in the address bar. On Android, open the browser menu and choose “Install app” or “Add to Home screen”.')));
  }
  return card;
}

/** Ask the browser not to clear our storage under pressure. */
export async function requestPersistence(): Promise<boolean | null> {
  if (!navigator.storage?.persist) return null;
  if (await navigator.storage.persisted()) return true;
  return navigator.storage.persist();
}
