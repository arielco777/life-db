import type { DateRange } from '../repositories';
import type { Habit, ISODate, LifeEvent, UUID } from '../types';
import { addDays, eachDay, intersect } from './dates';
import { betterIsHigher } from './history';
import { isActiveOn, isDoneValue, scheduledDays } from './schedule';
import type { ValuesByDate } from './targets';
import { changeScore } from './trends';

/**
 * Connections (V2.1, CORR-1..7, design §2): days with a factor against days without it,
 * compared on an outcome habit. Plain data only (NFR-28), so the V4 companion can reuse it.
 * Every threshold comes from a `ConnectionRules`: nothing here hard-codes them.
 */

// ───────── Rules (CORR-3, CORR-5) ─────────

export interface ConnectionRules {
  /** How many days the outcome comes after the factor; any lag ≥ 0 works (CORR-3). */
  lags: readonly number[];
  /** Days each group needs before a comparison counts (CORR-5). */
  minDaysEachSide: number;
  /** The smallest difference score that is a connection (CORR-5). */
  minScore: number;
  /** How many connections the strongest list shows (CORR-7). */
  maxResults: number;
}

export const DEFAULT_CONNECTION_RULES: ConnectionRules = Object.freeze({
  lags: Object.freeze([0, 1]),
  minDaysEachSide: 14,
  minScore: 0.1,
  maxResults: 5,
});

/** Rounding room for the score rule: 0.60 − 0.50 is 0.0999… in floating point, and still 0.10. */
const EPSILON = 1e-9;

/** When more than this share of logged days is on one side of the median, the split is unusable. */
export const MAX_MEDIAN_SIDE = 0.8;

// ───────── Factors (CORR-1) ─────────

export type FactorRef =
  | { kind: 'habit'; habitId: UUID }
  /** The normalised name: trimmed and lower-case. */
  | { kind: 'event'; name: string }
  | { kind: 'tag'; tagId: UUID };

export type FactorSplit = 'done' | 'target' | 'median' | 'event' | 'tag';

export interface FactorDays {
  ref: FactorRef;
  split: FactorSplit;
  /** 'median': the median value; 'target': the daily target. For the wording. */
  threshold?: number;
  /** Events: the most recent event's spelling of the name, for display. */
  name?: string;
  with: ReadonlySet<ISODate>;
  without: ReadonlySet<ISODate>;
  // Every other date of the range is unknown.
}

export interface ConnectionInput {
  /** All habits, archived ones included (they can be factors in Compare, CORR-8). */
  habits: readonly Habit[];
  values: ReadonlyMap<UUID, ValuesByDate>;
  /** Events overlapping the range (and the lead days before it). */
  events: readonly Pick<LifeEvent, 'name' | 'startDate' | 'endDate'>[];
  /** One row per date with a journal entry (JournalRepository.tagDays). */
  tagDays: readonly { date: ISODate; tagIds: readonly UUID[] }[];
}

export const eventKey = (name: string): string => name.trim().toLowerCase();

/** A stable string for a factor, used in URLs and to group pairs: `habit:<id>`, `event:<name>`, `tag:<id>`. */
export function factorKey(ref: FactorRef): string {
  switch (ref.kind) {
    case 'habit':
      return `habit:${ref.habitId}`;
    case 'event':
      return `event:${ref.name}`;
    case 'tag':
      return `tag:${ref.tagId}`;
  }
}

export function parseFactorKey(key: string | null | undefined): FactorRef | null {
  const at = key?.indexOf(':') ?? -1;
  if (!key || at < 1 || at === key.length - 1) return null;
  const kind = key.slice(0, at);
  const rest = key.slice(at + 1);
  if (kind === 'habit') return { kind, habitId: rest };
  if (kind === 'event') return { kind, name: eventKey(rest) };
  if (kind === 'tag') return { kind, tagId: rest };
  return null;
}

/**
 * The days of a span, kept for the last span asked: every event factor needs all of them,
 * and building 1,800 dates for each of hundreds of event names was most of All time's cost.
 */
