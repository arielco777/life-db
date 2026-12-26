import { eachDay } from './dates';
import {
  CHANGES_PER_MONTH,
  eventItems,
  goalItems,
  habitItems,
  monthChanges,
  recordItems,
  sortTimeline,
  timelineItems,
  topChanges,
  type ChangeItem,
  type TimelineGoal,
  type TimelineHabit,
  type TimelineItem,
} from './timeline';
import type { HabitTarget, HabitType, Milestone } from '../types';

const TODAY = '2026-08-15';
const opts = { weekStart: 'mon' as const };

let n = 0;
const habit = (type: HabitType, extra: Partial<TimelineHabit> = {}): TimelineHabit => ({
  id: `h${++n}`,
  name: `Habit ${n}`,
  type,
  frequency: { type: 'daily' },
  startDate: '2026-01-01',
  sortOrder: n,
  ...extra,
});
const fill = (from: string, to: string, value: number | ((d: string) => number | undefined)) =>
  eachDay({ from, to }).flatMap((d) => {
    const v = typeof value === 'function' ? value(d) : value;
    return v === undefined ? [] : [[d, v] as const];
  });
const values = (...parts: (readonly (readonly [string, number])[])[]) => new Map(parts.flat());
const atLeast = (value: number): HabitTarget => ({ value, op: 'at_least', period: 'day' });
const atMost = (value: number): HabitTarget => ({ value, op: 'at_most', period: 'day' });

const goal = (extra: Partial<TimelineGoal> = {}): TimelineGoal => ({
  id: 'g1',
  title: 'Read 20 books',
  createdAt: '2026-02-10T12:00:00.000Z',
  milestones: [],
  ...extra,
});
const milestone = (title: string, completedAt?: string): Milestone => ({
  id: title,
  goalId: 'g1',
  title,
  ...(completedAt ? { completedAt } : {}),
  sortOrder: 0,
  createdAt: '2026-01-01T12:00:00.000Z',
  updatedAt: '2026-01-01T12:00:00.000Z',
});

describe('life events (TIME-3)', () => {
  it('one item on the start date: one day, a range, ongoing; future events left out', () => {
    const items = eventItems(
      [
        { id: 'e1', name: 'Concert', startDate: '2026-03-02' },
        {
          id: 'e2',
          name: 'Vacation in Spain',
          startDate: '2026-06-03',
          endDate: '2026-06-17',
          categoryId: 'c1',
        },
        { id: 'e3', name: 'Course', startDate: '2026-08-01', endDate: '2026-09-30' },
        { id: 'e4', name: 'Wedding', startDate: '2026-08-16' },
        { id: 'e5', name: 'Same day', startDate: '2026-04-04', endDate: '2026-04-04' },
      ],
      TODAY,
    );
    expect(items).toEqual([
      {
        kind: 'event',
        date: '2026-03-02',
        eventId: 'e1',
        name: 'Concert',
        from: '2026-03-02',
        ongoing: false,
      },
      {
        kind: 'event',
        date: '2026-06-03',
        eventId: 'e2',
        name: 'Vacation in Spain',
        from: '2026-06-03',
        to: '2026-06-17',
        ongoing: false,
        categoryId: 'c1',
      },
      {
        kind: 'event',
        date: '2026-08-01',
        eventId: 'e3',
        name: 'Course',
        from: '2026-08-01',
        to: '2026-09-30',
        ongoing: true,
      },
      {
        kind: 'event',
        date: '2026-04-04',
        eventId: 'e5',
        name: 'Same day',
        from: '2026-04-04',
        ongoing: false,
      },
    ]);
  });
});

