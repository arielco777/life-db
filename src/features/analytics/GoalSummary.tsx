import { useId, useMemo, useState } from 'react';
import { Link } from 'react-router-dom';
import {
  DEFAULT_GOAL_PACE_RULES,
  overdueMilestones,
  paceOf,
  type GoalPace,
  type Verdict,
} from '@/domain/services/pace';
import type { GoalProgressPoint, GoalStatus, UUID } from '@/domain/types';
import {
  CategoryFilter,
  matchesCategory,
  type CategoryFilterValue,
} from '@/features/categories/CategoryFilter';
import { useCategories } from '@/features/categories/hooks';
import { STATUS_LABELS, STATUS_ORDER } from '@/features/goals/describe';
import { useGoals, useGoalsProgress } from '@/features/goals/hooks';
import { finishText, overdueText, VERDICT_LABELS } from '@/features/goals/paceText';
import { ProgressBar } from '@/features/goals/ProgressBar';
import { useFormatDate, useSettings, useToday } from '@/features/settings/hooks';

/** PACE-8's default order; goals without a pace come after, in their usual order. */
const VERDICT_ORDER: readonly Verdict[] = ['behind', 'on-track', 'ahead', 'not-enough-data', 'reached'];
const NO_POINTS: GoalProgressPoint[] = [];

/**
 * Every goal with its status, progress, pace and target date, filtered by status and
 * category (tasks 13.5, ANL-4, CAT-5, PACE-8). Behind goals first. Not tied to the period:
 * goals span their own dates.
 */
export function GoalSummary() {
  const ids = useId();
  const formatDate = useFormatDate();
  const { data: goals = [], isPending } = useGoals();
  const { data: categories = [] } = useCategories();
  const [status, setStatus] = useState<GoalStatus | 'all' | 'open'>('open');
  const [category, setCategory] = useState<CategoryFilterValue>('all');
  const today = useToday();
  const { day_start_hour } = useSettings();
  const catName = new Map(categories.map((c) => [c.id, c.name]));
  // One query for the history of every goal that can have a pace (PACE-1).
  const pacedIds = useMemo(
    () =>
      goals
        .filter((g) => g.status === 'active' && g.targetDate && g.progressMode !== 'milestones')
        .map((g) => g.id),
    [goals],
  );
  const { data: points = NO_POINTS } = useGoalsProgress(pacedIds);
  const paces = useMemo(() => {
    const byGoal = new Map<UUID, GoalProgressPoint[]>();
    for (const p of points) {
      const list = byGoal.get(p.goalId);
      if (list) list.push(p);
      else byGoal.set(p.goalId, [p]);
    }
    return new Map<UUID, GoalPace | null>(
      goals.map((g) => [
        g.id,
        paceOf(g, byGoal.get(g.id) ?? NO_POINTS, today, DEFAULT_GOAL_PACE_RULES, day_start_hour),
      ]),
    );
  }, [goals, points, today, day_start_hour]);
  const rank = (id: UUID) => {
    const v = paces.get(id)?.verdict;
    return v ? VERDICT_ORDER.indexOf(v) : VERDICT_ORDER.length;
  };
  const shown = goals
    .filter((g) =>
      status === 'all'
        ? true
        : status === 'open'
          ? g.status !== 'completed' && g.status !== 'abandoned'
          : g.status === status,
    )
    .filter((g) => matchesCategory(category, g.categoryId))
    // PACE-8: by verdict, then grouped by status like the goals page, user order within each.
    .sort(
      (a, b) => rank(a.id) - rank(b.id) || STATUS_ORDER.indexOf(a.status) - STATUS_ORDER.indexOf(b.status),
    );

  return (
    <section className="stack-sm" aria-labelledby={`${ids}-heading`}>
      <h2 id={`${ids}-heading`}>Goals</h2>
      {!isPending && goals.length === 0 ? (
        <p className="small muted">
          No goals yet. <Link to="/goals/new">Create one</Link> to see it here.
        </p>
      ) : (
        <>
          <div className="row">
            <select
              aria-label="Filter goals by status"
              value={status}
              onChange={(e) => setStatus(e.target.value as typeof status)}
            >
              <option value="open">In progress (not finished)</option>
              <option value="all">All statuses</option>
              {STATUS_ORDER.map((s) => (
                <option key={s} value={s}>
                  {STATUS_LABELS[s]}
                </option>
              ))}
            </select>
            <CategoryFilter
              value={category}
              onChange={setCategory}
              usedCategoryIds={goals.map((g) => g.categoryId)}
            />
          </div>
          {shown.length === 0 ? (
            <p className="small muted">No goals match these filters.</p>
          ) : (
            <div className="table-scroll">
              <table className="goal-table">
                <caption className="sr-only">Goals with status, progress, pace and target date</caption>
                <thead>
                  <tr>
                    <th scope="col">Goal</th>
                    <th scope="col">Status</th>
                    <th scope="col">Progress</th>
                    <th scope="col">Pace</th>
                    <th scope="col">Target date</th>
                    <th scope="col">Category</th>
                  </tr>
                </thead>
                <tbody>
                  {shown.map((g) => (
                    <tr key={g.id}>
                      <th scope="row">
                        <Link to={`/goals/${g.id}`}>{g.title}</Link>
                      </th>
                      <td>{STATUS_LABELS[g.status]}</td>
                      <td>
                        <ProgressBar goal={g} label={`${g.title} progress`} />
                      </td>
                      <td>
                        <PaceCell
                          pace={paces.get(g.id) ?? null}
                          overdue={overdueMilestones(g, today).length}
                        />
                      </td>
                      <td>{g.targetDate ? formatDate(g.targetDate) : <span className="muted">–</span>}</td>
                      <td>{g.categoryId ? catName.get(g.categoryId) : <span className="muted">–</span>}</td>
                    </tr>
                  ))}
                </tbody>
              </table>
            </div>
          )}
        </>
      )}
    </section>
  );
}

/** Verdict, estimated finish and overdue count, in words (PACE-8). */
function PaceCell({ pace, overdue }: { pace: GoalPace | null; overdue: number }) {
  const today = useToday();
  const formatDate = useFormatDate();
  const finish =
    pace?.estimatedFinish && pace.verdict !== 'reached'
      ? finishText(pace.estimatedFinish, today, formatDate)
      : null;
  if (!pace && overdue === 0) return <span className="muted">–</span>;
  return (
    <span className="stack-xs">
      {pace && <strong className="verdict">{VERDICT_LABELS[pace.verdict]}</strong>}
      {finish && <span className="small muted">Done {finish}</span>}
      {overdue > 0 && <span className="small overdue">{overdueText(overdue)}</span>}
    </span>
  );
}
