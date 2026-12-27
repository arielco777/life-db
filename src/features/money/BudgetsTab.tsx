import { useState, type ReactNode } from 'react';
import { Link } from 'react-router-dom';
import { BudgetDialog } from './BudgetDialog';
import { barShare, carriedText, leftText, spentOfText, STATUS_TEXT } from './budgetText';
import { useBudgetMonth, useBudgets, useMoneyCategories, useMonthTotals, useRecurringItems } from './hooks';
import { monthLabel } from './labels';
import { committed, firstMonth, type BudgetInMonth } from '@/domain/services/budgets';
import { addMonths, monthOf } from '@/domain/services/dates';
import { formatAmount } from '@/domain/services/money';
import type { ISOMonth, MoneyCategory, UUID } from '@/domain/types';
import { useToday } from '@/features/settings/hooks';

/** Where a category's name links: its other spending that month (BUD-8). */
const spendingLink = (month: ISOMonth, categoryId: UUID | 'none') =>
  `/money?${new URLSearchParams({ tab: 'transactions', month, category: categoryId, spending: 'other' }).toString()}`;

export const NO_BUDGETS =
  'No budgets yet. Set a monthly limit on a category, or on all your spending, to see what’s left.';

type Dialog = { editing?: { categoryId: UUID | null }; preset?: UUID } | null;

/**
 * The Budgets tab (BUD-2, BUD-7, BUD-8, design §4.1): a month picker from the first budget
 * month to next month, what recurring expenses take, then the total and each category budget
 * with what's left, and the spending no budget covers.
 */
export function BudgetsTab({ selected, onSelect }: { selected?: ISOMonth; onSelect(m: ISOMonth): void }) {
  const today = useToday();
  const current = monthOf(today);
  const next = addMonths(current, 1);
  const earliest = firstMonth(useBudgets().data?.rows ?? []);
  const first = earliest !== null && earliest < current ? earliest : current;
  const valid = (m?: string): m is ISOMonth => !!m && /^\d{4}-(0[1-9]|1[0-2])$/.test(m);
  const month = valid(selected) && selected >= first && selected <= next ? selected : current;
  const [dialog, setDialog] = useState<Dialog>(null);

  return (
    <>
      <div className="section-head budget-head">
        <nav className="day-nav" aria-label="Budget month">
          <button
            type="button"
            className="secondary icon-btn"
            aria-label="Previous month"
            disabled={month <= first}
            onClick={() => onSelect(addMonths(month, -1))}
          >
            ‹
          </button>
          <h2 className="budget-month" aria-live="polite">
            {monthLabel(month)}
          </h2>
          <button
            type="button"
            className="secondary icon-btn"
            aria-label="Next month"
            disabled={month >= next}
            onClick={() => onSelect(addMonths(month, 1))}
          >
            ›
          </button>
        </nav>
        {month >= current && (
          <button type="button" onClick={() => setDialog({})}>
            + Set budget
          </button>
        )}
      </div>
      <BudgetMonthView
        month={month}
        onOpen={(categoryId) => setDialog({ editing: { categoryId } })}
        onSet={(preset) => setDialog(preset ? { preset } : {})}
      />
      {dialog && (
        <BudgetDialog
          month={month}
          editing={dialog.editing}
          preset={dialog.preset}
          onClose={() => setDialog(null)}
          onGoToCurrent={() => {
            setDialog(null);
            onSelect(current);
          }}
        />
      )}
    </>
  );
}

