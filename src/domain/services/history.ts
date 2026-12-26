import type { DateRange } from '../repositories';
import type { Habit, ISODate, ISOMonth } from '../types';
import { addMonths, endOfMonth, intersect, monthOf } from './dates';
import { measureOf, type Measure } from './measure';
import { expectedForWeek, scheduledDays, weeksOf, type WeekStart } from './schedule';
import { computeStats, longestRun, type HabitStats } from './stats';
import type { ValuesByDate } from './targets';

/**
 * A habit's whole history (HIST, V2.0 design §2.3): its lifetime year by year, best and
 * worst months, and records. Plain data only (NFR-23).
 */

/** A month or day needs this many logged days (yes/no: scheduled days) to be ranked. */
export const MIN_MONTH_BASIS = 10;

type HistoryHabit = Pick<Habit, 'type' | 'frequency' | 'startDate' | 'endDate' | 'archivedAt' | 'target'>;
interface Opts {
  weekStart: WeekStart;
  today: ISODate;
}

/**
 * From the start date to the end date, or to the day it was archived, or to today (HIST-5).
 * Null for a habit that starts in the future.
 */
export function lifetime(
  habit: Pick<Habit, 'startDate' | 'endDate' | 'archivedAt'>,
  today: ISODate,
): DateRange | null {
  const ends = [habit.endDate, habit.archivedAt?.slice(0, 10), today].filter((d): d is ISODate => !!d);
  const to = ends.reduce((a, b) => (b < a ? b : a));
  return habit.startDate <= to ? { from: habit.startDate, to } : null;
}

/**
 * Whether a higher value is better (HIST-3, HIST-4): true for an "at least" target, false
 * for "at most" (fewer coffees is better), null without a target (no better or worse).
 */
export const betterIsHigher = (habit: Pick<Habit, 'target'>): boolean | null =>
  habit.target ? habit.target.op === 'at_least' : null;

export interface YearSummary {
  year: number;
  range: DateRange;
  stats: HabitStats;
  /** Set when the lifetime starts after January 1 ("from Mar 14"). */
  partialFrom?: ISODate;
  /** Set when the year isn't over or the lifetime ended before December 31 ("so far"). */
  partialTo?: ISODate;
}

/** HIST-2: one summary per calendar year of the lifetime, newest first. */
export function yearSummaries(habit: HistoryHabit, values: ValuesByDate, opts: Opts): YearSummary[] {
  const life = lifetime(habit, opts.today);
  if (!life) return [];
  const out: YearSummary[] = [];
  for (let y = Number(life.to.slice(0, 4)); y >= Number(life.from.slice(0, 4)); y--) {
    const jan1 = `${y}-01-01`;
    const dec31 = `${y}-12-31`;
    const range = intersect(life, { from: jan1, to: dec31 })!;
    out.push({
      year: y,
      range,
      stats: computeStats(habit, values, range, opts),
      ...(range.from > jan1 ? { partialFrom: range.from } : {}),
      ...(range.to < dec31 ? { partialTo: range.to } : {}),
    });
  }
  return out;
}

/**
 * Values split by month, so a month's measure reads only that month instead of the whole
 * history (the stats scan every value they're given).
 */
export function valuesByMonth(values: ValuesByDate): Map<ISOMonth, Map<ISODate, number>> {
  const out = new Map<ISOMonth, Map<ISODate, number>>();
  for (const [d, v] of values) {
    const m = monthOf(d);
    let bucket = out.get(m);
    if (!bucket) out.set(m, (bucket = new Map()));
    bucket.set(d, v);
  }
  return out;
}

/** The values of the months `from` to `to`, from {@link valuesByMonth}. */
export function valuesOfMonths(
  byMonth: ReadonlyMap<ISOMonth, ValuesByDate>,
  from: ISOMonth,
  to: ISOMonth,
): ValuesByDate {
  if (from === to) return byMonth.get(from) ?? EMPTY;
  const out = new Map<ISODate, number>();
  for (let m = from; m <= to; m = addMonths(m, 1))
    for (const [d, v] of byMonth.get(m) ?? EMPTY) out.set(d, v);
  return out;
}
const EMPTY: ValuesByDate = new Map();

