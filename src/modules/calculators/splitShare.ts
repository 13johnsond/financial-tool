import type { AppContext } from '../../lib/module';
import { t } from '../../lib/i18n';

/** Hand a summary to the share sheet (Messages, WhatsApp...) or copy it. Only runs when the person taps Share. */
export async function shareText(ctx: AppContext, text: string): Promise<void> {
  try {
    if (navigator.share) { await navigator.share({ text }); return; }
  } catch (e) {
    if ((e as Error).name === 'AbortError') return;
  }
  try {
    await navigator.clipboard.writeText(text);
    ctx.toast(t('Copied. Paste it into a message.'));
  } catch {
    ctx.toast(t('Could not share or copy on this device.'));
  }
}
