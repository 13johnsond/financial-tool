/**
 * Shared data model for M&D Financing.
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
  /** Investment/retirement accounts: what the account held on its latest imported statement. */
  holdings?: Holding[];
  holdingsAsOf?: ISODate;
  archived?: boolean;
  notes?: string;
  createdAt: string; // ISO timestamp
  updatedAt: string;
}

/** One investment (fund, stock, cash...) held in an investment account, from a statement. */
export interface Holding {
  name: string;
  /** Ticker or ISIN, when printed. */
  symbol?: string;
  quantity?: number;
  /** Market value in cents of the account's currency. */
  value: Cents;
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
  /** Gross incomes only: other money taken out of each paycheck (retirement plan, health insurance...), as a percent of gross. Missing = 0. */
  deductionsPercent?: number;
  /** Pay date of the newest pay stub imported into this income, so an older stub does not overwrite it. */
  fromPayslip?: ISODate;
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
  /** For a split transaction: the category of its biggest part (screens that ignore splits still see a sensible one). */
  categoryId?: ID;
  /** 'pdf' = imported from a statement file (PDF, photo or CSV); 'manual' = typed in. */
  source: 'pdf' | 'manual';
  importBatchId?: ID;
  /** The user's own note. */
  notes?: string;
  /** The user's tags, lowercase, without '#'. */
  tags?: string[];
  /**
   * One transaction split across categories (a Costco trip that is part groceries, part household).
   * The parts add up to `amount` exactly and carry its sign. Budgets count each part in its own
   * category: use expandSplits() in lib/txExtras.ts before adding up by category.
   */
  splits?: TxSplit[];
  createdAt: string;
  updatedAt: string;
}

export interface TxSplit {
  categoryId: ID;
  /** Cents, same sign as the transaction. */
  amount: Cents;
  note?: string;
}

export type CategoryKind = 'fixed' | 'variable' | 'income' | 'transfer';

export interface Category {
  id: ID;
  name: string;
  kind: CategoryKind;
  /** Monthly budget in cents (0 = no budget). */
  monthlyBudget: Cents;
  /** #rrggbb picked in Settings > Categories; none = charts color it by position. */
  color?: string;
  /** Emoji picked in Settings > Categories; none = the starter icon, '' = no icon. */
  icon?: string;
  /** Hidden: left out of pickers and budgets (its past spending still counts). */
  archived?: boolean;
}

export interface CategoryRule {
  id: ID;
  /** Case-insensitive substring matched against Transaction.description. */
  match: string;
  categoryId: ID;
}

/** What kind of document was imported. Missing = a bank or card statement (imports made before this existed). */
export type DocumentType = 'bank' | 'credit-card' | 'investment' | 'income';

export interface ImportBatch {
  id: ID;
  /** The account it was imported into. Empty for pay stubs (see incomeId). */
  accountId: ID;
  docType?: DocumentType;
  /** Pay stubs: the income it updated. */
  incomeId?: ID;
  /** Headline numbers for the Statements screen: an investment's value, or a pay stub's gross and net pay. */
  summary?: { value?: Cents; gross?: Cents; net?: Cents; currency?: CurrencyCode };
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
  /** Day of the month (1-28) budget months start on, e.g. payday. Missing = 1 (calendar months). */
  budgetMonthStartDay?: number;
  /** First day of the week: 0 Sunday, 1 Monday, 6 Saturday. Missing = from the phone's region. */
  weekStart?: 0 | 1 | 6;
}
