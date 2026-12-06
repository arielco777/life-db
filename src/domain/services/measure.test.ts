import { eachDay } from './dates';
import { measureOf } from './measure';
import type { HabitFrequency, HabitType } from '../types';

const habit = (type: HabitType, frequency: HabitFrequency = { type: 'daily' }) => ({
  type,
  frequency,
  startDate: '2026-01-01',
  endDate: undefined,
});
const AUG = { from: '2026-08-01', to: '2026-08-31' };
const opts = { weekStart: 'mon' as const };
const fill = (days: string[], value: number) => new Map(days.map((d) => [d, value]));

describe('measureOf (V2.0 design §2.1)', () => {
  it('yes/no: completion over scheduled days', () => {
    const v = fill(eachDay({ from: '2026-08-01', to: '2026-08-15' }), 1);
    expect(measureOf(habit('boolean'), v, AUG, opts)).toEqual({ value: 15 / 31, basis: 31 });
    // Mondays and Wednesdays only: the basis is the scheduled days.
    const mw = habit('boolean', { type: 'weekdays', days: ['mon', 'wed'] });
    expect(measureOf(mw, v, AUG, opts).basis).toBe(9);
    // N per week: the expected completions.
    const three = habit('boolean', { type: 'times_per_week', count: 3 });
    expect(measureOf(three, new Map(), AUG, opts)).toMatchObject({ value: 0 });
  });

  it('number and rating: average per logged day; duration: per active day', () => {
    const v = new Map([
      ['2026-08-01', 2],
      ['2026-08-02', 4],
    ]);
    expect(measureOf(habit('number'), v, AUG, opts)).toEqual({ value: 3, basis: 2 });
    expect(measureOf(habit('rating'), v, AUG, opts)).toEqual({ value: 3, basis: 2 });
    expect(measureOf(habit('duration'), new Map([['2026-08-01', 62]]), AUG, opts)).toEqual({
      value: 2,
      basis: 1,
    });
  });

  it('nothing to measure in an empty range', () => {
    expect(measureOf(habit('number'), new Map(), AUG, opts)).toEqual({ value: null, basis: 0 });
    expect(measureOf(habit('duration'), new Map(), AUG, opts)).toEqual({ value: null, basis: 0 });
  });
});
