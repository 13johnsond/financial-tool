/**
 * Decide whether an imported statement should update its account's balance.
 * Pure function. Rules (agreed with Dylan):
 *  - Use the statement's printed closing balance, dated the statement's closing day.
 *  - Only a statement that ends on or after the account's current balance date replaces it,
 *    so importing older or overlapping statements never overwrites a newer balance.
 *  - Nothing changes automatically when the closing balance or date is missing, when the
 *    transactions do not add up to the printed balances, or when the currencies differ.
 * Balances use the Account convention: amount held for bank accounts, amount OWED for credit
 * cards and loans. Statements print them the same way, so the closing balance is used as is.
 */
import type { Account, Cents, ISODate } from '../../lib/types';

export type BalanceDecision =
  | { kind: 'update'; balance: Cents; asOf: ISODate }
  | { kind: 'check-first'; balance: Cents; asOf: ISODate } // offered, but not ticked
  | { kind: 'older'; asOf: ISODate } // statement ends before the current balance date
  | { kind: 'same' } // balance already matches
  | { kind: 'no-balance' }
  | { kind: 'currency'; statementCurrency: string };

export function decideBalanceUpdate(args: {
  account: Pick<Account, 'balance' | 'balanceAsOf' | 'currency'>;
  closing?: Cents;
  periodEnd?: ISODate;
  statementCurrency?: string;
  /** Do the transactions (as currently shown, after any sign flips) add up to the printed balances? */
  totalsMatch: boolean;
}): BalanceDecision {
  const { account, closing, periodEnd } = args;
  if (args.statementCurrency && args.statementCurrency !== account.currency) return { kind: 'currency', statementCurrency: args.statementCurrency };
  if (closing === undefined || !periodEnd) return { kind: 'no-balance' };
  if (account.balanceAsOf && periodEnd < account.balanceAsOf) return { kind: 'older', asOf: periodEnd };
  if (account.balance === closing && account.balanceAsOf === periodEnd) return { kind: 'same' };
  return args.totalsMatch ? { kind: 'update', balance: closing, asOf: periodEnd } : { kind: 'check-first', balance: closing, asOf: periodEnd };
}

/** What to remember so "Undo import" can put the old balance back. */
export interface BalanceUndo {
  accountId: string;
  previousBalance: Cents;
  previousAsOf: ISODate;
  appliedBalance: Cents;
  appliedAsOf: ISODate;
}

/**
 * Undo: restore the old balance only if the account still shows the balance this import set
 * (if the user or a newer statement changed it since, leave it alone).
 */
export function undoBalance(account: Pick<Account, 'balance' | 'balanceAsOf'>, u: BalanceUndo): { balance: Cents; balanceAsOf: ISODate } | null {
  if (account.balance !== u.appliedBalance || account.balanceAsOf !== u.appliedAsOf) return null;
  return { balance: u.previousBalance, balanceAsOf: u.previousAsOf };
}
