import type { GoalProgressPoint, Milestone } from '../types';
import {
  amountOn,
  amountSeries,
  DEFAULT_GOAL_PACE_RULES,
  goalStart,
  goalTargetAmount,
  overdueMilestones,
  paceOf,
  type PacedGoal,
} from './pace';

const TODAY = '2026-10-01';

const goal = (over: Partial<PacedGoal> = {}): PacedGoal => ({
  id: 'g1',
  status: 'active',
  progressMode: 'numeric',
  progressCurrent: 0,
  progressTarget: 100,
  startDate: '2026-01-01',
  targetDate: '2026-12-31',
  milestones: [],
  createdAt: '2025-12-15T12:00:00.000Z',
  ...over,
});

const point = (
  date: string,
  value: number,
  mode: GoalProgressPoint['mode'] = 'numeric',
): GoalProgressPoint => ({
  goalId: 'g1',
  mode,
  date,
  value,
});

let mid = 0;
const milestone = (over: Partial<Milestone> = {}): Milestone => ({
  id: `m${++mid}`,
  goalId: 'g1',
  title: 'Step',
  sortOrder: mid,
  createdAt: '2026-01-01T00:00:00.000Z',
  updatedAt: '2026-01-01T00:00:00.000Z',
  ...over,
});

describe('goalStart and goalTargetAmount', () => {
  it('uses the start date, or the logical date the goal was created on', () => {
    expect(goalStart(goal())).toBe('2026-01-01');
    // 02:30 local before the 4 a.m. day start still counts as the day before (SET-4).
    const createdAt = new Date('2026-03-10T02:30:00').toISOString();
    expect(goalStart(goal({ startDate: undefined, createdAt }))).toBe('2026-03-09');
    expect(goalStart(goal({ startDate: undefined, createdAt }), 0)).toBe('2026-03-10');
  });

  it('measures numeric targets above 0, manual 100%, and milestone counts', () => {
    expect(goalTargetAmount(goal())).toBe(100);
    expect(goalTargetAmount(goal({ progressTarget: 0 }))).toBeNull();
    expect(goalTargetAmount(goal({ progressTarget: undefined }))).toBeNull();
    expect(goalTargetAmount(goal({ progressMode: 'manual' }))).toBe(100);
    expect(goalTargetAmount(goal({ progressMode: 'milestones' }))).toBeNull();
    expect(
      goalTargetAmount(goal({ progressMode: 'milestones', milestones: [milestone(), milestone()] })),
    ).toBe(2);
  });
});

describe('amountSeries and amountOn (PACE-2)', () => {
  it('numeric: an assumed 0 at the goal start, the history, then today', () => {
    const series = amountSeries(
      goal({ progressCurrent: 30 }),
      [point('2026-05-01', 10), point('2026-08-01', 25)],
      TODAY,
    );
    expect(series).toEqual([
      { date: '2026-01-01', amount: 0, assumed: true },
      { date: '2026-05-01', amount: 10, assumed: false },
      { date: '2026-08-01', amount: 25, assumed: false },
      { date: TODAY, amount: 30, assumed: false },
    ]);
  });

  it('uses only the current mode’s points, ignores later ones, and lets today’s amount win', () => {
    const history = [
      point('2026-03-01', 40, 'manual'),
      point('2026-04-01', 5),
      point(TODAY, 8),
      point('2026-11-01', 99),
    ];
    expect(amountSeries(goal({ progressCurrent: 9 }), history, TODAY)).toEqual([
      { date: '2026-01-01', amount: 0, assumed: true },
      { date: '2026-04-01', amount: 5, assumed: false },
      { date: TODAY, amount: 9, assumed: false },
    ]);
    expect(amountSeries(goal({ progressMode: 'manual', progressManual: 50 }), history, TODAY)).toEqual([
      { date: '2026-01-01', amount: 0, assumed: true },
      { date: '2026-03-01', amount: 40, assumed: false },
      { date: TODAY, amount: 50, assumed: false },
    ]);
  });

  it('with no history, the straight line from the goal start is all assumed', () => {
    expect(amountSeries(goal({ progressCurrent: 12 }), [], TODAY)).toEqual([
      { date: '2026-01-01', amount: 0, assumed: true },
      { date: TODAY, amount: 12, assumed: false },
    ]);
  });

  it('a point on or before the goal start starts the series there, with nothing assumed', () => {
    expect(amountSeries(goal({ progressCurrent: 12 }), [point('2025-12-20', 4)], TODAY)).toEqual([
      { date: '2025-12-20', amount: 4, assumed: false },
      { date: TODAY, amount: 12, assumed: false },
    ]);
  });

  it('milestones: a step on each completion date, nothing assumed', () => {
    const g = goal({
      progressMode: 'milestones',
      milestones: [
        milestone({ completedAt: '2026-06-01' }),
        milestone(),
        milestone({ completedAt: '2026-03-01' }),
      ],
    });
    expect(amountSeries(g, [], TODAY)).toEqual([
      { date: '2026-01-01', amount: 0, assumed: false },
      { date: '2026-03-01', amount: 1, assumed: false },
      { date: '2026-06-01', amount: 2, assumed: false },
      { date: TODAY, amount: 2, assumed: false },
    ]);
  });

  it('amountOn interpolates between points, 0 before the first, the last after', () => {
    const series = [
      { date: '2026-01-01', amount: 0, assumed: true },
      { date: '2026-01-11', amount: 10, assumed: false },
      { date: '2026-01-21', amount: 30, assumed: false },
    ];
    expect(amountOn(series, '2025-12-31')).toBe(0);
    expect(amountOn(series, '2026-01-01')).toBe(0);
    expect(amountOn(series, '2026-01-06')).toBe(5);
    expect(amountOn(series, '2026-01-11')).toBe(10);
    expect(amountOn(series, '2026-01-16')).toBe(20);
    expect(amountOn(series, '2026-02-01')).toBe(30);
    expect(amountOn([], '2026-01-01')).toBe(0);
  });
});

