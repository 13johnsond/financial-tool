/**
 * Sync between devices without a server: one device saves an encrypted sync file (the same format
 * as a backup, plus change times and deletions), the other opens it and MERGES it into its own data.
 *
 * Rules:
 *  - The newest change to a record wins (change times come from SyncMeta, else the record's updatedAt).
 *  - Deletions carry over (tombstones), unless the record was changed here after it was deleted there.
 *  - The same account, transaction, category, income, import or rule saved separately on both devices
 *    (so with different ids) is matched by what it is, not duplicated. The match is remembered (SyncAlias)
 *    so later edits and deletions find it.
 *  - Settings that belong to one device (backup reminder, privacy cleanup state...) are not synced.
 *  - Original statement files are never synced.
 *
 * This file is pure (no IndexedDB) so it can be tested; DB.applyMerge() writes the result.
 */
import type { BackupFile, MergeWrite, StoreName, SyncAlias, SyncMeta } from './db';
import { metaKey } from './db';
import type { Account, CategoryRule, ImportBatch, IncomeSource, SettingRecord, Transaction } from './types';
import { scrubText } from './scrub';

export type SyncStore = Exclude<StoreName, 'statementFiles'>;
/** Parents before children, so references can be matched. */
export const SYNC_ORDER: SyncStore[] = ['categories', 'accounts', 'incomes', 'importBatches', 'transactions', 'categoryRules', 'settings'];

/** Settings that describe this device, not the user's finances. */
const DEVICE_SETTINGS = new Set(['lastBackupAt', 'backupReminder', 'backupReminderDays', 'backupReminderSnoozedUntil', 'firstUseAt', 'homeLayout',
  'importBudget.privacyVersion', 'importBudget.categoriesVersion']);
const MANUAL_KEY = 'importBudget.manualCategoryIds';
export const isDeviceSetting = (key: string) => DEVICE_SETTINGS.has(key) || key.startsWith('sync.');

export interface Snapshot {
  data: Partial<{ [K in SyncStore]: unknown[] }>;
  meta: SyncMeta[];
  aliases?: SyncAlias[];
}

export type Counts = Record<SyncStore, { added: number; updated: number; removed: number }>;
export interface MergePlan extends MergeWrite { counts: Counts }

type Rec = Record<string, unknown>;
const idOf = (store: SyncStore, r: Rec) => String(store === 'settings' ? r.key : r.id);
const low = (s: unknown) => String(s ?? '').trim().toLowerCase();

/** What a record IS, to recognise the same thing saved on two devices with different ids. */
function naturalKey(store: SyncStore, r: Rec): string | undefined {
  switch (store) {
    case 'categories': return `${r.kind}|${low(r.name)}`;
    case 'accounts': {
      const a = r as unknown as Account;
      return a.last4 ? `${a.type}|${a.last4}|${low(a.institution)}` : `${a.type}|${low(a.name)}|${a.currency}`;
    }
    case 'incomes': { const i = r as unknown as IncomeSource; return `${low(i.name)}|${i.currency}`; }
    case 'importBatches': {
      const b = r as unknown as ImportBatch;
      if (!b.periodEnd && !b.periodStart) return undefined;
      return `${b.accountId}|${b.docType ?? 'bank'}|${b.periodStart ?? ''}|${b.periodEnd ?? ''}|${b.incomeId ?? ''}`;
    }
    case 'transactions': { const x = r as unknown as Transaction; return `${x.accountId}|${x.date}|${x.amount}|${low(x.description)}`; }
    case 'categoryRules': return low((r as unknown as CategoryRule).match);
    case 'settings': return undefined; // the key itself is the id
  }
}

/** Fields that point at another record, and which store that record is in. */
const REFS: Partial<Record<SyncStore, [string, SyncStore][]>> = {
  incomes: [['depositAccountId', 'accounts']],
  importBatches: [['accountId', 'accounts'], ['incomeId', 'incomes']],
  transactions: [['accountId', 'accounts'], ['categoryId', 'categories'], ['importBatchId', 'importBatches']],
  categoryRules: [['categoryId', 'categories']],
};

/** Keep only what the app is allowed to keep, even if the other device runs an older version. */
function clean(store: SyncStore, r: Rec): Rec {
  if (store === 'accounts' && typeof r.last4 === 'string') {
    const d = r.last4.replace(/\D/g, '').slice(-4);
    return { ...r, last4: d || undefined };
  }
  if (store === 'transactions' && r.source === 'pdf' && typeof r.description === 'string') return { ...r, description: scrubText(r.description) };
  if (store === 'categoryRules' && typeof r.match === 'string') return { ...r, match: scrubText(r.match) };
  if (store === 'importBatches' && r.fileName) return { ...r, fileName: '' };
  return r;
}

