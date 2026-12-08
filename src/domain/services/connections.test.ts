import {
  compare,
  DEFAULT_CONNECTION_RULES,
  factorDays,
  factorKey,
  outcomeDays,
  parseFactorKey,
  strongestConnections,
  type ConnectionInput,
  type ConnectionRules,
  type FactorDays,
} from './connections';
import { addDays, eachDay } from './dates';
import type { Habit, HabitFrequency, HabitTarget, HabitType, ISODate } from '../types';

let n = 0;
function habit(type: HabitType, extra: Partial<Habit> = {}): Habit {
  return {
    id: `h${++n}`,
    name: `Habit ${n}`,
    type,
    frequency: { type: 'daily' },
    startDate: '2026-01-01',
    categoryId: undefined,
    tagIds: [],
    sortOrder: n,
    createdAt: '2026-01-01T00:00:00Z',
    updatedAt: '2026-01-01T00:00:00Z',
    ...extra,
  } as Habit;
}

/** 60 days: June 1 – July 30, 2026 (Mon June 1). */
const RANGE = { from: '2026-06-01', to: '2026-07-30' };
const DAYS = eachDay(RANGE);
const even = (d: ISODate) => DAYS.indexOf(d) % 2 === 0;

const input = (over: Partial<ConnectionInput>): ConnectionInput => ({
  habits: [],
  values: new Map(),
  events: [],
  tagDays: [],
  ...over,
});
const sorted = (s: ReadonlySet<string>) => [...s].sort();

describe('rules (CORR-3, CORR-5)', () => {
  it('defaults to lags 0 and 1, 14 days, 0.10 and 5 results', () => {
    expect(DEFAULT_CONNECTION_RULES).toEqual({
      lags: [0, 1],
      minDaysEachSide: 14,
      minScore: 0.1,
      maxResults: 5,
    });
    expect(Object.isFrozen(DEFAULT_CONNECTION_RULES)).toBe(true);
  });

  it('round-trips factor keys for the URL', () => {
    expect(factorKey({ kind: 'habit', habitId: 'a' })).toBe('habit:a');
    expect(parseFactorKey('event: Vacation ')).toEqual({ kind: 'event', name: 'vacation' });
    expect(parseFactorKey('tag:t1')).toEqual({ kind: 'tag', tagId: 't1' });
    expect(parseFactorKey('nope:x')).toBeNull();
    expect(parseFactorKey('habit:')).toBeNull();
    expect(parseFactorKey(null)).toBeNull();
  });
});

