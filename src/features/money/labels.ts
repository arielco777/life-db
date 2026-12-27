import type { AccountKind, Cents, ISOMonth, Transaction, TransactionType } from '@/domain/types';
import { formatAmount } from '@/domain/services/money';

export const KIND_LABELS: Record<AccountKind, string> = {
  cash: 'Cash',
  checking: 'Checking',
  savings: 'Savings',
  credit_card: 'Credit card',
};

export const TYPE_LABELS: Record<TransactionType, string> = {
  expense: 'Expense',
  income: 'Income',
  transfer: 'Transfer',
};

/**
 * MNY-4: a credit card shows what's owed ("$1,240.50 owed"); any other balance below zero
 * shows with a minus. Told apart by words and signs, never by color alone.
 */
export function balanceText(kind: AccountKind, cents: Cents): string {
  if (kind === 'credit_card')
    return cents <= 0 ? `${formatAmount(-cents)} owed` : `${formatAmount(cents)} credit`;
  return formatAmount(cents);
}

/** MNY-9: "−$54.20" for an expense, "+$2,400.00" for an income, "$300.00" for a transfer. */
export function signedAmount(t: Pick<Transaction, 'type' | 'amountCents'>): string {
  if (t.type === 'expense') return formatAmount(-t.amountCents);
  if (t.type === 'income') return `+${formatAmount(t.amountCents)}`;
  return formatAmount(t.amountCents);
}

/** A net, always signed: "+$420.00", "−$130.00". */
export const signedNet = (cents: Cents): string =>
  cents > 0 ? `+${formatAmount(cents)}` : formatAmount(cents);

const MONTHS = new Intl.DateTimeFormat('en-US', { month: 'long', year: 'numeric', timeZone: 'UTC' });
/** "December 2026". */
export const monthLabel = (m: ISOMonth): string => MONTHS.format(new Date(`${m}-01T00:00:00Z`));
