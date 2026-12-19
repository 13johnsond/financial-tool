/**
 * "Hide balances": amounts on the Overview and Accounts screens show as •••• until tapped,
 * for checking the app in public. Stored in localStorage so it belongs to this device only
 * (like the theme and the app lock) and applies before the first screen draws.
 */
import { h } from './dom';
import { t } from './i18n';

export const HIDE_KEY = 'hideBalances';
export const MASK = '••••';

export function hideBalances(store: Pick<Storage, 'getItem'> | undefined = globalThis.localStorage): boolean {
  try { return store?.getItem(HIDE_KEY) === '1'; } catch { return false; }
}

export function setHideBalances(on: boolean, store: Pick<Storage, 'setItem' | 'removeItem'> | undefined = globalThis.localStorage): void {
  try { if (on) store?.setItem(HIDE_KEY, '1'); else store?.removeItem(HIDE_KEY); } catch { /* storage blocked: stays visible */ }
}

/**
 * An amount that is masked while "Hide balances" is on. The first tap reveals it (and does not
 * also open whatever row it sits in); a second tap hides it again.
 */
export function secret(text: string, cls = ''): HTMLElement {
  if (!hideBalances()) return h('span', { class: cls }, text);
  const el = h('span', { class: `${cls} masked`, role: 'button', tabindex: '0', 'aria-label': t('Hidden amount. Tap to show.') }, MASK);
  let shown = false;
  const toggle = (e: Event) => {
    e.stopPropagation();
    e.preventDefault();
    shown = !shown;
    el.textContent = shown ? text : MASK;
    el.classList.toggle('revealed', shown);
    el.setAttribute('aria-label', shown ? t('Tap to hide.') : t('Hidden amount. Tap to show.'));
  };
  el.addEventListener('click', toggle);
  el.addEventListener('keydown', (e) => { if (e.key === 'Enter' || e.key === ' ') toggle(e); });
  return el;
}

/**
 * A chart or block that shows amounts: while "Hide balances" is on it is replaced by a button that
 * says the amounts are hidden, and the block is only built when that button is tapped.
 */
export function secretBlock(build: () => HTMLElement | null, what = t('Chart hidden')): HTMLElement | null {
  if (!hideBalances()) return build();
  const btn = h('button', { type: 'button', class: 'masked-block' }, h('span', { class: 'masked-dots', 'aria-hidden': 'true' }, MASK), h('span', {}, what), h('small', {}, t('Tap to show.')));
  const wrap = h('div', {}, btn);
  btn.addEventListener('click', () => { const el = build(); wrap.replaceChildren(...(el ? [el] : [])); });
  return wrap;
}
