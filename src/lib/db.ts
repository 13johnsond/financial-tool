/**
 * On-device storage (IndexedDB). Nothing here ever leaves the device.
 * Bump DB_VERSION and add a step in upgrade() to change the schema; never delete user data in an upgrade.
 */
import { t } from './i18n';
import { APP_NAME } from './brand';
import type { Account, Category, CategoryRule, ImportBatch, IncomeSource, SettingRecord, Settings, StatementFile, Transaction } from './types';
import { setBudgetMonthStart } from './period';

export const DB_NAME = 'financial-tool';
export const DB_VERSION = 3;

export interface StoreMap {
  accounts: Account;
  incomes: IncomeSource;
  transactions: Transaction;
  categories: Category;
  categoryRules: CategoryRule;
  importBatches: ImportBatch;
  settings: SettingRecord;
  statementFiles: StatementFile;
}
export type StoreName = keyof StoreMap;
export const STORE_NAMES: StoreName[] = ['accounts', 'incomes', 'transactions', 'categories', 'categoryRules', 'importBatches', 'settings', 'statementFiles'];

/**
 * Sync bookkeeping (not app data): when each record was last changed or deleted on this device, and
 * which record here stands for a record with another id on another device. Kept so that a sync file
 * from another device can be merged (newest change wins, deletions carry over). See lib/sync.ts.
 */
export interface SyncMeta {
  /** `${store}/${id}` */
  k: string;
  store: StoreName;
  id: string;
  /** ISO time of the last change or deletion. */
  at: string;
  /** The record was deleted (a "tombstone"). */
  deleted?: true;
}
export interface SyncAlias {
  /** `${store}/${remoteId}` */
  k: string;
  store: StoreName;
  remoteId: string;
  localId: string;
}
const SYNC_STORES = ['syncMeta', 'syncAlias'] as const;
export const metaKey = (store: StoreName, id: string) => `${store}/${id}`;
/** Original statement files never leave the device, so their changes are not tracked. */
const tracked = (store: StoreName) => store !== 'statementFiles';
const recordKey = (store: StoreName, v: unknown) => (v as Record<string, string>)[store === 'settings' ? 'key' : 'id']!;

let lastStamp = 0;
/** Now, as an ISO time that never repeats or goes backwards on this device. */
export function stamp(now = Date.now()): string {
  lastStamp = Math.max(now, lastStamp + 1);
  return new Date(lastStamp).toISOString();
}

/** A merge worked out by lib/sync.ts, applied all at once. */
export interface MergeWrite {
  puts: { store: StoreName; value: unknown; at: string }[];
  deletes: { store: StoreName; id: string; at: string }[];
  /** Tombstones to remember for records that are not here. */
  tombstones: { store: StoreName; id: string; at: string }[];
  aliases: SyncAlias[];
}

export const DEFAULT_SETTINGS: Settings = { baseCurrency: 'USD', allowRateDownloads: false };

function upgrade(db: IDBDatabase, oldVersion: number) {
  if (oldVersion < 1) {
    db.createObjectStore('accounts', { keyPath: 'id' }).createIndex('type', 'type');
    db.createObjectStore('incomes', { keyPath: 'id' });
    const tx = db.createObjectStore('transactions', { keyPath: 'id' });
    tx.createIndex('accountId', 'accountId');
    tx.createIndex('date', 'date');
    tx.createIndex('categoryId', 'categoryId');
    tx.createIndex('importBatchId', 'importBatchId');
    db.createObjectStore('categories', { keyPath: 'id' });
    db.createObjectStore('categoryRules', { keyPath: 'id' });
    db.createObjectStore('importBatches', { keyPath: 'id' }).createIndex('accountId', 'accountId');
    db.createObjectStore('settings', { keyPath: 'key' });
  }
  if (oldVersion < 2) {
    db.createObjectStore('statementFiles', { keyPath: 'id' }).createIndex('accountId', 'accountId');
  }
  if (oldVersion < 3) {
    db.createObjectStore('syncMeta', { keyPath: 'k' });
    db.createObjectStore('syncAlias', { keyPath: 'k' });
  }
}

/** Backups made by older versions carried statement files as base64 text (checked, never restored). */
type BackupStatementFile = Omit<StatementFile, 'data' | 'pages'> & { data: string };

function req<T>(r: IDBRequest<T>): Promise<T> {
  return new Promise((resolve, reject) => {
    r.onsuccess = () => resolve(r.result);
    r.onerror = () => reject(r.error);
  });
}
function done(t: IDBTransaction): Promise<void> {
  return new Promise((resolve, reject) => {
    t.oncomplete = () => resolve();
    t.onerror = () => reject(t.error);
    t.onabort = () => reject(t.error ?? new Error('Transaction aborted'));
  });
}

