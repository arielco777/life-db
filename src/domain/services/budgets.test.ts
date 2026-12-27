import {
  amountFor,
  budgetMonths,
  budgetsIn,
  committed,
  overBudgets,
  spentFor,
  status,
  type SpentByCategory,
} from './budgets';
import type { Budget, BudgetMonth, RecurringItem } from '../types';

const row = (fromMonth: string, amountCents: number | null, carryOver = false) => ({
  fromMonth,
  amountCents,
  carryOver,
});
const spentMap = (entries: Record<string, number>) => new Map(Object.entries(entries));

describe('amountFor (BUD-3)', () => {
  const rows = [
    row('2026-03', 10000),
    row('2026-06', 15000, true),
    row('2026-09', null),
    row('2026-11', 5000),
  ];

  it('is null before the first row', () => {
    expect(amountFor(rows, '2026-02')).toBeNull();
    expect(amountFor([], '2026-02')).toBeNull();
  });

  it('takes the latest row on or before the month', () => {
    expect(amountFor(rows, '2026-03')).toEqual({ amountCents: 10000, carryOver: false });
    expect(amountFor(rows, '2026-05')).toEqual({ amountCents: 10000, carryOver: false });
    expect(amountFor(rows, '2026-06')).toEqual({ amountCents: 15000, carryOver: true });
    expect(amountFor(rows, '2026-08')).toEqual({ amountCents: 15000, carryOver: true });
  });

  it('is null from a removal on, until set again', () => {
    expect(amountFor(rows, '2026-09')).toBeNull();
    expect(amountFor(rows, '2026-10')).toBeNull();
    expect(amountFor(rows, '2026-11')).toEqual({ amountCents: 5000, carryOver: false });
    expect(amountFor(rows, '2030-01')).toEqual({ amountCents: 5000, carryOver: false });
  });

  it('does not depend on the rows’ order', () => {
    expect(amountFor([...rows].reverse(), '2026-07')).toEqual({ amountCents: 15000, carryOver: true });
  });
});

describe('budgetMonths: the carry-over chain (BUD-4, BUD-6)', () => {
  it('without carry over, available is the amount', () => {
    const m = budgetMonths(
      [row('2026-01', 10000)],
      spentMap({ '2026-01': 4000, '2026-02': 12000 }),
      '2026-03',
    );
    expect(m.get('2026-01')).toEqual({
      amountCents: 10000,
      carryOver: 0,
      available: 10000,
      spent: 4000,
      left: 6000,
    });
    expect(m.get('2026-02')).toEqual({
      amountCents: 10000,
      carryOver: 0,
      available: 10000,
      spent: 12000,
      left: -2000,
    });
    expect(m.get('2026-03')).toEqual({
      amountCents: 10000,
      carryOver: 0,
      available: 10000,
      spent: 0,
      left: 10000,
    });
    expect([...m.keys()]).toEqual(['2026-01', '2026-02', '2026-03']);
  });

  it('carries underspending forward and grows over months', () => {
    const m = budgetMonths(
      [row('2026-01', 10000, true)],
      spentMap({ '2026-01': 7000, '2026-02': 9000 }),
      '2026-03',
    );
    expect(m.get('2026-01')!.carryOver).toBe(0); // a chain starts with nothing carried
    expect(m.get('2026-02')).toMatchObject({ carryOver: 3000, available: 13000, left: 4000 });
    expect(m.get('2026-03')).toMatchObject({ carryOver: 4000, available: 14000, left: 14000 });
  });

  it('takes overspending from the next month, even below zero', () => {
    const m = budgetMonths([row('2026-01', 10000, true)], spentMap({ '2026-01': 25000 }), '2026-02');
    expect(m.get('2026-02')).toMatchObject({ carryOver: -15000, available: -5000, spent: 0, left: -5000 });
  });

  it('a gap (removed) breaks the chain, and setting it again starts fresh', () => {
    const rows = [row('2026-01', 10000, true), row('2026-02', null), row('2026-03', 10000, true)];
    const m = budgetMonths(rows, spentMap({ '2026-01': 1000 }), '2026-03');
    expect(m.has('2026-02')).toBe(false);
    expect(m.get('2026-03')).toMatchObject({ carryOver: 0, available: 10000 });
  });

  it('carry over turned off breaks the chain; turned on again starts a new one', () => {
    const rows = [row('2026-01', 10000, true), row('2026-02', 10000, false), row('2026-03', 10000, true)];
    const m = budgetMonths(rows, spentMap({ '2026-01': 1000, '2026-02': 2000 }), '2026-04');
    expect(m.get('2026-02')).toMatchObject({ carryOver: 0, available: 10000, left: 8000 });
    expect(m.get('2026-03')).toMatchObject({ carryOver: 0, available: 10000, left: 10000 });
    expect(m.get('2026-04')).toMatchObject({ carryOver: 10000, available: 20000 });
  });

  it('a new amount applies from its month, carrying the old month’s left', () => {
    const rows = [row('2026-01', 10000, true), row('2026-02', 20000, true)];
    const m = budgetMonths(rows, spentMap({ '2026-01': 4000 }), '2026-02');
    expect(m.get('2026-02')).toMatchObject({ amountCents: 20000, carryOver: 6000, available: 26000 });
  });

  it('is empty with no rows, and stops at upTo', () => {
    expect(budgetMonths([], new Map(), '2026-01').size).toBe(0);
    expect(budgetMonths([row('2026-05', 100)], new Map(), '2026-04').size).toBe(0);
  });
});

