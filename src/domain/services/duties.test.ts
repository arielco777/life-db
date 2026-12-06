import { logicalDateOf } from './clock';
import { addDays, weekdayOf } from './dates';
import {
  cardOccurrence,
  countsFor,
  dutiesLeft,
  dutyStats,
  isLate,
  isOpen,
  missedLastWeek,
  occurrenceShown,
  occurrenceStatus,
} from './duties';
import type { Duty, DutyCheck, Weekday } from '../types';
import { WEEKDAYS } from '../types';

// 2026-12-12 is a Saturday.
const SAT = '2026-12-12';
const SUN = '2026-12-13';

let n = 0;
const duty = (weekday: Weekday, countsFrom = '2026-11-01', title = `duty ${++n}`): Duty => ({
  id: `d${n}`,
  weekday,
  title,
  sortOrder: n,
  countsFrom,
  createdAt: '',
  updatedAt: '',
});
const check = (d: Duty, date: string, checkedOn = date): DutyCheck => ({ dutyId: d.id, date, checkedOn });

describe('which occurrence a card shows (DUTY-6)', () => {
  it('today for today’s weekday, yesterday for yesterday’s, otherwise the next one', () => {
    expect(weekdayOf(SAT)).toBe('sat');
    expect(occurrenceShown('sat', SAT)).toBe(SAT);
    expect(occurrenceShown('fri', SAT)).toBe('2026-12-11');
    expect(occurrenceShown('sun', SAT)).toBe(SUN);
    expect(occurrenceShown('thu', SAT)).toBe('2026-12-17');
    // On Sunday the Saturday card still shows Saturday (yesterday), not next Saturday.
    expect(occurrenceShown('sat', SUN)).toBe(SAT);
  });

  it('every weekday against every today lands within the next week, never two days back', () => {
    for (let i = 0; i < 7; i++) {
      const today = addDays(SAT, i);
      for (const wd of WEEKDAYS) {
        const shown = occurrenceShown(wd, today);
        expect(weekdayOf(shown)).toBe(wd);
        expect(shown >= addDays(today, -1) && shown <= addDays(today, 5)).toBe(true);
      }
    }
  });
});

describe('open, on time and late (DUTY-7)', () => {
  it('opens on the day and the day after, never before, closed after that', () => {
    expect(isOpen(SAT, addDays(SAT, -1))).toBe(false);
    expect(isOpen(SAT, SAT)).toBe(true);
    expect(isOpen(SAT, SUN)).toBe(true);
    expect(isOpen(SAT, addDays(SAT, 2))).toBe(false);
  });

  it('a check made the day after is late', () => {
    const d = duty('sat');
    expect(isLate(check(d, SAT))).toBe(false);
    expect(isLate(check(d, SAT, SUN))).toBe(true);
  });

  it('with the day starting at 4 a.m., 1 a.m. on Sunday is still Saturday', () => {
    const oneAm = new Date(2026, 11, 13, 1, 0);
    expect(logicalDateOf(oneAm, 4)).toBe(SAT);
    expect(occurrenceShown('sat', logicalDateOf(oneAm, 4))).toBe(SAT);
  });
});

describe('what counts (DUTY-9) and occurrence status', () => {
  it('a duty counts on its weekday from the day it was created, including that day', () => {
    const d = duty('sat', SAT);
    expect(countsFor(d, SAT)).toBe(true);
    expect(countsFor(d, addDays(SAT, -7))).toBe(false);
    expect(countsFor(d, SUN)).toBe(false);
    const midWeek = duty('sat', '2026-12-09'); // created on a Wednesday
    expect(countsFor(midWeek, SAT)).toBe(true);
  });

  it('empty, upcoming, open, done on time, done late, missed', () => {
    const a = duty('sat');
    const b = duty('sat');
    const ds = [a, b];
    expect(occurrenceStatus(ds, [], SUN, SAT)).toBe('empty');
    expect(occurrenceStatus(ds, [], addDays(SAT, 7), SAT)).toBe('upcoming');
    expect(occurrenceStatus(ds, [check(a, SAT)], SAT, SAT)).toBe('open');
    expect(occurrenceStatus(ds, [check(a, SAT), check(b, SAT)], SAT, SAT)).toBe('done-on-time');
    expect(occurrenceStatus(ds, [check(a, SAT), check(b, SAT, SUN)], SAT, SUN)).toBe('done-late');
    expect(occurrenceStatus(ds, [check(a, SAT)], SAT, SUN)).toBe('open'); // late checks still possible
    expect(occurrenceStatus(ds, [check(a, SAT)], SAT, addDays(SUN, 1))).toBe('missed');
  });
});

