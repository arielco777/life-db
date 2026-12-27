import type { BudgetMonthState, BudgetStatus } from '@/domain/services/budgets';
import { formatAmount } from '@/domain/services/money';
import type { Cents, ISOMonth } from '@/domain/types';

/** BUD-7: statuses are words with a symbol, never color alone. */
export const STATUS_TEXT: Record<BudgetStatus, { symbol: string; label: string }> = {
  on_track: { symbol: '●', label: 'On track' },
  near: { symbol: '▲', label: 'Near limit' },
  over: { symbol: '✕', label: 'Over' },
};

/** "$564.58 left" or "over by $12.40". */
export const leftText = (s: Pick<BudgetMonthState, 'left'>): string =>
  s.left < 0 ? `over by ${formatAmount(-s.left)}` : `${formatAmount(s.left)} left`;

/** "$512.40 of $600.00". */
export const spentOfText = (s: Pick<BudgetMonthState, 'spent' | 'available'>): string =>
  `${formatAmount(s.spent)} of ${formatAmount(s.available)}`;

/** "including $120.00 carried over", or nothing without a carry-over. */
export const carriedText = (s: Pick<BudgetMonthState, 'carryOver'>): string | null =>
  s.carryOver === 0 ? null : `including ${formatAmount(s.carryOver)} carried over`;

/** The bar's filled share, 0 to 1. Nothing available is a full bar once anything is spent. */
export function barShare(s: Pick<BudgetMonthState, 'spent' | 'available'>): number {
  if (s.available <= 0) return s.spent > 0 || s.available < 0 ? 1 : 0;
  return Math.min(1, s.spent / s.available);
}

const MONTH = new Intl.DateTimeFormat('en-US', { month: 'long', timeZone: 'UTC' });
const monthName = (m: ISOMonth) => MONTH.format(new Date(`${m}-01T00:00:00Z`));

/**
 * BUD-11: one toast for every budget a save pushed over. `name` null is the total budget:
 * "Dining out is over budget for December by $12.40." / "Your total budget is over for
 * December by $30.00."
 */
export function overBudgetText(went: { name: string | null; month: ISOMonth; overBy: Cents }[]): string {
  return went
    .map(({ name, month, overBy }) =>
      name === null
        ? `Your total budget is over for ${monthName(month)} by ${formatAmount(overBy)}.`
        : `${name} is over budget for ${monthName(month)} by ${formatAmount(overBy)}.`,
    )
    .join(' ');
}

/** BUD-12: "1 budget over", "2 budgets over". */
export const overText = (n: number): string => (n === 1 ? '1 budget over' : `${n} budgets over`);
