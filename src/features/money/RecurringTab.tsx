import { useAccounts, useMoneyCategories, useRecurringActions, useRecurringItems } from './hooks';
import { formatAmount } from '@/domain/services/money';
import { monthlyEquivalent, scheduleText } from '@/domain/services/recurring';
import type { RecurringItem, TransactionType } from '@/domain/types';
import { useFormatDate } from '@/features/settings/hooks';

/** "about $2,310 a month": the sum's monthly amount, rounded to the dollar for display (MNY-16). */
export function aboutMonthly(items: RecurringItem[]): string {
  const cents = items.reduce((sum, i) => sum + monthlyEquivalent(i), 0);
  const dollars = Math.round(cents / 100);
  return `about ${formatAmount(dollars * 100).replace(/\.00$/, '')} a month`;
}

export const NO_ITEMS =
  'No recurring items yet. Add rent, bills and subscriptions to see them apart from other spending.';

/**
 * The Recurring tab (MNY-16, MNY-21, design §4.5): monthly sums, a table per type (transfers
 * last), stopped items folded. Selecting a name opens the recurring dialog.
 */
export function RecurringTab({ onAdd, onOpen }: { onAdd(): void; onOpen(item: RecurringItem): void }) {
  const items = useRecurringItems();
  const all = (items.data ?? []).filter((i) => !i.deletedAt);
  const live = all.filter((i) => !i.stoppedAt);
  const stopped = all.filter((i) => i.stoppedAt);
  const of = (type: TransactionType) => live.filter((i) => i.type === type);

  return (
    <>
      <div className="section-head">
        <div>
          {of('expense').length > 0 && (
            <p className="money-sum">
              <strong>Recurring expenses: {aboutMonthly(of('expense'))}</strong>
            </p>
          )}
          {of('income').length > 0 && (
            <p className="money-sum">
              <strong>Recurring income: {aboutMonthly(of('income'))}</strong>
            </p>
          )}
          {of('transfer').length > 0 && (
            <p className="money-sum">
              <strong>Recurring transfers: {aboutMonthly(of('transfer'))}</strong>
            </p>
          )}
        </div>
        <button type="button" className="secondary" onClick={onAdd}>
          + Add recurring item
        </button>
      </div>
      {items.data && all.length === 0 && <p className="muted">{NO_ITEMS}</p>}
      {of('expense').length > 0 && <ItemTable title="Expenses" items={of('expense')} onOpen={onOpen} />}
      {of('income').length > 0 && <ItemTable title="Income" items={of('income')} onOpen={onOpen} />}
      {of('transfer').length > 0 && <ItemTable title="Transfers" items={of('transfer')} onOpen={onOpen} />}
      {stopped.length > 0 && (
        <details className="archived">
          <summary>Stopped ({stopped.length})</summary>
          <ItemTable title="Stopped" items={stopped} onOpen={onOpen} stopped />
        </details>
      )}
    </>
  );
}

function ItemTable({
  title,
  items,
  stopped,
  onOpen,
}: {
  title: string;
  items: RecurringItem[];
  stopped?: boolean;
  onOpen(item: RecurringItem): void;
}) {
  const fmt = useFormatDate();
  const accounts = new Map((useAccounts().data ?? []).map((a) => [a.id, a.name]));
  const categories = new Map((useMoneyCategories().data ?? []).map((c) => [c.id, c.name]));
  const actions = useRecurringActions();
  const all = useRecurringItems().data ?? [];
  /** Moves within the whole live order, so other types keep their places. */
  const move = (item: RecurringItem, delta: -1 | 1) => {
    const order = all.filter((i) => !i.deletedAt && !i.stoppedAt).map((i) => i.id);
    const peers = items.map((i) => i.id);
    const target = peers[peers.indexOf(item.id) + delta]!;
    const a = order.indexOf(item.id);
    const b = order.indexOf(target);
    [order[a], order[b]] = [order[b]!, order[a]!];
    actions.reorder.mutate(order);
  };
  return (
    <section className="stack-sm" aria-label={title}>
      {!stopped && <h2>{title}</h2>}
      <div className="table-scroll">
        <table className="stats-table money-recurring">
          <thead>
            <tr>
              <th scope="col">Name</th>
              <th scope="col" className="num">
                Amount
              </th>
              <th scope="col">Schedule</th>
              <th scope="col">Account</th>
              <th scope="col">Category</th>
              <th scope="col">{stopped ? 'Stopped' : 'Next due'}</th>
              {!stopped && (
                <th scope="col">
                  <span className="sr-only">Order</span>
                </th>
              )}
            </tr>
          </thead>
          <tbody>
            {items.map((i, n) => (
              <tr key={i.id}>
                <td>
                  <button type="button" className="link-button" onClick={() => onOpen(i)}>
                    {i.name}
                  </button>
                </td>
                <td className="num">{formatAmount(i.amountCents)}</td>
                <td>{scheduleText(i)}</td>
                <td>
                  {i.type === 'transfer'
                    ? `${accounts.get(i.accountId) ?? ''} → ${accounts.get(i.toAccountId ?? '') ?? ''}`
                    : (accounts.get(i.accountId) ?? '')}
                </td>
                <td>
                  {i.type === 'transfer'
                    ? '—'
                    : i.categoryId
                      ? (categories.get(i.categoryId) ?? '')
                      : 'Uncategorized'}
                </td>
                <td>{stopped ? 'stopped' : fmt(i.nextDue, false)}</td>
                {!stopped && (
                  <td className="row-actions">
                    <button
                      type="button"
                      className="icon"
                      disabled={n === 0}
                      aria-label={`Move ${i.name} up`}
                      onClick={() => move(i, -1)}
                    >
                      ↑
                    </button>
                    <button
                      type="button"
                      className="icon"
                      disabled={n === items.length - 1}
                      aria-label={`Move ${i.name} down`}
                      onClick={() => move(i, 1)}
                    >
                      ↓
                    </button>
                  </td>
                )}
              </tr>
            ))}
          </tbody>
        </table>
      </div>
    </section>
  );
}
