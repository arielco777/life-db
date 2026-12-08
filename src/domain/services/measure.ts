import type { DateRange } from '../repositories';
import type { Habit } from '../types';
import { computeStats, type StatsOptions } from './stats';
import type { ValuesByDate } from './targets';

/**
 * The one number that sums up a habit over a span of days (V2.0 design §2.1): what trends,
 * best and worst months and "What changed" compare. Built on `computeStats`, so it always
 * agrees with the stats on the Analytics cards.
 */
export interface Measure {
  /** Null when there is nothing to measure. */
  value: number | null;
  /** Logged days; for yes/no habits, scheduled days (what the 10-day minimum counts). */
  basis: number;
}

type MeasuredHabit = Pick<Habit, 'type' | 'frequency' | 'startDate' | 'endDate'>;

/**
 * - yes/no: completion rate (0–1) over scheduled days;
 * - number, rating: average per logged day;
 * - duration: average per active day (time spent, spread over every active day).
 */
export function measureOf(
  habit: MeasuredHabit,
  values: ValuesByDate,
  range: DateRange,
  opts: StatsOptions,
): Measure {
  const s = computeStats(habit, values, range, opts);
  switch (s.type) {
    case 'boolean':
      return { value: s.completion, basis: s.expected };
    case 'number':
    case 'rating':
      return { value: s.average, basis: s.daysLogged };
    case 'duration':
      return { value: s.daysLogged ? s.averagePerCalendarDay : null, basis: s.daysLogged };
  }
}