function BudgetMonthView({
  month,
  onOpen,
  onSet,
}: {
  month: ISOMonth;
  onOpen(categoryId: UUID | null): void;
  onSet(preset?: UUID): void;
}) {
  const today = useToday();
  const current = monthOf(today);
  const { loaded, budgets, all, spent } = useBudgetMonth(month);
  const categoryQuery = useMoneyCategories();
  const categories = categoryQuery.data ?? [];
  const totals = useMonthTotals(month, month).data?.[0];
  const items = useRecurringItems().data ?? [];
  const c = committed(month, today, totals, items);
  const editable = month >= current;

  if (!loaded || !categoryQuery.data) return <p className="muted">Loading…</p>;

  const total = budgets.find((b) => b.budget.categoryId === null);
  const byCategory = new Map(budgets.flatMap((b) => (b.budget.categoryId ? [[b.budget.categoryId, b]] : [])));
  const ordered = categories.flatMap((cat) => {
    const b = byCategory.get(cat.id);
    return b ? [{ cat, b }] : [];
  });
  const categorySum = ordered.reduce((sum, { b }) => sum + b.state.amountCents, 0);
  const notBudgeted = spent
    .filter((s) => s.cents > 0 && (s.categoryId === null || !byCategory.has(s.categoryId)))
    .map((s) => ({ s, cat: categories.find((x) => x.id === s.categoryId) }))
    .sort((a, b) => (a.cat?.sortOrder ?? Infinity) - (b.cat?.sortOrder ?? Infinity));

  return (
    <>
      <section className="stack-sm" aria-label="Committed">
        <p className="budget-committed">
          Income {formatAmount(c.income)} · recurring {formatAmount(c.recurring)}
          {month === current && c.stillDue > 0 && ` (of which ${formatAmount(c.stillDue)} still due)`} · left
          after recurring {formatAmount(c.leftAfterRecurring)}
        </p>
        <p className="muted small">Budgets count other spending only. Recurring expenses are shown above.</p>
      </section>
      {budgets.length === 0 ? (
        <div className="card empty">
          <p>{all?.budgets.length ? `No budgets in ${monthLabel(month)}.` : NO_BUDGETS}</p>
          {editable && (
            <button type="button" onClick={() => onSet()}>
              Set budget
            </button>
          )}
        </div>
      ) : (
        <ul className="plain budget-rows" aria-label={`Budgets for ${monthLabel(month)}`}>
          {total && (
            <BudgetRow name="Total budget" entry={total} onOpen={() => onOpen(null)}>
              {categorySum > total.state.amountCents && (
                <p className="muted small budget-hint">
                  Your category budgets add up to {formatAmount(categorySum)}, more than your total budget of{' '}
                  {formatAmount(total.state.amountCents)}.
                </p>
              )}
            </BudgetRow>
          )}
          {ordered.map(({ cat, b }) => (
            <BudgetRow
              key={cat.id}
              name={cat.archivedAt ? `${cat.name} (archived)` : cat.name}
              link={spendingLink(month, cat.id)}
              entry={b}
              onOpen={() => onOpen(cat.id)}
            />
          ))}
        </ul>
      )}
      {notBudgeted.length > 0 && (
        <section className="stack-sm" aria-labelledby="budget-none">
          <h3 id="budget-none">Not budgeted</h3>
          <ul className="plain list" aria-labelledby="budget-none">
            {notBudgeted.map(({ s, cat }) => (
              <NotBudgetedRow
                key={s.categoryId ?? 'none'}
                cat={cat}
                cents={s.cents}
                month={month}
                editable={editable && !!cat && !cat.archivedAt}
                onSet={() => onSet(cat!.id)}
              />
            ))}
          </ul>
        </section>
      )}
    </>
  );
}

/** One budget: name (a link to its spending), then a button reading the whole row (NFR-44). */
function BudgetRow({
  name,
  link,
  entry,
  onOpen,
  children,
}: {
  name: string;
  link?: string;
  entry: BudgetInMonth;
  onOpen(): void;
  children?: ReactNode;
}) {
  const { state } = entry;
  const st = STATUS_TEXT[entry.status];
  const carried = carriedText(state);
  const words = [spentOfText(state), leftText(state), st.label].join(', ');
  return (
    <li className={`budget-row budget-${entry.status}`}>
      <span className="budget-name">{link ? <Link to={link}>{name}</Link> : name}</span>
      <button
        type="button"
        className="budget-open"
        aria-label={`${name}: ${words}${carried ? `, ${carried}` : ''}. Change budget`}
        onClick={onOpen}
      >
        <span className="budget-spent">
          {spentOfText(state)}
          {carried && <span className="muted small"> ({carried})</span>}
        </span>
        <span className="budget-left">{leftText(state)}</span>
        <span className="budget-track" aria-hidden>
          <span className="budget-fill" style={{ width: `${barShare(state) * 100}%` }} />
        </span>
        <span className="budget-status">
          <span aria-hidden>{st.symbol}</span> {st.label}
        </span>
      </button>
      {children}
    </li>
  );
}

function NotBudgetedRow({
  cat,
  cents,
  month,
  editable,
  onSet,
}: {
  cat?: MoneyCategory;
  cents: number;
  month: ISOMonth;
  editable: boolean;
  onSet(): void;
}) {
  return (
    <li className="list-row">
      <span className="grow">
        <Link to={spendingLink(month, cat?.id ?? 'none')}>{cat?.name ?? 'Uncategorized'}</Link>
      </span>
      <span className="num">{formatAmount(cents)}</span>
      {editable && (
        <button
          type="button"
          className="secondary"
          aria-label={`Set budget for ${cat!.name}`}
          onClick={onSet}
        >
          Set budget
        </button>
      )}
    </li>
  );
}
