import type { Payoff, PaymentSource } from '@/domain/services/payoff';
import { formatAmount } from '@/domain/services/money';
import type { Cents } from '@/domain/types';
import { monthLabel } from './labels';

/**
 * Words for debts (DEBT-2..5, V1.3.2 design §4.2). The numbers come from `payoff.ts`; this
 * only phrases them.
 */

/** An APR as typed ("6.5", "23.99%") to basis points; 0 to 99.99 with up to 2 decimals. */
export function parseApr(text: string): number | null {
  const t = text.trim().replace(/%$/, '').trim();
  if (!/^\d{1,2}(?:\.\d{0,2})?$|^\.\d{1,2}$/.test(t)) return null;
  return Math.round(Number(t) * 100);
}

/** 650 → "6.5%", 2399 → "23.99%", 0 → "0%". */
export const aprText = (bps: number): string => `${Number((bps / 100).toFixed(2))}%`;

/** 650 → "6.5", for the APR field. */
export const aprInput = (bps: number): string => String(Number((bps / 100).toFixed(2)));

/** "$450.00 a month", with "(using your recurring transfer)" when it comes from one (DEBT-2). */
export function paymentText(source: PaymentSource): string | null {
  if (source.kind === 'none') return null;
  const text = `${formatAmount(source.cents)} a month`;
  return source.kind === 'transfers' ? `${text} (using your recurring transfer)` : text;
}

/** "about $3,412.00": interest rounds to the cent but reads as an estimate. */
const about = (cents: Cents) => `about ${formatAmount(cents)}`;

/** DEBT-3's sentence. */
export function payoffText(p: Payoff): string {
  switch (p.kind) {
    case 'paid':
      return p.months === 0
        ? 'Nothing owed.'
        : `Paid off by ${monthLabel(p.month)}, ${about(p.interestCents)} in interest.`;
    case 'never':
      return `This payment doesn’t cover the interest. Pay more than ${formatAmount(p.minimumCents)} a month to pay it off.`;
    case 'too_long':
      return 'More than 50 years at this payment.';
  }
}

/** DEBT-4's sentence for an extra amount. */
export function payMoreText(
  faster: Payoff,
  monthsSooner: number | null,
  interestSavedCents: Cents | null,
): string {
  if (faster.kind !== 'paid' || monthsSooner === null || interestSavedCents === null)
    return payoffText(faster);
  const sooner = monthsSooner === 1 ? '1 month sooner' : `${monthsSooner} months sooner`;
  return `Paid off by ${monthLabel(faster.month)}, ${sooner}, saving ${about(interestSavedCents)} in interest.`;
}

/** DEBT-3: what's missing for an estimate, or null. */
export function missingText(hasApr: boolean, hasPayment: boolean): string | null {
  if (hasApr && hasPayment) return null;
  if (!hasApr && !hasPayment) return 'Add the APR and a monthly payment to see when it’s paid off.';
  return hasApr
    ? 'Add a monthly payment to see when it’s paid off.'
    : 'Add the APR to see when it’s paid off.';
}
