import { useId, useMemo, useState } from 'react';
import { Link } from 'react-router-dom';
import { useGoalActions } from './hooks';
import { addDays } from '@/domain/services/dates';
import { measureOf } from '@/domain/services/measure';
import { valuesByHabit, type ValuesByDate } from '@/domain/services/targets';
import { RECENT_DAYS, trendOf, trendStart } from '@/domain/services/trends';
import type { Goal, Habit } from '@/domain/types';
import { measurePhrase, trendFromText } from '@/features/analytics/trendText';
import { useEntries } from '@/features/habits/entryHooks';
import { useHabits } from '@/features/habits/hooks';
import { useSettings, useToday } from '@/features/settings/hooks';

const EMPTY: ValuesByDate = new Map();

/**
 * Habits that help with the goal (tasks 11.6, GOAL-5), plus linking and unlinking. Each
 * shows its last 30 days and its trend, with a link to its history (PACE-7). Archived
 * habits come last, marked, without numbers. A habit can serve several goals.
 */
export function LinkedHabits({ goal }: { goal: Goal }) {
  const ids = useId();
  const today = useToday();
  const { week_start } = useSettings();
  const { data: habits = [] } = useHabits();
  const { setHabits } = useGoalActions();
  const linked = goal.habitIds
    .map((id) => habits.find((h) => h.id === id))
    .filter((h): h is Habit => !!h)
    .sort((a, b) => Number(!!a.archivedAt) - Number(!!b.archivedAt));
  const range = useMemo(() => ({ from: trendStart(today), to: today }), [today]);
  const { data: entries } = useEntries(range, goal.habitIds);
  const byHabit = useMemo(() => valuesByHabit(entries ?? []), [entries]);
  const linkable = habits.filter((h) => !h.archivedAt && !goal.habitIds.includes(h.id));
  const [pick, setPick] = useState('');

  const recent = { from: addDays(today, -(RECENT_DAYS - 1)), to: today };
  const numbers = (h: Habit) => {
    const values = byHabit.get(h.id) ?? EMPTY;
    const opts = { weekStart: week_start, today };
    const measure = measurePhrase(h, measureOf(h, values, recent, opts).value);
    const trend = entries ? trendFromText(h, trendOf(h, values, today, { weekStart: week_start })) : null;
    return { measure: `${measure} (${RECENT_DAYS} days)`, trend };
  };

  return (
    <section className="stack-sm" aria-labelledby={`${ids}-heading`}>
      <h2 id={`${ids}-heading`}>Habits</h2>
      {linked.length === 0 ? (
        <p className="small muted">
          Link the habits that move this goal forward, e.g. “Study French” for “Learn French”.
        </p>
      ) : (
        <ul className="plain list" aria-label="Linked habits">
          {linked.map((h) => {
            const n = h.archivedAt ? null : numbers(h);
            return (
              <li key={h.id} className="list-row">
                <span className="grow stack-xs">
                  <span>
                    <Link to={`/habits/${h.id}`} className="habit-name">
                      {h.name}
                    </Link>
                    {h.archivedAt && <span className="muted"> (archived)</span>}
                  </span>
                  {n && (
                    <span className="small muted">{[n.measure, n.trend].filter(Boolean).join(' · ')}</span>
                  )}
                </span>
                {n && (
                  <Link to={`/habits/${h.id}#history`} className="small" aria-label={`${h.name}: history`}>
                    History →
                  </Link>
                )}
                <button
                  type="button"
                  className="secondary small-button"
                  aria-label={`Unlink ${h.name}`}
                  onClick={() =>
                    setHabits.mutate({ goalId: goal.id, habitIds: goal.habitIds.filter((x) => x !== h.id) })
                  }
                >
                  Unlink
                </button>
              </li>
            );
          })}
        </ul>
      )}
      {linkable.length > 0 && (
        <form
          className="row"
          onSubmit={(e) => {
            e.preventDefault();
            if (!pick) return;
            setHabits.mutate(
              { goalId: goal.id, habitIds: [...goal.habitIds, pick] },
              { onSuccess: () => setPick('') },
            );
          }}
        >
          <select aria-label="Habit to link" value={pick} onChange={(e) => setPick(e.target.value)}>
            <option value="">Choose a habit…</option>
            {linkable.map((h) => (
              <option key={h.id} value={h.id}>
                {h.name}
              </option>
            ))}
          </select>
          <button type="submit" className="secondary" disabled={!pick || setHabits.isPending}>
            Link habit
          </button>
        </form>
      )}
    </section>
  );
}