export interface BackupFile {
  app: 'financial-tool';
  schemaVersion: number;
  exportedAt: string;
  data: { [K in StoreName]: StoreMap[K][] };
  /** Change times and deletions, so another device can merge this file instead of replacing its data. */
  sync?: { v: 1; meta: SyncMeta[] };
}

export class DB {
  private constructor(private idb: IDBDatabase) {}

  static open(factory: IDBFactory = indexedDB, name = DB_NAME): Promise<DB> {
    return new Promise((resolve, reject) => {
      const r = factory.open(name, DB_VERSION);
      r.onupgradeneeded = (e) => upgrade(r.result, e.oldVersion);
      r.onsuccess = () => {
        const db = r.result;
        // Another tab opened a newer version: close so it can upgrade.
        db.onversionchange = () => db.close();
        resolve(new DB(db));
      };
      r.onerror = () => reject(r.error);
      r.onblocked = () => reject(new Error(t('Close other tabs of this app and try again.')));
    });
  }

  close() { this.idb.close(); }

  async all<K extends StoreName>(store: K): Promise<StoreMap[K][]> {
    return req(this.idb.transaction(store).objectStore(store).getAll()) as Promise<StoreMap[K][]>;
  }

  async get<K extends StoreName>(store: K, key: string): Promise<StoreMap[K] | undefined> {
    return req(this.idb.transaction(store).objectStore(store).get(key)) as Promise<StoreMap[K] | undefined>;
  }

  async keys(store: StoreName): Promise<string[]> {
    return req(this.idb.transaction(store).objectStore(store).getAllKeys()) as Promise<string[]>;
  }

  async byIndex<K extends StoreName>(store: K, index: string, value: IDBValidKey | IDBKeyRange): Promise<StoreMap[K][]> {
    return req(this.idb.transaction(store).objectStore(store).index(index).getAll(value)) as Promise<StoreMap[K][]>;
  }

  private mark(t: IDBTransaction, store: StoreName, id: string, deleted = false, at = stamp()) {
    if (!tracked(store)) return;
    t.objectStore('syncMeta').put({ k: metaKey(store, id), store, id, at, ...(deleted ? { deleted: true } : {}) } satisfies SyncMeta);
  }

  async put<K extends StoreName>(store: K, value: StoreMap[K]): Promise<void> {
    await this.putMany(store, [value]);
  }

  /** Write many records in one atomic transaction (e.g. an imported statement). */
  async putMany<K extends StoreName>(store: K, values: StoreMap[K][]): Promise<void> {
    const t = this.idb.transaction([store, 'syncMeta'], 'readwrite');
    const s = t.objectStore(store);
    const at = stamp();
    for (const v of values) { s.put(v); this.mark(t, store, recordKey(store, v), false, at); }
    await done(t);
  }

  async delete(store: StoreName, key: string): Promise<void> {
    await this.deleteMany(store, [key]);
  }

  /** Delete many records in one atomic transaction (e.g. undoing an import): all or nothing, and quick. */
  async deleteMany(store: StoreName, keys: string[]): Promise<void> {
    if (!keys.length) return;
    const t = this.idb.transaction([store, 'syncMeta'], 'readwrite');
    const s = t.objectStore(store);
    const at = stamp();
    for (const key of keys) { s.delete(key); this.mark(t, store, key, true, at); }
    await done(t);
  }

  /** Change times and deletions recorded on this device. */
  async syncMeta(): Promise<SyncMeta[]> {
    return req(this.idb.transaction('syncMeta').objectStore('syncMeta').getAll()) as Promise<SyncMeta[]>;
  }
  async syncAliases(): Promise<SyncAlias[]> {
    return req(this.idb.transaction('syncAlias').objectStore('syncAlias').getAll()) as Promise<SyncAlias[]>;
  }

  /** Apply a merge from another device's sync file, atomically (all or nothing). */
  async applyMerge(m: MergeWrite): Promise<void> {
    const t = this.idb.transaction([...STORE_NAMES, ...SYNC_STORES], 'readwrite');
    for (const d of m.deletes) { t.objectStore(d.store).delete(d.id); this.mark(t, d.store, d.id, true, d.at); }
    for (const p of m.puts) { t.objectStore(p.store).put(p.value); this.mark(t, p.store, recordKey(p.store, p.value), false, p.at); }
    for (const x of m.tombstones) this.mark(t, x.store, x.id, true, x.at);
    for (const a of m.aliases) t.objectStore('syncAlias').put(a);
    await done(t);
  }

