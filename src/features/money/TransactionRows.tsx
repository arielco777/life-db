import { useAccounts, useMoneyCategories } from './hooks';
import { monthLabel, signedAmount } from './labels';
import { formatAmount } from '@/domain/services/money';
import { monthOf } from '@/domain/services/dates';
import type { Cents, Transaction } from '@/domain/types';
import { useFormatDate } from '@/features/settings/hooks';

type Row = Transaction & { balanceAfter?: Cents };

/** Names for a transaction's parts, from the cached accounts and categories. */
function useNames() {
  const accounts = new Map((useAccounts().data ?? []).map((a) => [a.id, a.name]));
  const categories = new Map((useMoneyCategories().data ?? []).map((c) => [c.id, c.name]));
  return {
    category: (t: Transaction) =>
      t.type === 'transfer'
        ? 'Transfer'
        : t.categoryId
          ? (categories.get(t.categoryId) ?? '')
          : 'Uncategorized',
    account: (t: Transaction) =>
      t.type === 'transfer'
        ? `${accounts.get(t.accountId) ?? ''} → ${accounts.get(t.toAccountId!) ?? ''}`
        : (accounts.get(t.accountId) ?? ''),
  };
}

/**
 * Transactions as rows (MNY-9): date, description (or the category's name), a *Recurring*
 * marker, category, account (*From → To* for transfers) and the signed amount; with
 * `balance`, the running balance too (MNY-5). Each row is a button that opens the dialog,
 * named by the whole row.
 */
export function TransactionRows({
  rows,
  label,
  byMonth,
  balance,
  onOpen,
}: {
  rows: Row[];
  label: string;
  /** Under a heading per month (the Transactions tab). */
  byMonth?: boolean;
  balance?: boolean;
  onOpen(t: Transaction): void;
}) {
  const names = useNames();
  const fmt = useFormatDate();
  const list = (items: Row[], aria: string) => (
    <ul className="plain tx-list" aria-label={aria}>
      {items.map((t) => {
        const category = names.category(t);
        const title = t.description ?? category;
        const parts = [
          fmt(t.date, false),
          title,
          t.recurringId ? 'Recurring' : null,
          title === category ? null : category,
          names.account(t),
          signedAmount(t),
          balance && t.balanceAfter !== undefined ? `balance ${formatAmount(t.balanceAfter)}` : null,
        ].filter(Boolean);
        return (
          <li key={t.id}>
            <button type="button" className="tx-row" aria-label={parts.join(', ')} onClick={() => onOpen(t)}>
              <span className="tx-date">{fmt(t.date, false)}</span>
              <span className="tx-title">
                {title}
                {t.recurringId && <span className="tx-marker">Recurring</span>}
              </span>
              <span className="tx-category muted">{title === category ? '' : category}</span>
              <span className="tx-account muted">{names.account(t)}</span>
              <span className="tx-amount">{signedAmount(t)}</span>
              {balance && <span className="tx-balance muted">{formatAmount(t.balanceAfter ?? 0)}</span>}
            </button>
          </li>
        );
      })}
    </ul>
  );
  if (!byMonth) return list(rows, label);
  const months: [string, Row[]][] = [];
  for (const t of rows) {
    const m = monthOf(t.date);
    if (months.at(-1)?.[0] !== m) months.push([m, []]);
    months.at(-1)![1].push(t);
  }
  return (
    <div className="stack">
      {months.map(([m, items]) => (
        <section key={m} className="stack-sm" aria-labelledby={`tx-${m}`}>
          <h2 id={`tx-${m}`} className="tx-month">
            {monthLabel(m)}
          </h2>
          {list(items, `${label}, ${monthLabel(m)}`)}
        </section>
      ))}
    </div>
  );
}
