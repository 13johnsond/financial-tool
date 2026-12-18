/**
 * "Send feedback": opens the phone's mail app with a short template. The email carries only the app
 * version, device kind and language, never balances, transactions, names or anything else from the app.
 */
import { APP_NAME } from './brand';
import { t } from './i18n';

export const FEEDBACK_KEY = 'feedbackEmail';

export interface FeedbackInfo { version: string; build: string; device: string; installed: boolean; lang: string }

/** A plain email address, nothing that could add extra mailto fields. */
export function validEmail(s: string): boolean {
  return /^[^\s@?&#,;:<>"'()\[\]\\]+@[^\s@?&#,;:<>"'()\[\]\\]+\.[^\s@?&#,;:<>"'()\[\]\\]+$/.test(s.trim());
}

export function feedbackMailto(address: string, info: FeedbackInfo): string {
  const subject = t('{app} feedback', { app: APP_NAME });
  const body = [
    t('What happened, or what would you like the app to do?'),
    '', '', '',
    '---',
    `${APP_NAME} v${info.version} (${info.build})`,
    `${t('Device')}: ${info.device}${info.installed ? ` · ${t('installed')}` : ''}`,
    `${t('Language')}: ${info.lang}`,
    t('No financial data is included in this email.'),
  ].join('\n');
  return `mailto:${encodeURIComponent(address.trim()).replace(/%40/g, '@')}?subject=${encodeURIComponent(subject)}&body=${encodeURIComponent(body)}`;
}

