import { leavesPeriodToModel, periodFromText, periodHints } from './periodText';

const FRI = '2026-08-14'; // a Friday

describe('periods in a question’s own words (AI-9)', () => {
  it.each([
    ['Where did my money go last month?', { from: '2026-07-01', to: '2026-07-31' }],
    ['How much have I spent this month?', { from: '2026-08-01', to: FRI }],
    ['What did I do last weekend?', { from: '2026-08-08', to: '2026-08-09' }],
    ['What happened last week?', { from: '2026-08-03', to: '2026-08-09' }],
    ['How is this week going?', { from: '2026-08-10', to: FRI }],
    ['How did I sleep in the last 3 weeks?', { from: '2026-07-25', to: FRI }],
    ['Spending over the past two months', { from: '2026-06-16', to: FRI }],
    ['What did I do yesterday?', { from: '2026-08-13', to: '2026-08-13' }],
    ['And today?', { from: FRI, to: FRI }],
    ['What changed in my life this summer?', { from: '2026-06-01', to: FRI }],
    ['How was last summer?', { from: '2025-06-01', to: '2025-08-31' }],
    ['What about this spring?', { from: '2026-03-01', to: '2026-05-31' }],
    ['What about June?', { from: '2026-06-01', to: '2026-06-30' }],
    ['How was December?', { from: '2025-12-01', to: '2025-12-31' }],
    ['How was June last year?', { from: '2025-06-01', to: '2025-06-30' }],
    ['Spending in March 2024', { from: '2024-03-01', to: '2024-03-31' }],
    ['What happened in May?', { from: '2026-05-01', to: '2026-05-31' }],
    ['How was this year?', { from: '2026-01-01', to: FRI }],
    ['Compare with last year', { from: '2025-01-01', to: '2025-12-31' }],
  ])('%s', (q, range) => expect(periodFromText(q, FRI, 'mon')).toEqual(range));

  it.each(['How’s my sleep been?', 'I may go running', 'Am I on track with my goals?'])(
    'names no period: %s',
    (q) => expect(periodFromText(q, FRI, 'mon')).toBeNull(),
  );

  const on = (q: string, today = FRI) => {
    const r = periodFromText(q, today, 'mon');
    return r && r.from === r.to ? r.from : r;
  };

  it.each(['How was my weekend?', 'What did I do at the weekend?', 'How was this weekend?'])(
    'the weekend just past, or the current one so far: %s',
    (q) => {
      for (const weekday of ['2026-08-10', '2026-08-12', FRI])
        expect(on(q, weekday)).toEqual({ from: '2026-08-08', to: '2026-08-09' });
      expect(on(q, '2026-08-15')).toBe('2026-08-15');
      expect(on(q, '2026-08-16')).toEqual({ from: '2026-08-15', to: '2026-08-16' });
    },
  );

  it.each([
    ['What did I do on August 5?', '2026-08-05'],
    ['What did I do on Aug 5?', '2026-08-05'],
    ['How was Aug. 5th?', '2026-08-05'],
    ['How was the 5th of August?', '2026-08-05'],
    ['What did I do on 5 August?', '2026-08-05'],
    ['And on Sept 3?', '2025-09-03'],
    ['How was May 5?', '2026-05-05'],
    ['How was August 14?', FRI],
    // Later than today: the same day last year.
    ['What did I do on Aug 20?', '2025-08-20'],
    ['How was December 25?', '2025-12-25'],
    ['What did I do on August 5, 2024?', '2024-08-05'],
    ['What did I do on August 5 last year?', '2025-08-05'],
    ['How was Feb 29?', '2024-02-29'],
    ['What did I do on the 5th?', '2026-08-05'],
    ['How was the 5th, and why?', '2026-08-05'],
    // Later than today: last month's, or the latest month that has one.
    ['What did I do on the 20th?', '2026-07-20'],
    ['How was the 31st?', '2026-07-31'],
    ['How was the 5th of last month?', '2026-07-05'],
  ])('one day: %s', (q, day) => expect(on(q)).toBe(day));

  it('"the 31st" skips months without one, and "the 20th" can be last year', () => {
    expect(on('How was the 31st?', '2026-07-10')).toBe('2026-05-31');
    expect(on('How was the 20th?', '2026-01-10')).toBe('2025-12-20');
  });

  it.each([
    ['How did I sleep since August 5?', { from: '2026-08-01', to: FRI }],
    ['How did I sleep from August 5 to August 9?', { from: '2026-08-01', to: FRI }],
    ['Compare August 5 with August 9', { from: '2026-08-01', to: FRI }],
    ['My top 5 August expenses', { from: '2026-08-01', to: FRI }],
    ['How was August 2025?', { from: '2025-08-01', to: '2025-08-31' }],
    ['How was February 30?', { from: '2026-02-01', to: '2026-02-28' }],
    ['In June, how was the 5th?', { from: '2026-06-01', to: '2026-06-30' }],
    ['How did I sleep Aug 5–9?', null],
    ['Was that the 5th time I ran?', null],
    ['How was the 2nd week?', null],
    ['How was the weekend before last?', null],
    ['How do I sleep on weekends?', null],
  ])('not one day: %s', (q, range) => expect(on(q)).toEqual(range));

  it('follows the week start, and this weekend once it has begun', () => {
    expect(periodFromText('this week', FRI, 'sun')).toEqual({ from: '2026-08-09', to: FRI });
    expect(periodFromText('this weekend', '2026-08-16', 'mon')).toEqual({
      from: '2026-08-15',
      to: '2026-08-16',
    });
    expect(periodFromText('last weekend', '2026-08-16', 'mon')).toEqual({
      from: '2026-08-15',
      to: '2026-08-16',
    });
    expect(periodFromText('this winter', '2026-01-20', 'mon')).toEqual({
      from: '2025-12-01',
      to: '2026-01-20',
    });
  });

  it('lists the phrases with their dates for the route prompt', () => {
    expect(periodHints(FRI, 'mon')).toContain('"last month" = 2026-07-01 to 2026-07-31');
    expect(periodHints(FRI, 'mon')).toContain('"last weekend" = 2026-08-08 to 2026-08-09');
  });
});