describe('factorDays (CORR-1)', () => {
  it('yes/no: scheduled days done or not; rest and unscheduled days unknown', () => {
    const freq: HabitFrequency = { type: 'weekdays', days: ['mon', 'wed'], restOnOtherDays: true };
    const gym = habit('boolean', { frequency: freq, startDate: '2026-06-03' });
    const values = new Map([
      ['2026-06-03', 1], // Wed: done
      ['2026-06-08', 0], // Mon: marked not done
      ['2026-06-09', 1], // Tue: a logged rest day stays unknown
    ]);
    const f = factorDays(
      { kind: 'habit', habitId: gym.id },
      input({ habits: [gym], values: new Map([[gym.id, values]]) }),
      {
        from: '2026-06-01',
        to: '2026-06-10',
      },
    )!;
    expect(f.split).toBe('done');
    expect(sorted(f.with)).toEqual(['2026-06-03']);
    // Mon June 1 is before the start date; Mon 8 not done, Wed 10 not logged.
    expect(sorted(f.without)).toEqual(['2026-06-08', '2026-06-10']);
  });

  it('daily target: logged days met or missed; unlogged days unknown', () => {
    const target: HabitTarget = { value: 2, op: 'at_most', period: 'day' };
    const coffee = habit('number', { target });
    const values = new Map([
      ['2026-06-01', 1],
      ['2026-06-02', 2],
      ['2026-06-03', 3],
    ]);
    const f = factorDays(
      { kind: 'habit', habitId: coffee.id },
      input({ habits: [coffee], values: new Map([[coffee.id, values]]) }),
      RANGE,
    )!;
    expect(f).toMatchObject({ split: 'target', threshold: 2 });
    expect(sorted(f.with)).toEqual(['2026-06-01', '2026-06-02']);
    expect(sorted(f.without)).toEqual(['2026-06-03']);
  });

  it('median: above vs at or below, for ratings and weekly targets too', () => {
    const energy = habit('rating', { ratingScale: { min: 1, max: 10 } });
    const values = new Map(
      ['2026-06-01', '2026-06-02', '2026-06-03', '2026-06-04', '2026-06-05'].map((d, i) => [
        d,
        [4, 6, 6, 7, 9][i]!,
      ]),
    );
    const f = factorDays(
      { kind: 'habit', habitId: energy.id },
      input({ habits: [energy], values: new Map([[energy.id, values]]) }),
      RANGE,
    )!;
    expect(f).toMatchObject({ split: 'median', threshold: 6 });
    expect(sorted(f.with)).toEqual(['2026-06-04', '2026-06-05']);
    expect(sorted(f.without)).toEqual(['2026-06-01', '2026-06-02', '2026-06-03']);

    const weekly = habit('number', { target: { value: 10, op: 'at_least', period: 'week' } });
    const wf = factorDays(
      { kind: 'habit', habitId: weekly.id },
      input({
        habits: [weekly],
        values: new Map([
          [
            weekly.id,
            new Map([
              ['2026-06-01', 1],
              ['2026-06-02', 3],
            ]),
          ],
        ]),
      }),
      RANGE,
    )!;
    expect(wf).toMatchObject({ split: 'median', threshold: 2 });
  });

  it('a lopsided median (more than 80% on one side) is not usable', () => {
    const mood = habit('rating');
    const values = new Map(DAYS.slice(0, 10).map((d, i) => [d, i === 0 ? 9 : 7]));
    expect(
      factorDays(
        { kind: 'habit', habitId: mood.id },
        input({ habits: [mood], values: new Map([[mood.id, values]]) }),
        RANGE,
      ),
    ).toBeNull();
    // Exactly 80% is still usable.
    const ok = new Map(DAYS.slice(0, 10).map((d, i) => [d, i < 2 ? 9 : 7]));
    expect(
      factorDays(
        { kind: 'habit', habitId: mood.id },
        input({ habits: [mood], values: new Map([[mood.id, ok]]) }),
        RANGE,
      ),
    ).not.toBeNull();
  });

  it('no data at all is not usable', () => {
    const h = habit('number');
    expect(factorDays({ kind: 'habit', habitId: h.id }, input({ habits: [h] }), RANGE)).toBeNull();
    expect(factorDays({ kind: 'habit', habitId: 'missing' }, input({}), RANGE)).toBeNull();
  });

  it('event names: grouped across case and spaces, clipped, every other day without', () => {
    const f = factorDays(
      { kind: 'event', name: 'vacation' },
      input({
        events: [
          { name: 'Vacation', startDate: '2026-05-30', endDate: '2026-06-02' },
          { name: ' vacation ', startDate: '2026-07-10', endDate: '2026-07-11' },
          { name: 'VACATION', startDate: '2026-07-20' }, // one day
          { name: 'Work trip', startDate: '2026-06-15', endDate: '2026-06-16' },
        ],
      }),
      RANGE,
    )!;
    expect(f.split).toBe('event');
    expect(f.name).toBe('VACATION'); // the most recent spelling
    expect(sorted(f.with)).toEqual(['2026-06-01', '2026-06-02', '2026-07-10', '2026-07-11', '2026-07-20']);
    expect(f.with.size + f.without.size).toBe(DAYS.length);
  });

  it('journal tags: entry days with or without the tag; days without entries unknown', () => {
    const f = factorDays(
      { kind: 'tag', tagId: 'stressed' },
      input({
        tagDays: [
          { date: '2026-06-01', tagIds: ['stressed', 'work'] },
          { date: '2026-06-02', tagIds: [] },
          { date: '2026-06-04', tagIds: ['work'] },
        ],
      }),
      RANGE,
    )!;
    expect(sorted(f.with)).toEqual(['2026-06-01']);
    expect(sorted(f.without)).toEqual(['2026-06-02', '2026-06-04']);
  });

  it('lead days classify the days before the range; the median stays over the range', () => {
    const coffee = habit('number');
    const values = new Map<ISODate, number>([
      ['2026-05-31', 100], // lead day: would move the median if counted
      ...DAYS.slice(0, 4).map((d, i) => [d, [1, 2, 3, 4][i]!] as const),
    ]);
    const f = factorDays(
      { kind: 'habit', habitId: coffee.id },
      input({ habits: [coffee], values: new Map([[coffee.id, values]]) }),
      RANGE,
      1,
    )!;
    expect(f.threshold).toBe(2.5);
    expect(f.with.has('2026-05-31')).toBe(true);
  });
});

