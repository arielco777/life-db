import type { Goal, Habit, ISODate, ISOMonth, LifeEvent, UUID } from '../types';
import { addMonths, endOfMonth, intersect, monthOf } from './dates';
import { bestWorstMonths, lifetime, monthMeasures, records, valuesByMonth, valuesOfMonths } from './history';
import { measureOf, type Measure } from './measure';
import { goalStart } from './pace';
import type { WeekStart } from './schedule';
import type { ValuesByDate } from './targets';
import { changeScore, MIN_BASIS, STEADY_BELOW } from './trends';

/**
 * The life timeline (V1.2.6, TIME-2..7, design §2): what happened, newest first. Plain data
 * only (NFR-36): the page formats it, and the V4 companion can reuse it as is.
 */

/** How many big changes a month shows (TIME-7). */
export const CHANGES_PER_MONTH = 3;
/** The months before a month that its change is measured against (TIME-7). */
export const CHANGE_BASELINE_MONTHS = 3;
/** Rounding room for the 0.10 rule: 0.60 − 0.50 is 0.0999… in floating point, and still 0.10. */
const EPSILON = 1e-9;

export type TimelineKind = 'event' | 'goal' | 'habit' | 'record' | 'change';
export const TIMELINE_KINDS: readonly TimelineKind[] = ['event', 'goal', 'habit', 'record', 'change'];

interface Common {
  categoryId?: UUID;
}

export type EventItem = Common & {
  kind: 'event';
  date: ISODate;
  eventId: UUID;
  name: string;
  from: ISODate;
  /** The last day, for an event longer than a day. */
  to?: ISODate;
  /** Still going on today. */
  ongoing: boolean;
};

export type GoalItem = Common &
  (
    | { kind: 'goal'; what: 'started' | 'completed'; date: ISODate; goalId: UUID; title: string }
    | { kind: 'goal'; what: 'milestone'; date: ISODate; goalId: UUID; title: string; milestone: string }
  );

export type HabitItem = Common & {
  kind: 'habit';
  what: 'started' | 'ended' | 'archived';
  date: ISODate;
  habitId: UUID;
  name: string;
};

export type RecordItem = Common &
  (
    | {
        kind: 'record';
        what: 'streak';
        date: ISODate;
        habitId: UUID;
        length: number;
        unit: 'day' | 'week';
        from: ISODate;
      }
    | { kind: 'record'; what: 'day'; label: 'best' | 'highest'; date: ISODate; habitId: UUID; value: number }
    | {
        kind: 'record';
        what: 'month';
        label: 'best' | 'highest';
        month: ISOMonth;
        habitId: UUID;
        measure: number;
      }
  );

export type ChangeItem = Common & {
  kind: 'change';
  month: ISOMonth;
  habitId: UUID;
  /** The month's measure. */
  value: number;
  /** The measure over the 3 months before. */
  baseline: number;
  /** TRND-2's change score, 0–1. */
  score: number;
  direction: 'up' | 'down';
  /** With a target: does the change move toward it? Null without a target. */
  towardTarget: boolean | null;
};

export type TimelineItem = EventItem | GoalItem | HabitItem | RecordItem | ChangeItem;

export type TimelineHabit = Pick<
  Habit,
  | 'id'
  | 'name'
  | 'type'
  | 'frequency'
  | 'startDate'
  | 'endDate'
  | 'archivedAt'
  | 'target'
  | 'ratingScale'
  | 'categoryId'
  | 'sortOrder'
>;
export type TimelineGoal = Pick<
  Goal,
  'id' | 'title' | 'categoryId' | 'startDate' | 'createdAt' | 'completedAt' | 'milestones'
>;
export type TimelineEvent = Pick<LifeEvent, 'id' | 'name' | 'startDate' | 'endDate' | 'categoryId'>;

export interface TimelineInput {
  /** Archived habits included (TIME-5); deleted ones are never listed. */
  habits: readonly TimelineHabit[];
  /** Deleted goals are never listed (TIME-4). */
  goals: readonly TimelineGoal[];
  events: readonly TimelineEvent[];
  valuesByHabit: ReadonlyMap<UUID, ValuesByDate>;
}

export interface TimelineOpts {
  weekStart: WeekStart;
  /** For goals without a start date, whose creation moment becomes a logical date (SET-4). */
  dayStartHour?: number;
}

/** The month an item belongs to: its own, or its date's. */
export const itemMonth = (item: TimelineItem): ISOMonth =>
  'month' in item ? item.month : monthOf(item.date);

/** Month items sort at the end of their month, after its dated items (TIME-2). */
const sortKey = (item: TimelineItem): string => ('month' in item ? `${item.month}-31` : item.date);