describe('goals and milestones (TIME-4)', () => {
  it('started on the start date, or on the day it was created', () => {
    expect(goalItems([goal({ startDate: '2026-01-05' })], TODAY)).toEqual([
      { kind: 'goal', what: 'started', date: '2026-01-05', goalId: 'g1', title: 'Read 20 books' },
    ]);
    expect(goalItems([goal()], TODAY)[0]!.date).toBe('2026-02-10');
  });

  it('completed on its completion date, and each milestone when reached', () => {
    const items = goalItems(
      [
        goal({
          title: 'Write a novel',
          categoryId: 'c2',
          startDate: '2026-01-05',
          completedAt: '2026-07-20',
          milestones: [milestone('Finish chapter 5', '2026-04-01'), milestone('Edit')],
        }),
      ],
      TODAY,
    );
    expect(items).toEqual([
      {
        kind: 'goal',
        what: 'started',
        date: '2026-01-05',
        goalId: 'g1',
        title: 'Write a novel',
        categoryId: 'c2',
      },
      {
        kind: 'goal',
        what: 'completed',
        date: '2026-07-20',
        goalId: 'g1',
        title: 'Write a novel',
        categoryId: 'c2',
      },
      {
        kind: 'goal',
        what: 'milestone',
        date: '2026-04-01',
        goalId: 'g1',
        title: 'Write a novel',
        milestone: 'Finish chapter 5',
        categoryId: 'c2',
      },
    ]);
  });

  it('whatever the status, but nothing that starts after today', () => {
    expect(goalItems([goal({ startDate: '2026-09-01' })], TODAY)).toEqual([]);
  });
});

describe('habits (TIME-5)', () => {
  it('started, ended, or archived when there is no end date', () => {
    const h = habit('boolean', { name: 'Coffee limit', startDate: '2025-03-01', endDate: '2026-05-31' });
    expect(habitItems(h, TODAY).map((i) => [i.what, i.date])).toEqual([
      ['started', '2025-03-01'],
      ['ended', '2026-05-31'],
    ]);
    const archived = habit('boolean', { startDate: '2025-03-01', archivedAt: '2026-04-10T15:00:00.000Z' });
    expect(habitItems(archived, TODAY).map((i) => [i.what, i.date])).toEqual([
      ['started', '2025-03-01'],
      ['archived', '2026-04-10'],
    ]);
    const both = habit('boolean', {
      startDate: '2025-03-01',
      endDate: '2026-02-28',
      archivedAt: '2026-04-10T15:00:00.000Z',
    });
    expect(habitItems(both, TODAY).map((i) => i.what)).toEqual(['started', 'ended']);
  });

  it('leaves out a start or end after today', () => {
    expect(habitItems(habit('boolean', { startDate: '2026-09-01' }), TODAY)).toEqual([]);
    expect(habitItems(habit('boolean', { endDate: '2026-12-31' }), TODAY).map((i) => i.what)).toEqual([
      'started',
    ]);
  });
});

describe('records (TIME-6)', () => {
  it('yes/no: the longest streak, dated at its last day', () => {
    const h = habit('boolean');
    const v = values(
      fill('2026-01-01', '2026-01-20', 1),
      fill('2026-03-01', '2026-04-03', 1),
      fill('2026-05-01', '2026-05-10', 1),
    );
    expect(recordItems(h, v, TODAY, opts)[0]).toEqual({
      kind: 'record',
      what: 'streak',
      habitId: h.id,
      date: '2026-04-03',
      from: '2026-03-01',
      length: 34,
      unit: 'day',
    });
  });

  it('no streak and no month when nothing was ever done', () => {
    expect(recordItems(habit('boolean'), new Map(), TODAY, opts)).toEqual([]);
  });

  it('best day follows the direction; without a target it is the highest day', () => {
    const v = values(fill('2026-01-01', '2026-03-31', 5), [
      ['2026-02-03', 9],
      ['2026-02-20', 1],
    ]);
    const day = (target?: HabitTarget) =>
      recordItems(habit('number', target ? { target } : {}), v, TODAY, opts).find((i) => i.what === 'day');
    expect(day(atLeast(4))).toMatchObject({ label: 'best', date: '2026-02-03', value: 9 });
    expect(day(atMost(4))).toMatchObject({ label: 'best', date: '2026-02-20', value: 1 });
    expect(day()).toMatchObject({ label: 'highest', date: '2026-02-03', value: 9 });
  });

  it('best or highest month, as a month item', () => {
    const v = values(
      fill('2026-01-01', '2026-01-31', 2),
      fill('2026-02-01', '2026-02-28', 6),
      fill('2026-03-01', '2026-03-31', 4),
    );
    const month = (target?: HabitTarget) =>
      recordItems(habit('number', target ? { target } : {}), v, TODAY, opts).find((i) => i.what === 'month');
    expect(month()).toMatchObject({ kind: 'record', label: 'highest', month: '2026-02', measure: 6 });
    expect(month(atLeast(3))).toMatchObject({ label: 'best', month: '2026-02' });
    expect(month(atMost(3))).toMatchObject({ label: 'best', month: '2026-01', measure: 2 });
    expect(month(atMost(3))).not.toHaveProperty('date');
  });
});

