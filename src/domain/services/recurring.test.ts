import {
  after,
  dueList,
  dueOccurrences,
  isOccurrence,
  MAX_MORE_DUE,
  monthlyEquivalent,
  nextOnOrAfter,
  occurrence,
  ordinal,
  scheduleText,
} from './recurring';
import type { Frequency } from '../types';

const item = (frequency: Frequency, firstDate: string) => ({ frequency, firstDate });

describe('occurrences come from the anchor (design §3.1)', () => {
  it('monthly on the 31st: the last day of shorter months, back to the 31st after', () => {
    const rent = item('monthly', '2026-01-31');
    expect([0, 1, 2, 3, 13].map((n) => occurrence(rent, n))).toEqual([
      '2026-01-31',
      '2026-02-28',
      '2026-03-31',
      '2026-04-30',
      '2027-02-28',
    ]);
    expect(occurrence(rent, 25)).toBe('2028-02-29');
  });

  it('yearly on Feb 29: Feb 28 in other years', () => {
    const leap = item('yearly', '2024-02-29');
    expect([0, 1, 4].map((n) => occurrence(leap, n))).toEqual(['2024-02-29', '2025-02-28', '2028-02-29']);
  });

  it('weekly: every 7 days', () => {
    expect(occurrence(item('weekly', '2026-12-25'), 2)).toBe('2027-01-08');
  });

  it('nextOnOrAfter: on an occurrence, between, before the first', () => {
    const rent = item('monthly', '2026-01-31');
    expect(nextOnOrAfter(rent, '2026-02-28')).toBe('2026-02-28');
    expect(nextOnOrAfter(rent, '2026-03-01')).toBe('2026-03-31');
    expect(nextOnOrAfter(rent, '2025-06-01')).toBe('2026-01-31');
    expect(nextOnOrAfter(item('weekly', '2026-12-04'), '2026-12-26')).toBe('2027-01-01');
    expect(nextOnOrAfter(item('yearly', '2020-03-14'), '2026-03-15')).toBe('2027-03-14');
    expect(nextOnOrAfter(item('yearly', '2020-03-14'), '2026-01-01')).toBe('2026-03-14');
  });

  it('after and isOccurrence', () => {
    const rent = item('monthly', '2026-01-31');
    expect(after(rent, '2026-02-28')).toBe('2026-03-31');
    expect(isOccurrence(rent, '2026-04-30')).toBe(true);
    expect(isOccurrence(rent, '2026-04-29')).toBe(false);
  });
});

describe('due items (MNY-17)', () => {
  const TODAY = '2026-12-26';
  const base = { stoppedAt: undefined, sortOrder: 0 };

  it('dueOccurrences: from next due to today, capped', () => {
    const rent = { ...item('monthly', '2026-01-01'), nextDue: '2026-10-01' };
    expect(dueOccurrences(rent, TODAY)).toEqual(['2026-10-01', '2026-11-01', '2026-12-01']);
    expect(dueOccurrences({ ...rent, nextDue: '2027-01-01' }, TODAY)).toEqual([]);
    const ancient = { ...item('weekly', '2000-01-03'), nextDue: '2000-01-03' };
    expect(dueOccurrences(ancient, TODAY)).toHaveLength(MAX_MORE_DUE + 1);
  });

  it('overdue with "+N more", coming up within 7 days, oldest first, ties by order', () => {
    const items = [
      { ...base, id: 'phone', ...item('monthly', '2026-01-20'), nextDue: '2026-12-20', sortOrder: 2 },
      { ...base, id: 'rent', ...item('monthly', '2026-01-01'), nextDue: '2026-11-01', sortOrder: 1 },
      { ...base, id: 'gym', ...item('monthly', '2026-01-20'), nextDue: '2026-12-20', sortOrder: 1 },
      { ...base, id: 'netflix', ...item('monthly', '2026-01-29'), nextDue: '2026-12-29' },
      { ...base, id: 'edge', ...item('weekly', '2027-01-02'), nextDue: '2027-01-02' },
      { ...base, id: 'later', ...item('weekly', '2027-01-03'), nextDue: '2027-01-03' },
      { ...base, id: 'today', ...item('weekly', '2026-12-26'), nextDue: '2026-12-26' },
      { ...base, id: 'stopped', ...item('monthly', '2026-01-01'), nextDue: '2026-12-01', stoppedAt: 'x' },
      { ...base, id: 'deleted', ...item('monthly', '2026-01-01'), nextDue: '2026-12-01', deletedAt: 'x' },
    ];
    const { overdue, comingUp } = dueList(items, TODAY);
    expect(overdue.map((e) => [e.item.id, e.due, e.moreDue])).toEqual([
      ['rent', '2026-11-01', 1],
      ['gym', '2026-12-20', 0],
      ['phone', '2026-12-20', 0],
      ['today', '2026-12-26', 0],
    ]);
    expect(comingUp.map((e) => e.item.id)).toEqual(['netflix', 'edge']);
  });
});

describe('words and monthly amounts (MNY-16)', () => {
  it('monthly equivalents stay whole cents', () => {
    expect(monthlyEquivalent({ frequency: 'monthly', amountCents: 165000 })).toBe(165000);
    expect(monthlyEquivalent({ frequency: 'weekly', amountCents: 10000 })).toBe(43333);
    expect(monthlyEquivalent({ frequency: 'yearly', amountCents: 72000 })).toBe(6000);
    expect(monthlyEquivalent({ frequency: 'yearly', amountCents: 1000 })).toBe(83);
  });

  it('schedules in words', () => {
    expect(scheduleText(item('monthly', '2026-01-01'))).toBe('Monthly on the 1st');
    expect(scheduleText(item('monthly', '2026-01-22'))).toBe('Monthly on the 22nd');
    expect(scheduleText(item('monthly', '2026-01-13'))).toBe('Monthly on the 13th');
    expect(scheduleText(item('weekly', '2026-12-28'))).toBe('Weekly on Mondays');
    expect(scheduleText(item('yearly', '2026-03-14'))).toBe('Yearly on Mar 14');
    expect([1, 2, 3, 4, 11, 12, 13, 21, 23, 31].map(ordinal)).toEqual([
      '1st',
      '2nd',
      '3rd',
      '4th',
      '11th',
      '12th',
      '13th',
      '21st',
      '23rd',
      '31st',
    ]);
  });
});