/** Within a day: events, goals started, goals completed, milestones, habits, records (TIME-2). */
function rank(item: TimelineItem): number {
  switch (item.kind) {
    case 'event':
      return 0;
    case 'goal':
      return item.what === 'started' ? 1 : item.what === 'completed' ? 2 : 3;
    case 'habit':
      return 4;
    case 'record':
      return 5;
    case 'change':
      return 6;
  }
}

/** Newest first, in TIME-2's order within a day; changes largest first. Stable otherwise. */
export function sortTimeline(items: readonly TimelineItem[]): TimelineItem[] {
  return [...items].sort((a, b) => {
    const ka = sortKey(a);
    const kb = sortKey(b);
    if (ka !== kb) return ka < kb ? 1 : -1;
    const r = rank(a) - rank(b);
    if (r !== 0) return r;
    return a.kind === 'change' && b.kind === 'change' ? b.score - a.score : 0;
  });
}

// ───────── Sources ─────────

/** TIME-3: one item per event on its start date; events that start after today are left out. */
export function eventItems(events: readonly TimelineEvent[], today: ISODate): EventItem[] {
  return events
    .filter((e) => e.startDate <= today)
    .map((e) => {
      const longer = !!e.endDate && e.endDate > e.startDate;
      return {
        kind: 'event',
        date: e.startDate,
        eventId: e.id,
        name: e.name,
        from: e.startDate,
        ...(longer ? { to: e.endDate } : {}),
        ongoing: longer && e.endDate! > today,
        ...cat(e.categoryId),
      };
    });
}

/** TIME-4: started, completed and each milestone reached. */
export function goalItems(goals: readonly TimelineGoal[], today: ISODate, dayStartHour?: number): GoalItem[] {
  const out: GoalItem[] = [];
  for (const g of goals) {
    const base = { kind: 'goal' as const, goalId: g.id, title: g.title, ...cat(g.categoryId) };
    out.push({ ...base, what: 'started', date: goalStart(g, dayStartHour) });
    if (g.completedAt) out.push({ ...base, what: 'completed', date: g.completedAt });
    for (const m of g.milestones)
      if (m.completedAt) out.push({ ...base, what: 'milestone', date: m.completedAt, milestone: m.title });
  }
  return out.filter((i) => i.date <= today);
}

/** TIME-5: started, ended, or archived when it has no end date. */
export function habitItems(habit: TimelineHabit, today: ISODate): HabitItem[] {
  const base = { kind: 'habit' as const, habitId: habit.id, name: habit.name, ...cat(habit.categoryId) };
  const out: HabitItem[] = [{ ...base, what: 'started', date: habit.startDate }];
  if (habit.endDate) out.push({ ...base, what: 'ended', date: habit.endDate });
  else if (habit.archivedAt) out.push({ ...base, what: 'archived', date: habit.archivedAt.slice(0, 10) });
  return out.filter((i) => i.date <= today);
}

/**
 * TIME-6, from HIST-3 and HIST-4: the longest streak (dated at its last day), or the best or
 * highest day; and the best or highest month. "Best" follows the target's direction.
 */
export function recordItems(
  habit: TimelineHabit,
  values: ValuesByDate,
  today: ISODate,
  opts: TimelineOpts,
  byMonth: ReadonlyMap<ISOMonth, ValuesByDate> = valuesByMonth(values),
): RecordItem[] {
  const o = { weekStart: opts.weekStart, today };
  const base = { kind: 'record' as const, habitId: habit.id, ...cat(habit.categoryId) };
  const label = habit.target ? ('best' as const) : ('highest' as const);
  const out: RecordItem[] = [];
  const r = records(habit, values, o);
  if (r.kind === 'streak') {
    if (r.longest)
      out.push({
        ...base,
        what: 'streak',
        date: r.longest.to,
        length: r.longest.length,
        unit: r.longest.unit,
        from: r.longest.from,
      });
  } else {
    const day = habit.target?.op === 'at_most' ? r.lowest : r.highest;
    if (day) out.push({ ...base, what: 'day', label, date: day.date, value: day.value });
  }
  const months = bestWorstMonths(habit, monthMeasures(habit, values, o, byMonth));
  // A "best" month of nothing at all (0% done, 0 logged) is no record.
  if (months && (months.best.measure.value !== 0 || habit.target?.op === 'at_most'))
    out.push({
      ...base,
      what: 'month',
      label,
      month: months.best.month,
      measure: months.best.measure.value!,
    });
  return out;
}

