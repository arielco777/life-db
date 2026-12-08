import type { DateRange } from '../repositories';
import type { Habit, ISODate } from '../types';
import {
  addDays,
  addMonths,
  eachDay,
  endOfMonth,
  endOfWeek,
  monthOf,
  rangeLength,
  startOfWeek,
} from './dates';
import type { WeekStart } from './schedule';
import { aggregate, type ValuesByDate } from './targets';

/** One bar of a habit's chart (ANL-3, ANL-7): a day, a week or a month. */
export interface Bucket {
  /** First and last day the bucket covers, clipped to the period. */
  from: ISODate;
  to: ISODate;
  /** Roll-up of the values logged in the bucket; null when nothing was logged. */
  value: number | null;
}

/** Periods longer than this are charted by week, so a year is ~53 bars instead of 365. */
export const DAILY_LIMIT = 62;
/** Periods longer than this (2 years) are charted by month (ANL-7). */
export const WEEKLY_LIMIT = 730;

export type BucketUnit = 'day' | 'week' | 'month';

/**
 * A habit's values over a period, ready to chart (ANL-3, ANL-7). One bucket per day; per
 * week (respecting the week start) when the period is longer than {@link DAILY_LIMIT}
 * days; per calendar month when it is longer than {@link WEEKLY_LIMIT}. Weeks and months
 * roll up like targets do: done days for yes/no habits, the sum for numbers and durations,
 * the average for ratings. Days after `today` are left empty.
 */
export function chartSeries(
  habit: Pick<Habit, 'type'>,
  values: ValuesByDate,
  range: DateRange,
  { weekStart, today }: { weekStart: WeekStart; today?: ISODate },
): { unit: BucketUnit; buckets: Bucket[] } {
  const known = (d: ISODate) => (!today || d <= today ? values.get(d) : undefined);
  const length = rangeLength(range);
  if (length <= DAILY_LIMIT) {
    return {
      unit: 'day',
      buckets: eachDay(range).map((d) => ({ from: d, to: d, value: known(d) ?? null })),
    };
  }
  const bucket = (start: ISODate, end: ISODate): Bucket => {
    const from = start < range.from ? range.from : start;
    const to = end > range.to ? range.to : end;
    const logged = eachDay({ from, to })
      .map(known)
      .filter((v): v is number => v !== undefined);
    return { from, to, value: logged.length ? aggregate(habit.type, logged) : null };
  };
  const buckets: Bucket[] = [];
  if (length <= WEEKLY_LIMIT) {
    for (let start = startOfWeek(range.from, weekStart); start <= range.to; start = addDays(start, 7))
      buckets.push(bucket(start, endOfWeek(start, weekStart)));
    return { unit: 'week', buckets };
  }
  for (let m = monthOf(range.from); m <= monthOf(range.to); m = addMonths(m, 1))
    buckets.push(bucket(`${m}-01`, endOfMonth(`${m}-01`)));
  return { unit: 'month', buckets };
}

/** Bars per rolling-average window, by bar size (TRND-1). */
export const ROLLING_WINDOW: Record<BucketUnit, number> = { day: 7, week: 4, month: 3 };

/**
 * The rolling average at each bar (TRND-1): the mean of the non-empty values among this bar
 * and the `window − 1` before it, or null when fewer than half the window has a value.
 */
export function rollingAverage(buckets: readonly Bucket[], window: number): (number | null)[] {
  const need = Math.ceil(window / 2);
  return buckets.map((_, i) => {
    const vals = buckets
      .slice(Math.max(0, i - window + 1), i + 1)
      .map((b) => b.value)
      .filter((v): v is number => v !== null);
    return vals.length >= need ? vals.reduce((a, b) => a + b, 0) / vals.length : null;
  });
}
