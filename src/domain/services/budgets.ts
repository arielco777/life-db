import type { Budget, BudgetMonth, Cents, ISODate, ISOMonth, RecurringItem, UUID } from '../types';
import { naturalId } from '../ids';
import { addMonths, endOfMonth, monthOf } from './dates';
import type { MonthTotal } from './money';
import { after, nextOnOrAfter } from './recurring';

/**
 * Budget rules (V1.3.1, design §3). Amounts by month, the carry-over chain, statuses and
 * committed money, as pure functions over plain data (NFR-43). Nothing here is stored:
 * carry-over is worked out from a budget's first month every time.
 */

/** A budget's natural ID (FC-5): from its category, or `'total'`. */
export const budgetId = (categoryId: UUID | null): UUID => naturalId('budget', categoryId ?? 'total');
/** A budget month row's natural ID: from its budget and month. */
export const budgetMonthId = (id: UUID, fromMonth: ISOMonth): UUID =>
  naturalId('budget_month', id, fromMonth);

/** One budget in one month (BUD-6). */
export interface BudgetMonthState {
  amountCents: Cents;
  /** What last month left (or overspent, negative); 0 without carry over. */
  carryOver: Cents;
  available: Cents;
  spent: Cents;
  /** Below zero, the budget is over. */
  left: Cents;
}

export type BudgetStatus = 'on_track' | 'near' | 'over';

/** One (expense category, month)'s other spending; `categoryId` null is Uncategorized. */
export interface SpentByCategory {
  categoryId: UUID | null;
  month: ISOMonth;
  cents: Cents;
}

/**
 * BUD-3: the amount and carry over in force in `month`: the row with the latest `fromMonth`
 * on or before it. Null before the first row, and from a removal (null amount) on.
 */
export function amountFor(
  rows: readonly Pick<BudgetMonth, 'fromMonth' | 'amountCents' | 'carryOver'>[],
  month: ISOMonth,
): { amountCents: Cents; carryOver: boolean } | null {
  let found: (typeof rows)[number] | undefined;
  for (const r of rows) if (r.fromMonth <= month && (!found || r.fromMonth > found.fromMonth)) found = r;
  return found && found.amountCents !== null
    ? { amountCents: found.amountCents, carryOver: found.carryOver }
    : null;
}

/** The first month any of the rows applies from, or null. */
export const firstMonth = (rows: readonly Pick<BudgetMonth, 'fromMonth'>[]): ISOMonth | null =>
  rows.reduce<ISOMonth | null>((min, r) => (min === null || r.fromMonth < min ? r.fromMonth : min), null);

/**
 * BUD-6: one budget's state in every month it exists, from its first row to `upTo`. Carry-over
 * is last month's `left` when the budget existed last month with carry over on and has it on
 * this month; anything else breaks the chain.
 */
export function budgetMonths(
  rows: readonly Pick<BudgetMonth, 'fromMonth' | 'amountCents' | 'carryOver'>[],
  spentByMonth: ReadonlyMap<ISOMonth, Cents>,
  upTo: ISOMonth,
): Map<ISOMonth, BudgetMonthState> {
  const out = new Map<ISOMonth, BudgetMonthState>();
  const start = firstMonth(rows);
  if (start === null) return out;
  let previous: { carryOver: boolean; left: Cents } | null = null;
  for (let m = start; m <= upTo; m = addMonths(m, 1)) {
    const now = amountFor(rows, m);
    if (!now) {
      previous = null;
      continue;
    }
    const carryOver: Cents = now.carryOver && previous?.carryOver ? previous.left : 0;
    const available = now.amountCents + carryOver;
    const spent = spentByMonth.get(m) ?? 0;
    const state: BudgetMonthState = {
      amountCents: now.amountCents,
      carryOver,
      available,
      spent,
      left: available - spent,
    };
    out.set(m, state);
    previous = { carryOver: now.carryOver, left: state.left };
  }
  return out;
}

/**
 * BUD-7: over when more than available is spent, or when available is zero or less and
 * anything is spent (or available is below zero); near limit from 80%; else on track.
 */