describe('outcomeDays (CORR-2)', () => {
  it('yes/no: 1 or 0 on scheduled days of its lifetime, rest days left out', () => {
    const h = habit('boolean', {
      frequency: { type: 'weekdays', days: ['mon'], restOnOtherDays: true },
      endDate: '2026-06-15',
    });
    const out = outcomeDays(
      h,
      new Map([
        ['2026-06-01', 1],
        ['2026-06-02', 1],
      ]),
      RANGE,
    );
    expect([...out]).toEqual([
      ['2026-06-01', 1],
      ['2026-06-08', 0],
      ['2026-06-15', 0],
    ]);
  });

  it('others: logged days only, inside the range', () => {
    const h = habit('duration');
    const out = outcomeDays(
      h,
      new Map([
        ['2026-05-31', 60],
        ['2026-06-03', 30],
      ]),
      RANGE,
    );
    expect([...out]).toEqual([['2026-06-03', 30]]);
  });
});

/** A factor with the given with days; every other day of the range is without. */
const split = (withDays: ISODate[]): FactorDays => {
  const w = new Set(withDays);
  return {
    ref: { kind: 'tag', tagId: 't' },
    split: 'tag',
    with: w,
    without: new Set(
      [addDays(RANGE.from, -3), addDays(RANGE.from, -2), addDays(RANGE.from, -1), ...DAYS].filter(
        (d) => !w.has(d),
      ),
    ),
  };
};

