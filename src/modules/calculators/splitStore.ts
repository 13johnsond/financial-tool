/** Groups and trips for the expense splitter. Kept in the settings store, so they are in backups and sync. */
import type { DB } from '../../lib/db';
import type { Cents } from './engine';
import { balances, type LedgerExpense } from './engine';

export const SPLIT_GROUPS_KEY = 'split.groups';

export interface SplitMember { id: string; name: string }

export type ExpenseHow = 'even' | 'shares' | 'amounts' | 'bill';

export interface SplitExpense extends LedgerExpense {
  id: string;
  /** 'YYYY-MM-DD'. */
  date: string;
  description: string;
  how: ExpenseHow;
  /** Shares per member when how = 'shares', so the form can be opened again. */
  weights?: Record<string, number>;
}

export interface SplitPayment { id: string; date: string; from: string; to: string; amount: Cents }

export interface SplitGroup {
  id: string;
  name: string;
  currency: string;
  members: SplitMember[];
  expenses: SplitExpense[];
  payments: SplitPayment[];
  createdAt: string;
}

export async function loadGroups(db: DB): Promise<SplitGroup[]> {
  const list = await db.getSetting<SplitGroup[]>(SPLIT_GROUPS_KEY, []);
  return Array.isArray(list) ? list : [];
}

export async function saveGroup(db: DB, group: SplitGroup): Promise<void> {
  const list = await loadGroups(db);
  const i = list.findIndex((g) => g.id === group.id);
  if (i >= 0) list[i] = group; else list.unshift(group);
  await db.setSetting(SPLIT_GROUPS_KEY, list);
}

export async function deleteGroup(db: DB, id: string): Promise<void> {
  await db.setSetting(SPLIT_GROUPS_KEY, (await loadGroups(db)).filter((g) => g.id !== id));
}

export function groupBalances(g: SplitGroup): Record<string, Cents> {
  return balances(g.members.map((m) => m.id), g.expenses, g.payments);
}

/** A member can only be removed while no expense or payment mentions them. */
export function memberInUse(g: SplitGroup, memberId: string): boolean {
  return g.expenses.some((e) => e.paidBy === memberId || memberId in e.shares) || g.payments.some((p) => p.from === memberId || p.to === memberId);
}

export function memberName(g: SplitGroup, id: string): string {
  return g.members.find((m) => m.id === id)?.name ?? '?';
}