/**
 * TIME-7: every full calendar month before the current one, against the 3 months before it.
 * Both need {@link MIN_BASIS} logged (yes/no: scheduled) days, and the change score must be at
 * least {@link STEADY_BELOW}. Every month is returned: {@link topChanges} keeps the biggest.
 */
export function monthChanges(
  habit: TimelineHabit,
  values: ValuesByDate,
  today: ISODate,
  opts: TimelineOpts,
  byMonth: ReadonlyMap<ISOMonth, ValuesByDate> = valuesByMonth(values),
): ChangeItem[] {
  const life = lifetime(habit, today);
  if (!life) return [];
  const o = { weekStart: opts.weekStart, today };
  const current = monthOf(today);
  const out: ChangeItem[] = [];
  for (let m = monthOf(life.from); m <= monthOf(life.to) && m < current; m = addMonths(m, 1)) {
    const span = intersect(life, { from: `${m}-01`, to: endOfMonth(`${m}-01`) });
    const before = intersect(life, {
      from: `${addMonths(m, -CHANGE_BASELINE_MONTHS)}-01`,
      to: endOfMonth(`${addMonths(m, -1)}-01`),
    });
    if (!span || !before) continue;
    const now: Measure = measureOf(habit, valuesOfMonths(byMonth, m, m), span, o);
    const then: Measure = measureOf(
      habit,
      valuesOfMonths(byMonth, monthOf(before.from), monthOf(before.to)),
      before,
      o,
    );
    if (now.basis < MIN_BASIS || then.basis < MIN_BASIS || now.value === null || then.value === null)
      continue;
    const score = changeScore(habit, now.value, then.value);
    if (score + EPSILON < STEADY_BELOW) continue;
    const direction = now.value > then.value ? 'up' : 'down';
    out.push({
      kind: 'change',
      month: m,
      habitId: habit.id,
      value: now.value,
      baseline: then.value,
      score,
      direction,
      towardTarget: habit.target ? (habit.target.op === 'at_least') === (direction === 'up') : null,
      ...cat(habit.categoryId),
    });
  }
  return out;
}

/** TIME-7: per month, the {@link CHANGES_PER_MONTH} largest changes; ties by the habits' order. */
export function topChanges(
  changes: readonly ChangeItem[],
  habits: readonly Pick<Habit, 'id' | 'sortOrder'>[],
): ChangeItem[] {
  const order = new Map(habits.map((h) => [h.id, h.sortOrder]));
  const byMonth = new Map<ISOMonth, ChangeItem[]>();
  for (const c of changes) byMonth.set(c.month, [...(byMonth.get(c.month) ?? []), c]);
  return [...byMonth.values()].flatMap((list) =>
    list
      .sort(
        (a, b) =>
          b.score - a.score || (order.get(a.habitId) ?? Infinity) - (order.get(b.habitId) ?? Infinity),
      )
      .slice(0, CHANGES_PER_MONTH),
  );
}

// ───────── All together ─────────

/** One habit's items and candidate changes: the unit the page computes in chunks (NFR-35). */
export interface HabitPart {
  items: TimelineItem[];
  changes: ChangeItem[];
}

export function habitPart(
  habit: TimelineHabit,
  values: ValuesByDate,
  today: ISODate,
  opts: TimelineOpts,
): HabitPart {
  const byMonth = valuesByMonth(values);
  return {
    items: [...habitItems(habit, today), ...recordItems(habit, values, today, opts, byMonth)],
    changes: monthChanges(habit, values, today, opts, byMonth),
  };
}

/** Events, goals and the habits' parts, cut and sorted (design §2.1). */
export function assembleTimeline(
  input: Pick<TimelineInput, 'habits' | 'goals' | 'events'>,
  parts: readonly HabitPart[],
  today: ISODate,
  opts: TimelineOpts,
): TimelineItem[] {
  const current = monthOf(today);
  return sortTimeline([
    ...eventItems(input.events, today),
    ...goalItems(input.goals, today, opts.dayStartHour),
    ...parts.flatMap((p) => p.items),
    ...topChanges(
      parts.flatMap((p) => p.changes),
      input.habits,
    ),
  ]).filter((i) => ('month' in i ? i.month <= current : i.date <= today));
}

/** TIME-2..7: the whole timeline, newest first. */
export function timelineItems(input: TimelineInput, today: ISODate, opts: TimelineOpts): TimelineItem[] {
  const empty: ValuesByDate = new Map();
  const parts = input.habits.map((h) => habitPart(h, input.valuesByHabit.get(h.id) ?? empty, today, opts));
  return assembleTimeline(input, parts, today, opts);
}

const cat = (categoryId: UUID | undefined): Common => (categoryId ? { categoryId } : {});
