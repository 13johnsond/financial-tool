import { test } from 'node:test';
import assert from 'node:assert/strict';
import { backupReminderDue, reminderDays, checkPin, isValidPin, lockoutMs, loadLock, makeLockConfig, saveLock, shouldRelock, LOCK_KEY } from '../src/lib/lock.ts';

const DAY = 86_400_000;

test('passcode hashing', async () => {
  assert.ok(isValidPin('1234') && isValidPin('12345678'));
  assert.ok(!isValidPin('123') && !isValidPin('123456789') && !isValidPin('12a4'));
  const c = await makeLockConfig('482913');
  assert.equal(c.digits, 6);
  assert.ok(!JSON.stringify(c).includes('482913'));
  assert.equal(await checkPin(c, '482913'), true);
  assert.equal(await checkPin(c, '482914'), false);
  const c2 = await makeLockConfig('482913');
  assert.notEqual(c.hash, c2.hash, 'salted');
  // changing the passcode keeps Face ID and auto-lock choices
  const kept = await makeLockConfig('1111', { ...c, credId: 'abc', autoLockMinutes: 5 });
  assert.equal(kept.credId, 'abc');
  assert.equal(kept.autoLockMinutes, 5);
  await assert.rejects(makeLockConfig('12'));
});

test('lock config storage', async () => {
  const m = new Map<string, string>();
  const store = { getItem: (k: string) => m.get(k) ?? null, setItem: (k: string, v: string) => void m.set(k, v), removeItem: (k: string) => void m.delete(k) };
  assert.equal(loadLock(store), null);
  const c = await makeLockConfig('1234');
  saveLock(c, store);
  assert.deepEqual(loadLock(store), JSON.parse(JSON.stringify(c)));
  m.set(LOCK_KEY, '{broken');
  assert.equal(loadLock(store), null);
  saveLock(null, store);
  assert.equal(m.size, 0);
});

test('lockout grows after 5 misses and is capped', () => {
  assert.equal(lockoutMs(4), 0);
  assert.equal(lockoutMs(5), 30_000);
  assert.equal(lockoutMs(6), 60_000);
  assert.equal(lockoutMs(50), 15 * 60_000);
});

test('auto-lock timing', async () => {
  const c = { ...(await makeLockConfig('1234')), autoLockMinutes: 1 };
  assert.equal(shouldRelock(null, 0, 10 * 60_000), false);
  assert.equal(shouldRelock(c, null, 10), false);
  assert.equal(shouldRelock(c, 0, 59_000), false);
  assert.equal(shouldRelock(c, 0, 60_000), true);
  assert.equal(shouldRelock({ ...c, autoLockMinutes: 0 }, 0, 1), true);
});

test('backup reminder', () => {
  const now = 100 * DAY;
  const base = { now, hasData: true, intervalDays: 30, firstUseAt: now - 8 * DAY, lastBackupAt: null, snoozedUntil: null };
  assert.equal(backupReminderDue(base), true, 'never backed up, used 8 days');
  assert.equal(backupReminderDue({ ...base, firstUseAt: now - 6 * DAY }), false, 'too new');
  assert.equal(backupReminderDue({ ...base, hasData: false }), false);
  assert.equal(backupReminderDue({ ...base, intervalDays: 0 }), false, 'reminders off');
  assert.equal(backupReminderDue({ ...base, lastBackupAt: now - 29 * DAY }), false);
  assert.equal(backupReminderDue({ ...base, lastBackupAt: now - 30 * DAY }), true);
  assert.equal(backupReminderDue({ ...base, snoozedUntil: now + 1 }), false);
  assert.equal(backupReminderDue({ ...base, snoozedUntil: now - 1 }), true);
});

test('backup reminder frequency', async () => {
  const now = 100 * DAY;
  const base = { now, hasData: true, intervalDays: 7, firstUseAt: now - 50 * DAY, lastBackupAt: now - 6 * DAY, snoozedUntil: null };
  assert.equal(backupReminderDue(base), false, 'weekly, 6 days ago');
  assert.equal(backupReminderDue({ ...base, lastBackupAt: now - 7 * DAY }), true, 'weekly, 7 days ago');
  assert.equal(backupReminderDue({ ...base, intervalDays: 90, lastBackupAt: now - 60 * DAY }), false, 'every 3 months, 60 days ago');
  assert.equal(backupReminderDue({ ...base, intervalDays: 90, lastBackupAt: now - 90 * DAY }), true);
  // Never backed up: first nudge after 7 days of use, whatever the interval.
  assert.equal(backupReminderDue({ ...base, intervalDays: 90, lastBackupAt: null, firstUseAt: now - 7 * DAY }), true);

  const db = (vals: Record<string, unknown>) => ({ getSetting: async <T,>(k: string, f: T) => (k in vals ? vals[k] as T : f) });
  assert.equal(await reminderDays(db({})), 30, 'default monthly');
  assert.equal(await reminderDays(db({ backupReminder: false })), 0, 'old switch off = never');
  assert.equal(await reminderDays(db({ backupReminder: false, backupReminderDays: 14 })), 14, 'new setting wins');
  assert.equal(await reminderDays(db({ backupReminderDays: 0 })), 0);
});