describe('status (BUD-7)', () => {
  it('is on track below 80%', () => {
    expect(status({ available: 10000, spent: 7999 })).toBe('on_track');
    expect(status({ available: 10000, spent: 0 })).toBe('on_track');
  });
  it('is near the limit from 80% up to 100%', () => {
    expect(status({ available: 10000, spent: 8000 })).toBe('near');
    expect(status({ available: 10000, spent: 10000 })).toBe('near');
  });
  it('is over above 100%', () => {
    expect(status({ available: 10000, spent: 10001 })).toBe('over');
  });
  it('with nothing available, is over once anything is spent', () => {
    expect(status({ available: 0, spent: 0 })).toBe('near');
    expect(status({ available: 0, spent: 1 })).toBe('over');
  });
  it('is over with available below zero, even with nothing spent', () => {
    expect(status({ available: -1, spent: 0 })).toBe('over');
  });
});

const budget = (id: string, categoryId: string | null): Budget => ({
  id,
  categoryId,
  createdAt: 'n',
  updatedAt: 'n',
});
const monthRow = (
  budgetId: string,
  fromMonth: string,
  amountCents: number | null,
  carryOver = false,
): BudgetMonth => ({
  id: `${budgetId}-${fromMonth}`,
  budgetId,
  fromMonth,
  amountCents,
  carryOver,
  createdAt: 'n',
  updatedAt: 'n',
});

describe('spent and budgets in a month (BUD-5)', () => {
  const spent: SpentByCategory[] = [
    { categoryId: 'food', month: '2026-12', cents: 30000 },
    { categoryId: 'fun', month: '2026-12', cents: 12000 },
    { categoryId: null, month: '2026-12', cents: 500 },
    { categoryId: 'food', month: '2026-11', cents: 1000 },
  ];

  it('a category budget counts its category; the total counts everything', () => {
    expect(spentFor('food', spent)).toEqual(
      new Map([
        ['2026-12', 30000],
        ['2026-11', 1000],
      ]),
    );
    expect(spentFor(null, spent)).toEqual(
      new Map([
        ['2026-12', 42500],
        ['2026-11', 1000],
      ]),
    );
  });

  it('lists the budgets that apply, with states, and finds the ones over', () => {
    const budgets = [budget('t', null), budget('f', 'food'), budget('g', 'fun'), budget('x', 'travel')];
    const rows = [
      monthRow('t', '2026-10', 60000),
      monthRow('f', '2026-11', 25000),
      monthRow('g', '2026-12', 15000),
      monthRow('x', '2026-10', 1000),
      monthRow('x', '2026-12', null),
    ];
    const list = budgetsIn(budgets, rows, spent, '2026-12');
    expect(list.map((b) => [b.budget.id, b.status])).toEqual([
      ['t', 'on_track'],
      ['f', 'over'],
      ['g', 'near'],
    ]);
    expect(overBudgets(budgets, rows, spent, '2026-12')).toEqual(['f']);
    expect(overBudgets(budgets, rows, spent, '2026-11')).toEqual([]);
  });
});

describe('committed (BUD-8)', () => {
  const item = (over: Partial<RecurringItem>): RecurringItem => ({
    id: 'r',
    name: 'Rent',
    type: 'expense',
    amountCents: 100000,
    accountId: 'a',
    frequency: 'monthly',
    firstDate: '2026-01-01',
    nextDue: '2026-12-01',
    sortOrder: 1,
    createdAt: 'n',
    updatedAt: 'n',
    ...over,
  });
  const total = { incomeCents: 480000, recurringExpenseCents: 218000 };

  it('adds the occurrences still due this month, in the current month only', () => {
    const items = [
      item({ id: 'rent', nextDue: '2026-12-28', firstDate: '2026-01-28', amountCents: 4500 }),
      item({
        id: 'gym',
        frequency: 'weekly',
        firstDate: '2026-12-02',
        nextDue: '2026-12-16',
        amountCents: 1000,
      }),
      item({ id: 'paid', nextDue: '2027-01-05', firstDate: '2026-01-05' }),
      item({ id: 'salary', type: 'income', nextDue: '2026-12-30', firstDate: '2026-01-30' }),
      item({ id: 'stopped', nextDue: '2026-12-29', firstDate: '2026-01-29', stoppedAt: 'n' }),
      item({ id: 'gone', nextDue: '2026-12-29', firstDate: '2026-01-29', deletedAt: 'n' }),
      // MNY-21: a recurring transfer moves money between accounts; it's never committed.
      item({
        id: 'loan',
        type: 'transfer',
        toAccountId: 'b',
        nextDue: '2026-12-20',
        firstDate: '2026-01-20',
      }),
    ];
    // Gym: Dec 16, 23 and 30.
    expect(committed('2026-12', '2026-12-14', total, items)).toEqual({
      income: 480000,
      recurring: 218000 + 7500,
      stillDue: 4500 + 3000,
      leftAfterRecurring: 480000 - 218000 - 7500,
    });
    expect(committed('2026-11', '2026-12-14', total, items).stillDue).toBe(0);
  });

  it('an item overdue from an earlier month counts only this month’s occurrences', () => {
    const items = [item({ nextDue: '2026-10-10', firstDate: '2026-01-10', amountCents: 2000 })];
    expect(committed('2026-12', '2026-12-01', undefined, items)).toEqual({
      income: 0,
      recurring: 2000,
      stillDue: 2000,
      leftAfterRecurring: -2000,
    });
  });
});
