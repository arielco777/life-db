import { Link } from 'react-router-dom';
import { DutyChecklist } from './DutyChecklist';
import { useDuties, useDutyChecks } from './hooks';
import { dutiesCount, WEEKDAY_NAMES } from './labels';
import { addDays, weekdayOf } from '@/domain/services/dates';
import { CheckIndex, dutiesFor } from '@/domain/services/duties';
import type { ISODate } from '@/domain/types';
import { useToday } from '@/features/settings/hooks';

/**
 * The Duties section of the daily view (task 22.1, DUTY-11): the date's checklist, and on
 * today, yesterday's duties still open for late checks. Hidden when there's nothing to show.
 */
export function DayDuties({ date }: { date: ISODate }) {
  const today = useToday();
  const { data: duties = [] } = useDuties();
  // The date, yesterday's open occurrence, and the week before each ("missed last week").
  const { data: checks = [] } = useDutyChecks(addDays(date, -8), date);
  const index = new CheckIndex(checks);
  const weekday = weekdayOf(date);
  const counting = dutiesFor(duties, date);
  const left = counting.filter((d) => !index.get(d.id, date));
  const yesterday = addDays(today, -1);
  const leftover =
    date === today ? dutiesFor(duties, yesterday).filter((d) => !index.get(d.id, yesterday)) : [];
  // Only duties that count for the date (DUTY-9): one created today isn't on earlier days.
  if (counting.length === 0 && leftover.length === 0) return null;

  const status =
    date === today
      ? left.length === 0
        ? 'All done today'
        : `${left.length} of ${counting.length} left today`
      : date === yesterday
        ? `${left.length} left · late until tonight`
        : date > today
          ? 'Upcoming'
          : `${counting.length - left.length} of ${counting.length} done`;

  return (
    <section className="day-section day-duties" aria-labelledby="day-duties">
      <div className="section-head">
        <h2 id="day-duties" className="section-title">
          Duties
        </h2>
        {counting.length > 0 && <span className="small muted">{status}</span>}
      </div>
      {counting.length > 0 && (
        <DutyChecklist
          duties={counting}
          checks={index}
          date={date}
          today={today}
          label={`${WEEKDAY_NAMES[weekday]}’s duties`}
        />
      )}
      {leftover.length > 0 && (
        <div className="stack-xs day-duties-late">
          <p className="small">
            {dutiesCount(leftover.length)} left from {WEEKDAY_NAMES[weekdayOf(yesterday)]}, can still be done
            today
          </p>
          <DutyChecklist
            duties={leftover}
            checks={index}
            date={yesterday}
            today={today}
            label={`${WEEKDAY_NAMES[weekdayOf(yesterday)]}’s duties left`}
          />
        </div>
      )}
      <p className="small">
        <Link to="/duties">All duties →</Link>
      </p>
    </section>
  );
}
