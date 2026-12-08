import {
  connectionSentence,
  differenceText,
  factorLabel,
  partsText,
  timingLabel,
  valueText,
  verdictText,
  type ConnectionNames,
} from './connectionText';
import { DEFAULT_CONNECTION_RULES, type Comparison, type FactorDays } from '@/domain/services/connections';
import type { Habit } from '@/domain/types';

const habit = (id: string, name: string, extra: Partial<Habit>): Habit =>
  ({ id, name, frequency: { type: 'daily' }, startDate: '2026-01-01', tagIds: [], ...extra }) as Habit;

const exercise = habit('ex', 'Exercise', { type: 'boolean' });
const mood = habit('mood', 'Mood', { type: 'rating', ratingScale: { min: 1, max: 10 } });
const coffee = habit('coffee', 'Coffee', { type: 'number', unit: 'cups' });
const coffeeTarget = habit('ct', 'Coffee', {
  type: 'number',
  unit: 'cups',
  target: { value: 2, op: 'at_most', period: 'day' },
});
const energy = habit('energy', 'Energy', { type: 'rating' });
const sleep = habit('sleep', 'Sleep', {
  type: 'number',
  unit: 'h',
  target: { value: 7, op: 'at_least', period: 'day' },
});
const reading = habit('reading', 'Reading', { type: 'boolean' });
const all = [exercise, mood, coffee, coffeeTarget, energy, sleep, reading];
const names: ConnectionNames = {
  habit: (id) => all.find((h) => h.id === id),
  tag: (id) => (id === 'st' ? 'stressed' : undefined),
};

const none = new Set<string>();
const factor = (f: Omit<FactorDays, 'with' | 'without'>): FactorDays => ({ ...f, with: none, without: none });
const comparison = (over: Partial<Comparison> & Pick<Comparison, 'factor' | 'outcomeId'>): Comparison => ({
  lag: 0,
  with: { average: 7.4, days: 42 },
  without: { average: 6.3, days: 38 },
  score: 0.12,
  direction: 'higher',
  status: 'connection',
  closerToTarget: null,
  ...over,
});
const text = (c: Comparison) => partsText(connectionSentence(c, names)!);

