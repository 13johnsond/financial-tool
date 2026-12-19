/** The "Send feedback" button: opens the mail app using the address saved in Settings. */
import type { DB } from './db';
import type { AppContext } from './module';
import { DEFAULT_FEEDBACK_EMAIL } from './brand';
import { h } from './dom';
import { lang, t } from './i18n';
import { isIOS, isStandalone } from './install';
import { FEEDBACK_KEY, feedbackMailto, validEmail } from './feedback';

function deviceKind(): string {
  if (isIOS()) return /iPad/.test(navigator.userAgent) || navigator.maxTouchPoints > 1 && !/iPhone/.test(navigator.userAgent) ? 'iPad' : 'iPhone';
  if (/Android/i.test(navigator.userAgent)) return 'Android';
  return t('Computer');
}

export async function feedbackAddress(db: DB): Promise<string> {
  const saved = (await db.getSetting<string>(FEEDBACK_KEY, '')).trim();
  return saved || DEFAULT_FEEDBACK_EMAIL;
}

/** Opens the mail app, or sends the person to Settings when no address is set. */
export async function sendFeedback(ctx: AppContext): Promise<void> {
  const to = await feedbackAddress(ctx.db);
  if (!validEmail(to)) { ctx.toast(t('Add the feedback email address in Settings first.')); ctx.go('settings'); return; }
  const url = feedbackMailto(to, { version: __APP_VERSION__, build: __APP_BUILD__, device: deviceKind(), installed: isStandalone(), lang: lang() });
  // A real link click is the most reliable way to open Mail from a Home Screen app on iPhone.
  const a = h('a', { href: url, hidden: true });
  document.body.append(a);
  a.click();
  a.remove();
}

/** The "Send feedback" button used on More, Help and Settings. */
export function feedbackButton(ctx: AppContext, cls = 'btn'): HTMLButtonElement {
  return h('button', { type: 'button', class: cls, onclick: () => void sendFeedback(ctx) }, `✉️ ${t('Send feedback')}`);
}