/** JSON with object keys sorted, so two copies of a record compare equal. */
function stable(v: unknown): string {
  if (Array.isArray(v)) return `[${v.map(stable).join(',')}]`;
  if (v && typeof v === 'object') {
    return `{${Object.keys(v).sort().filter((k) => (v as Rec)[k] !== undefined).map((k) => `${JSON.stringify(k)}:${stable((v as Rec)[k])}`).join(',')}}`;
  }
  return JSON.stringify(v) ?? 'null';
}
const same = (a: Rec, b: Rec) => stable(a) === stable(b);

/**
 * Work out how to merge `remote` (another device's sync file) into `local` (this device).
 */
export function planMerge(local: Snapshot, remote: Snapshot): MergePlan {
  const plan: MergePlan = { puts: [], deletes: [], tombstones: [], aliases: [], counts: {} as Counts };
  const lMeta = new Map(local.meta.map((m) => [m.k, m]));
  const rMeta = new Map(remote.meta.map((m) => [m.k, m]));
  const alias = new Map((local.aliases ?? []).map((a) => [a.k, a.localId]));
  /** remote id -> id here, per store. */
  const idMap = new Map<SyncStore, Map<string, string>>(SYNC_ORDER.map((s) => [s, new Map()]));
  /** Ids that exist here once the merge is done, per store. */
  const live = new Map<SyncStore, Map<string, Rec>>();
  /** Accounts this merge deletes here, with the time they were deleted. */
  const goneAccounts = new Map<string, string>();

  const mapRef = (store: SyncStore, id: unknown) => (typeof id === 'string' ? idMap.get(store)!.get(id) ?? id : id);

  for (const store of SYNC_ORDER) {
    const counts = { added: 0, updated: 0, removed: 0 };
    plan.counts[store] = counts;
    const localRecs = new Map(((local.data[store] ?? []) as Rec[]).map((r) => [idOf(store, r), r]));
    live.set(store, localRecs);
    const lTime = (id: string) => lMeta.get(metaKey(store, id))?.at ?? String(localRecs.get(id)?.updatedAt ?? '');
    const rTime = (id: string, r?: Rec) => rMeta.get(metaKey(store, id))?.at ?? String(r?.updatedAt ?? '');
    const ids = idMap.get(store)!;
    const removeHere = (id: string, at: string) => {
      localRecs.delete(id);
      if (store === 'accounts') goneAccounts.set(id, at);
      plan.deletes.push({ store, id, at });
      counts.removed++;
    };

    // Records here that no remote record has claimed yet, by what they are.
    const byNature = new Map<string, string[]>();
    for (const [id, r] of localRecs) {
      const k = naturalKey(store, r);
      if (k !== undefined) byNature.set(k, [...(byNature.get(k) ?? []), id]);
    }
    const remoteRecs = ((remote.data[store] ?? []) as Rec[]).filter((r) => !(store === 'settings' && isDeviceSetting(String(r.key))));
    const remoteIds = new Set(remoteRecs.map((r) => idOf(store, r)));
    const claimed = new Set<string>();
    // Same id on both devices is the same record: claim those first.
    for (const id of remoteIds) if (localRecs.has(id)) claimed.add(id);

    for (const raw of remoteRecs) {
      const rid = idOf(store, raw);
      const at = rTime(rid, raw);
      let r = clean(store, raw);
      for (const [field, parent] of REFS[store] ?? []) if (r[field] !== undefined) r = { ...r, [field]: mapRef(parent, r[field]) };
      // Split parts point at categories too.
      if (store === 'transactions' && Array.isArray(r.splits)) r = { ...r, splits: (r.splits as Rec[]).map((s) => ({ ...s, categoryId: mapRef('categories', s.categoryId) })) };

      // A child whose parent is gone here (deleted, or never arrived) is not added.
      if ((store === 'transactions' || (store === 'importBatches' && r.accountId)) && !live.get('accounts')!.has(String(r.accountId))) continue;
      if (store === 'categoryRules' && !live.get('categories')!.has(String(r.categoryId))) continue;

      let key = rid;
      if (store === 'settings') {
        r = remapSetting(r as unknown as SettingRecord, idMap) as unknown as Rec;
        key = String(r.key);
      }

      // Which record here is this one?
      let localId: string | undefined;
      if (localRecs.has(key) || lMeta.has(metaKey(store, key))) localId = key;
      else if (alias.has(metaKey(store, rid))) localId = alias.get(metaKey(store, rid));
      else {
        const nk = naturalKey(store, r);
        const cand = nk === undefined ? undefined : byNature.get(nk)?.find((id) => !claimed.has(id) && !remoteIds.has(id));
        if (cand) {
          localId = cand;
          plan.aliases.push({ k: metaKey(store, rid), store, remoteId: rid, localId: cand });
        }
      }
      if (localId) claimed.add(localId);
      const target = localId ?? key;
      ids.set(rid, target);
      const value = store === 'settings' ? { ...r, key: target } : { ...r, id: target };
      const here = localRecs.get(target);

      if (store === 'settings' && target === MANUAL_KEY) {
        // Hand-categorized transactions: keep both lists.
        const merged = [...new Set([...((here?.value as string[]) ?? []), ...((r.value as string[]) ?? []).map((id) => mapRef('transactions', id) as string)])];
        // Transactions are merged before settings, so ids are already mapped.
        const v = { key: MANUAL_KEY, value: merged };
        if (!here || !same(here, v)) { plan.puts.push({ store, value: v, at: [at, lTime(target)].sort().at(-1)! }); localRecs.set(target, v); counts.updated++; }
        continue;
      }

      if (!here) {
        const tomb = lMeta.get(metaKey(store, target));
        if (tomb?.deleted && tomb.at >= at) continue; // deleted here after the other device last changed it
        plan.puts.push({ store, value, at });
        localRecs.set(target, value);
        counts.added++;
      } else if ((at > lTime(target) || (at === '' && lTime(target) === '')) && !same(here, value)) {
        // Neither side knows when it changed (saved before sync existed): the file being opened wins.
        plan.puts.push({ store, value, at });
        localRecs.set(target, value);
        counts.updated++;
      }
    }

    // Deletions made on the other device.
    for (const m of remote.meta) {
      if (m.store !== store || !m.deleted) continue;
      if (store === 'settings' && isDeviceSetting(m.id)) continue;
      const localId = localRecs.has(m.id) ? m.id : alias.get(metaKey(store, m.id)) ?? ids.get(m.id);
      if (localId && localRecs.has(localId)) {
        if (lTime(localId) < m.at) removeHere(localId, m.at);
      } else if (!lMeta.has(metaKey(store, m.id))) {
        // Remember it, so a third device's copy does not bring it back.
        plan.tombstones.push({ store, id: m.id, at: m.at });
      }
    }

    // An account deleted there takes what belongs to it here too (as deleting it here would).
    if (goneAccounts.size && (store === 'transactions' || store === 'importBatches')) {
      for (const [id, r] of [...localRecs]) { const at = goneAccounts.get(String(r.accountId)); if (at !== undefined) removeHere(id, at); }
    }
    if (goneAccounts.size && store === 'incomes') {
      for (const [id, r] of localRecs) {
        const at = r.depositAccountId ? goneAccounts.get(String(r.depositAccountId)) : undefined;
        if (at !== undefined) {
          const value = { ...r, depositAccountId: undefined };
          plan.puts = plan.puts.filter((p) => !(p.store === store && idOf(store, p.value as Rec) === id));
          plan.puts.push({ store, value, at });
          localRecs.set(id, value);
        }
      }
    }
  }
  return plan;
}

