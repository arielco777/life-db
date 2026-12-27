import { useId } from 'react';
import { useGoalProgress } from './hooks';
import { overdueText, paceParts } from './paceText';
import { ProgressChart } from './ProgressChart';
import { formatNumber } from '@/domain/services/format';
import { formatAmount } from '@/domain/services/money';
import {
  amountSeries,
  DEFAULT_GOAL_PACE_RULES,
  goalTargetAmount,
  overdueMilestones,
  paceOf,
} from '@/domain/services/pace';
import type { Goal, GoalProgressPoint } from '@/domain/types';
import { useFormatDate, useSettings, useToday } from '@/features/settings/hooks';

const NO_POINTS: GoalProgressPoint[] = [];

/** "7 books", "60%", "3 milestones": a value of this goal, for the chart. */
export function goalValueText(goal: Pick<Goal, 'progressMode' | 'progressUnit'>, v: number): string {
  switch (goal.progressMode) {
    case 'manual':
      return `${formatNumber(v, 0)}%`;
    case 'milestones':
      return `${formatNumber(v, 1)} milestone${v === 1 ? '' : 's'}`;
    case 'numeric':
      return `${formatNumber(v, 2)}${goal.progressUnit ? ` ${goal.progressUnit}` : ''}`;
    case 'account':
      return formatAmount(Math.round(v * 100));
  }
}

/**
 * The goal page's *Pace* section (PACE-6, design §4.1): one sentence with the amount, the
 * pace, the estimated finish and the verdict, then the progress chart. Goals without a pace
 * that have a progress history get the chart alone; others show nothing here.
 */
export function GoalPace({ goal }: { goal: Goal }) {
  const ids = useId();
  const today = useToday();
  const { day_start_hour } = useSettings();
  const formatDate = useFormatDate();
  const { data: history = NO_POINTS, isPending } = useGoalProgress(goal);
  const loading = goal.progressMode !== 'milestones' && isPending;
  if (loading) return null;

  const pace = paceOf(goal, history, today, DEFAULT_GOAL_PACE_RULES, day_start_hour);
  if (!pace && history.length === 0) return null;
  const series = amountSeries(goal, history, today, day_start_hour);
  const overdue = overdueMilestones(goal, today).length;
  const sentence = pace ? paceParts(goal, pace, today, formatDate) : null;

  return (
    <section className="stack-sm" aria-labelledby={`${ids}-heading`}>
      <h2 id={`${ids}-heading`}>{pace ? 'Pace' : 'Progress over time'}</h2>
      {sentence && (
        <p className="pace-sentence">
          {sentence.parts.join(' · ')} · <strong className="verdict">{sentence.verdict}</strong>
          {overdue > 0 && (
            <>
              {' · '}
              <span className="overdue">{overdueText(overdue)}</span>
            </>
          )}
        </p>
      )}
      <ProgressChart
        series={series}
        target={pace?.target ?? goalTargetAmount(goal)}
        targetDate={goal.targetDate}
        today={today}
        title={`${goal.title}, progress`}
        format={(v) => goalValueText(goal, v)}
        formatDate={formatDate}
      />
    </section>
  );
}
