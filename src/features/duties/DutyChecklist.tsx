import { useSetDutyCheck } from './hooks';
import { countsFor, isLate, isOpen, missedLastWeek } from '@/domain/services/duties';
import type { CheckIndex } from '@/domain/services/duties';
import type { Duty, ISODate } from '@/domain/types';

/**
 * A day's duties as checkboxes (DUTY-5, DUTY-7, DUTY-8). `duties` are the weekday's duties;
 * those that don't count yet for `date` (added after it, DUTY-9) are shown disabled.
 * Used by the Duties page cards and the daily view.
 */
export function DutyChecklist({
  duties,
  checks,
  date,
  today,
  label,
}: {
  duties: Duty[];
  checks: CheckIndex;
  date: ISODate;
  today: ISODate;
  /** Accessible name of the list. */
  label: string;
}) {
  const setCheck = useSetDutyCheck();
  const open = isOpen(date, today);
  const missed = missedLastWeek(duties, checks, date);
  return (
    <ul className="plain duty-list" aria-label={label}>
      {duties.map((d) => {
        const counts = countsFor(d, date);
        const check = checks.get(d.id, date);
        return (
          <li key={d.id} className="duty-item">
            <label className="duty-check">
              <input
                type="checkbox"
                checked={!!check}
                disabled={!open || !counts}
                onChange={(e) => setCheck.mutate({ dutyId: d.id, date, checked: e.target.checked })}
              />
              <span className="duty-title">{d.title}</span>
            </label>
            {check && isLate(check) && <span className="tag small duty-late">late</span>}
            {missed.has(d.id) && (
              <span className="duty-missed" title="Missed last week">
                <span aria-hidden>⟲</span>
                <span className="sr-only">Missed last week</span>
              </span>
            )}
            {/* Added after this date (DUTY-9): it begins with the next occurrence. */}
            {!counts && <span className="small muted">starts next week</span>}
          </li>
        );
      })}
    </ul>
  );
}
