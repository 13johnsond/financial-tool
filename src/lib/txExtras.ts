/**
 * Splits, tags and notes on transactions. Pure functions, no storage.
 *
 * Splits: one transaction shared across categories. The parts always add up to the transaction's
 * amount exactly and carry its sign, so a $100 purchase split $60 + $40 is stored as -6000 and -4000.
 * Anything that adds up money by category (budgets, charts, Home) should go through expandSplits()
 * first, so each part lands in its own category. Lists that show transactions keep the original.
 */
import type { Cents, ID, Transaction, TxSplit } from './types';

/** A transaction as budgets see it: a whole one, or one part of a split one. */
export type SpendingTx = Transaction & {
  /** Set on parts of a split transaction: which part, of how many, and the whole amount. */
  part?: { index: number; count: number; total: Cents };
};

/** True when the transaction has a usable split (2+ parts, same sign, adding up to the amount). */
export function isSplit(t: Pick<Transaction, 'amount' | 'splits'>): t is Pick<Transaction, 'amount'> & { splits: TxSplit[] } {
  return checkSplits(t.amount, t.splits ?? []).ok && (t.splits?.length ?? 0) >= 2;
}

/** One entry per part for split transactions, the transaction itself otherwise. */
export function expandSplits<T extends Transaction>(txs: T[]): (T & SpendingTx)[] {
  const out: (T & SpendingTx)[] = [];
  for (const t of txs) {
    if (!isSplit(t)) { out.push(t); continue; }
    const count = t.splits.length;
    t.splits.forEach((s, index) => {
      out.push({ ...t, categoryId: s.categoryId, amount: s.amount, notes: s.note || t.notes, splits: undefined, part: { index, count, total: t.amount } });
    });
  }
  return out;
}

/** The money a transaction puts in one category: the matching parts of a split, or all of it. */
export function amountInCategory(t: Transaction, categoryId: ID): Cents {
  if (!isSplit(t)) return t.categoryId === categoryId ? t.amount : 0;
  return t.splits.filter((s) => s.categoryId === categoryId).reduce((a, s) => a + s.amount, 0);
}

/** Every category the transaction touches. */
export function categoriesOf(t: Transaction): ID[] {
  return isSplit(t) ? [...new Set(t.splits.map((s) => s.categoryId))] : t.categoryId ? [t.categoryId] : [];
}

export interface SplitCheck {
  ok: boolean;
  /** total - sum of parts (what is still to be shared out). 0 when ok. */
  remaining: Cents;
  problem?: 'empty-part' | 'wrong-sign' | 'no-category' | 'does-not-add-up';
}

/** Do these parts make a valid split of `total`? (Every part non-zero, same sign, with a category, adding up exactly.) */
export function checkSplits(total: Cents, parts: Pick<TxSplit, 'amount' | 'categoryId'>[]): SplitCheck {
  const sum = parts.reduce((a, p) => a + p.amount, 0);
  const remaining = total - sum;
  if (parts.some((p) => !p.categoryId)) return { ok: false, remaining, problem: 'no-category' };
  if (parts.some((p) => p.amount === 0)) return { ok: false, remaining, problem: 'empty-part' };
  if (parts.some((p) => Math.sign(p.amount) !== Math.sign(total))) return { ok: false, remaining, problem: 'wrong-sign' };
  if (remaining !== 0) return { ok: false, remaining, problem: 'does-not-add-up' };
  return { ok: true, remaining: 0 };
}

/**
 * Apply a split to a transaction (or remove it with an empty list or a single part).
 * The transaction's own category becomes the biggest part's, so screens that ignore splits still
 * show something sensible. Throws if the parts are not a valid split.
 */
export function withSplits(t: Transaction, parts: TxSplit[], now: string): Transaction {
  if (parts.length < 2) {
    const { splits: _drop, ...rest } = t;
    return { ...rest, categoryId: parts[0]?.categoryId ?? t.categoryId, updatedAt: now };
  }
  const check = checkSplits(t.amount, parts);
  if (!check.ok) throw new Error(`Invalid split: ${check.problem}`);
  const clean = parts.map((p) => (p.note?.trim() ? { categoryId: p.categoryId, amount: p.amount, note: p.note.trim() } : { categoryId: p.categoryId, amount: p.amount }));
  const biggest = clean.reduce((a, b) => (Math.abs(b.amount) > Math.abs(a.amount) ? b : a));
  return { ...t, splits: clean, categoryId: biggest.categoryId, updatedAt: now };
}

/** Share `total` evenly across `n` parts, to the cent (the first parts get the odd cents). */
export function evenParts(total: Cents, n: number): Cents[] {
  if (n <= 0) return [];
  const sign = total < 0 ? -1 : 1;
  const abs = Math.abs(total);
  const base = Math.floor(abs / n);
  const extra = abs - base * n;
  return Array.from({ length: n }, (_, i) => sign * (base + (i < extra ? 1 : 0)));
}

// ---------------------------------------------------------------- tags

/** "#Costco Trip " -> "costco trip". Empty string when nothing is left. */
export function normalizeTag(s: string): string {
  return s.replace(/^[\s#]+/, '').replace(/\s+/g, ' ').trim().toLowerCase().slice(0, 30);
}

/** Tags typed in one box: separated by commas or '#'. Duplicates dropped, order kept. */
export function parseTags(input: string): string[] {
  return [...new Set(input.split(/[,#\n]/).map(normalizeTag).filter(Boolean))];
}

/** Every tag in use, most used first, then A-Z. */
export function allTags(txs: Pick<Transaction, 'tags'>[]): { tag: string; count: number }[] {
  const n = new Map<string, number>();
  for (const t of txs) for (const tag of t.tags ?? []) n.set(tag, (n.get(tag) ?? 0) + 1);
  return [...n].map(([tag, count]) => ({ tag, count })).sort((a, b) => b.count - a.count || a.tag.localeCompare(b.tag));
}

/** Save notes and tags on a transaction. Blank notes and no tags remove the fields. */
export function withNotesAndTags(t: Transaction, notes: string, tags: string[], now: string): Transaction {
  const { notes: _n, tags: _t, ...rest } = t;
  const out: Transaction = { ...rest, updatedAt: now };
  const note = notes.trim();
  if (note) out.notes = note.slice(0, 1000);
  if (tags.length) out.tags = tags;
  return out;
}
