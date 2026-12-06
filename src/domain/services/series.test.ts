import { chartSeries, rollingAverage, ROLLING_WINDOW } from './series';

const vals = (o: Record<string, number>) => new Map(Object.entries(o));

describe('chartSeries (ANL-3)', () => {
  it('one bucket per day for a month, empty after today', () => {
    const { unit, buckets } = chartSeries(
      { type: 'number' },
      vals({ '2026-08-01': 2, '2026-08-14': 3, '2026-08-20': 9 }),
      { from: '2026-08-01', to: '2026-08-31' },
      { weekStart: 'mon', today: '2026-08-14' },
    );
    expect(unit).toBe('day');
    expect(buckets).toHaveLength(31);
    expect(buckets[0]).toEqual({ from: '2026-08-01', to: '2026-08-01', value: 2 });
    expect(buckets[1]!.value).toBeNull();
    expect(buckets[13]!.value).toBe(3);
    expect(buckets[19]!.value).toBeNull(); // after today
  });

  it('weekly buckets for a year, clipped to the period, rolled up by type', () => {
    const range = { from: '2026-01-01', to: '2026-12-31' };
    // 2026-01-01 is a Thursday: the first Monday week is clipped to Jan 1–4.
    const bool = chartSeries(
      { type: 'boolean' },
      vals({ '2026-01-01': 1, '2026-01-02': 0, '2026-01-03': 1, '2026-01-05': 1 }),
      range,
      { weekStart: 'mon' },
    );
    expect(bool.unit).toBe('week');
    expect(bool.buckets[0]).toEqual({ from: '2026-01-01', to: '2026-01-04', value: 2 });
    expect(bool.buckets[1]).toEqual({ from: '2026-01-05', to: '2026-01-11', value: 1 });
    expect(bool.buckets.at(-1)).toMatchObject({ from: '2026-12-28', to: '2026-12-31' });
    expect(bool.buckets[2]!.value).toBeNull();

    const rating = chartSeries({ type: 'rating' }, vals({ '2026-01-05': 6, '2026-01-06': 9 }), range, {
      weekStart: 'mon',
    });
    expect(rating.buckets[1]!.value).toBe(7.5);
    const duration = chartSeries({ type: 'duration' }, vals({ '2026-01-05': 30, '2026-01-06': 45 }), range, {
      weekStart: 'sun',
    });
    // Sunday weeks: Jan 4–10 holds both days.
    expect(duration.buckets[1]).toEqual({ from: '2026-01-04', to: '2026-01-10', value: 75 });
  });
});

describe('long charts and rolling averages (ANL-7, TRND-1)', () => {
  const sleep = { type: 'number' as const };
  const opts = { weekStart: 'mon' as const };

  it('day bars up to 62 days, week bars up to 730, month bars beyond', () => {
    const v = new Map<string, number>();
    const unit = (to: string) => chartSeries(sleep, v, { from: '2024-01-01', to }, opts).unit;
    expect(unit('2024-03-02')).toBe('day'); // 62 days
    expect(unit('2024-03-03')).toBe('week'); // 63
    expect(unit('2025-12-30')).toBe('week'); // 730
    expect(unit('2025-12-31')).toBe('month'); // 731
  });

  it('month bars are calendar months clipped to the period, rolled up by type', () => {
    const v = new Map([
      ['2023-03-20', 7],
      ['2023-03-21', 8],
      ['2023-04-02', 6],
    ]);
    const { unit, buckets } = chartSeries(sleep, v, { from: '2023-03-15', to: '2025-06-10' }, opts);
    expect(unit).toBe('month');
    expect(buckets[0]).toEqual({ from: '2023-03-15', to: '2023-03-31', value: 15 });
    expect(buckets[1]).toEqual({ from: '2023-04-01', to: '2023-04-30', value: 6 });
    expect(buckets.at(-1)).toEqual({ from: '2025-06-01', to: '2025-06-10', value: null });
    expect(buckets).toHaveLength(28);
    const rating = chartSeries({ type: 'rating' }, v, { from: '2023-03-15', to: '2025-06-10' }, opts);
    expect(rating.buckets[0]!.value).toBe(7.5);
  });

  it('averages the window, skips empty bars, and needs half the window filled', () => {
    const b = (vals: (number | null)[]) => vals.map((value, i) => ({ from: `d${i}`, to: `d${i}`, value }));
    expect(ROLLING_WINDOW).toEqual({ day: 7, week: 4, month: 3 });
    // Window 3: needs 2 values.
    expect(rollingAverage(b([3, null, 6, 9, null, null, null]), 3)).toEqual([
      null,
      null,
      4.5,
      7.5,
      7.5,
      null,
      null,
    ]);
    // Window 4: needs 2 of the last 4.
    expect(rollingAverage(b([1, 2, 3, 4, 5]), 4)).toEqual([null, 1.5, 2, 2.5, 3.5]);
  });
});