describe('big changes (TIME-7)', () => {
  /** 1 a day from January to May, then `june` a day in June. */
  const juneAt = (june: number) =>
    values(fill('2026-01-01', '2026-05-31', 1), fill('2026-06-01', '2026-06-30', june));
  const june = (h: TimelineHabit, v: Map<string, number>) =>
    monthChanges(h, v, TODAY, opts).find((c) => c.month === '2026-06');

  it('compares a month with the 3 months before it', () => {
    const h = habit('number');
    expect(june(h, juneAt(2))).toEqual({
      kind: 'change',
      month: '2026-06',
      habitId: h.id,
      value: 2,
      baseline: 1,
      score: 0.5,
      direction: 'up',
      towardTarget: null,
    });
    // July is measured against April–June, which now includes June's 2s.
    const july = monthChanges(
      h,
      values([...juneAt(2)], fill('2026-07-01', '2026-07-31', 1)),
      TODAY,
      opts,
    ).find((c) => c.month === '2026-07');
    expect(july).toMatchObject({ baseline: (30 + 31 + 60) / 91, value: 1, direction: 'down' });
  });

  it('counts a change of 0.10 or more', () => {
    const h = habit('number');
    const v = (j: number) =>
      values(fill('2026-01-01', '2026-05-31', 0.9), fill('2026-06-01', '2026-06-30', j));
    expect(june(h, v(1))?.score).toBeCloseTo(0.1);
    expect(june(h, v(0.99))).toBeUndefined();
  });

  it('needs 10 logged days in the month and in the 3 months before', () => {
    const h = habit('number', { startDate: '2026-05-23' });
    // Only 9 days before June.
    expect(
      june(h, values(fill('2026-05-23', '2026-05-31', 1), fill('2026-06-01', '2026-06-30', 3))),
    ).toBeUndefined();
    const h2 = habit('number');
    // Only 9 days logged in June.
    expect(
      june(h2, values(fill('2026-01-01', '2026-05-31', 1), fill('2026-06-01', '2026-06-09', 3))),
    ).toBeUndefined();
    expect(
      june(h2, values(fill('2026-01-01', '2026-05-31', 1), fill('2026-06-01', '2026-06-10', 3))),
    ).toBeDefined();
  });

  it('leaves out the current month', () => {
    const h = habit('number');
    const v = values(fill('2026-01-01', '2026-07-31', 1), fill('2026-08-01', TODAY, 5));
    expect(monthChanges(h, v, TODAY, opts).map((c) => c.month)).toEqual([]);
  });

  it('toward or away from the target', () => {
    expect(june(habit('number', { target: atLeast(2) }), juneAt(2))?.towardTarget).toBe(true);
    expect(june(habit('number', { target: atMost(1) }), juneAt(2))?.towardTarget).toBe(false);
    expect(june(habit('number', { target: atMost(1) }), juneAt(0.5))).toMatchObject({
      direction: 'down',
      towardTarget: true,
    });
  });

  it('includes archived habits, within their lifetime', () => {
    const h = habit('number', { archivedAt: '2026-07-10T12:00:00.000Z' });
    expect(june(h, juneAt(2))).toBeDefined();
    const early = habit('number', { archivedAt: '2026-05-31T12:00:00.000Z' });
    expect(june(early, juneAt(2))).toBeUndefined();
  });

  it('keeps the 3 biggest per month, ties in the habits order', () => {
    const c = (habitId: string, month: string, score: number): ChangeItem => ({
      kind: 'change',
      month,
      habitId,
      value: 1,
      baseline: 0,
      score,
      direction: 'up',
      towardTarget: null,
    });
    const habits = ['a', 'b', 'c', 'd', 'e'].map((id, i) => ({ id, sortOrder: 5 - i }));
    const kept = topChanges(
      [
        c('a', '2026-06', 0.2),
        c('b', '2026-06', 0.5),
        c('c', '2026-06', 0.2),
        c('d', '2026-06', 0.1),
        c('e', '2026-06', 0.2),
        c('a', '2026-05', 0.3),
      ],
      habits,
    );
    expect(CHANGES_PER_MONTH).toBe(3);
    expect(kept.filter((k) => k.month === '2026-06').map((k) => k.habitId)).toEqual(['b', 'e', 'c']);
    expect(kept.filter((k) => k.month === '2026-05').map((k) => k.habitId)).toEqual(['a']);
  });
});