let spanCache: { from: ISODate; to: ISODate; days: readonly ISODate[] } | null = null;
function spanDays(span: DateRange): readonly ISODate[] {
  if (spanCache?.from !== span.from || spanCache.to !== span.to) spanCache = { ...span, days: eachDay(span) };
  return spanCache.days;
}

/** A habit's split: yes/no 'done'; number or duration with a daily target 'target'; else 'median'. */
export const habitSplit = (habit: Pick<Habit, 'type' | 'target'>): 'done' | 'target' | 'median' =>
  habit.type === 'boolean'
    ? 'done'
    : habit.target?.period === 'day' && habit.type !== 'rating'
      ? 'target'
      : 'median';

const median = (xs: number[]): number => {
  const s = [...xs].sort((a, b) => a - b);
  const mid = s.length >> 1;
  return s.length % 2 ? s[mid]! : (s[mid - 1]! + s[mid]!) / 2;
};

/** The daily target judged on one logged value (HAB-4 for a day: met, or not met). */
const meetsDailyTarget = (target: NonNullable<Habit['target']>, value: number): boolean =>
  target.op === 'at_least' ? value >= target.value : value <= target.value;

/**
 * The factor's with and without days over `range`, plus `lead` days before it (so a lag has
 * factor days for the range's first outcomes). A median is taken over `range` only. Null
 * when the factor can't be used: no known days, or a median split with one side holding
 * more than 80% of the logged days (CORR-1).
 */
export function factorDays(
  ref: FactorRef,
  input: ConnectionInput,
  range: DateRange,
  lead = 0,
): FactorDays | null {
  const span: DateRange = { from: addDays(range.from, -lead), to: range.to };
  const withDays = new Set<ISODate>();
  const without = new Set<ISODate>();
  let result: Omit<FactorDays, 'with' | 'without'>;

  if (ref.kind === 'habit') {
    const habit = input.habits.find((h) => h.id === ref.habitId);
    if (!habit) return null;
    const values = input.values.get(habit.id) ?? new Map<ISODate, number>();
    const split = habitSplit(habit);
    if (split === 'done') {
      // Scheduled days in its lifetime; rest days and unscheduled days are unknown.
      for (const d of scheduledDays(habit, span))
        (isDoneValue(habit, values.get(d)) ? withDays : without).add(d);
      result = { ref, split };
    } else {
      const logged: [ISODate, number][] = [];
      for (const [d, v] of values)
        if (d >= span.from && d <= span.to && isActiveOn(habit, d)) logged.push([d, v]);
      if (split === 'target') {
        const target = habit.target!;
        for (const [d, v] of logged) (meetsDailyTarget(target, v) ? withDays : without).add(d);
        result = { ref, split, threshold: target.value };
      } else {
        const inRange = logged.filter(([d]) => d >= range.from).map(([, v]) => v);
        if (inRange.length === 0) return null;
        const m = median(inRange);
        const above = inRange.filter((v) => v > m).length;
        if (Math.max(above, inRange.length - above) > MAX_MEDIAN_SIDE * inRange.length) return null;
        for (const [d, v] of logged) (v > m ? withDays : without).add(d);
        result = { ref, split, threshold: m };
      }
    }
  } else if (ref.kind === 'event') {
    let latest: { name: string; startDate: ISODate } | null = null;
    for (const e of input.events) {
      if (eventKey(e.name) !== ref.name) continue;
      const days = intersect(span, { from: e.startDate, to: e.endDate ?? e.startDate });
      if (!days) continue;
      if (!latest || e.startDate > latest.startDate) latest = e;
      for (const d of eachDay(days)) withDays.add(d);
    }
    // Every day of the range is known: inside one of the events, or not.
    for (const d of spanDays(span)) if (!withDays.has(d)) without.add(d);
    result = { ref, split: 'event', name: latest?.name.trim() ?? ref.name };
  } else {
    for (const { date, tagIds } of input.tagDays) {
      if (date < span.from || date > span.to) continue;
      (tagIds.includes(ref.tagId) ? withDays : without).add(date);
    }
    result = { ref, split: 'tag' };
  }

  if (withDays.size + without.size === 0) return null;
  return { ...result, with: withDays, without };
}

