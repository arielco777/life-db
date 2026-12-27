import type { Cents, Frequency, ISODate, RecurringItem } from '../types';
import { addDays, addMonths, daysInMonth, diffDays, monthOf, weekdayOf } from './dates';

/**
 * Recurring schedules (V1.3.0, design §3.1). Occurrences always come from the anchor (the
 * first date), never from the previous one, so a monthly item on the 31st falls on Jan 31,
 * Feb 28 and Mar 31. Plain data only (NFR-41).
 */

/** "+99 more due" at most (MNY-17), so an item left for years stays cheap. */
export const MAX_MORE_DUE = 99;
/** *Coming up* looks this many days ahead (MNY-17). */
export const COMING_UP_DAYS = 7;

type Schedule = Pick<RecurringItem, 'frequency' | 'firstDate'>;

const clampDay = (month: string, day: number) =>
  `${month}-${String(Math.min(day, daysInMonth(month))).padStart(2, '0')}`;

/** Occurrence `n` (n ≥ 0) of the schedule. */
export function occurrence(item: Schedule, n: number): ISODate {
  const first = item.firstDate;
  const day = Number(first.slice(8, 10));
  switch (item.frequency) {
    case 'weekly':
      return addDays(first, 7 * n);
    case 'monthly':
      return clampDay(addMonths(monthOf(first), n), day);
    case 'yearly':
      return clampDay(`${Number(first.slice(0, 4)) + n}-${first.slice(5, 7)}`, day);
  }
}

/** The first occurrence on or after `date`. */
export function nextOnOrAfter(item: Schedule, date: ISODate): ISODate {
  if (date <= item.firstDate) return item.firstDate;
  const first = item.firstDate;
  let n: number;
  switch (item.frequency) {
    case 'weekly':
      n = Math.floor(diffDays(first, date) / 7);
      break;
    case 'monthly':
      n =
        (Number(date.slice(0, 4)) - Number(first.slice(0, 4))) * 12 +
        (Number(date.slice(5, 7)) - Number(first.slice(5, 7)));
      break;
    case 'yearly':
      n = Number(date.slice(0, 4)) - Number(first.slice(0, 4));
      break;
  }
  n = Math.max(0, n - 1);
  while (occurrence(item, n) < date) n++;
  return occurrence(item, n);
}

/** The occurrence after `occurrenceDate`. */
export const after = (item: Schedule, occurrenceDate: ISODate): ISODate =>
  nextOnOrAfter(item, addDays(occurrenceDate, 1));

/** Whether `date` is one of the schedule's occurrences. */
export const isOccurrence = (item: Schedule, date: ISODate): boolean => nextOnOrAfter(item, date) === date;

/**
 * The due occurrences: `nextDue` and every one after it up to today, oldest first, at most
 * {@link MAX_MORE_DUE} + 1 of them.
 */
export function dueOccurrences(item: Schedule & Pick<RecurringItem, 'nextDue'>, today: ISODate): ISODate[] {
  const out: ISODate[] = [];
  for (let d = item.nextDue; d <= today && out.length <= MAX_MORE_DUE; d = after(item, d)) out.push(d);
  return out;
}

export interface DueEntry<T> {
  item: T;
  /** The occurrence to record or skip. */
  due: ISODate;
  /** Further missed occurrences after this one, up to {@link MAX_MORE_DUE}. */
  moreDue: number;
}

type DueItem = Schedule & Pick<RecurringItem, 'nextDue' | 'stoppedAt' | 'sortOrder'> & { deletedAt?: string };

/**
 * MNY-17: live items due today or earlier (oldest first), and those due in the next 7 days
 * (soonest first). Ties go by the items' order.
 */
export function dueList<T extends DueItem>(
  items: readonly T[],
  today: ISODate,
): { overdue: DueEntry<T>[]; comingUp: DueEntry<T>[] } {
  const horizon = addDays(today, COMING_UP_DAYS);
  const live = items.filter((i) => !i.stoppedAt && !i.deletedAt);
  const order = (a: DueEntry<T>, b: DueEntry<T>) =>
    a.due < b.due ? -1 : a.due > b.due ? 1 : a.item.sortOrder - b.item.sortOrder;
  return {
    overdue: live
      .filter((i) => i.nextDue <= today)
      .map((item) => ({ item, due: item.nextDue, moreDue: dueOccurrences(item, today).length - 1 }))
      .sort(order),
    comingUp: live
      .filter((i) => i.nextDue > today && i.nextDue <= horizon)
      .map((item) => ({ item, due: item.nextDue, moreDue: 0 }))
      .sort(order),
  };
}

/** The usual amount as a monthly amount, in whole cents (MNY-16). */
export function monthlyEquivalent(item: Pick<RecurringItem, 'frequency' | 'amountCents'>): Cents {
  switch (item.frequency) {
    case 'weekly':
      return Math.round((item.amountCents * 52) / 12);
    case 'monthly':
      return item.amountCents;
    case 'yearly':
      return Math.round(item.amountCents / 12);
  }
}

const WEEKDAY_PLURAL = {
  mon: 'Mondays',
  tue: 'Tuesdays',
  wed: 'Wednesdays',
  thu: 'Thursdays',
  fri: 'Fridays',
  sat: 'Saturdays',
  sun: 'Sundays',
} as const;
const MONTHS = ['Jan', 'Feb', 'Mar', 'Apr', 'May', 'Jun', 'Jul', 'Aug', 'Sep', 'Oct', 'Nov', 'Dec'];

/** 1 → "1st", 22 → "22nd", 13 → "13th". */
export function ordinal(n: number): string {
  const teen = n % 100 >= 11 && n % 100 <= 13;
  const suffix = teen ? 'th' : (({ 1: 'st', 2: 'nd', 3: 'rd' } as Record<number, string>)[n % 10] ?? 'th');
  return `${n}${suffix}`;
}

/** "Weekly on Mondays", "Monthly on the 1st", "Yearly on Mar 14" (MNY-16). */
export function scheduleText(item: Schedule): string {
  const day = Number(item.firstDate.slice(8, 10));
  const labels: Record<Frequency, () => string> = {
    weekly: () => `Weekly on ${WEEKDAY_PLURAL[weekdayOf(item.firstDate)]}`,
    monthly: () => `Monthly on the ${ordinal(day)}`,
    yearly: () => `Yearly on ${MONTHS[Number(item.firstDate.slice(5, 7)) - 1]} ${day}`,
  };
  return labels[item.frequency]();
}
