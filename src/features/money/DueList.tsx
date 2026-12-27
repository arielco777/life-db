import { useAccounts, useDueList, useRecurringActions } from './hooks';
import { StaleOccurrenceError } from '@/domain/errors';
import { formatAmount } from '@/domain/services/money';
import type { DueEntry } from '@/domain/services/recurring';
import type { ISODate, RecurringItem } from '@/domain/types';
import { useFormatDate } from '@/features/settings/hooks';
import { useToast } from '@/ui/Toast';

/**
 * The Due list on the Overview (MNY-17, design §4.2): items due today or earlier with Record
 * and Skip, then those coming up in the next 7 days with Record. A transfer shows its accounts:
 * "Savings · $500.00 · Checking → Savings · due Jan 1" (MNY-20). Hidden when both are empty.
 */
export function DueList({ onRecord }: { onRecord(item: RecurringItem, due: ISODate): void }) {
  const { overdue, comingUp } = useDueList();
  const fmt = useFormatDate();
  const toast = useToast();
  const { skip } = useRecurringActions();
  const accounts = new Map((useAccounts().data ?? []).map((a) => [a.id, a.name]));
  if (overdue.length === 0 && comingUp.length === 0) return null;

  const doSkip = (e: DueEntry<RecurringItem>) =>
    skip.mutateAsync({ id: e.item.id, occurrence: e.due }).then(
      () => toast.show(`Skipped ${e.item.name} for ${fmt(e.due, false)}.`),
      (err: unknown) => {
        if (err instanceof StaleOccurrenceError)
          toast.show(`${e.item.name} was already recorded for ${fmt(e.due, false)}.`);
      },
    );

  const row = (e: DueEntry<RecurringItem>, late: boolean) => (
    <li key={e.item.id} className="list-row due-row">
      <span className="grow">
        <strong>{e.item.name}</strong> · {formatAmount(e.item.amountCents)} ·{' '}
        {e.item.type === 'transfer' &&
          `${accounts.get(e.item.accountId) ?? ''} → ${accounts.get(e.item.toAccountId ?? '') ?? ''} · `}
        {late ? `due ${fmt(e.due, false)}` : fmt(e.due, false)}
        {e.moreDue > 0 && <span className="muted"> · +{e.moreDue} more due</span>}
      </span>
      <span className="row-actions">
        <button
          type="button"
          className="secondary"
          aria-label={`Record ${e.item.name}, due ${fmt(e.due, false)}`}
          onClick={() => onRecord(e.item, e.due)}
        >
          Record
        </button>
        {late && (
          <button
            type="button"
            className="secondary"
            disabled={skip.isPending}
            aria-label={`Skip ${e.item.name}, due ${fmt(e.due, false)}`}
            onClick={() => void doSkip(e)}
          >
            Skip
          </button>
        )}
      </span>
    </li>
  );

  return (
    <section className="stack-sm" aria-labelledby="money-due">
      <h2 id="money-due">Due</h2>
      {overdue.length > 0 && (
        <ul className="plain list" aria-label="Due now">
          {overdue.map((e) => row(e, true))}
        </ul>
      )}
      {comingUp.length > 0 && (
        <>
          <h3 id="money-coming">Coming up</h3>
          <ul className="plain list" aria-labelledby="money-coming">
            {comingUp.map((e) => row(e, false))}
          </ul>
        </>
      )}
    </section>
  );
}
