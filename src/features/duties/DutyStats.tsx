import { useId } from 'react';
import { useDuties, useDutyChecks } from './hooks';
import { WEEKDAY_NAMES } from './labels';
import { dutyStats, type DutyTally } from '@/domain/services/duties';
import type { ISODate, Weekday } from '@/domain/types';
import type { Period } from '@/features/analytics/period';
import { orderedWeekdays } from '@/features/habits/describe';
import { useSettings } from '@/features/settings/hooks';

const describe = (t: DutyTally | undefined) =>
  !t || t.occurrences === 0
    ? '–'
    : `${t.onTime} on time · ${t.late} late · ${t.missed} missed, of ${t.occurrences}`;

/**
 * Analytics → Duties (task 22.3, DUTY-13): occurrences done on time, late or missed in the
 * period and the previous one (ANL-2), overall and per weekday. Derived from duties and
 * checks, never stored (ANL-5). Hidden when there are no duties and no history.
 */
export function DutyStats({
  period,
  periodName,
  previous,
  previousName,
  today,
}: {
  period: Period;
  periodName: string;
  /** Null for All time, which has no previous period (ANL-6). */
  previous: Period | null;
  previousName: string;
  today: ISODate;
}) {
  const ids = useId();
  const weekStart = useSettings().week_start;
  const { data: duties = [] } = useDuties();
  const { data: checks = [] } = useDutyChecks((previous ?? period).range.from, period.range.to);
  const now = dutyStats(duties, checks, period.range, today);
  const before = previous ? dutyStats(duties, checks, previous.range, today) : null;
  if (duties.length === 0 && now.total.occurrences === 0) return null;

  const weekdays = orderedWeekdays(weekStart).filter(
    (w: Weekday) => now.byWeekday.has(w) || !!before?.byWeekday.has(w) || duties.some((d) => d.weekday === w),
  );
  return (
    <section className="stack-sm" aria-labelledby={`${ids}-h`}>
      <h2 id={`${ids}-h`}>Duties</h2>
      <div className="card table-scroll">
        <table className="stats-table" aria-label="Duty stats">
          <thead>
            <tr>
              <th scope="col">
                <span className="sr-only">Day</span>
              </th>
              <th scope="col">{periodName}</th>
              <th scope="col" className="muted">
                {previous ? previousName : <span aria-label="No earlier period">—</span>}
              </th>
            </tr>
          </thead>
          <tbody>
            <tr>
              <th scope="row">All duty days</th>
              <td>{describe(now.total)}</td>
              <td className="muted">{before ? describe(before.total) : '—'}</td>
            </tr>
            {weekdays.map((w) => (
              <tr key={w}>
                <th scope="row">{WEEKDAY_NAMES[w]}</th>
                <td>{describe(now.byWeekday.get(w))}</td>
                <td className="muted">{before ? describe(before.byWeekday.get(w)) : '—'}</td>
              </tr>
            ))}
          </tbody>
        </table>
      </div>
      <p className="small muted">
        A day counts once all its duties are checked: on time on the day, late the day after. Today counts
        once it’s done.
      </p>
    </section>
  );
}
