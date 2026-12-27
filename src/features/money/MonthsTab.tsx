import { useState } from 'react';
import { Link } from 'react-router-dom';
import {
  useCategoryTotals,
  useFirstTransactionDate,
  useMoneyCategories,
  useMonthTotals,
  useRecurringItems,
  useRecurringTotals,
} from './hooks';
import { ManageCategories } from './ManageCategories';
import { monthLabel, signedNet } from './labels';
import { addMonths, monthOf } from '@/domain/services/dates';
import { formatPercent } from '@/domain/services/format';
import { formatAmount, monthExpenses, monthNet, withShares, type MonthTotal } from '@/domain/services/money';
import type { Cents, ISOMonth } from '@/domain/types';
import { useToday } from '@/features/settings/hooks';

/** How many months the table shows, the current one included (MNY-11). */
export const MONTHS_SHOWN = 12;

const SHORT = new Intl.DateTimeFormat('en-US', { month: 'short', year: 'numeric', timeZone: 'UTC' });
const shortMonth = (m: ISOMonth) => SHORT.format(new Date(`${m}-01T00:00:00Z`));
const empty = (month: ISOMonth): MonthTotal => ({
  month,
  incomeCents: 0,
  recurringExpenseCents: 0,
  otherExpenseCents: 0,
});

/** Where a breakdown row links: the Transactions tab filtered to the month and more. */
const transactionsLink = (month: ISOMonth, extra: Record<string, string>) =>
  `/money?${new URLSearchParams({ tab: 'transactions', month, ...extra }).toString()}`;

/**
 * The Months tab (MNY-11, MNY-12, design §4.6): the last 12 months' income, expenses
 * (recurring and other) and net, newest first, from the first transaction's month; then the
 * selected month's breakdown.
 */
export function MonthsTab({ selected, onSelect }: { selected?: ISOMonth; onSelect(m: ISOMonth): void }) {
  const today = useToday();
  const current = monthOf(today);
  const from = addMonths(current, -(MONTHS_SHOWN - 1));
  const first = useFirstTransactionDate();
  const totals = useMonthTotals(from, current);
  const byMonth = new Map((totals.data ?? []).map((t) => [t.month, t]));
  const firstMonth = first.data ? monthOf(first.data) : current;
  const months: ISOMonth[] = [];
  for (let m = current; m >= from && m >= firstMonth; m = addMonths(m, -1)) months.push(m);
  const month = selected && /^\d{4}-\d{2}$/.test(selected) ? selected : current;
  const [managing, setManaging] = useState(false);

  return (
    <>
      <div className="table-scroll">
        <table className="stats-table money-months">
          <caption className="sr-only">Income and expenses by month</caption>
          <thead>
            <tr>
              <th scope="col">Month</th>
              <th scope="col" className="num">
                Income
              </th>
              <th scope="col" className="num">
                Expenses
              </th>
              <th scope="col" className="num">
                Recurring
              </th>
              <th scope="col" className="num">
                Other
              </th>
              <th scope="col" className="num">
                Net
              </th>
            </tr>
          </thead>
          <tbody>
            {months.map((m) => {
              const t = byMonth.get(m) ?? empty(m);
              return (
                <tr key={m} className={m === month ? 'selected' : undefined}>
                  <th scope="row">
                    <button
                      type="button"
                      className="link-button"
                      aria-pressed={m === month}
                      onClick={() => onSelect(m)}
                    >
                      {shortMonth(m)}
                    </button>
                  </th>
                  <td className="num">{signedNet(t.incomeCents)}</td>
                  <td className="num">{formatAmount(-monthExpenses(t))}</td>
                  <td className="num">{formatAmount(t.recurringExpenseCents)}</td>
                  <td className="num">{formatAmount(t.otherExpenseCents)}</td>
                  <td className="num">{signedNet(monthNet(t))}</td>
                </tr>
              );
            })}
          </tbody>
        </table>
      </div>
      <Breakdown
        month={month}
        total={byMonth.get(month) ?? empty(month)}
        onManage={() => setManaging(true)}
      />
      {managing && <ManageCategories onClose={() => setManaging(false)} />}
    </>
  );
}