describe('missed last week (DUTY-8) and what’s left (DUTY-11, DUTY-12)', () => {
  it('marks duties unchecked in the previous occurrence, but not ones that didn’t count then', () => {
    const done = duty('sat');
    const skipped = duty('sat');
    const added = duty('sat', '2026-12-10');
    const ds = [done, skipped, added];
    const prev = addDays(SAT, -7);
    expect([...missedLastWeek(ds, [check(done, prev)], SAT)]).toEqual([skipped.id]);
  });

  it('counts today’s unchecked duties and yesterday’s while it is open', () => {
    const sat1 = duty('sat');
    const sat2 = duty('sat');
    const sun1 = duty('sun');
    const left = dutiesLeft([sat1, sat2, sun1], [check(sat1, SAT)], SUN);
    expect(left.today.map((d) => d.id)).toEqual([sun1.id]);
    expect(left.yesterday.map((d) => d.id)).toEqual([sat2.id]);
    expect(left.count).toBe(2);
  });
});

describe('stats (DUTY-13)', () => {
  it('counts on time, late and missed, skipping empty, upcoming and unfinished open days', () => {
    const a = duty('sat');
    const b = duty('wed', '2026-11-25');
    // Saturdays from Nov 7: Nov 7 on time, Nov 14 late, Nov 21 missed, Nov 28 missed, Dec 5 on time,
    // Dec 12 (today) not done → not counted. Wednesdays from Nov 25: Nov 25 missed, Dec 2 on time,
    // Dec 9 missed.
    const checks = [
      check(a, '2026-11-07'),
      check(a, '2026-11-14', '2026-11-15'),
      check(a, '2026-12-05'),
      check(b, '2026-12-02'),
    ];
    const { total, byWeekday } = dutyStats([a, b], checks, { from: '2026-11-01', to: '2026-12-31' }, SAT);
    expect(total).toEqual({ occurrences: 8, onTime: 3, late: 1, missed: 4 });
    expect(byWeekday.get('sat')).toEqual({ occurrences: 5, onTime: 2, late: 1, missed: 2 });
    expect(byWeekday.get('wed')).toEqual({ occurrences: 3, onTime: 1, late: 0, missed: 2 });
    // Today counts once it's done.
    const done = dutyStats([a], [...checks, check(a, SAT)], { from: SAT, to: SAT }, SAT);
    expect(done.total).toEqual({ occurrences: 1, onTime: 1, late: 0, missed: 0 });
  });
});

describe('a card for a day whose duties were all created today (hotfix)', () => {
  it('shows the next occurrence, not a yesterday with nothing to check', () => {
    const fresh = duty('sat', SUN); // created on Sunday, for Saturdays
    expect(cardOccurrence('sat', [fresh], SUN)).toBe(addDays(SAT, 7));
    // With one older duty, yesterday is still open for it (and shown).
    const older = duty('sat');
    expect(cardOccurrence('sat', [older, fresh], SUN)).toBe(SAT);
    // Other cards are unaffected.
    expect(cardOccurrence('sun', [duty('sun', SUN)], SUN)).toBe(SUN);
    expect(cardOccurrence('mon', [duty('mon', SUN)], SUN)).toBe('2026-12-14');
  });
});