describe('compare (CORR-4, CORR-5)', () => {
  const mood = habit('rating', { ratingScale: { min: 1, max: 10 } });
  const moodValues = new Map(DAYS.map((d) => [d, even(d) ? 8 : 6]));

  it('same day: averages, counts, score, direction', () => {
    const c = compare(split(DAYS.filter(even)), mood, moodValues, 0);
    expect(c).toMatchObject({
      lag: 0,
      outcomeId: mood.id,
      with: { average: 8, days: 30 },
      without: { average: 6, days: 30 },
      direction: 'higher',
      status: 'connection',
      closerToTarget: null,
    });
    expect(c.score).toBeCloseTo(2 / 9);
  });

  it('a lag pairs each outcome day with the factor that many days before (1 and 3)', () => {
    // Factor on even days: the next day (odd) has mood 6, so with a lag of 1 "with" is lower.
    const lag1 = compare(split(DAYS.filter(even)), mood, moodValues, 1);
    expect(lag1.direction).toBe('lower');
    expect(lag1.with).toEqual({ average: 6, days: 30 });
    // The range's first outcome day pairs with the day before the range (a without day).
    expect(lag1.with.days + lag1.without.days).toBe(60);
    const lag3 = compare(split(DAYS.filter(even)), mood, moodValues, 3);
    expect(lag3.with.average).toBe(6);
    expect(lag3.with.days + lag3.without.days).toBe(60);
  });

  it('skips unknown factor days and days without an outcome value', () => {
    const tag: FactorDays = {
      ref: { kind: 'tag', tagId: 't' },
      split: 'tag',
      with: new Set(DAYS.slice(0, 3)),
      without: new Set(DAYS.slice(3, 5)),
    };
    const c = compare(
      tag,
      mood,
      new Map([
        [DAYS[0]!, 5],
        [DAYS[4]!, 7],
        [DAYS[10]!, 9],
      ]),
      0,
    );
    expect(c.with).toEqual({ average: 5, days: 1 });
    expect(c.without).toEqual({ average: 7, days: 1 });
  });

  it('needs 14 days on each side', () => {
    const thirteen = DAYS.slice(0, 13);
    const c = compare(split(thirteen), mood, new Map(DAYS.map((d) => [d, thirteen.includes(d) ? 9 : 5])), 0);
    expect(c.with.days).toBe(13);
    expect(c).toMatchObject({ status: 'not-enough-data', score: null, direction: 'higher' });
    const fourteen = DAYS.slice(0, 14);
    expect(
      compare(split(fourteen), mood, new Map(DAYS.map((d) => [d, fourteen.includes(d) ? 9 : 5])), 0).status,
    ).toBe('connection');
  });

  it('a score of exactly 0.10 is a connection; just under is not', () => {
    const done = habit('boolean');
    const rate = (withRate: number) => {
      // 20 with days, 20 without; yes/no outcome: score = difference in completion rate.
      const w = DAYS.slice(0, 20);
      const o = DAYS.slice(20, 40);
      const values = new Map<ISODate, number>([
        ...w.map((d, i) => [d, i < withRate * 20 ? 1 : 0] as const),
        ...o.map((d, i) => [d, i < 10 ? 1 : 0] as const),
      ]);
      const f: FactorDays = {
        ref: { kind: 'tag', tagId: 't' },
        split: 'tag',
        with: new Set(w),
        without: new Set(o),
      };
      return compare(f, done, outcomeDays(done, values, { from: DAYS[0]!, to: DAYS[39]! }), 0);
    };
    expect(rate(0.6)).toMatchObject({ status: 'connection' });
    expect(rate(0.6).score).toBeCloseTo(0.1);
    expect(rate(0.55)).toMatchObject({ status: 'no-clear-connection' });
  });

  it('closer to target follows the target direction', () => {
    const f = split(DAYS.filter(even));
    const atLeast = habit('rating', { target: { value: 8, op: 'at_least', period: 'week' } });
    const atMost = habit('rating', { target: { value: 3, op: 'at_most', period: 'day' } });
    expect(compare(f, atLeast, moodValues, 0).closerToTarget).toBe(true);
    expect(compare(f, atMost, moodValues, 0).closerToTarget).toBe(false);
    const same = compare(f, atLeast, new Map(DAYS.map((d) => [d, 5])), 0);
    expect(same).toMatchObject({ direction: null, closerToTarget: null, status: 'no-clear-connection' });
  });

  it('custom rules change the result, nothing else', () => {
    const f = split(DAYS.filter(even));
    const strict: ConnectionRules = { lags: [0, 2], minDaysEachSide: 31, minScore: 0.5, maxResults: 1 };
    expect(compare(f, mood, moodValues, 0, strict).status).toBe('not-enough-data');
    expect(compare(f, mood, moodValues, 0, { ...strict, minDaysEachSide: 30 }).status).toBe(
      'no-clear-connection',
    );
    expect(compare(f, mood, moodValues, 0, { ...strict, minDaysEachSide: 30, minScore: 0.2 }).status).toBe(
      'connection',
    );
  });
});

