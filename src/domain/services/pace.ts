import type { Goal, GoalProgressPoint, ISODate, Milestone, UUID } from '../types';
import { logicalDateOf } from './clock';
import { addDays, diffDays, rangeLength } from './dates';

/**
 * Goal pace (V2.2 design §3, PACE-1..5): how fast a goal's amount grows, when it would be
 * reached at that pace, and whether that's in time. Pure functions returning plain data
 * (NFR-31): the goal page, the Goals tab and later features all read the same facts.
 */

/** The numbers behind pace and the verdict (PACE-2, PACE-4). A Settings page can build its own. */
export interface GoalPaceRules {
  /** Pace looks at the last this-many days (PACE-2). */
  windowDays: number;
  /** Younger goals get "Not enough data" (PACE-4). */
  minDays: number;
  /** "Ahead" when the finish is this share of the goal's span before the target date (PACE-4). */
  aheadShare: number;
}

export const DEFAULT_GOAL_PACE_RULES: Readonly<GoalPaceRules> = Object.freeze({
  windowDays: 90,
  minDays: 14,
  aheadShare: 0.1,
});

/** The day-start hour used when the caller doesn't pass one (SET-4's default). */
const DEFAULT_DAY_START_HOUR = 4;
/** Floating-point slack for the ahead boundary, so exactly 10% counts. */
const EPSILON = 1e-9;
/** Estimated finishes are capped here: past it, the date means nothing anyway. */
const MAX_FINISH_DAYS = 36_500;

export type PacedGoal = Pick<
  Goal,
  | 'id'
  | 'status'
  | 'progressMode'
  | 'progressManual'
  | 'progressCurrent'
  | 'progressTarget'
  | 'accountBalanceCents'
  | 'startDate'
  | 'targetDate'
  | 'milestones'
  | 'createdAt'
>;

/** The goal's start date, or the logical date it was created on. */
export function goalStart(
  goal: Pick<Goal, 'startDate' | 'createdAt'>,
  dayStartHour = DEFAULT_DAY_START_HOUR,
): ISODate {
  return goal.startDate ?? logicalDateOf(new Date(goal.createdAt), dayStartHour);
}

/** The amount that means done: the numeric target (above 0), 100%, or the milestone count. */
export function goalTargetAmount(
  goal: Pick<PacedGoal, 'progressMode' | 'progressTarget' | 'milestones'>,
): number | null {
  switch (goal.progressMode) {
    case 'numeric':
    case 'account':
      return goal.progressTarget !== undefined && goal.progressTarget > 0 ? goal.progressTarget : null;
    case 'manual':
      return 100;
    case 'milestones':
      return goal.milestones.length > 0 ? goal.milestones.length : null;
  }
}

/**
 * What the goal measures today: current value, percentage, completed milestones, or (savings
 * goals, SAV-1) the linked accounts' balance in dollars.
 */
export function goalAmount(
  goal: Pick<
    PacedGoal,
    'progressMode' | 'progressCurrent' | 'progressManual' | 'milestones' | 'accountBalanceCents'
  >,
): number {
  switch (goal.progressMode) {
    case 'account':
      return (goal.accountBalanceCents ?? 0) / 100;
    case 'numeric':
      return goal.progressCurrent ?? 0;
    case 'manual':
      return goal.progressManual ?? 0;
    case 'milestones':
      return goal.milestones.filter((m) => m.completedAt).length;
  }
}

/** One point of the amount over time. `assumed`: the line from here to the next is a guess. */
export interface AmountPoint {
  date: ISODate;
  amount: number;
  assumed: boolean;
}

/**
 * The amount from the goal start to today (PACE-2):
 * - numeric and manual: 0 at the goal start (assumed), then each history point of the
 *   current mode, then today's amount. When the first point is on or before the goal
 *   start, the series starts there instead and nothing is assumed;
 * - milestones: 0 at the goal start, a step on each completion date, then today. Nothing
 *   is assumed: completion dates are real;
 * - account (SAV-3): the balance points from `accountGoalSeries`, which start at the goal
 *   start with the real balance, so nothing is assumed.
 * Dates only go forward; points after today are ignored.
 */