describe('paceOf (PACE-1..4)', () => {
  it('no pace unless active, with a target date and something to measure (PACE-1)', () => {
    for (const status of ['not_started', 'paused', 'completed', 'abandoned'] as const)
      expect(paceOf(goal({ status }), [], TODAY)).toBeNull();
    expect(paceOf(goal({ targetDate: undefined }), [], TODAY)).toBeNull();
    expect(paceOf(goal({ progressTarget: 0 }), [], TODAY)).toBeNull();
    expect(paceOf(goal({ progressMode: 'milestones' }), [], TODAY)).toBeNull();
    expect(paceOf(goal({ progressMode: 'manual', progressManual: 10 }), [], TODAY)).not.toBeNull();
  });

  it('reached at or past the target', () => {
    expect(paceOf(goal({ progressCurrent: 100 }), [], TODAY)).toMatchObject({
      verdict: 'reached',
      perDay: null,
      estimatedFinish: null,
    });
    expect(paceOf(goal({ progressCurrent: 120, targetDate: '2026-02-01' }), [], TODAY)?.verdict).toBe(
      'reached',
    );
  });

  it('not enough data under 14 days from the goal start', () => {
    expect(paceOf(goal({ startDate: '2026-09-18' }), [], TODAY)?.verdict).toBe('not-enough-data');
    expect(paceOf(goal({ startDate: '2026-09-17', progressCurrent: 5 }), [], TODAY)?.verdict).not.toBe(
      'not-enough-data',
    );
  });

  it('pace over the last 90 days, from the history', () => {
    // 90-day window: 2026-07-04 … 2026-10-01. Amount on 07-04 is 20 (a point), today 38.
    const p = paceOf(goal({ progressCurrent: 38 }), [point('2026-07-04', 20)], TODAY)!;
    expect(p.window).toEqual({ from: '2026-07-04', to: TODAY, days: 90 });
    expect(p.perDay).toBeCloseTo(18 / 90);
    // 62 left at 0.2 a day: 310 days → 2027-08-07, after the target date.
    expect(p.estimatedFinish).toBe('2027-08-07');
    expect(p).toMatchObject({ verdict: 'behind', reason: 'finish-after-target' });
  });

  it('a younger goal’s window starts at the goal start: the straight-line fallback', () => {
    // Started 30 days ago, no history, 30 done: 1 a day over the 31-day window.
    const p = paceOf(goal({ startDate: '2026-09-01', progressCurrent: 31 }), [], TODAY)!;
    expect(p.window).toEqual({ from: '2026-09-01', to: TODAY, days: 31 });
    expect(p.perDay).toBeCloseTo(1);
    expect(p.estimatedFinish).toBe('2026-12-09'); // 69 left at 1 a day
  });

  it('behind when the target date has passed, or with no progress in the window', () => {
    expect(paceOf(goal({ targetDate: '2026-09-30', progressCurrent: 50 }), [], TODAY)).toMatchObject({
      verdict: 'behind',
      reason: 'past-target-date',
    });
    const flat = paceOf(goal({ progressCurrent: 40 }), [point('2026-06-01', 40)], TODAY)!;
    expect(flat).toMatchObject({
      verdict: 'behind',
      reason: 'no-progress',
      perDay: 0,
      estimatedFinish: null,
    });
  });

  it('ahead when the finish beats the target date by 10% of the span, on track otherwise', () => {
    // Span 2026-01-01 → 2026-12-31: 364 days; 10% is 36.4 days.
    const g = (finishIn: number) => {
      // 1 a day over 90 days: the finish is today + (target − amount) days.
      const amount = 90;
      return paceOf(
        goal({ progressCurrent: amount, progressTarget: amount + finishIn }),
        [point('2026-07-04', 0)],
        TODAY,
      )!;
    };
    expect(g(91 - 37)).toMatchObject({ verdict: 'ahead', estimatedFinish: '2026-11-24' }); // 37 days early
    expect(g(91 - 36)).toMatchObject({ verdict: 'on-track', estimatedFinish: '2026-11-25' }); // 36 days early
    expect(g(91)).toMatchObject({ verdict: 'on-track', estimatedFinish: '2026-12-31' }); // on the day
    expect(g(92)).toMatchObject({ verdict: 'behind', reason: 'finish-after-target' });
  });

  it('exactly 10% of the span counts as ahead', () => {
    // Span 2026-01-01 → 2026-04-11: 100 days, so 10 days early is the boundary. On 02-19 the
    // window is the goal's 50 days; 50 done with no history is 1 a day.
    const g = goal({ targetDate: '2026-04-11', progressCurrent: 50 });
    const today = '2026-02-19';
    const tenEarly = paceOf({ ...g, progressTarget: 91 }, [], today)!;
    expect(tenEarly).toMatchObject({ perDay: 1, estimatedFinish: '2026-04-01', verdict: 'ahead' });
    const nineEarly = paceOf({ ...g, progressTarget: 92 }, [], today)!;
    expect(nineEarly).toMatchObject({ estimatedFinish: '2026-04-02', verdict: 'on-track' });
  });

  it('manual goals pace in percentage points; milestone goals in milestones', () => {
    const manual = paceOf(
      goal({ progressMode: 'manual', progressManual: 60 }),
      [point('2026-07-04', 42, 'manual')],
      TODAY,
    )!;
    expect(manual.perDay).toBeCloseTo(0.2);
    expect(manual.target).toBe(100);

    const ms = goal({
      progressMode: 'milestones',
      milestones: [
        milestone({ completedAt: '2026-02-01' }),
        milestone({ completedAt: '2026-08-01' }),
        milestone({ completedAt: '2026-09-01' }),
        milestone(),
        milestone(),
      ],
    });
    const p = paceOf(ms, [], TODAY)!;
    // On 07-04 the line between the 02-01 and 08-01 completions is at about 1.8.
    expect(p.amount).toBe(3);
    expect(p.target).toBe(5);
    expect(p.perDay).toBeGreaterThan(0);
  });

  it('takes custom rules', () => {
    const g = goal({ startDate: '2026-09-21', progressCurrent: 10 });
    expect(paceOf(g, [], TODAY)?.verdict).toBe('not-enough-data');
    expect(paceOf(g, [], TODAY, { ...DEFAULT_GOAL_PACE_RULES, minDays: 7 })?.verdict).not.toBe(
      'not-enough-data',
    );

    const history = [point('2026-01-01', 0), point('2026-09-01', 0)];
    const recent = goal({ progressCurrent: 30 });
    // 90 days: from 0 on 07-04 to 30. A 10-day window: from 0 (on 09-22, flat since 09-01) to 30 too,
    // but over 10 days, so faster.
    const wide = paceOf(recent, history, TODAY)!;
    const narrow = paceOf(recent, history, TODAY, { ...DEFAULT_GOAL_PACE_RULES, windowDays: 10 })!;
    expect(narrow.window.days).toBe(10);
    expect(narrow.perDay!).toBeGreaterThan(wide.perDay!);

    const onTrack = paceOf(
      goal({ progressCurrent: 90, progressTarget: 145 }),
      [point('2026-07-04', 0)],
      TODAY,
    )!;
    expect(onTrack.verdict).toBe('on-track');
    expect(
      paceOf(goal({ progressCurrent: 90, progressTarget: 145 }), [point('2026-07-04', 0)], TODAY, {
        ...DEFAULT_GOAL_PACE_RULES,
        aheadShare: 0.05,
      })?.verdict,
    ).toBe('ahead');
  });

  it('returns plain data (NFR-31)', () => {
    const p = paceOf(goal({ progressCurrent: 38 }), [point('2026-07-04', 20)], TODAY);
    expect(JSON.parse(JSON.stringify(p))).toEqual(p);
  });
});

describe('overdueMilestones (PACE-5)', () => {
  it('lists milestones not done whose target date has passed, except on completed or abandoned goals', () => {
    const late = milestone({ title: 'Late', targetDate: '2026-09-01' });
    const g = goal({
      progressMode: 'numeric',
      status: 'paused',
      milestones: [
        late,
        milestone({ title: 'Done late', targetDate: '2026-09-01', completedAt: '2026-09-15' }),
        milestone({ title: 'Due today', targetDate: TODAY }),
        milestone({ title: 'No date' }),
      ],
    });
    expect(overdueMilestones(g, TODAY)).toEqual([late]);
    expect(overdueMilestones({ ...g, status: 'completed' }, TODAY)).toEqual([]);
    expect(overdueMilestones({ ...g, status: 'abandoned' }, TODAY)).toEqual([]);
  });
});
