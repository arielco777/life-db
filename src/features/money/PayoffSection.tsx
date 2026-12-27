import { useEffect, useId, useState } from 'react';
import { useRecurringItems } from './hooks';
import { aprText, missingText, payMoreText, paymentText, payoffText } from './debtText';
import { monthOf } from '@/domain/services/dates';
import { formatAmount, parseAmount } from '@/domain/services/money';
import { payoff, paymentSource, withExtra } from '@/domain/services/payoff';
import type { Account, Cents } from '@/domain/types';
import { useToday } from '@/features/settings/hooks';

/** How long *Pay more* waits after typing stops (design §4.2). */
const DEBOUNCE_MS = 150;

/**
 * A debt's *Payoff* section on its account page (DEBT-2..4, design §4.2): what's owed, the APR
 * and payment, when it's paid off and the interest until then, and *Pay more each month*,
 * which changes nothing saved. Hidden when nothing is owed.
 */
export function PayoffSection({
  account,
  balance,
  onEdit,
}: {
  account: Account;
  balance: Cents;
  onEdit(): void;
}) {
  const ids = useId();
  const today = useToday();
  const items = useRecurringItems().data;
  const [extra, setExtra] = useState('');
  const [debounced, setDebounced] = useState('');
  useEffect(() => {
    const t = setTimeout(() => setDebounced(extra), DEBOUNCE_MS);
    return () => clearTimeout(t);
  }, [extra]);

  const owed = -balance;
  if (owed <= 0 || !items) return null;
  const source = paymentSource(account, items);
  const apr = account.aprBps;
  const missing = missingText(apr !== undefined, source.kind !== 'none');
  const from = monthOf(today);
  const facts = [
    `Owed ${formatAmount(owed)}`,
    apr !== undefined && `APR ${aprText(apr)}`,
    paymentText(source),
  ].filter(Boolean);

  let estimate: string | null = null;
  let more: string | null = null;
  if (apr !== undefined && source.kind !== 'none') {
    estimate = payoffText(payoff(owed, apr, source.cents, from));
    const extraCents = debounced.trim() ? parseAmount(debounced) : null;
    if (debounced.trim() && extraCents === null) more = 'Enter an amount, like 100.';
    else if (extraCents) {
      const r = withExtra(owed, apr, source.cents, extraCents, from);
      more = payMoreText(r.faster, r.monthsSooner, r.interestSavedCents);
    }
  }

  return (
    <section className="stack-sm payoff" aria-labelledby={`${ids}-h`}>
      <h2 id={`${ids}-h`}>Payoff</h2>
      <p>{facts.join(' · ')}</p>
      {estimate && <p>{estimate}</p>}
      {missing && (
        <p className="muted">
          {missing}{' '}
          <button type="button" className="link-button" onClick={onEdit}>
            Edit account
          </button>
        </p>
      )}
      {estimate && (
        <>
          <div className="field">
            <label htmlFor={`${ids}-more`}>Pay more each month</label>
            <input
              id={`${ids}-more`}
              className="money-input"
              inputMode="decimal"
              autoComplete="off"
              placeholder="$0.00"
              value={extra}
              onChange={(e) => setExtra(e.target.value)}
            />
          </div>
          <p aria-live="polite" className="payoff-more">
            {more}
          </p>
        </>
      )}
      <p className="small muted">Estimates start from today’s balance and assume no new spending on it.</p>
    </section>
  );
}
