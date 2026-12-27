import { leftText, STATUS_TEXT } from './budgetText';
import { useBudgetMonth, useMoneyCategories } from './hooks';
import type { BudgetInMonth } from '@/domain/services/budgets';
import { formatAmount } from '@/domain/services/money';
import type { ISOMonth } from '@/domain/types';

const MONTH = new Intl.DateTimeFormat('en-US', { month: 'long', timeZone: 'UTC' });
const RANK = { over: 0, near: 1, on_track: 2 } as const;
/** Worst first: over, then near limit; the larger share spent first within each. */
const worstFirst = (a: BudgetInMonth, b: BudgetInMonth) =>
  RANK[a.status] - RANK[b.status] ||
  b.state.spent * Math.max(a.state.available, 1) - a.state.spent * Math.max(b.state.available, 1);

/** "$564.58 left of $2,500.00", or "over by $12.40". */
const line = ({ state }: BudgetInMonth) =>
  state.left < 0 ? leftText(state) : `${leftText(state)} of ${formatAmount(state.available)}`;

/**
 * The Overview's Budgets section (BUD-9, design §4.2): the total budget, then the category
 * budgets near their limit or over, worst first. Hidden while no budget is set.
 */
export function BudgetsSummary({ month, onSeeAll }: { month: ISOMonth; onSeeAll(): void }) {
  const { budgets } = useBudgetMonth(month);
  const categories = useMoneyCategories().data;
  if (budgets.length === 0 || !categories) return null;
  const total = budgets.find((b) => b.budget.categoryId === null);
  const flagged = budgets
    .filter((b) => b.budget.categoryId !== null && b.status !== 'on_track')
    .sort(worstFirst);
  const nameOf = (b: BudgetInMonth) =>
    b.budget.categoryId === null
      ? 'Total budget'
      : (categories.find((c) => c.id === b.budget.categoryId)?.name ?? 'Category');
  const monthName = MONTH.format(new Date(`${month}-01T00:00:00Z`));

  return (
    <section className="stack-sm" aria-labelledby="money-budgets">
      <div className="section-head">
        <h2 id="money-budgets">Budgets · {monthName}</h2>
        <button type="button" className="link-button" onClick={onSeeAll}>
          See all budgets →
        </button>
      </div>
      <ul className="plain list budget-summary" aria-labelledby="money-budgets">
        {[...(total ? [total] : []), ...flagged].map((b) => {
          const st = STATUS_TEXT[b.status];
          return (
            <li key={b.budget.id} className={`list-row budget-${b.status}`}>
              <span className="grow">{nameOf(b)}</span>
              <span className="num">{line(b)}</span>
              <span className="budget-status">
                <span aria-hidden>{st.symbol}</span> {st.label}
              </span>
            </li>
          );
        })}
      </ul>
      {flagged.length === 0 && budgets.some((b) => b.budget.categoryId !== null) && (
        <p className="muted small">All other budgets on track</p>
      )}
    </section>
  );
}