// ───────── Outcomes (CORR-2) ─────────

/**
 * The outcome's value per day in `range`: yes/no habits 1 or 0 on every scheduled day of their
 * lifetime (rest days left out); others their logged value.
 */
export function outcomeDays(
  habit: Habit,
  values: ValuesByDate,
  range: DateRange,
): ReadonlyMap<ISODate, number> {
  const out = new Map<ISODate, number>();
  if (habit.type === 'boolean') {
    for (const d of scheduledDays(habit, range)) out.set(d, isDoneValue(habit, values.get(d)) ? 1 : 0);
  } else {
    for (const [d, v] of values) if (d >= range.from && d <= range.to && isActiveOn(habit, d)) out.set(d, v);
  }
  return out;
}

// ───────── Comparing (CORR-4, CORR-5) ─────────

export type ConnectionStatus = 'connection' | 'no-clear-connection' | 'not-enough-data';

export interface Comparison {
  factor: FactorDays;
  outcomeId: UUID;
  lag: number;
  with: { average: number | null; days: number };
  without: { average: number | null; days: number };
  /** The difference score (TRND-2's change score), 0–1; null with not enough data. */
  score: number | null;
  /** The outcome on with days compared with without days; null when equal or a group is empty. */
  direction: 'higher' | 'lower' | null;
  status: ConnectionStatus;
  /** With a target on the outcome: are with days closer to it? Null otherwise. */
  closerToTarget: boolean | null;
}

type Scored = Pick<Habit, 'id' | 'type' | 'ratingScale' | 'target'>;

/** The comparison from the two groups' sums and day counts. */
function finish(
  factor: FactorDays,
  outcome: Scored,
  lag: number,
  rules: ConnectionRules,
  wSum: number,
  wDays: number,
  oSum: number,
  oDays: number,
): Comparison {
  const wAvg = wDays ? wSum / wDays : null;
  const oAvg = oDays ? oSum / oDays : null;
  const direction = wAvg === null || oAvg === null || wAvg === oAvg ? null : wAvg > oAvg ? 'higher' : 'lower';
  const enough = wDays >= rules.minDaysEachSide && oDays >= rules.minDaysEachSide;
  const score = enough ? changeScore(outcome, wAvg!, oAvg!) : null;
  const better = betterIsHigher(outcome);
  return {
    factor,
    outcomeId: outcome.id,
    lag,
    with: { average: wAvg, days: wDays },
    without: { average: oAvg, days: oDays },
    score,
    direction,
    status: !enough
      ? 'not-enough-data'
      : score! >= rules.minScore - EPSILON
        ? 'connection'
        : 'no-clear-connection',
    closerToTarget: better === null || direction === null ? null : (direction === 'higher') === better,
  };
}

/**
 * CORR-4: the outcome's average on with and without days, the factor taken `lag` days before
 * each outcome day. A day counts only when the factor is known on it and the outcome has a value.
 */
export function compare(
  factor: FactorDays,
  outcome: Habit,
  outcomeValues: ReadonlyMap<ISODate, number>,
  lag: number,
  rules: ConnectionRules = DEFAULT_CONNECTION_RULES,
): Comparison {
  let wSum = 0;
  let wDays = 0;
  let oSum = 0;
  let oDays = 0;
  for (const [day, v] of outcomeValues) {
    const d = lag === 0 ? day : addDays(day, -lag);
    if (factor.with.has(d)) {
      wSum += v;
      wDays++;
    } else if (factor.without.has(d)) {
      oSum += v;
      oDays++;
    }
  }
  return finish(factor, outcome, lag, rules, wSum, wDays, oSum, oDays);
}

// ───────── Strongest connections (CORR-7) ─────────

/** Factors for the strongest list: non-archived habits, event names, journal tags. */
export function candidateFactors(input: ConnectionInput, range: DateRange, lead = 0): FactorDays[] {
  const refs: FactorRef[] = [
    ...input.habits.filter((h) => !h.archivedAt).map((h) => ({ kind: 'habit' as const, habitId: h.id })),
    ...[...new Set(input.events.map((e) => eventKey(e.name)))].map((name) => ({
      kind: 'event' as const,
      name,
    })),
    ...[...new Set(input.tagDays.flatMap((d) => d.tagIds))].map((tagId) => ({ kind: 'tag' as const, tagId })),
  ];
  return refs.flatMap((ref) => factorDays(ref, input, range, lead) ?? []);
}

