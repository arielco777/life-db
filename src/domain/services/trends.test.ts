import { addDays, eachDay } from './dates';
import { changeScore, trendChange, trendOf, trendWindows, whatChanged } from './trends';
import type { Habit, HabitTarget, HabitType } from '../types';

const TODAY = '2026-08-31';
const opts = { weekStart: 'mon' as const };
const { recent, baseline } = trendWindows(TODAY);

let n = 0;
const habit = (type: HabitType, extra: Partial<Habit> = {}) => ({
  id: `h${++n}`,
  type,
  frequency: { type: 'daily' as const },
  startDate: '2026-01-01',
  endDate: undefined,
  target: undefined as HabitTarget | undefined,
  ratingScale: undefined,
  archivedAt: undefined as string | undefined,
  ...extra,
});
/** `value` on every day of a window, or on its first `count` days. */
const fillWindow = (w: { from: string; to: string }, value: number, count?: number) =>
  eachDay(w)
    .slice(0, count)
    .map((d) => [d, value] as const);
const values = (...parts: (readonly (readonly [string, number])[])[]) => new Map(parts.flat());

describe('trends (TRND-2)', () => {
  it('compares the last 30 days with the 90 before', () => {
    expect(recent).toEqual({ from: '2026-08-02', to: TODAY });
    expect(baseline).toEqual({ from: '2026-05-04', to: '2026-08-01' });
  });

  it('scores each type, and calls small changes steady', () => {
    expect(changeScore({ type: 'boolean' }, 0.48, 0.62)).toBeCloseTo(0.14);
    expect(changeScore({ type: 'rating', ratingScale: { min: 1, max: 10 } }, 7.0, 6.1)).toBeCloseTo(0.1);
    expect(changeScore({ type: 'number' }, 3, 2)).toBeCloseTo(1 / 3);
    expect(changeScore({ type: 'number' }, 2, 0)).toBe(1);
    expect(changeScore({ type: 'duration' }, 0, 0)).toBe(0);

    const cups = habit('number');
    const up = trendOf(cups, values(fillWindow(baseline, 2), fillWindow(recent, 3)), TODAY, opts);
    expect(up).toMatchObject({ status: 'up', towardTarget: null });
    expect(up.score).toBeCloseTo(1 / 3);
    expect(trendChange(cups, up)).toEqual({ relative: 0.5 });
    // 2 → 2.15 is a 0.07 change: steady.
    const steady = trendOf(cups, values(fillWindow(baseline, 2), fillWindow(recent, 2.15)), TODAY, opts);
    expect(steady.status).toBe('steady');
    // Both zero: steady, not a division by zero.
    expect(trendOf(cups, values(fillWindow(baseline, 0), fillWindow(recent, 0)), TODAY, opts).status).toBe(
      'steady',
    );
  });

  it('the 0.10 boundary counts as a change', () => {
    const mood = habit('rating', { ratingScale: { min: 0, max: 10 } });
    const t = trendOf(mood, values(fillWindow(baseline, 6), fillWindow(recent, 7)), TODAY, opts);
    expect(t.score).toBeCloseTo(0.1);
    expect(t.status).toBe('up');
  });

  it('needs 10 days in each window, and the habit to exist for the whole baseline', () => {
    const cups = habit('number');
    expect(trendOf(cups, values(fillWindow(baseline, 2, 9), fillWindow(recent, 3)), TODAY, opts).status).toBe(
      'not-enough-data',
    );
    expect(trendOf(cups, values(fillWindow(baseline, 2), fillWindow(recent, 3, 9)), TODAY, opts).status).toBe(
      'not-enough-data',
    );
    expect(
      trendOf(cups, values(fillWindow(baseline, 2, 10), fillWindow(recent, 3, 10)), TODAY, opts).status,
    ).toBe('up');
    const late = habit('number', { startDate: addDays(baseline.from, 1) });
    expect(trendOf(late, values(fillWindow(baseline, 2), fillWindow(recent, 3)), TODAY, opts)).toMatchObject({
      status: 'not-enough-data',
      score: null,
    });
  });

  it('says whether the change moves toward the target', () => {
    const atLeast = habit('boolean', { target: { value: 1, op: 'at_least', period: 'day' } });
    const t = trendOf(atLeast, values(fillWindow(baseline, 1), fillWindow(recent, 1, 15)), TODAY, opts);
    expect(t).toMatchObject({ status: 'down', towardTarget: false });
    expect(trendChange(atLeast, t)).toEqual({ points: -50 });
    const atMost = habit('number', { target: { value: 2, op: 'at_most', period: 'day' } });
    expect(
      trendOf(atMost, values(fillWindow(baseline, 4), fillWindow(recent, 2)), TODAY, opts).towardTarget,
    ).toBe(true);
  });

  it('“up from none” has no relative change', () => {
    const minutes = habit('duration');
    const t = trendOf(minutes, values(fillWindow(baseline, 0), fillWindow(recent, 30)), TODAY, opts);
    expect(t.status).toBe('up');
    expect(trendChange(minutes, t)).toEqual({ relative: null });
  });
});

describe('what changed (TRND-4)', () => {
  it('lists up to five changed habits, largest first, without archived ones', () => {
    const hs = [0.1, 0.5, 0.2, 0.9, 0.3, 0.7, 0.6].map((d) => ({ h: habit('boolean'), d }));
    const archived = habit('boolean', { archivedAt: '2026-08-20T10:00:00.000Z' });
    const steady = habit('boolean');
    const byHabit = new Map(
      hs.map(({ h, d }) => [
        h.id,
        values(fillWindow(baseline, 1), fillWindow(recent, 1, Math.round(30 * (1 - d)))),
      ]),
    );
    byHabit.set(archived.id, values(fillWindow(baseline, 1)));
    byHabit.set(steady.id, values(fillWindow(baseline, 1), fillWindow(recent, 1)));
    const out = whatChanged([...hs.map((x) => x.h), archived, steady], byHabit, TODAY, opts);
    expect(out).toHaveLength(5);
    expect(out.map((t) => Math.round(t.score! * 10) / 10)).toEqual([0.9, 0.7, 0.6, 0.5, 0.3]);
    expect(out.some((t) => t.habitId === archived.id)).toBe(false);
  });
});
