import type { Cents, GoalProgressPoint, ISODate, UUID } from '../types';
import { addDays } from './dates';

/**
 * Savings goals (V1.3.2 design §3.3, SAV-1..3): progress is the linked accounts' balance, in
 * dollars for `pace.ts` (which works in goal units). Nothing is stored: the history comes from
 * the accounts' transactions, so editing a past one changes it.
 */

/** SAV-1: the linked accounts' total balance today. */
export const accountGoalCents = (accountIds: readonly UUID[], balances: ReadonlyMap<UUID, Cents>): Cents =>
  accountIds.reduce((sum, id) => sum + (balances.get(id) ?? 0), 0);

/**
 * SAV-3: the linked accounts' total at the end of the goal's start day, then at the end of
 * each later day with a change (and the day before it), up to today; from today's total backwards (transactions are
 * never after today). Points have `mode: 'account'`, for `amountSeries`.
 */
export function accountGoalSeries(
  goalId: UUID,
  nowCents: Cents,
  dailyChanges: readonly { date: ISODate; cents: Cents }[],
  start: ISODate,
  today: ISODate,
): GoalProgressPoint[] {
  const byDay = new Map<ISODate, Cents>();
  for (const c of dailyChanges) if (c.date <= today) byDay.set(c.date, (byDay.get(c.date) ?? 0) + c.cents);
  const from = start < today ? start : today;
  const days = [...byDay.keys()].filter((d) => d > from).sort();
  // The balance at the end of a day is today's minus every change after it. The balance is
  // flat between changes, so each change also gets a point the day before it with the old
  // balance: interpolating between points (pace) then follows the steps.
  let balance = nowCents;
  const points: GoalProgressPoint[] = [];
  for (let i = days.length - 1; i >= 0; i--) {
    const day = days[i]!;
    points.push({ goalId, mode: 'account', date: day, value: balance / 100 });
    balance -= byDay.get(day)!;
    const before = addDays(day, -1);
    const previous = i > 0 ? days[i - 1]! : from;
    if (before > previous) points.push({ goalId, mode: 'account', date: before, value: balance / 100 });
  }
  points.push({ goalId, mode: 'account', date: from, value: balance / 100 });
  return points.reverse();
}
