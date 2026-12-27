import { diffDays } from '@/domain/services/dates';
import { formatNumber } from '@/domain/services/format';
import { formatAmount } from '@/domain/services/money';
import {
  DEFAULT_GOAL_PACE_RULES,
  type BehindReason,
  type GoalPace,
  type Verdict,
} from '@/domain/services/pace';
import type { Goal, ISODate } from '@/domain/types';

/**
 * Words for goal pace (PACE-6, V2.2 design §3.4). The numbers come from `pace.ts`; this
 * only phrases them.
 */

type WordedGoal = Pick<Goal, 'progressMode' | 'progressUnit'>;
type FormatDate = (d: ISODate) => string;

export const VERDICT_LABELS: Record<Verdict, string> = {
  reached: 'Reached',
  'not-enough-data': 'Not enough data',
  behind: 'Behind',
  'on-track': 'On track',
  ahead: 'Ahead',
};

/** Finishes further away than this read as a month ("around Feb 2027"). */
const MONTH_WORDING_AFTER_DAYS = 60;
/** "1 every N weeks" up to here, then months. */
const WEEKS_UP_TO = 8;

/** Dollars as an amount: 6240 → "$6,240.00". */
const dollars = (n: number) => formatAmount(Math.round(n * 100));

/** "book" for one of "books"; other units as they are. */
const singular = (unit: string) => (/[^s]s$/.test(unit) ? unit.slice(0, -1) : unit);

/** The unit after a count: "books" / "book", "%", "milestones" / "milestone". */
function unitAfter(goal: WordedGoal, count: number): string {
  const one = count === 1;
  switch (goal.progressMode) {
    case 'account':
      return '';
    case 'manual':
      return '%';
    case 'milestones':
      return one ? ' milestone' : ' milestones';
    case 'numeric': {
      const unit = goal.progressUnit?.trim();
      if (!unit) return '';
      return ` ${one ? singular(unit) : unit}`;
    }
  }
}

/** "7 of 20 books", "60%", "3 of 8 milestones". */
export function amountText(goal: WordedGoal, amount: number, target: number): string {
  if (goal.progressMode === 'manual') return `${formatNumber(amount, 0)}%`;
  if (goal.progressMode === 'account') return `${dollars(amount)} of ${dollars(target)}`;
  return `${formatNumber(amount, 2)} of ${formatNumber(target, 2)}${unitAfter(goal, target)}`;
}

/**
 * The pace in its most natural unit: "2.3 books a day", "1.5 a week", "8% a month",
 * "1 book every 3 weeks", "1 milestone every 2 months".
 */
export function rateText(goal: WordedGoal, perDay: number): string {
  // Savings goals (SAV-2): "$12.30 a day", "$85.00 a week", "$420.00 a month".
  if (goal.progressMode === 'account') {
    if (perDay >= 10) return `${dollars(perDay)} a day`;
    if (perDay * 7 >= 10) return `${dollars(perDay * 7)} a week`;
    return `${dollars(perDay * 30)} a month`;
  }
  const per = (n: number, span: string) => {
    const rounded = Number(n.toFixed(1));
    return `${formatNumber(rounded, 1)}${unitAfter(goal, rounded)} a ${span}`;
  };
  if (perDay >= 1) return per(perDay, 'day');
  if (perDay * 7 >= 1) return per(perDay * 7, 'week');
  if (perDay * 30 >= 1) return per(perDay * 30, 'month');
  const weeks = Math.round(1 / (perDay * 7));
  if (weeks <= WEEKS_UP_TO) return `1${unitAfter(goal, 1)} every ${weeks} weeks`;
  const months = Math.round(1 / (perDay * 30));
  return `1${unitAfter(goal, 1)} every ${months} months`;
}

/** "Feb 2027" from a date. */
const monthYear = (d: ISODate) =>
  new Date(`${d}T00:00:00Z`).toLocaleDateString(undefined, {
    month: 'short',
    year: 'numeric',
    timeZone: 'UTC',
  });

/** "around Feb 2027" when more than 60 days away, the date otherwise. */
export function finishText(finish: ISODate, today: ISODate, formatDate: FormatDate): string {
  return diffDays(today, finish) > MONTH_WORDING_AFTER_DAYS
    ? `around ${monthYear(finish)}`
    : formatDate(finish);
}

/** "after your target date (Dec 31, 2026)", "before …", "on your target date (…)". */
export function versusTarget(finish: ISODate, targetDate: ISODate, formatDate: FormatDate): string {
  const when = finish > targetDate ? 'after' : finish < targetDate ? 'before' : 'on';
  return `${when} your target date (${formatDate(targetDate)})`;
}

/** Why a goal is behind, when the finish alone doesn't say it. */
export function behindReasonText(
  reason: BehindReason,
  pace: Pick<GoalPace, 'targetDate' | 'window'>,
  formatDate: FormatDate,
): string | null {
  switch (reason) {
    case 'past-target-date':
      return `past its target date (${formatDate(pace.targetDate)})`;
    case 'no-progress':
      return `no progress in the last ${pace.window.days} days`;
    case 'finish-after-target':
      return null;
  }
}

/**
 * PACE-6's sentence, as parts joined with " · ", the verdict last:
 * "7 of 20 books · about 1 book every 3 weeks over the last 90 days · at this pace, done
 * around Feb 2027, after your target date (Dec 31, 2026) · Behind".
 */
export function paceParts(
  goal: WordedGoal,
  pace: GoalPace,
  today: ISODate,
  formatDate: FormatDate,
): { parts: string[]; verdict: string } {
  const parts = [amountText(goal, pace.amount, pace.target)];
  const verdict = VERDICT_LABELS[pace.verdict];
  if (pace.verdict === 'reached') return { parts, verdict };
  if (pace.verdict === 'not-enough-data') {
    parts.push(`pace shows once the goal is ${DEFAULT_GOAL_PACE_RULES.minDays} days old`);
    return { parts, verdict };
  }
  if (pace.perDay !== null && pace.perDay > 0)
    parts.push(`about ${rateText(goal, pace.perDay)} over the last ${pace.window.days} days`);
  const reason = pace.reason ? behindReasonText(pace.reason, pace, formatDate) : null;
  if (reason) parts.push(reason);
  else if (pace.estimatedFinish)
    parts.push(
      `at this pace, done ${finishText(pace.estimatedFinish, today, formatDate)}, ${versusTarget(
        pace.estimatedFinish,
        pace.targetDate,
        formatDate,
      )}`,
    );
  return { parts, verdict };
}

/** "2 overdue milestones", "1 overdue milestone". */
export const overdueText = (n: number) => `${n} overdue milestone${n === 1 ? '' : 's'}`;
