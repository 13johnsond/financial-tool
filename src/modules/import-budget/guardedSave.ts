import type { AppContext } from '../../lib/module';
import { t } from '../../lib/i18n';

/**
 * A Save button's click handler that cannot fail silently: if saving throws (storage full, the
 * browser closed the database...), the button works again and the person is told, instead of the
 * screen sitting there with a greyed-out button.
 */
export function guardedSave(ctx: AppContext, btn: HTMLButtonElement, fn: () => Promise<void>): () => Promise<void> {
  return async () => {
    try { await fn(); } catch (e) {
      console.error(e);
      btn.disabled = false;
      ctx.toast(t('Could not save: {error}', { error: (e as Error)?.message ?? String(e) }));
    }
  };
}
