import type { AppContext } from '../lib/module';
import { field, h } from '../lib/dom';
import { t } from '../lib/i18n';
import { DEFAULT_FEEDBACK_EMAIL } from '../lib/brand';
import { FEEDBACK_KEY, validEmail } from '../lib/feedback';
import { feedbackButton } from '../lib/feedbackButton';

/** Settings card: where "Send feedback" emails go, and the button itself. */
export async function feedbackCard(ctx: AppContext): Promise<HTMLElement> {
  const email = h('input', { type: 'email', name: 'feedbackEmail', inputmode: 'email', autocomplete: 'off', autocapitalize: 'off', spellcheck: 'false',
    value: await ctx.db.getSetting<string>(FEEDBACK_KEY, ''), placeholder: DEFAULT_FEEDBACK_EMAIL || t('name@example.com') });
  const save = async () => {
    const v = email.value.trim();
    if (v && !validEmail(v)) { ctx.toast(t('That doesn’t look like an email address.')); return; }
    await ctx.db.setSetting(FEEDBACK_KEY, v);
    ctx.toast(t('Saved'));
  };
  email.addEventListener('change', save);
  return h('section', { class: 'card' }, h('h2', {}, t('Feedback & support')),
    field(t('Send feedback to'), email, t('The email address of whoever shared the app with you. Your email app opens with a short message that includes only the app version, device type and language.')),
    h('div', { class: 'actions' }, feedbackButton(ctx)));
}