  /** Delete an account and everything that belongs to it, atomically. */
  async deleteAccount(id: string): Promise<void> {
    const t = this.idb.transaction(['accounts', 'transactions', 'importBatches', 'incomes', 'statementFiles', 'syncMeta'], 'readwrite');
    const at = stamp();
    t.objectStore('accounts').delete(id);
    this.mark(t, 'accounts', id, true, at);
    for (const s of ['transactions', 'importBatches', 'statementFiles'] as const) {
      const idx = t.objectStore(s).index('accountId');
      const cur = idx.openKeyCursor(IDBKeyRange.only(id));
      cur.onsuccess = () => {
        const c = cur.result;
        if (!c) return;
        t.objectStore(s).delete(c.primaryKey);
        this.mark(t, s, String(c.primaryKey), true, at);
        c.continue();
      };
    }
    const inc = t.objectStore('incomes').openCursor();
    inc.onsuccess = () => {
      const c = inc.result;
      if (!c) return;
      const v = c.value as IncomeSource;
      if (v.depositAccountId === id) { c.update({ ...v, depositAccountId: undefined }); this.mark(t, 'incomes', v.id, false, at); }
      c.continue();
    };
    await done(t);
  }

  async getSetting<T>(key: string, fallback: T): Promise<T> {
    const r = await this.get('settings', key);
    return r === undefined ? fallback : (r.value as T);
  }
  async setSetting(key: string, value: unknown): Promise<void> {
    await this.put('settings', { key, value });
  }
  async settings(): Promise<Settings> {
    const s = { ...DEFAULT_SETTINGS, ...(await this.getSetting<Settings>('app', DEFAULT_SETTINGS)) };
    setBudgetMonthStart(s.budgetMonthStartDay); // keep budget math in step after Settings, sync or restore
    return s;
  }
  async saveSettings(s: Partial<Settings>): Promise<Settings> {
    const next = { ...(await this.settings()), ...s };
    await this.setSetting('app', next);
    return next;
  }

  async exportAll(): Promise<BackupFile> {
    const t = this.idb.transaction([...STORE_NAMES, 'syncMeta']);
    // Every read is queued before the first await, so the transaction cannot close between them.
    const metaReq = req(t.objectStore('syncMeta').getAll()) as Promise<SyncMeta[]>;
    const entries = await Promise.all(STORE_NAMES.map(async (n) => {
      // Original statement files are never put in backups.
      const rows = n === 'statementFiles' ? [] : await req(t.objectStore(n).getAll());
      return [n, rows] as const;
    }));
    const meta = await metaReq;
    return { app: 'financial-tool', schemaVersion: DB_VERSION, exportedAt: new Date().toISOString(), data: Object.fromEntries(entries) as BackupFile['data'], sync: { v: 1, meta } };
  }

  /** Replace ALL data with a backup, atomically (all or nothing). */
  async importAll(b: BackupFile): Promise<void> {
    validateBackup(b);
    const t = this.idb.transaction([...STORE_NAMES, ...SYNC_STORES], 'readwrite');
    for (const n of STORE_NAMES) {
      const s = t.objectStore(n);
      s.clear();
      // Older backups can hold original statement files: they are left out.
      if (n === 'statementFiles') continue;
      for (const v of b.data[n] ?? []) s.put(v);
    }
    for (const n of SYNC_STORES) t.objectStore(n).clear();
    for (const m of b.sync?.meta ?? []) t.objectStore('syncMeta').put(m);
    await done(t);
  }

  async eraseAll(): Promise<void> {
    const t = this.idb.transaction([...STORE_NAMES, ...SYNC_STORES], 'readwrite');
    for (const n of [...STORE_NAMES, ...SYNC_STORES]) t.objectStore(n).clear();
    await done(t);
  }
}

export function validateBackup(b: unknown): asserts b is BackupFile {
  const x = b as BackupFile;
  if (!x || typeof x !== 'object' || x.app !== 'financial-tool' || typeof x.data !== 'object' || x.data === null) {
    throw new Error(t('This file is not an {app} backup.', { app: APP_NAME }));
  }
  if (typeof x.schemaVersion !== 'number' || x.schemaVersion > DB_VERSION) {
    throw new Error(t('This backup was made by a newer version of the app. Update the app first.'));
  }
  const meta = x.sync?.meta;
  if (x.sync !== undefined && (!Array.isArray(meta) || meta.some((m) => !m || typeof m.k !== 'string' || typeof m.id !== 'string' || typeof m.at !== 'string' || !STORE_NAMES.includes(m.store)))) {
    throw new Error(t('Backup is damaged ({part}).', { part: 'sync' }));
  }
  for (const n of STORE_NAMES) {
    const arr = x.data[n];
    if (arr !== undefined && !Array.isArray(arr)) throw new Error(t('Backup is damaged ({part}).', { part: n }));
    const key = n === 'settings' ? 'key' : 'id';
    for (const v of arr ?? []) {
      if (!v || typeof v !== 'object' || typeof (v as unknown as Record<string, unknown>)[key] !== 'string') throw new Error(t('Backup is damaged ({part}).', { part: n }));
      if (n === 'statementFiles' && typeof (v as unknown as BackupStatementFile).data !== 'string' && !((v as StatementFile).data instanceof ArrayBuffer)) throw new Error(t('Backup is damaged ({part}).', { part: n }));
    }
  }
}
