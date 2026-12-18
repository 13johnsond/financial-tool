/**
 * App lock: a passcode (and optionally Face ID / Touch ID / fingerprint via WebAuthn) that must be
 * entered before any financial data is shown.
 *
 * What this protects against: someone picking up an unlocked phone or computer and opening the app.
 * What it does NOT do: encrypt the stored data. The data stays in the browser's storage as before.
 *
 * The lock settings live in localStorage, not IndexedDB, so they belong to this device only:
 * backups do not carry the passcode to another phone, and restoring a backup does not change it.
 */
import { t } from './i18n';

export interface LockConfig {
  v: 1;
  /** PBKDF2-SHA256 hash of the passcode, base64. */
  hash: string;
  salt: string;
  iterations: number;
  digits: number;
  /** WebAuthn credential id (base64url) when Face ID / fingerprint unlock is turned on. */
  credId?: string;
  /** Lock again after the app has been in the background this many minutes. 0 = immediately. */
  autoLockMinutes: number;
}

export const LOCK_KEY = 'lock.v1';
const FAIL_KEY = 'lock.failures';
const ITERATIONS = 200_000;
export const AUTO_LOCK_CHOICES = [0, 1, 5, 15];

const enc = new TextEncoder();
function b64(bytes: Uint8Array): string { let s = ''; for (const b of bytes) s += String.fromCharCode(b); return btoa(s); }
function unb64(s: string): Uint8Array<ArrayBuffer> { const bin = atob(s); const o = new Uint8Array(bin.length); for (let i = 0; i < bin.length; i++) o[i] = bin.charCodeAt(i); return o; }
function b64url(bytes: Uint8Array): string { return b64(bytes).replace(/\+/g, '-').replace(/\//g, '_').replace(/=+$/, ''); }
function unb64url(s: string): Uint8Array<ArrayBuffer> { return unb64(s.replace(/-/g, '+').replace(/_/g, '/') + '==='.slice((s.length + 3) % 4)); }

export function isValidPin(pin: string): boolean { return /^\d{4,8}$/.test(pin); }

async function pbkdf2(pin: string, salt: Uint8Array<ArrayBuffer>, iterations: number): Promise<Uint8Array> {
  const key = await crypto.subtle.importKey('raw', enc.encode(pin), 'PBKDF2', false, ['deriveBits']);
  return new Uint8Array(await crypto.subtle.deriveBits({ name: 'PBKDF2', hash: 'SHA-256', salt, iterations }, key, 256));
}

export async function makeLockConfig(pin: string, prev?: LockConfig): Promise<LockConfig> {
  if (!isValidPin(pin)) throw new Error('invalid pin');
  const salt = crypto.getRandomValues(new Uint8Array(16));
  return { v: 1, hash: b64(await pbkdf2(pin, salt, ITERATIONS)), salt: b64(salt), iterations: ITERATIONS, digits: pin.length,
    credId: prev?.credId, autoLockMinutes: prev?.autoLockMinutes ?? 1 };
}

export async function checkPin(cfg: LockConfig, pin: string): Promise<boolean> {
  const got = await pbkdf2(pin, unb64(cfg.salt), cfg.iterations);
  const want = unb64(cfg.hash);
  if (got.length !== want.length) return false;
  let diff = 0;
  for (let i = 0; i < got.length; i++) diff |= got[i] ^ want[i];
  return diff === 0;
}

export function loadLock(store: Pick<Storage, 'getItem'> = localStorage): LockConfig | null {
  try {
    const raw = store.getItem(LOCK_KEY);
    if (!raw) return null;
    const c = JSON.parse(raw) as LockConfig;
    return c && c.v === 1 && typeof c.hash === 'string' ? c : null;
  } catch { return null; }
}
export function saveLock(c: LockConfig | null, store: Pick<Storage, 'setItem' | 'removeItem'> = localStorage): void {
  if (c) store.setItem(LOCK_KEY, JSON.stringify(c)); else { store.removeItem(LOCK_KEY); store.removeItem(FAIL_KEY); }
}

/** Wrong-passcode slowdown: after 5 misses, wait 30 s, doubling each further miss (max 15 min). */
export function lockoutMs(failures: number): number {
  if (failures < 5) return 0;
  return Math.min(30_000 * 2 ** (failures - 5), 15 * 60_000);
}
export interface Failures { count: number; last: number }
export function loadFailures(): Failures {
  try { return JSON.parse(localStorage.getItem(FAIL_KEY) ?? '') as Failures; } catch { return { count: 0, last: 0 }; }
}
export function saveFailures(f: Failures | null): void {
  if (f) localStorage.setItem(FAIL_KEY, JSON.stringify(f)); else localStorage.removeItem(FAIL_KEY);
}

/** Should the app lock again after being hidden since `hiddenAt`? */
export function shouldRelock(cfg: LockConfig | null, hiddenAt: number | null, now: number): boolean {
  if (!cfg || hiddenAt === null) return false;
  return now - hiddenAt >= cfg.autoLockMinutes * 60_000;
}

// ---------- Face ID / Touch ID / fingerprint (WebAuthn platform authenticator) ----------
// The phone checks the face or finger itself; the app only learns "yes, the owner is here".
// No biometric data ever reaches the app.

/** What the phone calls it: Face ID on iPhone/iPad, Touch ID on Mac, generic elsewhere. */
export function biometricName(): string {
  const ua = typeof navigator !== 'undefined' ? navigator.userAgent : '';
  if (/iPhone|iPad|iPod/.test(ua) || (/Macintosh/.test(ua) && navigator.maxTouchPoints > 1)) return 'Face ID';
  if (/Macintosh/.test(ua)) return 'Touch ID';
  return t('fingerprint or face');
}

export async function biometricsAvailable(): Promise<boolean> {
  try {
    return typeof PublicKeyCredential !== 'undefined' && !!navigator.credentials &&
      await PublicKeyCredential.isUserVerifyingPlatformAuthenticatorAvailable();
  } catch { return false; }
}

export async function registerBiometrics(appName: string): Promise<string> {
  const cred = await navigator.credentials.create({
    publicKey: {
      challenge: crypto.getRandomValues(new Uint8Array(32)),
      rp: { name: appName },
      user: { id: crypto.getRandomValues(new Uint8Array(16)), name: appName, displayName: appName },
      pubKeyCredParams: [{ type: 'public-key', alg: -7 }, { type: 'public-key', alg: -257 }],
      authenticatorSelection: { authenticatorAttachment: 'platform', userVerification: 'required', residentKey: 'discouraged' },
      timeout: 60_000,
      attestation: 'none',
    },
  }) as PublicKeyCredential | null;
  if (!cred) throw new Error('cancelled');
  return b64url(new Uint8Array(cred.rawId));
}

export async function verifyBiometrics(credId: string): Promise<boolean> {
  try {
    const r = await navigator.credentials.get({
      publicKey: {
        challenge: crypto.getRandomValues(new Uint8Array(32)),
        allowCredentials: [{ type: 'public-key', id: unb64url(credId) }],
        userVerification: 'required',
        timeout: 60_000,
      },
    });
    return !!r;
  } catch { return false; }
}

// ---------- Backup reminder ----------
export const REMINDER_DAYS = 30;
/** How often to remind, in days. 0 = never. */
export const REMINDER_CHOICES = [0, 7, 14, 30, 90];
export const FIRST_REMINDER_DAYS = 7;
const DAY = 86_400_000;

/**
 * The chosen reminder interval. Stored as 'backupReminderDays'; before that setting existed there
 * was only an on/off switch ('backupReminder'), which meant monthly.
 */
export async function reminderDays(db: { getSetting<T>(key: string, fallback: T): Promise<T> }): Promise<number> {
  const days = await db.getSetting<number | null>('backupReminderDays', null);
  if (typeof days === 'number' && days >= 0) return days;
  return (await db.getSetting<boolean>('backupReminder', true)) ? REMINDER_DAYS : 0;
}

/**
 * Due when there is data worth saving and: no backup ever and the app has been used 7+ days
 * (sooner if the interval is shorter), or the last backup is older than the interval.
 * "Remind me later" snoozes for 7 days. intervalDays 0 = reminders off.
 */
export function backupReminderDue(o: { now: number; hasData: boolean; intervalDays: number; firstUseAt: number | null; lastBackupAt: number | null; snoozedUntil: number | null }): boolean {
  if (o.intervalDays <= 0 || !o.hasData) return false;
  if (o.snoozedUntil && o.now < o.snoozedUntil) return false;
  if (o.lastBackupAt) return o.now - o.lastBackupAt >= o.intervalDays * DAY;
  return o.firstUseAt !== null && o.now - o.firstUseAt >= Math.min(FIRST_REMINDER_DAYS, o.intervalDays) * DAY;
}
export const SNOOZE_MS = 7 * DAY;
