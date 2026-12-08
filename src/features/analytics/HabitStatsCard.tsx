import { Link } from 'react-router-dom';
import { BarChart } from './BarChart';
import { habitChart } from './habitChart';
import type { Period } from './period';
import { statRows } from './statRows';
import { TrendChip } from './TrendChip';
import { computeStats } from '@/domain/services/stats';
import type { ValuesByDate } from '@/domain/services/targets';
import type { Trend } from '@/domain/services/trends';
import type { Habit, ISODate } from '@/domain/types';
import { useSettings } from '@/features/settings/hooks';

interface HabitStatsCardProps {
  habit: Habit;
  period: Period;
  periodName: string;
  /** Null for All time, which has no previous period (ANL-2, ANL-6). */
  previous: Period | null;
  previousName: string;
  /** The habit's trend (TRND-3), shown in the header with a link to its history. */
  trend?: Trend;
  /** The habit's values; must cover both periods. */
  values: ValuesByDate;
  today: ISODate;
  /** Link the habit's name to its page (off on the habit page itself). */
  linkName?: boolean;
}

/**
 * One habit's stats for the period next to the previous period's (ANL-1, ANL-2), and its
 * chart (ANL-3). Everything is computed from entries on the fly (ANL-5).
 */
export function HabitStatsCard({
  habit,
  period,
  periodName,
  previous,
  previousName,
  trend,
  values,
  today,
  linkName = true,
}: HabitStatsCardProps) {
  const { week_start, date_format } = useSettings();
  const opts = { weekStart: week_start, today };
  const now = statRows(habit, computeStats(habit, values, period.range, opts));
  const before = previous && statRows(habit, computeStats(habit, values, previous.range, opts));
  const chart = habitChart(habit, values, period.range, { ...opts, dateFormat: date_format });

  return (
    <article className="card stack-sm habit-stats" aria-labelledby={`stats-${habit.id}`}>
      <h3 id={`stats-${habit.id}`} className="habit-stats-title">
        {linkName ? <Link to={`/habits/${habit.id}`}>{habit.name}</Link> : habit.name}
        {/* On the habit page the heading already says so. */}
        {linkName && habit.archivedAt && <span className="badge">Archived</span>}
      </h3>
      {trend && <TrendChip habit={habit} trend={trend} />}
      <table className="stats-table" aria-label={`${habit.name} stats`}>
        <thead>
          <tr>
            <th scope="col">
              <span className="sr-only">Stat</span>
            </th>
            <th scope="col">{periodName}</th>
            <th scope="col" className="muted">
              {previous ? previousName : <span aria-label="No earlier period">—</span>}
            </th>
          </tr>
        </thead>
        <tbody>
          {now.map((r, i) => (
            <tr key={r.key}>
              <th scope="row">{r.label}</th>
              <td>{r.value}</td>
              <td className="muted">{!before ? '—' : r.comparable ? before[i]!.value : '–'}</td>
            </tr>
          ))}
        </tbody>
      </table>
      <BarChart {...chart} title={`${habit.name}, ${periodName}`} />
      {linkName && (
        <p className="small habit-stats-history">
          <Link to={`/habits/${habit.id}#history`} aria-label={`${habit.name}: history`}>
            History →
          </Link>
        </p>
      )}
    </article>
  );
}