export function amountSeries(
  goal: PacedGoal,
  history: readonly GoalProgressPoint[],
  today: ISODate,
  dayStartHour = DEFAULT_DAY_START_HOUR,
): AmountPoint[] {
  const start = goalStart(goal, dayStartHour);
  const out: AmountPoint[] = [];
  const push = (p: AmountPoint) => {
    const last = out.at(-1);
    if (last && last.date === p.date) out[out.length - 1] = { ...p, assumed: last.assumed && p.assumed };
    else out.push(p);
  };

  if (goal.progressMode === 'milestones') {
    const done = goal.milestones
      .map((m) => m.completedAt)
      .filter((d): d is ISODate => !!d && d <= today)
      .sort();
    const first = done[0] && done[0] < start ? done[0] : start;
    push({ date: minDate(first, today), amount: 0, assumed: false });
    done.forEach((date, i) => push({ date, amount: i + 1, assumed: false }));
  } else if (goal.progressMode === 'account') {
    const points = history
      .filter((p) => p.mode === 'account' && p.date <= today)
      .sort((a, b) => (a.date < b.date ? -1 : a.date > b.date ? 1 : 0));
    if (!points[0]) push({ date: minDate(start, today), amount: goalAmount(goal), assumed: true });
    for (const p of points) push({ date: p.date, amount: p.value, assumed: false });
  } else {
    const mode = goal.progressMode;
    const points = history
      .filter((p) => p.mode === mode && p.date <= today)
      .sort((a, b) => (a.date < b.date ? -1 : a.date > b.date ? 1 : 0));
    if (!points[0] || points[0].date > start) push({ date: minDate(start, today), amount: 0, assumed: true });
    for (const p of points) push({ date: p.date, amount: p.value, assumed: false });
  }
  push({ date: today, amount: goalAmount(goal), assumed: false });
  return out;
}

const minDate = (a: ISODate, b: ISODate) => (a < b ? a : b);

/** The amount on a date: linear between the points around it, 0 before the first, the last after. */
export function amountOn(series: readonly AmountPoint[], date: ISODate): number {
  if (series.length === 0 || date < series[0]!.date) return 0;
  for (let i = series.length - 1; i >= 0; i--) {
    const p = series[i]!;
    if (p.date === date) return p.amount;
    if (p.date < date) {
      const next = series[i + 1];
      if (!next) return p.amount;
      const t = diffDays(p.date, date) / diffDays(p.date, next.date);
      return p.amount + (next.amount - p.amount) * t;
    }
  }
  return 0;
}

export type Verdict = 'reached' | 'not-enough-data' | 'behind' | 'on-track' | 'ahead';
export type BehindReason = 'past-target-date' | 'no-progress' | 'finish-after-target';

export interface GoalPace {
  goalId: UUID;
  amount: number;
  target: number;
  /** The goal start the pace counts from (PACE-2, PACE-4). */
  start: ISODate;
  targetDate: ISODate;
  window: { from: ISODate; to: ISODate; days: number };
  /** Growth per day over the window; null with not-enough-data or reached. */
  perDay: number | null;
  /** Null when there is no pace above 0. */
  estimatedFinish: ISODate | null;
  verdict: Verdict;
  /** Why, with `behind`. */
  reason?: BehindReason;
}

/**
 * Pace and verdict (PACE-1..4, design §3.3). Null when the goal has no pace: not active,
 * no target date, or nothing to measure.
 */
export function paceOf(
  goal: PacedGoal,
  history: readonly GoalProgressPoint[],
  today: ISODate,
  rules: GoalPaceRules = DEFAULT_GOAL_PACE_RULES,
  dayStartHour = DEFAULT_DAY_START_HOUR,
): GoalPace | null {
  const target = goalTargetAmount(goal);
  if (goal.status !== 'active' || !goal.targetDate || target === null) return null;
  const start = goalStart(goal, dayStartHour);
  const amount = goalAmount(goal);
  const windowFrom = (() => {
    const back = addDays(today, -(rules.windowDays - 1));
    return start > back ? minDate(start, today) : back;
  })();
  const window = { from: windowFrom, to: today, days: rangeLength({ from: windowFrom, to: today }) };
  const base = { goalId: goal.id, amount, target, start, targetDate: goal.targetDate, window };
  const none = { perDay: null, estimatedFinish: null };

  if (amount >= target) return { ...base, ...none, verdict: 'reached' };
  if (diffDays(start, today) < rules.minDays) return { ...base, ...none, verdict: 'not-enough-data' };

  const series = amountSeries(goal, history, today, dayStartHour);
  const perDay = (amount - amountOn(series, window.from)) / window.days;
  const estimatedFinish =
    perDay > 0
      ? addDays(today, Math.min(MAX_FINISH_DAYS, Math.ceil((target - amount) / perDay - EPSILON)))
      : null;
  const paced = { ...base, perDay, estimatedFinish };

  if (goal.targetDate < today) return { ...paced, verdict: 'behind', reason: 'past-target-date' };
  if (estimatedFinish === null) return { ...paced, verdict: 'behind', reason: 'no-progress' };
  if (estimatedFinish > goal.targetDate)
    return { ...paced, verdict: 'behind', reason: 'finish-after-target' };
  const margin = diffDays(estimatedFinish, goal.targetDate);
  const span = diffDays(start, goal.targetDate);
  if (margin >= rules.aheadShare * span - EPSILON) return { ...paced, verdict: 'ahead' };
  return { ...paced, verdict: 'on-track' };
}

/**
 * PACE-5: milestones not done whose target date has passed, in the goal's order. None for
 * completed or abandoned goals.
 */
export function overdueMilestones(goal: Pick<Goal, 'status' | 'milestones'>, today: ISODate): Milestone[] {
  if (goal.status === 'completed' || goal.status === 'abandoned') return [];
  return goal.milestones.filter((m) => !m.completedAt && !!m.targetDate && m.targetDate < today);
}
