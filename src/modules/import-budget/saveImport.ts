/**
 * Save a reviewed statement: create or update its account, save the transactions, keep the
 * original file, and remember what "Undo" needs. Also the matching undo. On the device only.
 */
import type { Account, ImportBatch, StatementFile, Transaction } from '../../lib/types';
import { undoBalance, type BalanceDecision } from './accountBalance';
import { fillBlanks, type DetectedAccount } from './detectAccount';
import type { StatementsRepo } from './repo';
import { undoPayslip } from './saveIncome';

/** The original file. Photos of a paper statement: the first photo, plus the other pages in order. */
export interface StoredFileInput { name: string; type: string; data: ArrayBuffer; pages?: { mimeType: string; data: ArrayBuffer }[] }

export interface SaveImportArgs {
  batch: ImportBatch;
  transactions: Transaction[];
  /** The account to save into. When isNew, it is created (with the balance below if applyBalance). */
  account: Account;
  isNew: boolean;
  detected?: DetectedAccount;
  /** More details to save on the account (an investment statement's holdings). */
  accountPatch?: Partial<Account>;
  decision: BalanceDecision;
  applyBalance: boolean;
  /** Original file to keep on the device, if the user wants copies kept. */
  file?: StoredFileInput;
  today: string;
  now: string;
}

export async function saveImport(repo: StatementsRepo, a: SaveImportArgs): Promise<{ account: Account }> {
  const canApply = a.applyBalance && (a.decision.kind === 'update' || a.decision.kind === 'check-first');
  const batch: ImportBatch = { ...a.batch, accountId: a.account.id, transactionCount: a.transactions.length };
  let account: Account;

  if (a.isNew) {
    account = {
      ...a.account,
      ...a.accountPatch,
      balance: canApply ? (a.decision as { balance: number }).balance : 0,
      balanceAsOf: canApply ? (a.decision as { asOf: string }).asOf : a.today,
      createdAt: a.now,
      updatedAt: a.now,
    };
    batch.createdAccount = true;
    await repo.putAccount(account);
  } else {
    // Re-read the account so nothing edited meanwhile is lost.
    account = (await repo.accounts()).find((x) => x.id === a.account.id) ?? a.account;
    const filled = a.detected ? fillBlanks(account, a.detected) : null;
    const patch = filled || a.accountPatch ? { ...filled, ...a.accountPatch } : null;
    if (canApply) {
      const d = a.decision as { balance: number; asOf: string };
      await repo.setBalanceUndo(batch.id, { accountId: account.id, previousBalance: account.balance, previousAsOf: account.balanceAsOf, appliedBalance: d.balance, appliedAsOf: d.asOf });
      account = { ...account, ...patch, balance: d.balance, balanceAsOf: d.asOf, updatedAt: a.now };
      await repo.putAccount(account);
    } else if (patch) {
      account = { ...account, ...patch, updatedAt: a.now };
      await repo.putAccount(account);
    }
  }

  await repo.putBatch(batch);
  await repo.putTransactions(a.transactions.map((t) => ({ ...t, accountId: account.id })));
  if (a.file) {
    const f: StatementFile = {
      id: batch.id, accountId: account.id, fileName: a.file.name, mimeType: a.file.type || 'application/pdf',
      size: a.file.data.byteLength + (a.file.pages ?? []).reduce((n, p) => n + p.data.byteLength, 0),
      data: a.file.data, pages: a.file.pages?.length ? a.file.pages : undefined, periodStart: batch.periodStart, periodEnd: batch.periodEnd, addedAt: a.now,
    };
    await repo.putStatementFile(f);
  }
  return { account };
}

/** Will undoing this import also remove the account it created? (Only if nothing else uses the account.) */
export async function undoRemovesAccount(repo: StatementsRepo, batch: ImportBatch): Promise<boolean> {
  if (!batch.createdAccount) return false;
  const others = (await repo.batches()).some((b) => b.accountId === batch.accountId && b.id !== batch.id);
  if (others) return false;
  const manual = (await repo.transactions()).some((t) => t.accountId === batch.accountId && t.importBatchId !== batch.id);
  return !manual;
}

/** Remove an import's transactions and stored file, put the old balance back, and remove an account it created if now unused. */
export async function undoImport(repo: StatementsRepo, batch: ImportBatch, now: string): Promise<{ removed: number; accountRemoved: boolean; incomeRemoved?: boolean }> {
  if (batch.docType === 'income') return { removed: 0, accountRemoved: false, ...(await undoPayslip(repo, batch)) };
  const removeAccount = await undoRemovesAccount(repo, batch);
  const ids = (await repo.transactions()).filter((t) => t.importBatchId === batch.id).map((t) => t.id);
  await repo.deleteTransactions(ids);
  await repo.deleteBatch(batch.id);
  await repo.deleteStatementFile(batch.id);
  const u = await repo.balanceUndo(batch.id);
  if (u) {
    if (!removeAccount) {
      const acct = (await repo.accounts()).find((x) => x.id === u.accountId);
      const back = acct ? undoBalance(acct, u) : null;
      if (acct && back) await repo.putAccount({ ...acct, ...back, updatedAt: now });
    }
    await repo.setBalanceUndo(batch.id, null);
  }
  if (removeAccount) await repo.deleteAccount(batch.accountId);
  return { removed: ids.length, accountRemoved: removeAccount };
}