const smaller = (c: Comparison) => Math.min(c.with.days, c.without.days);
/** Higher score first; ties go to more days in the smaller group. */
const stronger = (a: Comparison, b: Comparison) => b.score! - a.score! || smaller(b) - smaller(a);

/** The unordered pair a comparison is about: two habits in either order are one pair. */
function pairKey(c: Comparison): string {
  const f = factorKey(c.factor.ref);
  if (c.factor.ref.kind !== 'habit') return `${f}|${c.outcomeId}`;
  return [c.factor.ref.habitId, c.outcomeId].sort().join('|');
}

const WITH = 1;
const WITHOUT = 2;

/**
 * CORR-7: up to `maxResults` connections, strongest first: every factor × outcome × lag,
 * never a habit with itself, archived habits left out, one per pair.
 *
 * Thousands of comparisons (NFR-27): each factor becomes one byte per day and each outcome
 * one array of day numbers per lag, so the inner loop reads typed arrays instead of dates.
 * Results are the same as `compare`'s.
 */
export function strongestConnections(
  input: ConnectionInput,
  range: DateRange,
  rules: ConnectionRules = DEFAULT_CONNECTION_RULES,
): Comparison[] {
  const steps = strongestConnectionsSteps(input, range, rules);
  for (;;) {
    const r = steps.next();
    if (r.done) return r.value;
  }
}

/**
 * The same, one outcome habit per step, so a long period (All time) can run in slices
 * between frames and keep the page responsive (NFR-27). Pure: the caller decides when to step.
 */
export function* strongestConnectionsSteps(
  input: ConnectionInput,
  range: DateRange,
  rules: ConnectionRules = DEFAULT_CONNECTION_RULES,
): Generator<void, Comparison[], void> {
  const lead = Math.max(0, ...rules.lags);
  const span = spanDays({ from: addDays(range.from, -lead), to: range.to });
  const dayNo = new Map(span.map((d, i) => [d, i]));
  const factors = candidateFactors(input, range, lead).map((factor) => {
    const code = new Uint8Array(span.length);
    for (const d of factor.with) code[dayNo.get(d)!] = WITH;
    for (const d of factor.without) code[dayNo.get(d)!] = WITHOUT;
    return { factor, code };
  });

  const best = new Map<string, Comparison>();
  for (const outcome of input.habits) {
    if (outcome.archivedAt) continue;
    const days = outcomeDays(outcome, input.values.get(outcome.id) ?? new Map<ISODate, number>(), range);
    if (days.size === 0) continue;
    const values = Float64Array.from(days.values());
    const own = [...days.keys()].map((d) => dayNo.get(d)!);
    for (const lag of rules.lags) {
      // The factor's day for each outcome day; the span starts `lead` ≥ lag days early.
      const at = Int32Array.from(own, (i) => i - lag);
      for (const { factor, code } of factors) {
        if (factor.ref.kind === 'habit' && factor.ref.habitId === outcome.id) continue;
        let wSum = 0;
        let wDays = 0;
        let oSum = 0;
        let oDays = 0;
        for (let k = 0; k < at.length; k++) {
          const c = code[at[k]!];
          if (c === WITH) {
            wSum += values[k]!;
            wDays++;
          } else if (c === WITHOUT) {
            oSum += values[k]!;
            oDays++;
          }
        }
        if (wDays < rules.minDaysEachSide || oDays < rules.minDaysEachSide) continue;
        const c = finish(factor, outcome, lag, rules, wSum, wDays, oSum, oDays);
        if (c.status !== 'connection') continue;
        const key = pairKey(c);
        const kept = best.get(key);
        if (!kept || stronger(c, kept) < 0) best.set(key, c);
      }
    }
    yield;
  }
  return [...best.values()].sort(stronger).slice(0, rules.maxResults);
}
