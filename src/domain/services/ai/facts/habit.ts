import type { DateRange } from '../../../repositories';
import type { Habit, ISODate } from '../../../types';
import { addDays, diffDays } from '../../dates';
import { measureOf, type Measure } from '../../measure';
import { valuesByHabit, type ValuesByDate } from '../../targets';
import { habitPart } from '../../timeline';
import { MIN_BASIS, trendOf, whatChanged } from '../../trends';
import type { ResolvedQuestion } from '../resolve';
import {
  factHabit,
  habitLink,
  historyLink,
  type CompanionRepositories,
  type Fact,
  type FactContext,
} from './types';

const EMPTY: ValuesByDate = new Map();

/** The habit's days in the question's period: from its start at the earliest, to today at the latest. */
export function habitRange(h: Pick<Habit, 'startDate'>, period: ResolvedQuestion['period']): DateRange {
  const from = period.from === null || period.from < h.startDate ? h.startDate : period.from;
  return { from, to: period.to };
}

/** The same number of days just before `range`. */
export function rangeBefore(range: DateRange): DateRange {
  const days = diffDays(range.from, range.to) + 1;
  return { from: addDays(range.from, -days), to: addDays(range.from, -1) };
}

const enough = (m: Measure) => m.basis >= MIN_BASIS && m.value !== null;

/**
 * One habit's measure in a range, compared with the days before when both have enough data;
 * an `insufficient` fact otherwise (AI-11, the pages' 10-day minimum).
 */
export function measureFact(
  h: Habit,
  values: ValuesByDate,
  range: DateRange,
  ctx: FactContext,
  compare = true,
): Fact {
  const opts = { weekStart: ctx.weekStart, today: ctx.today };
  const measure = measureOf(h, values, range, opts);
  if (!enough(measure))
    return {
      kind: 'insufficient',
      subject: h.name,
      what: 'habit',
      range,
      basis: measure.basis,
      needed: MIN_BASIS,
      unit: h.type === 'boolean' ? 'scheduled' : 'logged',
      link: historyLink(h.id),
    };
  const prev = rangeBefore(range);
  const before = compare && prev.to >= h.startDate ? measureOf(h, values, prev, opts) : null;
  return {
    kind: 'measure',
    habit: factHabit(h),
    range,
    measure,
    before: before && enough(before) ? before : null,
    link: historyLink(h.id),
  };
}

/**
 * Habit questions (AI-10): for each named habit, its measure in the period against the period
 * before, its trend (TRND), and its records (HIST, as the timeline shows them). Without a
 * named habit: what changed lately, then each active habit's measure.
 */
export async function habitFacts(
  repos: CompanionRepositories,
  q: ResolvedQuestion,
  ctx: FactContext,
): Promise<Fact[]> {
  const all = await repos.habits.list({ includeArchived: true });
  const named = q.habitIds.length > 0;
  const habits = named
    ? q.habitIds.flatMap((id) => all.filter((h) => h.id === id))
    : all.filter((h) => !h.archivedAt && h.startDate <= ctx.today);
  if (!habits.length)
    return [
      {
        kind: 'nothing',
        about: 'habits',
        range: { from: q.period.from ?? ctx.today, to: q.period.to },
        link: '/habits',
      },
    ];

  // Lifetime values: records are all-time, and the period may reach back to the start.
  const earliest = habits.reduce<ISODate>((min, h) => (h.startDate < min ? h.startDate : min), ctx.today);
  const entries = await repos.entries.forRange(
    { from: earliest, to: ctx.today },
    named ? habits.map((h) => h.id) : undefined,
  );
  const byHabit = valuesByHabit(entries);
  const opts = { weekStart: ctx.weekStart };
  const facts: Fact[] = [];

  if (!named) {
    for (const t of whatChanged(habits, byHabit, ctx.today, opts)) {
      const h = habits.find((x) => x.id === t.habitId)!;
      facts.push({ kind: 'trend', habit: factHabit(h), trend: t, link: habitLink(h.id) });
    }
    for (const h of habits) {
      const range = habitRange(h, q.period);
      if (range.from > range.to) continue;
      facts.push(measureFact(h, byHabit.get(h.id) ?? EMPTY, range, ctx));
    }
    return facts;
  }

  for (const h of habits) {
    const values = byHabit.get(h.id) ?? EMPTY;
    const range = habitRange(h, q.period);
    if (range.from > range.to) {
      facts.push({
        kind: 'insufficient',
        subject: h.name,
        what: 'habit',
        range: { from: q.period.from ?? h.startDate, to: q.period.to },
        basis: 0,
        needed: MIN_BASIS,
        unit: h.type === 'boolean' ? 'scheduled' : 'logged',
        link: historyLink(h.id),
      });
      continue;
    }
    facts.push(measureFact(h, values, range, ctx));
    const trend = trendOf(h, values, ctx.today, opts);
    if (trend.status !== 'not-enough-data')
      facts.push({ kind: 'trend', habit: factHabit(h), trend, link: habitLink(h.id) });
    const part = habitPart(h, values, ctx.today, { ...opts, dayStartHour: ctx.dayStartHour });
    for (const item of part.items)
      if (item.kind === 'record')
        facts.push({ kind: 'timeline', item, habits: [factHabit(h)], link: historyLink(h.id) });
  }
  return facts;
}
