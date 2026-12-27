import { Link } from 'react-router-dom';
import { useAccountActions, useAccounts, useBalances, useMonthTotals, useTransactions } from './hooks';
import { balanceText, KIND_LABELS, monthLabel, signedNet } from './labels';
import { BudgetsSummary } from './BudgetsSummary';
import { DueList } from './DueList';
import { SavingsGoals } from './SavingsGoals';
import { TransactionRows } from './TransactionRows';
import { formatAmount, monthExpenses, monthNet } from '@/domain/services/money';
import { monthOf } from '@/domain/services/dates';
import type { Account, ISODate, RecurringItem, Transaction } from '@/domain/types';
import { useToday } from '@/features/settings/hooks';

const LATEST = 10;

/**
 * The Overview tab (MNY-1, MNY-4, MNY-17, MNY-18, design §4.2): what's due, the accounts with
 * their balances and net worth (NET-1), this month's income, expenses (recurring and other) and
 * net, its budgets (BUD-9), savings goals (SAV-4), and the latest 10.
 */
export function Overview({
  onAddAccount,
  onOpen,
  onRecord,
  onSeeAll,
  onSeeBudgets,
}: {
  onAddAccount(): void;
  onOpen(t: Transaction): void;
  onRecord(item: RecurringItem, due: ISODate): void;
  onSeeAll(): void;
  onSeeBudgets(): void;
}) {
  const today = useToday();
  const month = monthOf(today);
  const latest = useTransactions({}, LATEST).data?.rows ?? [];
  return (
    <>
      <DueList onRecord={onRecord} />
      <Accounts onAdd={onAddAccount} />
      <MonthSummary month={month} />
      <BudgetsSummary month={month} onSeeAll={onSeeBudgets} />
      <SavingsGoals />
      <section className="stack-sm" aria-labelledby="money-latest">
        <div className="section-head">
          <h2 id="money-latest">Latest transactions</h2>
          {latest.length > 0 && (
            <button type="button" className="link-button" onClick={onSeeAll}>
              See all →
            </button>
          )}
        </div>
        {latest.length === 0 ? (
          <p className="muted">No transactions yet.</p>
        ) : (
          <TransactionRows rows={latest} label="Latest transactions" onOpen={onOpen} />
        )}
      </section>
    </>
  );
}

function Accounts({ onAdd }: { onAdd(): void }) {
  const accounts = useAccounts().data ?? [];
  const balances = useBalances().data;
  const actions = useAccountActions();
  const live = accounts.filter((a) => !a.archivedAt);
  const archived = accounts.filter((a) => a.archivedAt);
  const balanceOf = (a: Account) => balances?.get(a.id) ?? 0;
  /** NET-1: every account counts, archived ones included. */
  const total = accounts.reduce((sum, a) => sum + balanceOf(a), 0);
  /** Nothing until the balances load, rather than a wrong number. */
  const shown = (a: Account) => (balances ? balanceText(a.kind, balanceOf(a)) : '…');
  const move = (i: number, delta: -1 | 1) => {
    const ids = live.map((a) => a.id);
    [ids[i], ids[i + delta]] = [ids[i + delta]!, ids[i]!];
    actions.reorder.mutate(ids);
  };

  return (
    <section className="stack-sm" aria-labelledby="money-accounts">
      <div className="section-head">
        <h2 id="money-accounts">Accounts</h2>
        <button type="button" className="secondary" onClick={onAdd}>
          + Add account
        </button>
      </div>
      <div className="table-scroll">
        <table className="stats-table money-accounts">
          <thead>
            <tr>
              <th scope="col">Account</th>
              <th scope="col">Kind</th>
              <th scope="col" className="num">
                Balance
              </th>
              <th scope="col">
                <span className="sr-only">Order</span>
              </th>
            </tr>
          </thead>
          <tbody>
            {live.map((a, i) => (
              <tr key={a.id}>
                <td>
                  <Link to={`/money/accounts/${a.id}`}>{a.name}</Link>
                </td>
                <td>{KIND_LABELS[a.kind]}</td>
                <td className="num">{shown(a)}</td>
                <td className="row-actions">
                  <button
                    type="button"
                    className="icon"
                    disabled={i === 0}
                    aria-label={`Move ${a.name} up`}
                    onClick={() => move(i, -1)}
                  >
                    ↑
                  </button>
                  <button
                    type="button"
                    className="icon"
                    disabled={i === live.length - 1}
                    aria-label={`Move ${a.name} down`}
                    onClick={() => move(i, 1)}
                  >
                    ↓
                  </button>
                </td>
              </tr>
            ))}
          </tbody>
          <tfoot>
            <tr>
              <th scope="row" colSpan={2}>
                Net worth
              </th>
              <td className="num">{balances ? formatAmount(total) : '…'}</td>
              <td />
            </tr>
          </tfoot>
        </table>
      </div>
      {archived.length > 0 && (
        <details className="archived">
          <summary>Archived ({archived.length})</summary>
          <ul className="plain list" aria-label="Archived accounts">
            {archived.map((a) => (
              <li key={a.id} className="list-row">
                <Link to={`/money/accounts/${a.id}`} className="grow">
                  {a.name}
                </Link>
                <span className="muted">{shown(a)}</span>
                <button type="button" className="secondary" onClick={() => actions.restore.mutate(a.id)}>
                  Restore
                </button>
              </li>
            ))}
          </ul>
        </details>
      )}
    </section>
  );
}

/** MNY-18: "Income +$4,800.00 · Expenses −$3,115.42 (recurring $2,180.00 · other $935.42) · Net +$1,684.58". */
export function MonthSummary({ month }: { month: string }) {
  const t = useMonthTotals(month, month).data?.[0] ?? {
    month,
    incomeCents: 0,
    recurringExpenseCents: 0,
    otherExpenseCents: 0,
  };
  return (
    <section className="stack-sm" aria-labelledby="money-month">
      <h2 id="money-month">{monthLabel(month)}</h2>
      <dl className="money-month">
        <div>
          <dt>Income</dt>
          <dd>{signedNet(t.incomeCents)}</dd>
        </div>
        <div>
          <dt>Expenses</dt>
          <dd>
            {formatAmount(-monthExpenses(t))}{' '}
            <span className="muted small">
              (recurring {formatAmount(t.recurringExpenseCents)} · other {formatAmount(t.otherExpenseCents)})
            </span>
          </dd>
        </div>
        <div>
          <dt>Net</dt>
          <dd>{signedNet(monthNet(t))}</dd>
        </div>
      </dl>
    </section>
  );
}
