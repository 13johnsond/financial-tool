/**
 * Sync files: an encrypted copy of this device's data plus change times and deletions, which another
 * device MERGES (lib/sync.ts) instead of replacing its data. Everything happens on the devices; the
 * file travels however the user likes (AirDrop, iCloud Drive, Files, a USB stick...).
 */
import type { BackupFile, DB } from './db';
import { validateBackup } from './db';
import { decryptBackup, encryptBackup, isEncrypted, type EncryptedBackup } from './backup';
import { planMerge, snapshotOf, type MergePlan } from './sync';
import { t } from './i18n';

/** Remembered passphrase: localStorage, so it stays on this device (never in backups or sync files). */
const PASS_KEY = 'sync.passphrase';
export const MIN_PASSPHRASE = 6;

export function rememberedPassphrase(): string {
  try { return localStorage.getItem(PASS_KEY) ?? ''; } catch { return ''; }
}
export function rememberPassphrase(p: string | null): void {
  try { if (p) localStorage.setItem(PASS_KEY, p); else localStorage.removeItem(PASS_KEY); } catch { /* storage blocked */ }
}

export async function makeSyncFile(db: DB, pass: string): Promise<EncryptedBackup> {
  if (pass.length < MIN_PASSPHRASE) throw new Error(t('Use a passphrase of at least {n} characters.', { n: MIN_PASSPHRASE }));
  return encryptBackup(await db.exportAll(), pass);
}

/** Parse a sync or backup file. `askPass` is called when the file is encrypted (try the remembered one first). */
export async function readSyncFile(text: string, askPass: (wrong: boolean) => string | null): Promise<BackupFile | null> {
  let parsed: unknown;
  try { parsed = JSON.parse(text); } catch { throw new Error(t('That file is not a sync file from this app.')); }
  if (isEncrypted(parsed)) {
    let wrong = false;
    let pass = rememberedPassphrase() || askPass(false);
    for (;;) {
      if (!pass) return null;
      try { parsed = await decryptBackup(parsed as EncryptedBackup, pass); break; } catch { wrong = true; }
      pass = askPass(wrong);
    }
  }
  validateBackup(parsed);
  return parsed;
}

/** Work out the merge against what is on this device now. */
export async function planFromFile(db: DB, file: BackupFile): Promise<MergePlan> {
  const [mine, meta, aliases] = await Promise.all([db.exportAll(), db.syncMeta(), db.syncAliases()]);
  return planMerge({ ...snapshotOf(mine), meta, aliases }, snapshotOf(file));
}
