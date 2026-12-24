import type { Goal, Habit, ISOMonth, Priority, UUID } from '../types';

/**
 * The daily view's goals (DAY-6, V1.2.4 design §2): active goals with a linked habit active on
 * the date, most relevant first. Pure, so the component only slices the result.
 */
export interface DayGoal {
  goal: Goal;
  /** The goal's linked habits that are active on the date, in the goal's order. */
  habitIds: UUID[];
}

const PRIORITY_RANK: Record<Priority, number> = { high: 0, medium: 1, low: 2 };

/** Goals marked for `month` first, then priority (high to low), then the goals' own order. */
export function dayGoals(
  goals: readonly Goal[],
  habitsOnDay: readonly Pick<Habit, 'id'>[],
  month: ISOMonth,
): DayGoal[] {
  const onDay = new Set(habitsOnDay.map((h) => h.id));
  return goals
    .filter((g) => g.status === 'active')
    .map((g) => ({ goal: g, habitIds: g.habitIds.filter((id) => onDay.has(id)) }))
    .filter((x) => x.habitIds.length > 0)
    .sort(
      (a, b) =>
        Number(!a.goal.months.includes(month)) - Number(!b.goal.months.includes(month)) ||
        PRIORITY_RANK[a.goal.priority] - PRIORITY_RANK[b.goal.priority] ||
        a.goal.sortOrder - b.goal.sortOrder,
    );
}
