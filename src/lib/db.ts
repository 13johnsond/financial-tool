/**
 * On-device storage (IndexedDB). Nothing here ever leaves the device.
 * Bump DB_VERSION and add a step in upgrade() to change the schema; never delete user data in an upgrade.
 */
import { t } from './i18n';
import { b64, unb64 } from './base64';
import type { Account, Category, CategoryRule, ImportBatch, IncomeSource, SettingRecord, Settings, StatementFile, Transaction } from './types';

export const DB_NAME = 'financial-tool';
export const DB_VERSION = 2;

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
}

/** Backups are JSON, so statement files travel as base64 text. */
type BackupStatementFile = Omit<StatementFile, 'data' | 'pages'> & { data: string; pages?: { mimeType: string; data: string }[] };
const toBackup = (f: StatementFile): BackupStatementFile => ({ ...f, data: b64(f.data), pages: f.pages?.map((p) => ({ ...p, data: b64(p.data) })) });
function fromBackup(f: BackupStatementFile | StatementFile): StatementFile {
  const buf = (d: string | ArrayBuffer) => (typeof d === 'string' ? unb64(d).buffer : d);
  return { ...f, data: buf(f.data), pages: f.pages?.map((p) => ({ ...p, data: buf(p.data) })) } as StatementFile;
}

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

  async put<K extends StoreName>(store: K, value: StoreMap[K]): Promise<void> {
    const t = this.idb.transaction(store, 'readwrite');
    t.objectStore(store).put(value);
    await done(t);
  }

  /** Write many records in one atomic transaction (e.g. an imported statement). */
  async putMany<K extends StoreName>(store: K, values: StoreMap[K][]): Promise<void> {
    const t = this.idb.transaction(store, 'readwrite');
    const s = t.objectStore(store);
    for (const v of values) s.put(v);
    await done(t);
  }

  async delete(store: StoreName, key: string): Promise<void> {
    const t = this.idb.transaction(store, 'readwrite');
    t.objectStore(store).delete(key);
    await done(t);
  }

  /** Delete an account and everything that belongs to it, atomically. */
  async deleteAccount(id: string): Promise<void> {
    const t = this.idb.transaction(['accounts', 'transactions', 'importBatches', 'incomes', 'statementFiles'], 'readwrite');
    t.objectStore('accounts').delete(id);
    for (const s of ['transactions', 'importBatches', 'statementFiles'] as const) {
      const idx = t.objectStore(s).index('accountId');
      const cur = idx.openKeyCursor(IDBKeyRange.only(id));
      cur.onsuccess = () => { const c = cur.result; if (c) { t.objectStore(s).delete(c.primaryKey); c.continue(); } };
    }
    const inc = t.objectStore('incomes').openCursor();
    inc.onsuccess = () => {
      const c = inc.result;
      if (!c) return;
      const v = c.value as IncomeSource;
      if (v.depositAccountId === id) c.update({ ...v, depositAccountId: undefined });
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
    return this.getSetting<Settings>('app', DEFAULT_SETTINGS).then((s) => ({ ...DEFAULT_SETTINGS, ...s }));
  }
  async saveSettings(s: Partial<Settings>): Promise<Settings> {
    const next = { ...(await this.settings()), ...s };
    await this.setSetting('app', next);
    return next;
  }

  async exportAll(): Promise<BackupFile> {
    const t = this.idb.transaction(STORE_NAMES);
    const entries = await Promise.all(STORE_NAMES.map(async (n) => {
      const rows = await req(t.objectStore(n).getAll());
      return [n, n === 'statementFiles' ? (rows as StatementFile[]).map(toBackup) : rows] as const;
    }));
    return { app: 'financial-tool', schemaVersion: DB_VERSION, exportedAt: new Date().toISOString(), data: Object.fromEntries(entries) as BackupFile['data'] };
  }

  /** Replace ALL data with a backup, atomically (all or nothing). */
  async importAll(b: BackupFile): Promise<void> {
    validateBackup(b);
    const t = this.idb.transaction(STORE_NAMES, 'readwrite');
    for (const n of STORE_NAMES) {
      const s = t.objectStore(n);
      s.clear();
      for (const v of b.data[n] ?? []) s.put(n === 'statementFiles' ? fromBackup(v as StatementFile) : v);
    }
    await done(t);
  }

  async eraseAll(): Promise<void> {
    const t = this.idb.transaction(STORE_NAMES, 'readwrite');
    for (const n of STORE_NAMES) t.objectStore(n).clear();
    await done(t);
  }
}

export function validateBackup(b: unknown): asserts b is BackupFile {
  const x = b as BackupFile;
  if (!x || typeof x !== 'object' || x.app !== 'financial-tool' || typeof x.data !== 'object' || x.data === null) {
    throw new Error(t('This file is not a Financial Tool backup.'));
  }
  if (typeof x.schemaVersion !== 'number' || x.schemaVersion > DB_VERSION) {
    throw new Error(t('This backup was made by a newer version of the app. Update the app first.'));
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
