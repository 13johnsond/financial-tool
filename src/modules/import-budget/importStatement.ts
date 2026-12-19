/**
 * Glue: parsed statement -> categorized Transactions + ImportBatch, skipping ones already imported.
 * Pure function; the caller saves the result to IndexedDB after the user reviews it.
 */
import { scrubText } from '../../lib/scrub';
import type { AccountType, Category, CategoryRule, ID, ImportBatch, Transaction } from '../../lib/types';
import { categorize, normalizeMerchant, type CategoryGuess } from './categorize';
import { fold, type ParsedStatement, type ParsedTransaction } from './parseStatement';

export interface ImportRow {
  tx: Transaction;
  parsed: ParsedTransaction;
  guess: CategoryGuess;
  /** Already in the account's history (same date, amount and merchant). Not saved unless the user insists. */
  duplicate: boolean;
}

export interface ImportPreview {
  batch: ImportBatch;
  rows: ImportRow[];
  warnings: string[];
  reconciliation?: import('./parseStatement').Reconciliation;
  /** Currency printed on the statement, if it could be told. */
  statementCurrency?: string;
}

export function fingerprint(t: { date: string; amount: number; description: string }): string {
  return `${t.date}|${t.amount}|${normalizeMerchant(t.description)}`;
}

export function buildImport(args: {
  parsed: ParsedStatement;
  accountId: ID;
  fileName: string;
  existing: Transaction[]; // existing transactions for this account
  rules: CategoryRule[];
  categories: Category[];
  newId: () => ID;
  now?: string;
  /** Card statements never hold income: money in is a payment or a refund. */
  accountType?: AccountType;
}): ImportPreview {
  const now = args.now ?? new Date().toISOString();
  const batchId = args.newId();
  const valid = new Set(args.categories.filter((c) => !c.archived).map((c) => c.id));

  // Count existing fingerprints so two genuine identical purchases on one day are handled:
  // if history has one and the statement has two, the second one is still imported.
  const seen = new Map<string, number>();
  for (const t of args.existing) {
    if (t.accountId !== args.accountId) continue;
    const k = fingerprint(t);
    seen.set(k, (seen.get(k) ?? 0) + 1);
  }

  // A CSV file can name each row's category (a spreadsheet, or this app's own export).
  const byName = new Map<string, ID>();
  for (const c of args.categories) if (!c.archived) byName.set(fold(c.name).trim(), c.id);

  const rows: ImportRow[] = args.parsed.transactions.map((raw) => {
    // Names, ID numbers and full account numbers never get saved (only the last 4 digits).
    const p = { ...raw, description: scrubText(raw.description) };
    let guess = categorize(p.description, p.amount, args.rules, valid);
    if (args.accountType === 'credit_card' && guess.categoryId === 'cat-income' && valid.has('cat-card-payment')) {
      guess = { ...guess, categoryId: 'cat-card-payment' };
    }
    const named = raw.extra?.category ? byName.get(fold(raw.extra.category).trim()) : undefined;
    if (named) guess = { categoryId: named, basis: 'file' };
    const k = fingerprint(p);
    const left = seen.get(k) ?? 0;
    const duplicate = left > 0;
    if (duplicate) seen.set(k, left - 1);
    return {
      parsed: p,
      guess,
      duplicate,
      tx: {
        id: args.newId(),
        accountId: args.accountId,
        date: p.date,
        description: p.description,
        amount: p.amount,
        categoryId: guess.categoryId,
        source: 'pdf',
        importBatchId: batchId,
        ...(raw.extra?.notes ? { notes: raw.extra.notes } : {}),
        ...(raw.extra?.tags?.length ? { tags: raw.extra.tags } : {}),
        createdAt: now,
        updatedAt: now,
      },
    };
  });

  const warnings = [...args.parsed.warnings];
  const dupes = rows.filter((r) => r.duplicate).length;
  if (dupes) warnings.push(`${dupes} transaction(s) look already imported and will be skipped.`);

  const dates = rows.map((r) => r.tx.date).sort();
  return {
    batch: {
      id: batchId,
      accountId: args.accountId,
      fileName: args.fileName,
      importedAt: now,
      periodStart: args.parsed.periodStart ?? dates[0],
      periodEnd: args.parsed.periodEnd ?? dates[dates.length - 1],
      transactionCount: rows.length - dupes,
    },
    rows,
    warnings,
    reconciliation: args.parsed.reconciliation,
    statementCurrency: args.parsed.currency,
  };
}
