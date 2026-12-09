import { h, sheet } from '../lib/dom';
import { t } from '../lib/i18n';
import { biometricName, checkPin, isValidPin, loadFailures, lockoutMs, saveFailures, verifyBiometrics, type LockConfig } from '../lib/lock';

/**
 * Full-screen lock. Resolves once the right passcode (or Face ID) is given.
 * onForgot is called if the person chooses to erase everything instead.
 */
export function showLockScreen(cfg: LockConfig, onForgot: () => Promise<void>): Promise<void> {
  return new Promise((resolve) => {
    let pin = '';
    let busy = false;
    const dots = h('div', { class: 'lock-dots', 'aria-hidden': 'true' });
    const status = h('p', { class: 'lock-status', role: 'alert' });
    const drawDots = () => dots.replaceChildren(...Array.from({ length: cfg.digits }, (_, i) => h('span', { class: i < pin.length ? 'on' : '' })));
    drawDots();

    const done = () => {
      saveFailures(null);
      document.removeEventListener('keydown', onKey);
      wrap.classList.add('leaving');
      setTimeout(() => wrap.remove(), 180);
      resolve();
    };

    const waitLeft = () => {
      const f = loadFailures();
      return Math.max(0, f.last + lockoutMs(f.count) - Date.now());
    };

    const submit = async () => {
      if (busy) return;
      const wait = waitLeft();
      if (wait > 0) { status.textContent = t('Too many tries. Wait {s} seconds.', { s: Math.ceil(wait / 1000) }); pin = ''; drawDots(); return; }
      busy = true;
      const ok = await checkPin(cfg, pin);
      busy = false;
      if (ok) return done();
      const f = loadFailures();
      saveFailures({ count: f.count + 1, last: Date.now() });
      pin = '';
      drawDots();
      dots.classList.remove('shake'); void dots.offsetWidth; dots.classList.add('shake');
      const w = waitLeft();
      status.textContent = w > 0 ? t('Too many tries. Wait {s} seconds.', { s: Math.ceil(w / 1000) }) : t('Wrong passcode. Try again.');
    };

    const press = (d: string) => {
      if (busy) return;
      if (d === 'del') { pin = pin.slice(0, -1); drawDots(); return; }
      if (pin.length >= cfg.digits) return;
      pin += d;
      status.textContent = '';
      drawDots();
      if (pin.length === cfg.digits) void submit();
    };
    const onKey = (e: KeyboardEvent) => {
      if (/^\d$/.test(e.key)) press(e.key);
      else if (e.key === 'Backspace') press('del');
    };
    document.addEventListener('keydown', onKey);

    const key = (d: string, label?: string) => h('button', { class: 'lock-key', type: 'button', 'aria-label': label ?? d, onclick: () => press(d) }, label ? '⌫' : d);
    const bio = cfg.credId
      ? h('button', { class: 'btn primary lock-bio', type: 'button', onclick: async () => {
          if (await verifyBiometrics(cfg.credId!)) done(); else status.textContent = t('{method} did not work. Enter your passcode.', { method: biometricName() });
        } }, t('Unlock with {method}', { method: biometricName() }))
      : null;

    const wrap = h('div', { class: 'lock-screen', role: 'dialog', 'aria-modal': 'true', 'aria-label': t('Locked') },
      h('div', { class: 'lock-inner' },
        h('div', { class: 'lock-icon', 'aria-hidden': 'true' }, '🔒'),
        h('h1', {}, t('Enter passcode')),
        dots, status,
        h('div', { class: 'lock-pad' }, ...'123456789'.split('').map((d) => key(d)), h('span'), key('0'), key('del', t('Delete'))),
        bio,
        h('button', { class: 'link-btn', type: 'button', onclick: async () => {
          if (!confirm(t('There is no way to recover a forgotten passcode, because nothing is stored online.\n\nYou can erase all data on this device and start again, then restore a backup file if you have one.\n\nErase all data now?'))) return;
          const word = t('ERASE');
          if (prompt(t('Type {word} to confirm', { word }))?.trim().toUpperCase() !== word) return;
          await onForgot();
          done();
        } }, t('Forgot passcode?'))));
    document.body.append(wrap);
    // Offer Face ID straight away where the browser allows it without a tap (Android, desktop). iPhone needs the tap.
    if (cfg.credId && !/iPhone|iPad|iPod/.test(navigator.userAgent)) void verifyBiometrics(cfg.credId).then((ok) => { if (ok && wrap.isConnected) done(); });
  });
}

/** Sheet with one passcode field. Resolves with the digits, or null if closed. */
export function askPin(title: string, hint: string): Promise<string | null> {
  return new Promise((resolve) => {
    let settled = false;
    const input = h('input', { type: 'password', inputmode: 'numeric', pattern: '[0-9]*', autocomplete: 'off', maxlength: 8, 'aria-label': title, class: 'pin-input' });
    const err = h('p', { class: 'error', role: 'alert' });
    const form = h('form', { class: 'form', novalidate: true },
      h('p', { class: 'small' }, hint), input, err,
      h('div', { class: 'actions' }, h('button', { type: 'submit', class: 'btn primary' }, t('Continue'))));
    const s = sheet(title, form);
    // Resolve null when the sheet is closed some other way.
    const obs = new MutationObserver(() => { if (!s.el.isConnected && !settled) { settled = true; obs.disconnect(); resolve(null); } });
    obs.observe(document.body, { childList: true });
    form.addEventListener('submit', (e) => {
      e.preventDefault();
      if (!isValidPin(input.value)) { err.textContent = t('Use 4 to 8 numbers.'); return; }
      settled = true; obs.disconnect();
      const v = input.value;
      s.close();
      resolve(v);
    });
    setTimeout(() => input.focus(), 250);
  });
}