export function status({ available, spent }: Pick<BudgetMonthState, 'available' | 'spent'>): BudgetStatus {
  if (spent > available || (available <= 0 && (spent > 0 || available < 0))) return 'over';
  if (spent * 5 >= available * 4) return 'near';
  return 'on_track';
}

/** BUD-5: a budget's spent amount by month: its category's, or everything for the total. */
export function spentFor(categoryId: UUID | null, spent: readonly SpentByCategory[]): Map<ISOMonth, Cents> {
  const out = new Map<ISOMonth, Cents>();
  for (const s of spent) {
    if (categoryId !== null && s.categoryId !== categoryId) continue;
    out.set(s.month, (out.get(s.month) ?? 0) + s.cents);
  }
  return out;
}

/** Each budget's month rows. */
export function rowsByBudget<R extends Pick<BudgetMonth, 'budgetId'>>(rows: readonly R[]): Map<UUID, R[]> {
  const out = new Map<UUID, R[]>();
  for (const r of rows) {
    const list = out.get(r.budgetId);
    if (list) list.push(r);
    else out.set(r.budgetId, [r]);
  }
  return out;
}

/** One budget's state in `month`, or none when it doesn't apply then. */
export interface BudgetInMonth {
  budget: Budget;
  state: BudgetMonthState;
  status: BudgetStatus;
}

/** Every budget that applies in `month`, with its state and status. */
export function budgetsIn(
  budgets: readonly Budget[],
  rows: readonly BudgetMonth[],
  spent: readonly SpentByCategory[],
  month: ISOMonth,
): BudgetInMonth[] {
  const byBudget = rowsByBudget(rows);
  const out: BudgetInMonth[] = [];
  for (const budget of budgets) {
    const state = budgetMonths(byBudget.get(budget.id) ?? [], spentFor(budget.categoryId, spent), month).get(
      month,
    );
    if (state) out.push({ budget, state, status: status(state) });
  }
  return out;
}

/** BUD-11, BUD-12: the budgets over in `month`. */
export const overBudgets = (
  budgets: readonly Budget[],
  rows: readonly BudgetMonth[],
  spent: readonly SpentByCategory[],
  month: ISOMonth,
): UUID[] =>
  budgetsIn(budgets, rows, spent, month).flatMap((b) => (b.status === 'over' ? [b.budget.id] : []));

/** The money already promised this month (BUD-8's committed line). */
export interface Committed {
  income: Cents;
  /** Recurring expenses: those recorded this month plus {@link stillDue}. */
  recurring: Cents;
  /** The usual amounts of recurring expenses still due this month; 0 for other months. */
  stillDue: Cents;
  /** Income minus recurring. */
  leftAfterRecurring: Cents;
}

type DueSchedule = Pick<
  RecurringItem,
  'type' | 'frequency' | 'firstDate' | 'nextDue' | 'amountCents' | 'stoppedAt'
> & {
  deletedAt?: string;
};

/**
 * BUD-8: income and recurring expenses in `month`: those recorded, plus (in the current month only)
 * each live expense item's occurrences from the later of its next due date and the month's
 * start to the month's end. Earlier missed occurrences belong to their own months.
 */
export function committed(
  month: ISOMonth,
  today: ISODate,
  total: Pick<MonthTotal, 'incomeCents' | 'recurringExpenseCents'> | undefined,
  items: readonly DueSchedule[],
): Committed {
  const income = total?.incomeCents ?? 0;
  const recorded = total?.recurringExpenseCents ?? 0;
  let stillDue = 0;
  if (month === monthOf(today)) {
    const start = `${month}-01`;
    const end = endOfMonth(start);
    for (const item of items) {
      if (item.type !== 'expense' || item.stoppedAt || item.deletedAt) continue;
      let d = item.nextDue >= start ? item.nextDue : nextOnOrAfter(item, start);
      for (; d <= end; d = after(item, d)) stillDue += item.amountCents;
    }
  }
  const recurring = recorded + stillDue;
  return { income, recurring, stillDue, leftAfterRecurring: income - recurring };
}
