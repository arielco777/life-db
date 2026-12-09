import { amountText, finishText, overdueText, paceParts, rateText, versusTarget } from './paceText';
import type { GoalPace } from '@/domain/services/pace';

const books = { progressMode: 'numeric', progressUnit: 'books' } as const;
const manual = { progressMode: 'manual' } as const;
const milestones = { progressMode: 'milestones' } as const;
const fmt = (d: string) => `<${d}>`;

describe('rateText (design §3.4)', () => {
  it('picks the most natural unit', () => {
    expect(rateText(books, 2.3)).toBe('2.3 books a day');
    expect(rateText(books, 1)).toBe('1 book a day');
    expect(rateText(books, 1.5 / 7)).toBe('1.5 books a week');
    expect(rateText(books, 4 / 30)).toBe('4 books a month');
    expect(rateText(books, 1 / 21)).toBe('1.4 books a month'); // at least 1 a month
    expect(rateText(books, 1 / 35)).toBe('1 book every 5 weeks');
    expect(rateText(books, 1 / 56)).toBe('1 book every 8 weeks');
    expect(rateText(books, 1 / 90)).toBe('1 book every 3 months');
  });

  it('manual goals use %, milestone goals say milestone, numeric goals without a unit say nothing', () => {
    expect(rateText(manual, 2 / 30)).toBe('2% a month');
    expect(rateText(manual, 8 / 30)).toBe('1.9% a week');
    expect(rateText(manual, 1 / 35)).toBe('1% every 5 weeks');
    expect(rateText(milestones, 1 / 35)).toBe('1 milestone every 5 weeks');
    expect(rateText(milestones, 2 / 7)).toBe('2 milestones a week');
    expect(rateText({ progressMode: 'numeric' }, 3)).toBe('3 a day');
    // Units that don't end in a plain plural "s" stay as they are.
    expect(rateText({ progressMode: 'numeric', progressUnit: 'km' }, 1)).toBe('1 km a day');
  });
});

describe('amounts, finishes and overdue', () => {
  it('amountText per mode', () => {
    expect(amountText(books, 7, 20)).toBe('7 of 20 books');
    expect(amountText(manual, 60, 100)).toBe('60%');
    expect(amountText(milestones, 3, 8)).toBe('3 of 8 milestones');
    expect(amountText(milestones, 0, 1)).toBe('0 of 1 milestone');
  });

  it('finishText: a month after 60 days, the date before', () => {
    expect(finishText('2026-11-30', '2026-10-01', fmt)).toBe('<2026-11-30>'); // 60 days
    expect(finishText('2026-12-01', '2026-10-01', fmt)).toMatch(/^around Dec 2026$/); // 61 days
    expect(finishText('2027-02-14', '2026-10-01', fmt)).toBe('around Feb 2027');
  });

  it('versusTarget', () => {
    expect(versusTarget('2027-02-01', '2026-12-31', fmt)).toBe('after your target date (<2026-12-31>)');
    expect(versusTarget('2026-09-01', '2026-12-31', fmt)).toBe('before your target date (<2026-12-31>)');
    expect(versusTarget('2026-12-31', '2026-12-31', fmt)).toBe('on your target date (<2026-12-31>)');
  });

  it('overdueText', () => {
    expect(overdueText(1)).toBe('1 overdue milestone');
    expect(overdueText(2)).toBe('2 overdue milestones');
  });
});

describe('paceParts (PACE-6)', () => {
  const base: GoalPace = {
    goalId: 'g',
    amount: 7,
    target: 20,
    start: '2026-01-01',
    targetDate: '2026-12-31',
    window: { from: '2026-07-04', to: '2026-10-01', days: 90 },
    perDay: 1 / 35,
    estimatedFinish: '2027-02-10',
    verdict: 'behind',
    reason: 'finish-after-target',
  };

  it('the full sentence, verdict last', () => {
    expect(paceParts(books, base, '2026-10-01', fmt)).toEqual({
      parts: [
        '7 of 20 books',
        'about 1 book every 5 weeks over the last 90 days',
        'at this pace, done around Feb 2027, after your target date (<2026-12-31>)',
      ],
      verdict: 'Behind',
    });
  });

  it('behind reasons replace the finish', () => {
    expect(
      paceParts(books, { ...base, reason: 'past-target-date', targetDate: '2026-09-01' }, '2026-10-01', fmt)
        .parts,
    ).toEqual([
      '7 of 20 books',
      'about 1 book every 5 weeks over the last 90 days',
      'past its target date (<2026-09-01>)',
    ]);
    expect(
      paceParts(
        books,
        { ...base, perDay: 0, estimatedFinish: null, reason: 'no-progress' },
        '2026-10-01',
        fmt,
      ).parts,
    ).toEqual(['7 of 20 books', 'no progress in the last 90 days']);
  });

  it('reached and not enough data are short', () => {
    expect(
      paceParts(books, { ...base, amount: 20, verdict: 'reached', reason: undefined }, '2026-10-01', fmt),
    ).toEqual({
      parts: ['20 of 20 books'],
      verdict: 'Reached',
    });
    expect(
      paceParts(
        books,
        { ...base, perDay: null, estimatedFinish: null, verdict: 'not-enough-data', reason: undefined },
        '2026-10-01',
        fmt,
      ),
    ).toEqual({
      parts: ['7 of 20 books', 'pace shows once the goal is 14 days old'],
      verdict: 'Not enough data',
    });
  });

  it('ahead with a manual goal', () => {
    const p = {
      ...base,
      amount: 60,
      target: 100,
      perDay: 2 / 30,
      estimatedFinish: '2026-11-30',
      verdict: 'ahead' as const,
      reason: undefined,
    };
    expect(paceParts(manual, p, '2026-10-01', fmt)).toEqual({
      parts: [
        '60%',
        'about 2% a month over the last 90 days',
        'at this pace, done <2026-11-30>, before your target date (<2026-12-31>)',
      ],
      verdict: 'Ahead',
    });
  });
});