describe('the whole timeline (TIME-2, NFR-36)', () => {
  it('newest first, in the day order, with month items closing their month', () => {
    const day = '2026-06-30';
    const items: TimelineItem[] = [
      { kind: 'record', what: 'day', label: 'best', date: day, habitId: 'h', value: 3 },
      { kind: 'habit', what: 'started', date: day, habitId: 'h', name: 'H' },
      {
        kind: 'change',
        month: '2026-06',
        habitId: 'x',
        value: 1,
        baseline: 2,
        score: 0.2,
        direction: 'down',
        towardTarget: null,
      },
      { kind: 'goal', what: 'milestone', date: day, goalId: 'g', title: 'G', milestone: 'M' },
      { kind: 'record', what: 'month', label: 'best', month: '2026-06', habitId: 'h', measure: 1 },
      { kind: 'goal', what: 'completed', date: day, goalId: 'g', title: 'G' },
      { kind: 'event', date: '2026-07-01', eventId: 'e2', name: 'Later', from: '2026-07-01', ongoing: false },
      { kind: 'goal', what: 'started', date: day, goalId: 'g2', title: 'G2' },
      {
        kind: 'change',
        month: '2026-06',
        habitId: 'y',
        value: 1,
        baseline: 2,
        score: 0.4,
        direction: 'down',
        towardTarget: null,
      },
      { kind: 'event', date: day, eventId: 'e', name: 'E', from: day, ongoing: false },
    ];
    expect(
      sortTimeline(items).map(
        (i) => `${i.kind}${'what' in i ? `:${i.what}` : ''}${i.kind === 'change' ? `:${i.habitId}` : ''}`,
      ),
    ).toEqual([
      'event',
      'record:month',
      'change:y',
      'change:x',
      'event',
      'goal:started',
      'goal:completed',
      'goal:milestone',
      'habit:started',
      'record:day',
    ]);
  });

  it('puts every source together, with nothing after today, as plain data', () => {
    const run = habit('number', { name: 'Run', categoryId: 'c1' });
    const input = {
      habits: [run],
      goals: [goal({ startDate: '2026-03-01', milestones: [milestone('Later', '2026-08-20')] })],
      events: [{ id: 'e1', name: 'Trip', startDate: '2026-06-03', endDate: '2026-06-10' }],
      valuesByHabit: new Map([[run.id, juneAt2()]]),
    };
    const items = timelineItems(input, TODAY, opts);
    expect(items.map((i) => i.kind)).toEqual(
      expect.arrayContaining(['event', 'goal', 'habit', 'record', 'change']),
    );
    expect(items.every((i) => ('month' in i ? i.month <= '2026-08' : i.date <= TODAY))).toBe(true);
    expect(items.some((i) => i.kind === 'goal' && i.what === 'milestone')).toBe(false);
    expect(
      items.filter((i) => i.kind !== 'event' && i.kind !== 'goal').every((i) => i.categoryId === 'c1'),
    ).toBe(true);
    expect(JSON.parse(JSON.stringify(items))).toEqual(items);
    const keys = items.map((i) => ('month' in i ? `${i.month}-31` : i.date));
    expect([...keys].sort().reverse()).toEqual(keys);
  });
});

function juneAt2() {
  return values(fill('2026-01-01', '2026-05-31', 1), fill('2026-06-01', '2026-06-30', 2));
}
