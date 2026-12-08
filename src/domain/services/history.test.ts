import { eachDay } from './dates';
import { bestWorstMonths, betterIsHigher, lifetime, monthMeasures, records, yearSummaries } from './history';
import { longestRun } from './stats';
import type { HabitFrequency, HabitTarget, HabitType } from '../types';

const TODAY = '2026-08-31';
const opts = { weekStart: 'mon' as const, today: TODAY };
const habit = (
  type: HabitType,
  extra: {
    frequency?: HabitFrequency;
    target?: HabitTarget;
    startDate?: string;
    endDate?: string;
    archivedAt?: string;
  } = {},
) => ({
  type,
  frequency: { type: 'daily' } as HabitFrequency,
  startDate: '2024-03-14',
  endDate: undefined as string | undefined,
  archivedAt: undefined as string | undefined,
  target: undefined as HabitTarget | undefined,
  ...extra,
});
const fill = (from: string, to: string, value: number | ((d: string) => number | undefined)) =>
  new Map(
    eachDay({ from, to }).flatMap((d) => {
      const v = typeof value === 'function' ? value(d) : value;
      return v === undefined ? [] : [[d, v] as const];
    }),
  );

describe('lifetime (HIST-5)', () => {
  it('runs from the start to the end date, the day archived, or today', () => {
    expect(lifetime(habit('number'), TODAY)).toEqual({ from: '2024-03-14', to: TODAY });
    expect(lifetime(habit('number', { endDate: '2025-06-30' }), TODAY)).toEqual({
      from: '2024-03-14',
      to: '2025-06-30',
    });
    expect(lifetime(habit('number', { archivedAt: '2025-01-10T09:00:00.000Z' }), TODAY)!.to).toBe(
      '2025-01-10',
    );
    expect(lifetime(habit('number', { startDate: '2026-09-01' }), TODAY)).toBeNull();
  });
});

describe('year by year (HIST-2)', () => {
  it('one row per year, newest first, with partial first and last years noted', () => {
    const v = fill('2024-03-14', TODAY, 1);
    const years = yearSummaries(habit('boolean'), v, opts);
    expect(years.map((y) => y.year)).toEqual([2026, 2025, 2024]);
    expect(years[0]).toMatchObject({ partialTo: TODAY, range: { from: '2026-01-01', to: TODAY } });
    expect(years[0]!.partialFrom).toBeUndefined();
    expect(years[1]!.partialFrom ?? years[1]!.partialTo).toBeUndefined();
    expect(years[2]).toMatchObject({ partialFrom: '2024-03-14' });
    expect(years[1]!.stats).toMatchObject({ type: 'boolean', done: 365, expected: 365, longestStreak: 365 });
  });
});

describe('best and worst months (HIST-3)', () => {
  // Coffee: 2 a day in 2025-01, 4 in 2025-02, 1 in 2025-03 (only 9 days), 3 in 2025-04.
  const v = new Map([
    ...fill('2025-01-01', '2025-01-31', 2),
    ...fill('2025-02-01', '2025-02-28', 4),
    ...fill('2025-03-01', '2025-03-09', 1),
    ...fill('2025-04-01', '2025-04-30', 3),
  ]);
  const months = (h: ReturnType<typeof habit>) => monthMeasures(h, v, opts);

  it('follows the target’s direction, needs 10 days, and is neutral without a target', () => {
    const atMost = habit('number', { target: { value: 2, op: 'at_most', period: 'day' } });
    expect(betterIsHigher(atMost)).toBe(false);
    const bw = bestWorstMonths(atMost, months(atMost))!;
    expect(bw).toMatchObject({
      labels: 'best-worst',
      best: { month: '2025-01' },
      worst: { month: '2025-02' },
    });
    const atLeast = habit('number', { target: { value: 3, op: 'at_least', period: 'day' } });
    expect(bestWorstMonths(atLeast, months(atLeast))).toMatchObject({
      best: { month: '2025-02' },
      worst: { month: '2025-01' },
    });
    const none = habit('number');
    expect(bestWorstMonths(none, months(none))).toMatchObject({
      labels: 'highest-lowest',
      best: { month: '2025-02' }, // highest
      worst: { month: '2025-01' }, // lowest; March (9 days) doesn't qualify
    });
  });

  it('ties go to the most recent month; fewer than 2 qualifying months give nothing', () => {
    const tied = new Map([...fill('2025-01-01', '2025-01-31', 2), ...fill('2025-05-01', '2025-05-31', 2)]);
    const h = habit('number');
    expect(bestWorstMonths(h, monthMeasures(h, tied, opts))).toMatchObject({
      best: { month: '2025-05' },
      worst: { month: '2025-05' },
    });
    expect(bestWorstMonths(h, monthMeasures(h, fill('2025-01-01', '2025-01-31', 2), opts))).toBeNull();
  });
});

describe('records (HIST-4)', () => {
  it('longest run with its indices, ties to the most recent', () => {
    expect(longestRun([true, true, false, true, true])).toEqual({ length: 2, start: 3, end: 4 });
    expect(longestRun([false])).toBeNull();
  });

  it('yes/no: the longest streak ever, with its dates', () => {
    const v = new Map([...fill('2025-05-03', '2025-06-05', 1), ...fill('2026-01-01', '2026-01-10', 1)]);
    expect(records(habit('boolean'), v, opts)).toEqual({
      kind: 'streak',
      longest: { length: 34, unit: 'day', from: '2025-05-03', to: '2025-06-05' },
    });
    expect(records(habit('boolean'), new Map(), opts)).toEqual({ kind: 'streak', longest: null });
  });

  it('N per week: the streak counts weeks', () => {
    const three = habit('boolean', {
      frequency: { type: 'times_per_week', count: 3 },
      startDate: '2026-06-01',
    });
    // Mon/Wed/Fri for three weeks from Mon Jun 1, 2026, then nothing.
    const v = fill('2026-06-01', '2026-06-21', (d) =>
      ['01', '03', '05', '08', '10', '12', '15', '17', '19'].includes(d.slice(8)) ? 1 : undefined,
    );
    expect(records(three, v, opts)).toEqual({
      kind: 'streak',
      longest: { length: 3, unit: 'week', from: '2026-06-01', to: '2026-06-21' },
    });
  });

  it('others: the highest and lowest day, labelled by the target', () => {
    const v = new Map([
      ['2025-02-01', 5],
      ['2025-03-01', 9],
      ['2025-04-01', 2],
      ['2025-05-01', 9],
    ]);
    expect(records(habit('rating'), v, opts)).toEqual({
      kind: 'extremes',
      highest: { value: 9, date: '2025-05-01' },
      lowest: { value: 2, date: '2025-04-01' },
      labels: 'highest-lowest',
    });
    const withTarget = habit('rating', { target: { value: 7, op: 'at_least', period: 'day' } });
    expect(records(withTarget, v, opts)).toMatchObject({ labels: 'best-worst' });
    // Values outside the lifetime are ignored.
    expect(records(habit('rating', { endDate: '2025-03-15' }), v, opts)).toMatchObject({
      highest: { value: 9, date: '2025-03-01' },
    });
  });
});
