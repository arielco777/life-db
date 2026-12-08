import type { DateRange } from '../repositories';
import type { Habit, ISODate, UUID } from '../types';
import { addDays } from './dates';
import { measureOf, type Measure } from './measure';
import type { WeekStart } from './schedule';
import type { ValuesByDate } from './targets';

/**
 * Trends (TRND-2, V2.0 design §2.2): the last 30 days against the 90 before them. Plain
 * data only (NFR-23), so the V4 companion can reuse it as is.
 */

export const RECENT_DAYS = 30;
export const BASELINE_DAYS = 90;
/** Logged days (yes/no: scheduled days) each window needs. */
export const MIN_BASIS = 10;
/** Changes smaller than this are "steady". */
export const STEADY_BELOW = 0.1;
/** How many habits "What changed" lists (TRND-4). */
export const WHAT_CHANGED_LIMIT = 5;

export type TrendStatus = 'up' | 'down' | 'steady' | 'not-enough-data';

export interface Trend {
  habitId: UUID;
  recent: { range: DateRange; measure: Measure };
  baseline: { range: DateRange; measure: Measure };
  status: TrendStatus;
  /** How big the change is, 0–1, comparable across habits; null without enough data. */
  score: number | null;
  /** With a target: does the change move toward it? Null without a target or when not moving. */
  towardTarget: boolean | null;
}

type TrendHabit = Pick<
  Habit,
  'id' | 'type' | 'frequency' | 'startDate' | 'endDate' | 'target' | 'ratingScale'
>;

/** The two windows, ending today. */
export function trendWindows(today: ISODate): { recent: DateRange; baseline: DateRange } {
  return {
    recent: { from: addDays(today, -(RECENT_DAYS - 1)), to: today },
    baseline: { from: addDays(today, -(RECENT_DAYS + BASELINE_DAYS - 1)), to: addDays(today, -RECENT_DAYS) },
  };
}

/** The earliest date a trend reads, for loading entries. */
export const trendStart = (today: ISODate): ISODate => trendWindows(today).baseline.from;

/** TRND-2's change score for two measures. */
export function changeScore(
  habit: Pick<Habit, 'type' | 'ratingScale'>,
  recent: number,
  baseline: number,
): number {
  const diff = Math.abs(recent - baseline);
  switch (habit.type) {
    case 'boolean':
      return diff;
    case 'rating': {
      const { min, max } = habit.ratingScale ?? { min: 1, max: 10 };
      return diff / (max - min);
    }
    default: {
      const larger = Math.max(recent, baseline);
      return larger === 0 ? 0 : diff / larger;
    }
  }
}

export function trendOf(
  habit: TrendHabit,
  values: ValuesByDate,
  today: ISODate,
  opts: { weekStart: WeekStart },
): Trend {
  const w = trendWindows(today);
  const recent = measureOf(habit, values, w.recent, { ...opts, today });
  const baseline = measureOf(habit, values, w.baseline, { ...opts, today });
  const base = {
    habitId: habit.id,
    recent: { range: w.recent, measure: recent },
    baseline: { range: w.baseline, measure: baseline },
  };
  if (
    recent.basis < MIN_BASIS ||
    baseline.basis < MIN_BASIS ||
    habit.startDate > w.baseline.from ||
    recent.value === null ||
    baseline.value === null
  )
    return { ...base, status: 'not-enough-data', score: null, towardTarget: null };

  const score = changeScore(habit, recent.value, baseline.value);
  const status: TrendStatus = score < STEADY_BELOW ? 'steady' : recent.value > baseline.value ? 'up' : 'down';
  const towardTarget =
    !habit.target || status === 'steady'
      ? null
      : habit.target.op === 'at_least'
        ? status === 'up'
        : status === 'down';
  return { ...base, status, score, towardTarget };
}

/**
 * How big the change looks in words (TRND-3): yes/no in points of completion, the others
 * relative to the baseline. `relative` is null when the baseline is 0 ("up from none").
 */
export function trendChange(
  habit: Pick<Habit, 'type'>,
  t: Trend,
): { points: number } | { relative: number | null } {
  const r = t.recent.measure.value ?? 0;
  const b = t.baseline.measure.value ?? 0;
  if (habit.type === 'boolean') return { points: Math.round((r - b) * 100) };
  return { relative: b > 0 ? (r - b) / b : null };
}

/**
 * TRND-4: the habits that changed most lately, largest change first, at most five.
 * Archived habits, steady ones and those without enough data are left out.
 */
export function whatChanged(
  habits: readonly (TrendHabit & Pick<Habit, 'archivedAt'>)[],
  valuesByHabit: ReadonlyMap<UUID, ValuesByDate>,
  today: ISODate,
  opts: { weekStart: WeekStart },
): Trend[] {
  const empty: ValuesByDate = new Map();
  return habits
    .filter((h) => !h.archivedAt)
    .map((h) => trendOf(h, valuesByHabit.get(h.id) ?? empty, today, opts))
    .filter((t) => t.status === 'up' || t.status === 'down')
    .sort((a, b) => b.score! - a.score!)
    .slice(0, WHAT_CHANGED_LIMIT);
}
