import { accountGoalCents, accountGoalSeries } from './accountGoal';
import { amountSeries, paceOf, type PacedGoal } from './pace';
import { goalProgress } from './progress';

describe('savings goals (SAV-1..3)', () => {
  it('adds the linked accounts’ balances', () => {
    const balances = new Map([
      ['sav', 600000],
      ['chk', 24000],
      ['other', 1],
    ]);
    expect(accountGoalCents(['sav', 'chk'], balances)).toBe(624000);
    expect(accountGoalCents(['missing'], balances)).toBe(0);
  });

  it('works the balance back from today, with a point at the start and on each day with a change', () => {
    const changes = [
      { date: '2026-11-10', cents: 50000 },
      { date: '2026-12-01', cents: 30000 },
      { date: '2026-12-01', cents: -5000 },
      { date: '2026-12-20', cents: 10000 },
    ];
    expect(accountGoalSeries('g', 600000, changes, '2026-11-01', '2026-12-27')).toEqual([
      { goalId: 'g', mode: 'account', date: '2026-11-01', value: 5150 },
      { goalId: 'g', mode: 'account', date: '2026-11-09', value: 5150 },
      { goalId: 'g', mode: 'account', date: '2026-11-10', value: 5650 },
      { goalId: 'g', mode: 'account', date: '2026-11-30', value: 5650 },
      { goalId: 'g', mode: 'account', date: '2026-12-01', value: 5900 },
      { goalId: 'g', mode: 'account', date: '2026-12-19', value: 5900 },
      { goalId: 'g', mode: 'account', date: '2026-12-20', value: 6000 },
    ]);
  });

  it('ignores changes on or before the start day; a start after today is today', () => {
    const changes = [{ date: '2026-10-01', cents: 999 }];
    expect(accountGoalSeries('g', 1000, changes, '2026-11-01', '2026-12-27')).toEqual([
      { goalId: 'g', mode: 'account', date: '2026-11-01', value: 10 },
    ]);
    expect(accountGoalSeries('g', 1000, [], '2027-01-01', '2026-12-27')[0]!.date).toBe('2026-12-27');
  });

  const goal = (over: Partial<PacedGoal> = {}): PacedGoal => ({
    id: 'g',
    status: 'active',
    progressMode: 'account',
    progressTarget: 10000,
    accountBalanceCents: 624000,
    startDate: '2026-01-01',
    targetDate: '2027-12-31',
    milestones: [],
    createdAt: '2026-01-01T12:00:00.000Z',
    ...over,
  });

  it('shows "$6,240.00 of $10,000.00" (SAV-2)', () => {
    expect(goalProgress({ ...goal(), progressUnit: '$' })).toEqual({
      ratio: 0.624,
      label: '$6,240.00 of $10,000.00',
    });
    expect(goalProgress({ ...goal({ accountBalanceCents: -500 }), progressUnit: '$' }).ratio).toBe(0);
  });

  it('paces from the balance series, nothing assumed (SAV-2, SAV-3)', () => {
    // $2,000 on Jan 1, then $50 a day for the last 90 days: $4,240 → $6,240 by Dec 27.
    const changes = Array.from({ length: 40 }, (_, i) => ({
      date: `2026-${i < 30 ? '11' : '12'}-${String((i % 30) + 1).padStart(2, '0')}`,
      cents: 5000,
    }));
    const today = '2026-12-27';
    const history = accountGoalSeries('g', 624000, changes, '2026-01-01', today);
    const series = amountSeries(goal(), history, today);
    expect(series[0]).toEqual({ date: '2026-01-01', amount: 4240, assumed: false });
    expect(series.at(-1)).toEqual({ date: today, amount: 6240, assumed: false });
    const pace = paceOf(goal(), history, today)!;
    expect(pace.amount).toBe(6240);
    expect(pace.target).toBe(10000);
    expect(pace.perDay).toBeCloseTo(2000 / 90, 6);
    expect(pace.verdict).toBe('ahead');
  });

  it('an edited past transaction changes the series', () => {
    const before = accountGoalSeries(
      'g',
      100000,
      [{ date: '2026-06-01', cents: 20000 }],
      '2026-01-01',
      '2026-12-27',
    );
    const after = accountGoalSeries(
      'g',
      90000,
      [{ date: '2026-06-01', cents: 10000 }],
      '2026-01-01',
      '2026-12-27',
    );
    expect(before.map((p) => p.value)).toEqual([800, 800, 1000]);
    expect(after.map((p) => p.value)).toEqual([800, 800, 900]);
  });
});
