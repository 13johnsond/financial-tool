/**
 * One-time cleanup of data saved before the app stopped keeping personal details (Dylan,
 * 2026-12-14): only the last 4 digits of account numbers, no names, addresses or ID numbers, and
 * no original statement files.
 *
 * Imported transaction descriptions and learned category rules are scrubbed, and file names of
 * past imports are forgotten. Original files saved by older versions are NOT deleted here: the
 * Statements screen (and a notice on Overview) asks the user to delete them, so nothing disappears
 * without them seeing it.
 */
import { scrubText } from '../../lib/scrub';
import type { StatementsRepo } from './repo';

export const PRIVACY_VERSION = 1;
const OLD_KEEP_FILES_KEY = 'importBudget.keepFiles';

export async function runPrivacyCleanup(repo: StatementsRepo, now = new Date().toISOString()): Promise<{ transactions: number; rules: number; batches: number }> {
  const done = { transactions: 0, rules: 0, batches: 0 };
  if ((await repo.privacyVersion()) >= PRIVACY_VERSION) return done;

  const txs = (await repo.transactions())
    .filter((x) => x.source === 'pdf')
    .flatMap((x) => { const d = scrubText(x.description); return d === x.description ? [] : [{ ...x, description: d, updatedAt: now }]; });
  await repo.putTransactions(txs);
  done.transactions = txs.length;

  for (const r of await repo.rules()) {
    const m = scrubText(r.match);
    if (m !== r.match) { await repo.putRule({ ...r, match: m }); done.rules++; }
  }
  for (const b of await repo.batches()) {
    if (b.fileName) { await repo.putBatch({ ...b, fileName: '' }); done.batches++; }
  }
  await repo.forgetSetting(OLD_KEEP_FILES_KEY);
  await repo.setPrivacyVersion(PRIVACY_VERSION);
  return done;
}
