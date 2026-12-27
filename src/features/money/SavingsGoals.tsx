import { Link } from 'react-router-dom';
import { formatAmount } from '@/domain/services/money';
import { DEFAULT_GOAL_PACE_RULES, paceOf } from '@/domain/services/pace';
import type { Goal, GoalProgressPoint } from '@/domain/types';
import { useGoals, useGoalsProgress } from '@/features/goals/hooks';
import { VERDICT_LABELS } from '@/features/goals/paceText';
import { useSettings, useToday } from '@/features/settings/hooks';

const NO_GOALS: Goal[] = [];
const NO_POINTS: GoalProgressPoint[] = [];

/** "$6,240 of $10,000": whole dollars on the Overview (SAV-4). */
const dollars = (cents: number) => formatAmount(Math.round(cents / 100) * 100).replace(/\.00$/, '');

/** Active account-balance goals (SAV-4); the Overview hides the section when there are none. */
export const activeSavingsGoals = (goals: readonly Goal[]) =>
  goals.filter((g) => g.status === 'active' && g.progressMode === 'account');

/**
 * The Money Overview's *Savings goals* (SAV-4, design §4.4): each active account-balance goal's
 * title (linking to it), amount of target and pace verdict (PACE-4).
 */
export function SavingsGoals() {
  const today = useToday();
  const { day_start_hour } = useSettings();
  const goals = activeSavingsGoals(useGoals().data ?? NO_GOALS);
  const { data: points = NO_POINTS } = useGoalsProgress(goals.map((g) => g.id));
  if (goals.length === 0) return null;

  return (
    <section className="stack-sm" aria-labelledby="money-savings">
      <h2 id="money-savings">Savings goals</h2>
      <ul className="plain list">
        {goals.map((g) => {
          const pace = paceOf(
            g,
            points.filter((p) => p.goalId === g.id),
            today,
            DEFAULT_GOAL_PACE_RULES,
            day_start_hour,
          );
          return (
            <li key={g.id} className="list-row">
              <Link className="grow" to={`/goals/${g.id}`}>
                {g.title}
              </Link>
              <span className="num">
                {dollars(g.accountBalanceCents ?? 0)} of {dollars(Math.round((g.progressTarget ?? 0) * 100))}
              </span>
              {pace && <span className="small">{VERDICT_LABELS[pace.verdict]}</span>}
            </li>
          );
        })}
      </ul>
    </section>
  );
}