/** The measure of every month of the lifetime, oldest first (clipped to the lifetime). */
export function monthMeasures(
  habit: HistoryHabit,
  values: ValuesByDate,
  opts: Opts,
  byMonth: ReadonlyMap<ISOMonth, ValuesByDate> = valuesByMonth(values),
): { month: ISOMonth; range: DateRange; measure: Measure }[] {
  const life = lifetime(habit, opts.today);
  if (!life) return [];
  const out: { month: ISOMonth; range: DateRange; measure: Measure }[] = [];
  for (let m = monthOf(life.from); m <= monthOf(life.to); m = addMonths(m, 1)) {
    const range = intersect(life, { from: `${m}-01`, to: endOfMonth(`${m}-01`) })!;
    out.push({ month: m, range, measure: measureOf(habit, byMonth.get(m) ?? EMPTY, range, opts) });
  }
  return out;
}

export interface BestWorst {
  best: { month: ISOMonth; measure: Measure };
  worst: { month: ISOMonth; measure: Measure };
  /** 'highest-lowest' without a target: then `best` is the highest month, `worst` the lowest. */
  labels: 'best-worst' | 'highest-lowest';
}

/**
 * HIST-3: among months with at least {@link MIN_MONTH_BASIS} logged (or scheduled) days, the
 * best and the worst by the habit's direction. Ties go to the most recent month. Null with
 * fewer than two such months.
 */
export function bestWorstMonths(
  habit: Pick<Habit, 'target'>,
  months: readonly { month: ISOMonth; measure: Measure }[],
): BestWorst | null {
  const ranked = months.filter((m) => m.measure.basis >= MIN_MONTH_BASIS && m.measure.value !== null);
  if (ranked.length < 2) return null;
  let high = ranked[0]!;
  let low = ranked[0]!;
  for (const m of ranked) {
    if (m.measure.value! >= high.measure.value!) high = m;
    if (m.measure.value! <= low.measure.value!) low = m;
  }
  const strip = (m: (typeof ranked)[number]) => ({ month: m.month, measure: m.measure });
  const dir = betterIsHigher(habit);
  if (dir === false) return { best: strip(low), worst: strip(high), labels: 'best-worst' };
  return { best: strip(high), worst: strip(low), labels: dir === null ? 'highest-lowest' : 'best-worst' };
}

export type Records =
  | {
      kind: 'streak';
      /** The longest streak ever; null when nothing was ever done. */
      longest: { length: number; unit: 'day' | 'week'; from: ISODate; to: ISODate } | null;
    }
  | {
      kind: 'extremes';
      highest: { value: number; date: ISODate } | null;
      lowest: { value: number; date: ISODate } | null;
      /** 'best-worst' with a target: `highest` is then the best day only for "at least". */
      labels: 'best-worst' | 'highest-lowest';
    };

/**
 * HIST-4 over the lifetime. Yes/no: the longest streak with its dates, counting days, or
 * weeks for N-per-week habits. Others: the highest and lowest logged day. Ties go to the
 * most recent.
 */
export function records(habit: HistoryHabit, values: ValuesByDate, opts: Opts): Records {
  const life = lifetime(habit, opts.today);
  if (habit.type === 'boolean') {
    if (!life) return { kind: 'streak', longest: null };
    const f = habit.frequency;
    if (f.type === 'times_per_week') {
      const weeks = weeksOf(habit, life, opts.weekStart)
        .map((w) => ({ w, need: expectedForWeek(f.count, w.days.length) }))
        .filter((x) => x.need > 0);
      const run = longestRun(
        weeks.map(({ w, need }) => w.days.filter((d) => values.get(d) === 1).length >= need),
      );
      return {
        kind: 'streak',
        longest: run && {
          length: run.length,
          unit: 'week',
          from: weeks[run.start]!.w.days[0]!,
          to: weeks[run.end]!.w.days.at(-1)!,
        },
      };
    }
    const days = scheduledDays(habit, life);
    const run = longestRun(days.map((d) => values.get(d) === 1));
    return {
      kind: 'streak',
      longest: run && { length: run.length, unit: 'day', from: days[run.start]!, to: days[run.end]! },
    };
  }
  let highest: { value: number; date: ISODate } | null = null;
  let lowest: { value: number; date: ISODate } | null = null;
  if (life) {
    const days = [...values.entries()]
      .filter(([d]) => d >= life.from && d <= life.to)
      .sort(([a], [b]) => (a < b ? -1 : 1));
    for (const [date, value] of days) {
      if (!highest || value >= highest.value) highest = { value, date };
      if (!lowest || value <= lowest.value) lowest = { value, date };
    }
  }
  return {
    kind: 'extremes',
    highest,
    lowest,
    labels: betterIsHigher(habit) === null ? 'highest-lowest' : 'best-worst',
  };
}
