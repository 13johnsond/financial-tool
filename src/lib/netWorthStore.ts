/** Saving and loading the monthly net worth snapshots (see netWorth.ts for the rules). */
import type { DB } from './db';
import type { Account } from './types';
import { netWorthHistory, nwKey, NW_PREFIX, sameSnapshot, takeSnapshot, type NetWorthHistory, type NetWorthSnapshot } from './netWorth';
import { RATES_CACHE_KEY, type RateTable } from '../modules/calculators/engine/currency';

const isSnapshot = (v: unknown): v is NetWorthSnapshot =>
  !!v && typeof v === 'object' && typeof (v as NetWorthSnapshot).month === 'string' && typeof (v as NetWorthSnapshot).balances === 'object';

export async function loadSnapshots(db: DB): Promise<NetWorthSnapshot[]> {
  const all = await db.all('settings');
  return all.filter((r) => r.key.startsWith(NW_PREFIX)).map((r) => r.value).filter(isSnapshot);
}

/** Saves this month's balances when they changed since the last save. */
export async function recordNetWorth(db: DB, accounts: Account[], today: string): Promise<void> {
  if (!accounts.length) return;
  const snap = takeSnapshot(accounts, today);
  const prev = await db.getSetting<NetWorthSnapshot | null>(nwKey(snap.month), null);
  if (!sameSnapshot(prev, snap)) await db.setSetting(nwKey(snap.month), snap);
}

/** Records this month, then works out every month's net worth in `base`. */
export async function loadNetWorth(db: DB, accounts: Account[], base: string, today: string, from?: string): Promise<NetWorthHistory> {
  await recordNetWorth(db, accounts, today);
  const [transactions, snapshots, batches, rates] = await Promise.all([
    db.all('transactions'), loadSnapshots(db), db.all('importBatches'), db.getSetting<RateTable | null>(RATES_CACHE_KEY, null)]);
  return netWorthHistory({ accounts, transactions, snapshots, batches, base, rates, today, from });
}
