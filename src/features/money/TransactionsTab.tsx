import { useEffect, useId, useState } from 'react';
import { useSearchParams } from 'react-router-dom';
import { PAGE, useAccounts, useFirstTransactionDate, useMoneyCategories, useTransactions } from './hooks';
import { monthLabel } from './labels';
import { TransactionRows } from './TransactionRows';
import type { TransactionFilters } from '@/domain/repositories';
import { addMonths, monthOf } from '@/domain/services/dates';
import type { Transaction, TransactionType } from '@/domain/types';
import { useToday } from '@/features/settings/hooks';
import { Field } from '@/ui/Field';

/** The URL params this tab owns (MNY-9, design §4.4). */
export const TRANSACTION_PARAMS = ['month', 'account', 'type', 'spending', 'category', 'q'] as const;

const TYPES: [TransactionType, string][] = [
  ['expense', 'Expenses'],
  ['income', 'Incomes'],
  ['transfer', 'Transfers'],
];

/** Filters from the URL; unknown values are ignored. */
export function filtersFrom(p: URLSearchParams): TransactionFilters {
  const month = p.get('month');
  const type = p.get('type');
  const spending = p.get('spending');
  return {
    month: month && /^\d{4}-\d{2}$/.test(month) ? month : undefined,
    accountId: p.get('account') || undefined,
    type: TYPES.some(([t]) => t === type) ? (type as TransactionType) : undefined,
    spending: spending === 'recurring' || spending === 'other' ? spending : undefined,
    categoryId: p.get('category') || undefined,
    text: p.get('q')?.trim() || undefined,
  };
}

/** The Transactions tab (MNY-9): filters in the URL, a heading per month, 100 at a time. */
export function TransactionsTab({ onOpen }: { onOpen(t: Transaction): void }) {
  const ids = useId();
  const today = useToday();
  const [params, setParams] = useSearchParams();
  const filters = filtersFrom(params);
  const accounts = useAccounts().data ?? [];
  const categories = useMoneyCategories().data ?? [];
  const first = useFirstTransactionDate().data;
  const key = JSON.stringify(filters);
  const [more, setMore] = useState({ key, limit: PAGE });
  const limit = more.key === key ? more.limit : PAGE;
  const { data, isPending } = useTransactions(filters, limit);

  const set = (name: string, value: string) =>
    setParams(
      (p) => {
        const next = new URLSearchParams(p);
        if (value) next.set(name, value);
        else next.delete(name);
        return next;
      },
      { replace: true },
    );

  // The text filter is debounced 200 ms (design §4.4).
  const [text, setText] = useState(params.get('q') ?? '');
  useEffect(() => {
    if (text === (params.get('q') ?? '')) return;
    const timer = setTimeout(() => set('q', text), 200);
    return () => clearTimeout(timer);
  });

  const months: string[] = [];
  if (first) for (let m = monthOf(today); m >= monthOf(first); m = addMonths(m, -1)) months.push(m);
  if (filters.month && !months.includes(filters.month)) months.push(filters.month);
  const filtered = Object.values(filters).some((v) => v !== undefined);
  const rows = data?.rows ?? [];
  const live = (kind: 'expense' | 'income') => categories.filter((c) => c.kind === kind && !c.archivedAt);
  const archived = categories.filter((c) => c.archivedAt);

  return (
    <>
      <div className="filter-bar money-filters">
        <Field label="Month" id={`${ids}-month`}>
          <select
            id={`${ids}-month`}
            value={filters.month ?? ''}
            onChange={(e) => set('month', e.target.value)}
          >
            <option value="">All</option>
            {months.map((m) => (
              <option key={m} value={m}>
                {monthLabel(m)}
              </option>
            ))}
          </select>
        </Field>
        <Field label="Account" id={`${ids}-account`}>
          <select
            id={`${ids}-account`}
            value={filters.accountId ?? ''}
            onChange={(e) => set('account', e.target.value)}
          >
            <option value="">All</option>
            {accounts.map((a) => (
              <option key={a.id} value={a.id}>
                {a.archivedAt ? `${a.name} (archived)` : a.name}
              </option>
            ))}
          </select>
        </Field>
        <Field label="Type" id={`${ids}-type`}>
          <select id={`${ids}-type`} value={filters.type ?? ''} onChange={(e) => set('type', e.target.value)}>
            <option value="">All</option>
            {TYPES.map(([t, label]) => (
              <option key={t} value={t}>
                {label}
              </option>
            ))}
          </select>
        </Field>
        <Field label="Spending" id={`${ids}-spending`}>
          <select
            id={`${ids}-spending`}
            value={filters.spending ?? ''}
            onChange={(e) => set('spending', e.target.value)}
          >
            <option value="">All</option>
            <option value="recurring">Recurring</option>
            <option value="other">Other</option>
          </select>
        </Field>
        <Field label="Category" id={`${ids}-category`}>
          <select
            id={`${ids}-category`}
            value={filters.categoryId ?? ''}
            onChange={(e) => set('category', e.target.value)}
          >
            <option value="">All</option>
            <option value="none">Uncategorized</option>
            <optgroup label="Expenses">
              {live('expense').map((c) => (
                <option key={c.id} value={c.id}>
                  {c.name}
                </option>
              ))}
            </optgroup>
            <optgroup label="Incomes">
              {live('income').map((c) => (
                <option key={c.id} value={c.id}>
                  {c.name}
                </option>
              ))}
            </optgroup>
            {archived.length > 0 && (
              <optgroup label="Archived">
                {archived.map((c) => (
                  <option key={c.id} value={c.id}>
                    {c.name}
                  </option>
                ))}
              </optgroup>
            )}
          </select>
        </Field>
        <Field label="Search" id={`${ids}-q`}>
          <input
            id={`${ids}-q`}
            type="search"
            placeholder="Description or note"
            value={text}
            onChange={(e) => setText(e.target.value)}
          />
        </Field>
      </div>
      {!isPending && rows.length === 0 && (
        <p className="muted">{filtered ? 'Nothing matches these filters.' : 'No transactions yet.'}</p>
      )}
      {rows.length > 0 && <TransactionRows rows={rows} label="Transactions" byMonth onOpen={onOpen} />}
      {data && data.total > rows.length && (
        <div className="row show-more">
          <button type="button" className="secondary" onClick={() => setMore({ key, limit: limit + PAGE })}>
            Show more
          </button>
          <span className="small muted">
            Showing {rows.length.toLocaleString()} of {data.total.toLocaleString()}
          </span>
        </div>
      )}
    </>
  );
}