describe('periods left to the model (AI-28)', () => {
  it.each([
    'What did I do since August 5?',
    'How did I sleep between March 3 and March 10?',
    'How was the first week of June?',
    'How much did I spend in October and November?',
    'What did I do Aug 5–9?',
    'What did I do 5-9 August?',
    'How was I from June 3 to 10?',
    'How was I from Monday to Friday?',
    'What changed between March and May?',
    'What did I spend since yesterday?',
    'How have I slept since the 5th?',
    'How was I after last week?',
    'What did I spend until May?',
    'What did I do before 2026?',
    'How was late June?',
    'How was mid-August?',
    'How was the end of last month?',
    'How was the second half of the year?',
    'Was August 5 better than July 2?',
    'Was my mood better in May or in June?',
    'How was my mood in April and May?',
  ])('left: %s', (q) => expect(leavesPeriodToModel(q)).toBe(true));

  it.each([
    'Did I wake up early last week?',
    'Did I wake up early last month?',
    'Was I late to work last month?',
    'Did I stay up till late yesterday?',
    'What did I move from savings to checking last month?',
    'What’s the difference between my mood and my energy this month?',
    'How was my mood since I moved in August?',
    'What did I do last weekend?',
    'What did I do on August 5?',
    'On August 5, was August going well?',
    'How was June?',
    'How was my weekend?',
    'What may I have missed in June?',
    'Did I march in June?',
    'Did I swim and march in June?',
    'What did I do at the start of my run in June?',
    'How’s my sleep been?',
  ])('read here: %s', (q) => expect(leavesPeriodToModel(q)).toBe(false));
});
