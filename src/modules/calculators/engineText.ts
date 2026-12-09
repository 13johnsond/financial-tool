/** Show the calculation engine's English warnings and rule names in the app language. */
import { locale, t } from '../../lib/i18n';

/**
 * The calculation engine reports warnings and rule names in English. Show them in the app language.
 * Unknown text is shown as is.
 */
export function engineText(msg: string): string {
  let m: RegExpMatchArray | null;
  if ((m = msg.match(/^Cash goes below zero in (\d{4})-(\d{2})\.$/))) {
    const d = new Date(Number(m[1]), Number(m[2]) - 1, 1);
    return t('Cash goes below zero in {month}.', { month: d.toLocaleDateString(locale(), { month: 'long', year: 'numeric' }) });
  }
  if ((m = msg.match(/^Not paid off within (\d+) months\.$/))) return t('Not paid off within {n} months.', { n: m[1]! });
  if (msg.startsWith('Budget is less than the first month')) return t('The monthly amount is less than the first month’s minimum payments. Minimums are paid anyway, so the plan uses more than that amount.');
  const exact: Record<string, string> = {
    'No card payment plan was given, so card balances stay the same and no card payments are counted.': t('No card payment plan was given, so card balances stay the same and no card payments are counted.'),
    'Loan balances are held flat. Add loan payments as recurring expenses.': t('Loan balances are held flat. Add loan payments as recurring expenses.'),
    'The payment does not cover the interest, so this balance never goes down.': t('The payment does not cover the interest, so this balance never goes down.'),
  };
  return exact[msg] ?? msg;
}

/** Rent rule names and explanations, by rule id (the engine's text is English). */
export function rentRuleText(id: string, label: string, explanation: string): { label: string; explanation: string } {
  const rules: Record<string, [string, string]> = {
    thirtyPercent: [t('30% of gross income'), t('Rent at or under 30% of pre-tax monthly income.')],
    fortyTimes: [t('Landlord 40x rule'), t('Many landlords want yearly pre-tax income of at least 40 times the monthly rent.')],
    debtToIncome36: [t('36% debt-to-income'), t('Rent plus debt payments at or under 36% of pre-tax monthly income.')],
    fiftyThirtyTwenty: [t('50/30/20 budget'), t('Needs (rent, utilities, minimum debt payments) at or under half of take-home pay.')],
  };
  const r = rules[id];
  return r ? { label: r[0], explanation: r[1] } : { label, explanation };
}
