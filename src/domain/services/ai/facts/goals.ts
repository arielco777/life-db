import type { GoalProgressPoint } from '../../../types';
import { DEFAULT_GOAL_PACE_RULES, goalAmount, goalTargetAmount, overdueMilestones, paceOf } from '../../pace';
import type { ResolvedQuestion } from '../resolve';
import { factGoal, goalLink, type CompanionRepositories, type Fact, type FactContext } from './types';

/** Behind first, then the rest as the Goals tab orders them (the user's order). */
const VERDICT_ORDER = { behind: 0, 'not-enough-data': 1, 'on-track': 2, ahead: 3, reached: 4 } as const;

/**
 * Goal questions (AI-10): for every active goal, or the named ones whatever their status, its
 * pace and verdict (PACE) and overdue milestones. Savings goals' amounts are their accounts'
 * balances (SAV-1), as the goal repository gives them. Goals without a pace say where they stand.
 */
export async function goalFacts(
  repos: CompanionRepositories,
  q: ResolvedQuestion,
  ctx: FactContext,
): Promise<Fact[]> {
  const all = await repos.goals.list();
  const goals = q.goalIds.length
    ? q.goalIds.flatMap((id) => all.filter((g) => g.id === id))
    : all.filter((g) => g.status === 'active');
  const range = { from: q.period.from ?? ctx.today, to: q.period.to };
  if (!goals.length) return [{ kind: 'nothing', about: 'goals', range, link: '/goals' }];

  const points = await repos.goals.progressHistoryFor(goals.map((g) => g.id));
  const byGoal = new Map<string, GoalProgressPoint[]>();
  for (const p of points) byGoal.set(p.goalId, [...(byGoal.get(p.goalId) ?? []), p]);

  const paced: Fact[] = [];
  const others: Fact[] = [];
  for (const g of goals) {
    const overdue = overdueMilestones(g, ctx.today).length;
    const pace = paceOf(g, byGoal.get(g.id) ?? [], ctx.today, DEFAULT_GOAL_PACE_RULES, ctx.dayStartHour);
    if (pace) paced.push({ kind: 'pace', goal: factGoal(g), pace, overdue, link: goalLink(g.id) });
    else
      others.push({
        kind: 'goal',
        goal: factGoal(g),
        amount: goalTargetAmount(g) === null && g.progressMode !== 'manual' ? null : goalAmount(g),
        target: goalTargetAmount(g),
        overdue,
        link: goalLink(g.id),
      });
  }
  const verdict = (f: Fact) => (f.kind === 'pace' ? VERDICT_ORDER[f.pace.verdict] : 9);
  return [...paced.sort((a, b) => verdict(a) - verdict(b)), ...others];
}