interface BarRow {
  key: string;
  label: string;
  cents: Cents;
  share: number;
  to?: string;
  /** Indented under the row before it (recurring items under Recurring). */
  sub?: boolean;
}

/** Rows with text amounts and percentages, and bars scaled to the largest row (NFR-40). */
function Bars({ rows, label }: { rows: BarRow[]; label: string }) {
  const max = Math.max(...rows.filter((r) => !r.sub).map((r) => r.cents), 1);
  return (
    <ul className="plain money-bars" aria-label={label}>
      {rows.map((r) => (
        <li key={r.key} className={r.sub ? 'money-bar sub' : 'money-bar'}>
          <span className="money-bar-name">{r.to ? <Link to={r.to}>{r.label}</Link> : r.label}</span>
          <span className="money-bar-amount">{formatAmount(r.cents)}</span>
          <span className="money-bar-share">{r.sub ? '' : formatPercent(r.share)}</span>
          <span className="money-bar-track" aria-hidden>
            {!r.sub && <span className="money-bar-fill" style={{ width: `${(r.cents / max) * 100}%` }} />}
          </span>
        </li>
      ))}
    </ul>
  );
}

/** MNY-12: recurring by item and other spending, then expenses and incomes by category. */
function Breakdown({ month, total, onManage }: { month: ISOMonth; total: MonthTotal; onManage(): void }) {
  const categories = new Map((useMoneyCategories().data ?? []).map((c) => [c.id, c.name]));
  const items = new Map((useRecurringItems().data ?? []).map((i) => [i.id, i.name]));
  const byCategory = useCategoryTotals(month).data ?? [];
  const byItem = useRecurringTotals(month).data ?? [];
  const label = monthLabel(month);
  const expenses = monthExpenses(total);

  const split: BarRow[] = [];
  if (expenses > 0) {
    split.push({
      key: 'recurring',
      label: 'Recurring',
      cents: total.recurringExpenseCents,
      share: total.recurringExpenseCents / expenses,
      to: transactionsLink(month, { type: 'expense', spending: 'recurring' }),
    });
    for (const r of byItem)
      split.push({
        key: r.recurringId,
        label: items.get(r.recurringId) ?? '',
        cents: r.cents,
        share: 0,
        sub: true,
      });
    split.push({
      key: 'other',
      label: 'Other',
      cents: total.otherExpenseCents,
      share: total.otherExpenseCents / expenses,
      to: transactionsLink(month, { type: 'expense', spending: 'other' }),
    });
  }
  const kindRows = (kind: 'expense' | 'income'): BarRow[] =>
    withShares(byCategory.filter((c) => c.kind === kind)).map((c) => ({
      key: c.categoryId ?? 'none',
      label: c.categoryId ? (categories.get(c.categoryId) ?? '') : 'Uncategorized',
      cents: c.cents,
      share: c.share,
      to: transactionsLink(month, { type: kind, category: c.categoryId ?? 'none' }),
    }));
  const expenseRows = kindRows('expense');
  const incomeRows = kindRows('income');

  return (
    <>
      <section className="stack-sm" aria-labelledby="money-split">
        <h2 id="money-split">{label}: recurring and other</h2>
        {split.length ? (
          <Bars rows={split} label="Recurring and other" />
        ) : (
          <p className="muted">No expenses.</p>
        )}
      </section>
      <section className="stack-sm" aria-labelledby="money-by-category">
        <div className="section-head">
          <h2 id="money-by-category">{label}: expenses by category</h2>
          <button type="button" className="secondary" onClick={onManage}>
            Manage categories
          </button>
        </div>
        {expenseRows.length ? (
          <Bars rows={expenseRows} label="Expenses by category" />
        ) : (
          <p className="muted">No expenses.</p>
        )}
      </section>
      <section className="stack-sm" aria-labelledby="money-income">
        <h2 id="money-income">{label}: income</h2>
        {incomeRows.length ? (
          <Bars rows={incomeRows} label="Income by category" />
        ) : (
          <p className="muted">No income.</p>
        )}
      </section>
    </>
  );
}
