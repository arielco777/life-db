import type { Account, Cents, ISOMonth, RecurringItem } from '../types';
import { addMonths } from './dates';
import { monthlyEquivalent } from './recurring';

/**
 * Debt payoff estimates (V1.3.2 design §3.1, DEBT-2..4): a monthly loop in whole cents
 * (NFR-46). Interest each month is APR ÷ 12 on what's owed; the last payment is only what's
 * left. Estimates start from today's balance and assume no new spending on the debt.
 */

/** Past this many months, the estimate says "more than 50 years" (DEBT-3). */
export const MAX_PAYOFF_MONTHS = 600;

export type Payoff =
  | { kind: 'paid'; month: ISOMonth; months: number; interestCents: Cents }
  /** The payment doesn't cover the first month's interest; pay more than `minimumCents`. */
  | { kind: 'never'; minimumCents: Cents }
  | { kind: 'too_long' };

/** One month's interest on `owed`, rounded to the cent. 23.99% = 2399 bps; 120000 = 12 × 10000. */
export const monthlyInterest = (owedCents: Cents, aprBps: number): Cents =>
  Math.round((owedCents * aprBps) / 120000);

/**
 * DEBT-3: when `owedCents` (above 0) is paid off at `paymentCents` a month. Payments start the
 * month after `from`, which is the month the payoff falls in.
 */
export function payoff(owedCents: Cents, aprBps: number, paymentCents: Cents, from: ISOMonth): Payoff {
  if (owedCents <= 0) return { kind: 'paid', month: from, months: 0, interestCents: 0 };
  const first = monthlyInterest(owedCents, aprBps);
  if (paymentCents <= first) return { kind: 'never', minimumCents: first };
  let owed = owedCents;
  let interestCents = 0;
  for (let months = 1; months <= MAX_PAYOFF_MONTHS; months++) {
    const interest = monthlyInterest(owed, aprBps);
    interestCents += interest;
    owed = owed + interest - paymentCents;
    if (owed <= 0) return { kind: 'paid', month: addMonths(from, months), months, interestCents };
  }
  return { kind: 'too_long' };
}

/** DEBT-4: the estimate with `extraCents` more each month, and what it changes. */
export function withExtra(
  owedCents: Cents,
  aprBps: number,
  paymentCents: Cents,
  extraCents: Cents,
  from: ISOMonth,
): { base: Payoff; faster: Payoff; monthsSooner: number | null; interestSavedCents: Cents | null } {
  const base = payoff(owedCents, aprBps, paymentCents, from);
  const faster = payoff(owedCents, aprBps, paymentCents + extraCents, from);
  if (base.kind === 'paid' && faster.kind === 'paid')
    return {
      base,
      faster,
      monthsSooner: base.months - faster.months,
      interestSavedCents: base.interestCents - faster.interestCents,
    };
  return { base, faster, monthsSooner: null, interestSavedCents: null };
}

/** Where a debt's monthly payment comes from (DEBT-2). */
export type PaymentSource =
  { kind: 'account'; cents: Cents } | { kind: 'transfers'; cents: Cents } | { kind: 'none' };

/**
 * DEBT-2: the account's monthly payment, or else the monthly equivalent of the live recurring
 * transfers into it, or none.
 */
export function paymentSource(
  account: Pick<Account, 'id' | 'monthlyPaymentCents'>,
  items: readonly Pick<
    RecurringItem,
    'type' | 'toAccountId' | 'frequency' | 'amountCents' | 'stoppedAt' | 'deletedAt'
  >[],
): PaymentSource {
  if (account.monthlyPaymentCents !== undefined)
    return { kind: 'account', cents: account.monthlyPaymentCents };
  const cents = items
    .filter((i) => i.type === 'transfer' && i.toAccountId === account.id && !i.stoppedAt && !i.deletedAt)
    .reduce((sum, i) => sum + monthlyEquivalent(i), 0);
  return cents > 0 ? { kind: 'transfers', cents } : { kind: 'none' };
}
