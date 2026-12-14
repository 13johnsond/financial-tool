/**
 * Shared data model for the Financial Tool.
 * RULES (all modules):
 *  - Money is ALWAYS integer cents (number). $12.34 => 1234. Never floats of dollars.
 *  - Dates are 'YYYY-MM-DD' strings (local calendar date, no time zone).
 *  - Rates (APR, interest) are annual percentages as plain numbers: 24.99 means 24.99%.
 *  - Ids are strings from newId() in lib/id.ts.
 *  - Everything lives in IndexedDB on the device (lib/db.ts). No network calls with personal data.
 */

export type ID = string;
export type Cents = number;
export type ISODate = string; // 'YYYY-MM-DD'
export type CurrencyCode = string; // ISO 4217, e.g. 'USD'

export type AccountType =
  | 'checking'
  | 'savings'
  | 'investment'
  | 'retirement'
  | 'credit_card'
  | 'loan'
  | 'cash';

export interface Account {
  id: ID;
  name: string;
  type: AccountType;
  institution?: string;
  /** Last 4 digits only, optional, to tell accounts apart. Never store full numbers. */
  last4?: string;
  currency: CurrencyCode;
  /**
   * Current balance in cents. For credit cards and loans this is the amount OWED, as a positive number.
   * For checking/savings/investment it is the amount held.
   */
  balance: Cents;
  balanceAsOf: ISODate;
  /** Annual percentage rate. Credit cards / loans: purchase APR. Savings: APY. Investment: expected annual return (a guess the user enters). */
  apr?: number;
  /** Credit cards only. */
  creditLimit?: Cents;
  minPayment?: Cents;
  /** Credit cards only: how the card agreement figures the minimum payment. Missing = DEFAULT_MINIMUM_RULE. */
  minimumRule?: MinimumPaymentRule;
  /** Day of month the payment is due (1-31). */
  dueDay?: number;
  archived?: boolean;
  notes?: string;
  createdAt: string; // ISO timestamp
  updatedAt: string;
}

/** Minimum payment = percentOfBalance% of the balance (+ the month's interest if plusInterest), at least `floor`. */
export interface MinimumPaymentRule {
  /** Percent of the balance, e.g. 1 for 1%. */
  percentOfBalance: number;
  /** Add the month's interest on top of the percentage. */
  plusInterest: boolean;
  /** Smallest minimum payment, in cents of the card's currency. */
  floor: Cents;
}

export type IncomeFrequency = 'weekly' | 'biweekly' | 'semimonthly' | 'monthly' | 'annual' | 'once';

export interface IncomeSource {
  id: ID;
  name: string;
  /** Amount per period, in cents. */
  amount: Cents;
  frequency: IncomeFrequency;
  /** Whether `amount` is before tax (gross) or take-home (net). */
  basis: 'gross' | 'net';
  /** Twice-a-month incomes only: the two paydays, 1-31 (31 = last day of the month). Missing = [15, 31]. */
  payDays?: [number, number];
  /** Gross incomes only: estimated tax percent to get take-home pay. Missing = DEFAULT_TAX_PERCENT. */
  taxPercent?: number;
  currency: CurrencyCode;
  /** Account the pay lands in, if any. */
  depositAccountId?: ID;
  startDate?: ISODate;
  endDate?: ISODate;
  createdAt: string;
  updatedAt: string;
}

export interface Transaction {
  id: ID;
  accountId: ID;
  date: ISODate;
  description: string;
  /** Negative = money out of the account, positive = money in. Cents. */
  amount: Cents;
  categoryId?: ID;
  source: 'pdf' | 'manual';
  importBatchId?: ID;
  notes?: string;
  createdAt: string;
  updatedAt: string;
}

export type CategoryKind = 'fixed' | 'variable' | 'income' | 'transfer';

export interface Category {
  id: ID;
  name: string;
  kind: CategoryKind;
  /** Monthly budget in cents (0 = no budget). */
  monthlyBudget: Cents;
  color?: string;
  archived?: boolean;
}

export interface CategoryRule {
  id: ID;
  /** Case-insensitive substring matched against Transaction.description. */
  match: string;
  categoryId: ID;
}

export interface ImportBatch {
  id: ID;
  accountId: ID;
  fileName: string;
  importedAt: string;
  periodStart?: ISODate;
  periodEnd?: ISODate;
  transactionCount: number;
  /** This import created its account (so undoing it can remove the account too). */
  createdAccount?: boolean;
}

/** The original statement file (PDF or photo), kept on the device so it can be looked at later. id = ImportBatch.id. */
export interface StatementFile {
  id: ID;
  accountId: ID;
  fileName: string;
  mimeType: string;
  size: number;
  data: ArrayBuffer;
  /** Photos of a paper statement: pages 2 onwards (page 1 is `data`). */
  pages?: { mimeType: string; data: ArrayBuffer }[];
  periodStart?: ISODate;
  periodEnd?: ISODate;
  addedAt: string;
}

/** Free-form key/value settings and module data (e.g. saved payoff plans, cached FX rates). */
export interface SettingRecord {
  key: string;
  value: unknown;
}

export interface Settings {
  baseCurrency: CurrencyCode;
  /** User must opt in before the app fetches public exchange rates (the only network call). */
  allowRateDownloads: boolean;
}
