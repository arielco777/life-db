import type { Account, Cents, ISOMonth, MoneyCategoryKind, Transaction, UUID } from '../types';

/**
 * Money rules (V1.3.0, design §3): amounts in whole cents, never floats (NFR-39), and the
 * totals the pages show, as plain data (NFR-41) so budgets and net worth can reuse them.
 */

/** The largest amount a transaction or recurring item can have: $999,999,999.99 (MNY-6). */
export const MAX_CENTS: Cents = 99_999_999_999;
export const AMOUNT_RANGE_MESSAGE = 'Enter an amount between $0.01 and $999,999,999.99.';

/** One month's totals (MNY-11, MNY-18). Expenses are split into recurring and other. */
export interface MonthTotal {
  month: ISOMonth;
  incomeCents: Cents;
  recurringExpenseCents: Cents;
  otherExpenseCents: Cents;
}

/** One category's total in a month (MNY-12); `categoryId` null is Uncategorized. */
export interface CategoryTotal {
  kind: MoneyCategoryKind;
  categoryId: UUID | null;
  cents: Cents;
}

const AMOUNT = /^\$?((?:\d{1,3}(?:,\d{3})+)|\d+)?(?:\.(\d{1,2}))?$/;

/**
 * "12" → 1200, "12.5" → 1250, "$1,200.00" → 120000. Works on the digits, never on
 * `parseFloat`. Null for zero, negatives, misplaced commas, more than 2 decimals, or more
 * than {@link MAX_CENTS}.
 */
export function parseAmount(text: string): Cents | null {
  const m = AMOUNT.exec(text.trim());
  if (!m || (m[1] === undefined && m[2] === undefined)) return null;
  const whole = (m[1] ?? '0').replace(/,/g, '');
  if (whole.length > 9) return null;
  const cents = Number(whole) * 100 + Number((m[2] ?? '').padEnd(2, '0'));
  return cents >= 1 && cents <= MAX_CENTS ? cents : null;
}

const USD = new Intl.NumberFormat('en-US', { style: 'currency', currency: 'USD' });

/** 120050 → "$1,200.50"; −8000 → "−$80.00", with the minus sign U+2212. */
export function formatAmount(cents: Cents): string {
  const text = USD.format(Math.abs(cents) / 100);
  return cents < 0 ? `−${text}` : text;
}

/** For CSV: −8000 → "-80.00", 120050 → "1200.50". */
export function formatPlainAmount(cents: Cents): string {
  const abs = Math.abs(cents);
  const text = `${Math.floor(abs / 100)}.${String(abs % 100).padStart(2, '0')}`;
  return cents < 0 ? `-${text}` : text;
}

type Moving = Pick<Transaction, 'type' | 'amountCents' | 'accountId' | 'toAccountId'>;

/**
 * A transaction's effect on one account (in or out), or, without an account, on income and
 * expenses: incomes count up, expenses down, transfers not at all (the money stays yours).
 */
export function signedCents(tx: Moving, accountId?: UUID): Cents {
  if (accountId === undefined) {
    return tx.type === 'income' ? tx.amountCents : tx.type === 'expense' ? -tx.amountCents : 0;
  }
  if (tx.type === 'transfer') {
    if (tx.toAccountId === accountId) return tx.amountCents;
    return tx.accountId === accountId ? -tx.amountCents : 0;
  }
  if (tx.accountId !== accountId) return 0;
  return tx.type === 'income' ? tx.amountCents : -tx.amountCents;
}

/**
 * MNY-4 in plain code: the starting balance plus every transaction on or after the starting
 * date. The repository computes it in SQL; tests check the two agree.
 */
export function balanceOf(
  account: Pick<Account, 'id' | 'openingBalanceCents' | 'openingDate'>,
  txs: readonly (Moving & Pick<Transaction, 'date'>)[],
): Cents {
  let total = account.openingBalanceCents;
  for (const tx of txs) if (tx.date >= account.openingDate) total += signedCents(tx, account.id);
  return total;
}

export const monthExpenses = (t: MonthTotal): Cents => t.recurringExpenseCents + t.otherExpenseCents;

/** A month's income minus its expenses (glossary, *Net*). */
export const monthNet = (t: MonthTotal): Cents => t.incomeCents - monthExpenses(t);

/** MNY-12: each total's share of their sum, largest first. Shares are 0–1. */
export function withShares<T extends { cents: Cents }>(totals: readonly T[]): (T & { share: number })[] {
  const sum = totals.reduce((a, t) => a + t.cents, 0);
  return totals.map((t) => ({ ...t, share: sum > 0 ? t.cents / sum : 0 })).sort((a, b) => b.cents - a.cents);
}