/**
 * Settings can hold ids (saved goals and payoff plans name accounts; undo data is saved under the
 * import's id). Point them at the matching records here.
 */
function remapSetting(r: SettingRecord, idMap: Map<SyncStore, Map<string, string>>): SettingRecord {
  const all = new Map<string, string>();
  for (const m of idMap.values()) for (const [a, b] of m) if (a !== b) all.set(a, b);
  if (!all.size) return r;
  const walk = (v: unknown): unknown => {
    if (typeof v === 'string') return all.get(v) ?? v;
    if (Array.isArray(v)) return v.map(walk);
    if (v && typeof v === 'object') return Object.fromEntries(Object.entries(v).map(([k, x]) => [all.get(k) ?? k, walk(x)]));
    return v;
  };
  const dot = r.key.lastIndexOf('.');
  const suffix = r.key.slice(dot + 1);
  const key = dot > 0 && all.has(suffix) ? `${r.key.slice(0, dot + 1)}${all.get(suffix)}` : r.key;
  return { key, value: walk(r.value) };
}

/** Is there anything to do? */
export function planIsEmpty(p: MergePlan): boolean {
  return Object.values(p.counts).every((c) => !c.added && !c.updated && !c.removed);
}

/** A sync file's data as a Snapshot. Plain backups (no change times) merge too: their records count as old. */
export function snapshotOf(b: BackupFile): Snapshot {
  const data: Snapshot['data'] = {};
  for (const s of SYNC_ORDER) data[s] = b.data[s] ?? [];
  return { data, meta: b.sync?.meta ?? [] };
}
