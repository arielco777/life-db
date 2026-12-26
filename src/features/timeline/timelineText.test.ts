import { KIND_LABELS, plainText, timelineSentence, type TextHabit } from './timelineText';
import { formatDate } from '@/domain/services/dateFormat';
import type { TimelineItem } from '@/domain/services/timeline';

const habits = new Map<string, TextHabit>([
  ['ex', { id: 'ex', name: 'Exercise', type: 'boolean' }],
  ['rd', { id: 'rd', name: 'Reading', type: 'number', unit: 'pages' }],
  ['sl', { id: 'sl', name: 'Sleep', type: 'duration' }],
  ['md', { id: 'md', name: 'Mood', type: 'rating', ratingScale: { min: 1, max: 10 } }],
]);
const fmt = (d: string) => formatDate(d);
const say = (item: TimelineItem) => {
  const parts = timelineSentence(item, habits, fmt);
  return parts && plainText(parts);
};
const links = (item: TimelineItem) =>
  (timelineSentence(item, habits, fmt) ?? []).flatMap((p) =>
    typeof p === 'object' && 'to' in p ? [p.to] : [],
  );

describe('timeline sentences (TIME-3..7)', () => {
  it('events: a day, a range, or still going on', () => {
    const e = {
      kind: 'event',
      date: '2026-06-03',
      eventId: 'e1',
      name: 'Vacation in Spain',
      from: '2026-06-03',
    } as const;
    expect(say({ ...e, to: '2026-06-17', ongoing: false })).toBe(
      'Vacation in Spain · Jun 3, 2026 – Jun 17, 2026',
    );
    expect(say({ ...e, ongoing: false })).toBe('Vacation in Spain · Jun 3, 2026');
    expect(say({ ...e, to: '2026-09-01', ongoing: true })).toBe('Vacation in Spain · since Jun 3, 2026');
    expect(links({ ...e, ongoing: false })).toEqual(['/events/e1']);
  });

  it('goals and milestones', () => {
    const g = { kind: 'goal', date: '2026-01-05', goalId: 'g1', title: 'Write a novel' } as const;
    expect(say({ ...g, what: 'started' })).toBe('Started Write a novel');
    expect(say({ ...g, what: 'completed' })).toBe('Completed Write a novel');
    expect(say({ ...g, what: 'milestone', milestone: 'Finish chapter 5' })).toBe(
      'Finish chapter 5 · milestone of Write a novel',
    );
    expect(links({ ...g, what: 'milestone', milestone: 'Finish chapter 5' })).toEqual(['/goals/g1']);
  });

  it('habits started, ended and archived', () => {
    const h = { kind: 'habit', date: '2026-01-05', habitId: 'ex' } as const;
    expect(say({ ...h, what: 'started', name: 'Exercise' })).toBe('Started Exercise');
    expect(say({ ...h, what: 'ended', name: 'Exercise' })).toBe('Ended Exercise');
    expect(say({ ...h, what: 'archived', name: 'Exercise' })).toBe('Archived Exercise');
    expect(links({ ...h, what: 'started', name: 'Exercise' })).toEqual(['/habits/ex']);
  });

  it('records, with units, linking to the history', () => {
    const streak: TimelineItem = {
      kind: 'record',
      what: 'streak',
      date: '2026-06-05',
      from: '2026-05-03',
      habitId: 'ex',
      length: 34,
      unit: 'day',
    };
    expect(say(streak)).toBe('Longest Exercise streak: 34 days, May 3, 2026 – Jun 5, 2026');
    expect(say({ ...streak, length: 1, unit: 'week' })).toMatch(/streak: 1 week,/);
    expect(links(streak)).toEqual(['/habits/ex#history']);
    expect(
      say({ kind: 'record', what: 'day', label: 'best', date: '2026-02-03', habitId: 'rd', value: 92 }),
    ).toBe('Best Reading day: 92 pages');
    expect(
      say({ kind: 'record', what: 'day', label: 'highest', date: '2026-02-03', habitId: 'sl', value: 545 }),
    ).toBe('Highest Sleep day: 9h 5m');
    expect(
      say({ kind: 'record', what: 'month', label: 'best', month: '2026-11', habitId: 'ex', measure: 0.93 }),
    ).toBe('Best Exercise month: done 93% of scheduled days');
    expect(
      say({
        kind: 'record',
        what: 'month',
        label: 'highest',
        month: '2026-11',
        habitId: 'md',
        measure: 7.24,
      }),
    ).toBe('Highest Mood month: averaged 7.2 / 10');
  });

  it('changes, with both numbers and the target', () => {
    const c = {
      kind: 'change',
      month: '2026-03',
      value: 384,
      baseline: 426,
      score: 0.1,
      direction: 'down',
      towardTarget: null,
    } as const;
    expect(say({ ...c, habitId: 'sl' })).toBe(
      'Sleep: 6h 24m a day in March 2026, down from 7h 6m in the 3 months before.',
    );
    expect(say({ ...c, habitId: 'ex', value: 0.48, baseline: 0.62, towardTarget: false })).toBe(
      'Exercise: done 48% of scheduled days in March 2026, down from 62% in the 3 months before, away from your target.',
    );
    expect(say({ ...c, habitId: 'rd', value: 24, baseline: 18, direction: 'up', towardTarget: true })).toBe(
      'Reading: 24 pages a day on average in March 2026, up from 18 pages in the 3 months before, toward your target.',
    );
    expect(links({ ...c, habitId: 'rd' })).toEqual(['/habits/rd#history']);
  });

  it('nothing for an unknown habit; every kind has a word', () => {
    expect(
      say({ kind: 'record', what: 'day', label: 'best', date: '2026-01-05', habitId: 'gone', value: 1 }),
    ).toBeNull();
    expect(Object.values(KIND_LABELS).map((k) => k.word)).toEqual([
      'Event',
      'Goal',
      'Habit',
      'Record',
      'Change',
    ]);
  });
});