describe('connection sentences (CORR-7, CORR-9)', () => {
  it('yes/no factor, same day', () => {
    const c = comparison({
      factor: factor({ ref: { kind: 'habit', habitId: 'ex' }, split: 'done' }),
      outcomeId: 'mood',
    });
    expect(text(c)).toBe(
      'On days you did Exercise, Mood averaged 7.4, compared with 6.3 on other days (42 vs 38 days).',
    );
    // Habit names are their own parts, for links.
    expect(connectionSentence(c, names)!.filter((p) => typeof p === 'object')).toEqual([
      { habit: exercise },
      { habit: mood },
    ]);
  });

  it('median split with a unit, next day, with the target note', () => {
    const c = comparison({
      factor: factor({ ref: { kind: 'habit', habitId: 'coffee' }, split: 'median', threshold: 2 }),
      outcomeId: 'sleep',
      lag: 1,
      with: { average: 6.5, days: 31 },
      without: { average: 7.2, days: 49 },
      direction: 'lower',
      closerToTarget: false,
    });
    expect(text(c)).toBe(
      'The day after more than 2 cups of Coffee, Sleep averaged 6.5 h, compared with 7.2 h on other days (31 vs 49 days) · further from your target.',
    );
    const same = { ...c, lag: 0, closerToTarget: true };
    expect(text(same)).toMatch(/^On days with more than 2 cups of Coffee, .* · closer to your target\.$/);
  });

  it('a rating median reads "was above"', () => {
    const c = comparison({
      factor: factor({ ref: { kind: 'habit', habitId: 'energy' }, split: 'median', threshold: 6 }),
      outcomeId: 'mood',
    });
    expect(text(c)).toMatch(/^On days Energy was above 6, Mood averaged/);
  });

  it('a daily target, met or not', () => {
    const c = comparison({
      factor: factor({ ref: { kind: 'habit', habitId: 'ct' }, split: 'target', threshold: 2 }),
      outcomeId: 'mood',
    });
    expect(text(c)).toBe(
      'On days Coffee met its target (at most 2 cups), Mood averaged 7.4, compared with 6.3 on days it didn’t (42 vs 38 days).',
    );
  });

  it('an event, and a yes/no outcome as a completion rate', () => {
    const c = comparison({
      factor: factor({ ref: { kind: 'event', name: 'vacation' }, split: 'event', name: 'Vacation' }),
      outcomeId: 'reading',
      with: { average: 0.85, days: 20 },
      without: { average: 0.52, days: 70 },
    });
    expect(text(c)).toBe(
      'During Vacation, you did Reading on 85% of scheduled days, compared with 52% on other days (20 vs 70 days).',
    );
    expect(text({ ...c, lag: 1 })).toMatch(/^The day after a day of Vacation, you did Reading/);
  });

  it('a journal tag', () => {
    const c = comparison({
      factor: factor({ ref: { kind: 'tag', tagId: 'st' }, split: 'tag' }),
      outcomeId: 'mood',
      with: { average: 5.1, days: 16 },
      without: { average: 7, days: 58 },
    });
    expect(text(c)).toBe(
      'On days your journal is tagged #stressed, Mood averaged 5.1, compared with 7 on other journal days (16 vs 58 days).',
    );
    expect(factorLabel(c.factor, names)).toBe('#stressed');
  });

  it('any lag has a generic form (CORR-3)', () => {
    const c = comparison({
      factor: factor({ ref: { kind: 'habit', habitId: 'ex' }, split: 'done' }),
      outcomeId: 'mood',
      lag: 3,
    });
    expect(text(c)).toMatch(/^3 days after you did Exercise,/);
    expect([0, 1, 3].map(timingLabel)).toEqual(['Same day', 'Next day', '3 days later']);
  });

  it('nothing when a name is gone (a deleted habit or tag)', () => {
    const gone = comparison({
      factor: factor({ ref: { kind: 'tag', tagId: 'x' }, split: 'tag' }),
      outcomeId: 'mood',
    });
    expect(connectionSentence(gone, names)).toBeNull();
    expect(
      connectionSentence(
        comparison({
          factor: factor({ ref: { kind: 'habit', habitId: 'ex' }, split: 'done' }),
          outcomeId: 'x',
        }),
        names,
      ),
    ).toBeNull();
  });
});

describe('values and verdicts (CORR-8)', () => {
  it('formats values per type with their units', () => {
    expect(valueText(mood, 7.44)).toBe('7.4');
    expect(valueText(sleep, 6.5)).toBe('6.5 h');
    expect(valueText(habit('d', 'Run', { type: 'duration' }), 90)).toBe('1h 30m');
    expect(valueText(reading, 0.853)).toBe('85%');
  });

  it('says the difference in the habit’s terms, and the three verdicts', () => {
    expect(differenceText(reading, 0.25)).toBe('25 points');
    expect(differenceText(mood, 0.12)).toBe('12% of the scale');
    expect(differenceText(coffee, 0.04)).toBe('4%');
    const base = comparison({
      factor: factor({ ref: { kind: 'habit', habitId: 'ex' }, split: 'done' }),
      outcomeId: 'coffee',
    });
    const rules = DEFAULT_CONNECTION_RULES;
    expect(verdictText({ ...base, score: 0.12 }, coffee, rules)).toBe('Connection · a difference of 12%');
    expect(verdictText({ ...base, status: 'no-clear-connection', score: 0.04 }, coffee, rules)).toBe(
      'No clear connection · a difference of 4%',
    );
    expect(
      verdictText(
        {
          ...base,
          status: 'not-enough-data',
          score: null,
          with: { average: 1, days: 9 },
          without: { average: 2, days: 31 },
        },
        coffee,
        rules,
      ),
    ).toBe('Not enough data · 9 and 31 days, 14 needed on each side');
  });
});
