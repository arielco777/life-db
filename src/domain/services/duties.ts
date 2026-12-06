import { addDays, eachDay, weekdayOf } from './dates';
import type { DateRange } from '../repositories';
import type { Duty, DutyCheck, ISODate, UUID, Weekday } from '../types';

/**
 * Duty rules (V1.6 design §3). Pure functions of (duties, checks, today), where `today`
 * is always the logical date (SET-4). The Duties page, the daily view, the navigation
 * badge and analytics all use these, so they can't disagree.
 */

/**
 * The date a weekday's card shows (DUTY-6): today for today's weekday, yesterday for
 * yesterday's (still open for late checks), otherwise the next date on that weekday.
 */
export function occurrenceShown(weekday: Weekday, today: ISODate): ISODate {
  if (weekdayOf(today) === weekday) return today;
  const yesterday = addDays(today, -1);
  if (weekdayOf(yesterday) === weekday) return yesterday;
  let d = addDays(today, 1);
  while (weekdayOf(d) !== weekday) d = addDays(d, 1);
  return d;
}

/**
 * The date a weekday's card shows, given its duties (DUTY-6, DUTY-9). Like
 * `occurrenceShown`, except that yesterday is only shown while at least one duty counted
 * for it: a day whose duties were all created (or moved there) today has nothing to check
 * late, so its card shows the next occurrence instead.
 */
export function cardOccurrence(weekday: Weekday, duties: Duty[], today: ISODate): ISODate {
  const shown = occurrenceShown(weekday, today);
  if (shown === addDays(today, -1) && dutiesFor(duties, shown).length === 0) return addDays(shown, 7);
  return shown;
}

/** DUTY-7: an occurrence can be checked on its date (on time) or the day after (late). */
export const isOpen = (date: ISODate, today: ISODate): boolean =>
  date === today || date === addDays(today, -1);

export const isLate = (c: DutyCheck): boolean => c.checkedOn > c.date;

/** DUTY-9: on its weekday, from the date it was created or last moved. */
export const countsFor = (duty: Duty, date: ISODate): boolean =>
  duty.countsFrom <= date && weekdayOf(date) === duty.weekday;

export type OccurrenceStatus =
  /** No duty counts for the date. */
  | 'empty'
  /** Still checkable, not all checked. */
  | 'open'
  | 'done-on-time'
  /** All checked, at least one the day after. */
  | 'done-late'
  /** Closed with something unchecked. */
  | 'missed'
  | 'upcoming';

/** Checks by duty and date, for quick lookups. */
export class CheckIndex {
  private readonly map = new Map<string, DutyCheck>();
  constructor(checks: Iterable<DutyCheck>) {
    for (const c of checks) this.map.set(`${c.dutyId}|${c.date}`, c);
  }
  get(dutyId: UUID, date: ISODate): DutyCheck | undefined {
    return this.map.get(`${dutyId}|${date}`);
  }
}

const index = (checks: DutyCheck[] | CheckIndex) =>
  checks instanceof CheckIndex ? checks : new CheckIndex(checks);

/** The duties that count for `date`, in their order. */
export const dutiesFor = (duties: Duty[], date: ISODate): Duty[] => duties.filter((d) => countsFor(d, date));

export function occurrenceStatus(
  duties: Duty[],
  checks: DutyCheck[] | CheckIndex,
  date: ISODate,
  today: ISODate,
): OccurrenceStatus {
  const counting = dutiesFor(duties, date);
  if (counting.length === 0) return 'empty';
  if (date > today) return 'upcoming';
  const idx = index(checks);
  const done = counting.map((d) => idx.get(d.id, date));
  if (done.every((c) => c !== undefined)) return done.some((c) => isLate(c!)) ? 'done-late' : 'done-on-time';
  return isOpen(date, today) ? 'open' : 'missed';
}

/**
 * DUTY-8: duties of the occurrence on `date` that counted for the previous one (a week
 * earlier) and weren't checked there.
 */
export function missedLastWeek(duties: Duty[], checks: DutyCheck[] | CheckIndex, date: ISODate): Set<UUID> {
  const prev = addDays(date, -7);
  const idx = index(checks);
  return new Set(
    dutiesFor(duties, date)
      .filter((d) => countsFor(d, prev) && !idx.get(d.id, prev))
      .map((d) => d.id),
  );
}

/**
 * What's left to do now (DUTY-11, DUTY-12): today's unchecked duties, and yesterday's
 * while its occurrence is still open for late checks.
 */
export function dutiesLeft(duties: Duty[], checks: DutyCheck[] | CheckIndex, today: ISODate) {
  const idx = index(checks);
  const yesterday = addDays(today, -1);
  const left = (date: ISODate) => dutiesFor(duties, date).filter((d) => !idx.get(d.id, date));
  const todayLeft = left(today);
  const yesterdayLeft = left(yesterday);
  return { today: todayLeft, yesterday: yesterdayLeft, count: todayLeft.length + yesterdayLeft.length };
}

export interface DutyTally {
  /** Occurrences counted: on time + late + missed. */
  occurrences: number;
  onTime: number;
  late: number;
  missed: number;
}

const tally = (): DutyTally => ({ occurrences: 0, onTime: 0, late: 0, missed: 0 });

/**
 * DUTY-13: occurrences in `range` up to today, completed on time, completed late or
 * missed, overall and per weekday. Empty and upcoming dates aren't counted, nor an
 * occurrence still open and not yet done (today, or yesterday awaiting a late check).
 */
export function dutyStats(duties: Duty[], checks: DutyCheck[], range: DateRange, today: ISODate) {
  const idx = new CheckIndex(checks);
  const total = tally();
  const byWeekday = new Map<Weekday, DutyTally>();
  const to = range.to < today ? range.to : today;
  if (range.from > to) return { total, byWeekday };
  for (const date of eachDay({ from: range.from, to })) {
    const status = occurrenceStatus(duties, idx, date, today);
    if (status === 'empty' || status === 'upcoming' || status === 'open') continue;
    const wd = weekdayOf(date);
    const t = byWeekday.get(wd) ?? tally();
    byWeekday.set(wd, t);
    for (const x of [total, t]) {
      x.occurrences++;
      if (status === 'done-on-time') x.onTime++;
      else if (status === 'done-late') x.late++;
      else x.missed++;
    }
  }
  return { total, byWeekday };
}
