import { memo, useEffect, useMemo, useSyncExternalStore } from 'react';
import { Link } from 'react-router-dom';
import { useGoals } from './hooks';
import { ProgressBar } from './ProgressBar';
import { monthOf } from '@/domain/services/dates';
import { dayGoals } from '@/domain/services/dayGoals';
import { formatValue } from '@/domain/services/format';
import { isDoneValue, isRestDay, isScheduled } from '@/domain/services/schedule';
import type { ValuesByDate } from '@/domain/services/targets';
import type { Goal, Habit, ISODate, UUID } from '@/domain/types';

/** How many goals show before "Show N more goals" (DAY-6). */
export const DAY_GOALS_SHOWN = 5;

/** How a linked habit stands on the day, in words: its value, or why there isn't one. */
function habitStatus(habit: Habit, value: number | undefined, date: ISODate) {
  if (value !== undefined) return { text: formatValue(habit, value), done: isDoneValue(habit, value) };
  if (isRestDay(habit, date)) return { text: 'Rest day', done: false };
  if (!isScheduled(habit, date)) return { text: 'Not scheduled', done: false };
  return { text: 'Not logged', done: false };
}

// DAY-6: expanded or not, for the session. It survives day switches and resets on restart.
let expandedForSession = false;
const listeners = new Set<() => void>();
const expandedStore = {
  subscribe(onChange: () => void) {
    listeners.add(onChange);
    return () => listeners.delete(onChange);
  },
  get: () => expandedForSession,
  set(value: boolean) {
    expandedForSession = value;
    for (const l of listeners) l();
  },
};

/** Tests only: called after each goal row renders, with its goal ID (DAY-7). */
let rowRenderProbe: ((goalId: UUID) => void) | null = null;
export function setDayGoalRowProbe(probe: ((goalId: UUID) => void) | null) {
  rowRenderProbe = probe;
}
/** Tests only: back to collapsed, as after a restart. */
export function resetDayGoalsExpanded() {
  expandedStore.set(false);
}

interface RowProps {
  goal: Goal;
  /** The row's linked habits on the date. */
  habits: readonly Habit[];
  /** Each habit's value on the date, same order. */
  values: readonly (number | undefined)[];
  date: ISODate;
}

const sameItems = <T,>(a: readonly T[], b: readonly T[]) =>
  a.length === b.length && a.every((x, i) => x === b[i]);

/** DAY-7: a row re-renders only when its goal, date, habits or their values change. */
const rowPropsEqual = (a: RowProps, b: RowProps) =>
  a.goal === b.goal && a.date === b.date && sameItems(a.habits, b.habits) && sameItems(a.values, b.values);

const DayGoalRow = memo(function DayGoalRow({ goal, habits, values, date }: RowProps) {
  useEffect(() => {
    rowRenderProbe?.(goal.id);
  });
  return (
    <li className="list-row goal-row">
      <span className="grow stack-xs">
        <Link to={`/goals/${goal.id}`} className="habit-name">
          {goal.title}
        </Link>
        <ul className="plain small goal-habits" aria-label={`Habits for ${goal.title}`}>
          {habits.map((h, i) => {
            const s = habitStatus(h, values[i], date);
            return (
              <li key={h.id} className={s.done ? undefined : 'muted'}>
                {h.name}: {s.text}
              </li>
            );
          })}
        </ul>
      </span>
      <ProgressBar goal={goal} label={`${goal.title} progress`} />
    </li>
  );
}, rowPropsEqual);

/**
 * The daily view's goals section (tasks 11.8, DAY-1 §4, GOAL-5, DAY-6, DAY-7): active goals
 * that have habits on this day, with each habit's status for the day. The 5 most relevant
 * show; the rest are mounted only on request. Habits are logged in the habits section above,
 * so this only reports.
 */
export function DayGoals({
  date,
  habits,
  valuesByHabit,
}: {
  date: ISODate;
  habits: Habit[];
  valuesByHabit: ReadonlyMap<UUID, ValuesByDate>;
}) {
  const { data: goals } = useGoals();
  const expanded = useSyncExternalStore(expandedStore.subscribe, expandedStore.get);
  const byId = useMemo(() => new Map(habits.map((h) => [h.id, h])), [habits]);
  // Doesn't depend on the day's values, so a save doesn't rebuild it.
  const list = useMemo(() => dayGoals(goals ?? [], habits, monthOf(date)), [goals, habits, date]);
  if (list.length === 0) return null;

  const more = list.length - DAY_GOALS_SHOWN;
  const collapsed = more > 0 && !expanded;
  const shown = collapsed ? list.slice(0, DAY_GOALS_SHOWN) : list;

  return (
    <section className="day-section" aria-labelledby="day-goals">
      <h2 id="day-goals" className="section-title">
        Goals{collapsed && ` (${DAY_GOALS_SHOWN} of ${list.length})`}
      </h2>
      <ul id="day-goals-list" className="plain list" aria-label="Goals">
        {shown.map(({ goal, habitIds }) => {
          const linked = habitIds.map((id) => byId.get(id)!);
          return (
            <DayGoalRow
              key={goal.id}
              goal={goal}
              habits={linked}
              values={linked.map((h) => valuesByHabit.get(h.id)?.get(date))}
              date={date}
            />
          );
        })}
      </ul>
      {more > 0 && (
        <button
          type="button"
          className="secondary small-button"
          aria-expanded={expanded}
          aria-controls="day-goals-list"
          onClick={() => expandedStore.set(!expanded)}
        >
          {expanded ? 'Show fewer goals' : `Show ${more} more goals`}
        </button>
      )}
    </section>
  );
}