describe('strongestConnections (CORR-7)', () => {
  // Exercise on even days lifts Mood the same day; Reading is unrelated (alternating in blocks).
  const exercise = habit('boolean', { name: 'Exercise' });
  const mood = habit('rating', { name: 'Mood', ratingScale: { min: 1, max: 10 } });
  const reading = habit('boolean', { name: 'Reading' });
  const block = (d: ISODate) => Math.floor(DAYS.indexOf(d) / 4) % 2 === 0;
  const base = () =>
    input({
      habits: [exercise, mood, reading],
      values: new Map([
        [exercise.id, new Map(DAYS.map((d) => [d, even(d) ? 1 : 0]))],
        [mood.id, new Map(DAYS.map((d) => [d, even(d) ? 8 : 6]))],
        [reading.id, new Map(DAYS.map((d) => [d, block(d) ? 1 : 0]))],
      ]),
    });

  it('finds connections, never a habit with itself, one per pair across lags and directions', () => {
    const list = strongestConnections(base(), RANGE);
    const pairs = list.map((c) => [factorKey(c.factor.ref), c.outcomeId, c.lag]);
    // Exercise ↔ Mood appears once (as factor or outcome, at its best lag).
    const exMood = list.filter(
      (c) =>
        new Set([factorKey(c.factor.ref), `habit:${c.outcomeId}`]).size === 2 &&
        [factorKey(c.factor.ref), `habit:${c.outcomeId}`].sort().join() ===
          [`habit:${exercise.id}`, `habit:${mood.id}`].sort().join(),
    );
    expect(exMood).toHaveLength(1);
    expect(exMood[0]!.score).toBe(1); // yes/no outcome: done on every even day vs never
    for (const [f, o] of pairs) expect(f).not.toBe(`habit:${o}`);
    // The fast loop gives exactly what compare gives.
    const data = base();
    for (const c of strongestConnections(data, RANGE, { ...DEFAULT_CONNECTION_RULES, maxResults: 50 })) {
      const outcome = data.habits.find((h) => h.id === c.outcomeId)!;
      expect(
        compare(c.factor, outcome, outcomeDays(outcome, data.values.get(outcome.id)!, RANGE), c.lag),
      ).toEqual(c);
    }
    expect(list.every((c) => c.status === 'connection')).toBe(true);
  });

  it('leaves archived habits out, as factors and outcomes', () => {
    const data = base();
    const archived = { ...mood, archivedAt: '2026-08-01T00:00:00Z' };
    const list = strongestConnections({ ...data, habits: [exercise, archived, reading] }, RANGE);
    expect(list.some((c) => c.outcomeId === mood.id || factorKey(c.factor.ref) === `habit:${mood.id}`)).toBe(
      false,
    );
  });

  it('includes events and tags as factors, sorted by score, ties to the bigger smaller group, cut to maxResults', () => {
    const data = {
      ...base(),
      // Vacation on the first 20 days lifts Mood a little (it already alternates); tag on even days.
      events: [{ name: 'Vacation', startDate: DAYS[0]!, endDate: DAYS[19]! }],
      tagDays: DAYS.map((d) => ({ date: d, tagIds: even(d) ? ['happy'] : [] })),
    };
    const all = strongestConnections(data, RANGE, { ...DEFAULT_CONNECTION_RULES, maxResults: 50 });
    const scores = all.map((c) => c.score!);
    expect(scores).toEqual([...scores].sort((a, b) => b - a));
    for (let i = 1; i < all.length; i++)
      if (all[i]!.score === all[i - 1]!.score)
        expect(Math.min(all[i - 1]!.with.days, all[i - 1]!.without.days)).toBeGreaterThanOrEqual(
          Math.min(all[i]!.with.days, all[i]!.without.days),
        );
    expect(all.some((c) => c.factor.ref.kind === 'tag')).toBe(true);
    expect(strongestConnections(data, RANGE, { ...DEFAULT_CONNECTION_RULES, maxResults: 2 })).toEqual(
      all.slice(0, 2),
    );
  });

  it('a tie goes to the comparison with more days in its smaller group', () => {
    // X is done exactly on tag A's days (20 of 60), Y exactly on tag B's (30 of 60): both score 1.
    const x = habit('boolean', { name: 'X' });
    const y = habit('boolean', { name: 'Y' });
    const aDays = new Set(DAYS.slice(0, 20));
    const bDays = new Set(DAYS.filter(even));
    const list = strongestConnections(
      input({
        habits: [x, y],
        values: new Map([
          [x.id, new Map(DAYS.map((d) => [d, aDays.has(d) ? 1 : 0]))],
          [y.id, new Map(DAYS.map((d) => [d, bDays.has(d) ? 1 : 0]))],
        ]),
        tagDays: DAYS.map((d) => ({
          date: d,
          tagIds: [...(aDays.has(d) ? ['a'] : []), ...(bDays.has(d) ? ['b'] : [])],
        })),
      }),
      RANGE,
      { ...DEFAULT_CONNECTION_RULES, lags: [0] },
    );
    expect(list.slice(0, 2).map((c) => [factorKey(c.factor.ref), c.outcomeId, c.score])).toEqual([
      ['tag:b', y.id, 1],
      ['tag:a', x.id, 1],
    ]);
  });

  it('custom rules: a higher bar or other lags change the list', () => {
    expect(strongestConnections(base(), RANGE, { ...DEFAULT_CONNECTION_RULES, minDaysEachSide: 31 })).toEqual(
      [],
    );
    const lag2 = strongestConnections(base(), RANGE, { ...DEFAULT_CONNECTION_RULES, lags: [2] });
    expect(lag2.length).toBeGreaterThan(0);
    expect(lag2.every((c) => c.lag === 2)).toBe(true);
  });
});
