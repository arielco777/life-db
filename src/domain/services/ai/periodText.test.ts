import { periodFromText, periodHints } from './periodText';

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

  it.each([
    'How’s my sleep been?',
    'I may go running',
    'Am I on track with my goals?',
    'Plans for this weekend?',
  ])('names no period: %s', (q) => expect(periodFromText(q, FRI, 'mon')).toBeNull());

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
