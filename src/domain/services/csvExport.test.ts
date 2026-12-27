import { habitCsv, textCell, transactionsCsv, uniqueHeaders } from './csvExport';
import type { Account, Habit, HabitEntry, MoneyCategory, RecurringItem, Transaction } from '../types';

const habit = (id: string, name: string, type: Habit['type'], unit?: string): Habit => ({
  id,
  name,
  type,
  unit,
  frequency: { type: 'daily' },
  priority: 'medium',
  startDate: '2026-01-01',
  sortOrder: 0,
  tagIds: [],
  createdAt: '2026-01-01T00:00:00.000Z',
  updatedAt: '2026-01-01T00:00:00.000Z',
});
const entry = (habitId: string, date: string, value: number, note?: string): HabitEntry => ({
  id: `${habitId}-${date}`,
  habitId,
  date,
  value,
  note,
  createdAt: '2026-01-01T00:00:00.000Z',
  updatedAt: '2026-01-01T00:00:00.000Z',
});

const habits = [
  habit('g', 'Gym', 'boolean'),
  habit('r', 'Run', 'duration'),
  habit('w', 'Water', 'number', 'glasses'),
];
const entries = [
  entry('w', '2026-08-02', 8),
  entry('g', '2026-08-01', 1, 'legs, "heavy"'),
  entry('r', '2026-08-01', 35),
  entry('x', '2026-08-01', 3), // a habit not being exported
];

describe('CSV habit export (EXP-2)', () => {
  it('long layout: one row per entry, sorted by date then habit order, with a BOM and CRLF', () => {
    const csv = habitCsv(habits, entries, 'long');
    expect(csv.startsWith('﻿')).toBe(true);
    expect(csv.slice(1).split('\r\n')).toEqual([
      'date,habit,type,value,unit,note',
      '2026-08-01,Gym,boolean,1,,"legs, ""heavy"""',
      '2026-08-01,Run,duration,35,minutes,',
      '2026-08-02,Water,number,8,glasses,',
      '',
    ]);
  });

  it('wide layout: one row per date, one column per habit, blanks where nothing was logged', () => {
    expect(habitCsv(habits, entries, 'wide').slice(1).split('\r\n')).toEqual([
      'date,Gym,Run,Water',
      '2026-08-01,1,35,',
      '2026-08-02,,,8',
      '',
    ]);
  });

  it('keeps spreadsheets from running text as formulas, but leaves numbers alone', () => {
    expect(textCell('=HYPERLINK("x")')).toBe(`"'=HYPERLINK(""x"")"`);
    expect(textCell('+1 push-up')).toBe("'+1 push-up");
    expect(textCell('@home')).toBe("'@home");
    expect(textCell('-tired')).toBe("'-tired");
    expect(textCell('Café, crème')).toBe('"Café, crème"');
    const csv = habitCsv([habit('n', '=1+1', 'number')], [entry('n', '2026-08-01', -0.5)], 'long');
    expect(csv).toContain("'=1+1,number,-0.5,");
  });

  it('gives repeated habit names distinct headers', () => {
    expect(uniqueHeaders(['Read', 'read', 'Run', 'Read'])).toEqual(['Read', 'read (2)', 'Run', 'Read (3)']);
  });
});

describe('CSV transactions export (MNY-14)', () => {
  const meta = { createdAt: '2026-08-01T10:00:00.000Z', updatedAt: '2026-08-01T10:00:00.000Z' };
  const accounts = [
    { id: 'a1', name: 'Checking', ...meta },
    { id: 'a2', name: 'Visa, gold', ...meta },
  ] as Account[];
  const categories = [{ id: 'c1', name: 'Groceries', kind: 'expense', ...meta }] as MoneyCategory[];
  const items = [
    { id: 'r1', name: 'Rent', deletedAt: '2026-08-02T00:00:00.000Z', ...meta },
  ] as RecurringItem[];
  const tx = (t: Partial<Transaction>): Transaction => ({
    id: Math.random().toString(),
    type: 'expense',
    amountCents: 100,
    date: '2026-08-01',
    accountId: 'a1',
    ...meta,
    ...t,
  });

  it('writes one row per transaction, oldest first, with signed plain amounts and names', () => {
    const csv = transactionsCsv(
      [
        tx({ type: 'transfer', amountCents: 30000, date: '2026-08-12', toAccountId: 'a2' }),
        tx({ amountCents: 8000, categoryId: 'c1', description: 'Market', note: 'line 1\nline 2' }),
        tx({ amountCents: 165000, date: '2026-07-01', recurringId: 'r1', description: 'Rent' }),
        tx({ type: 'income', amountCents: 240005, date: '2026-08-05', accountId: 'a2' }),
      ],
      accounts,
      categories,
      items,
    );
    expect(csv.startsWith('\uFEFF')).toBe(true);
    expect(csv.slice(1).split('\r\n')).toEqual([
      'date,type,amount,account,to_account,category,recurring,description,note',
      '2026-07-01,expense,-1650.00,Checking,,,Rent,Rent,',
      '2026-08-01,expense,-80.00,Checking,,Groceries,,Market,"line 1\nline 2"',
      '2026-08-05,income,2400.05,"Visa, gold",,,,,',
      '2026-08-12,transfer,300.00,Checking,"Visa, gold",,,,',
      '',
    ]);
  });

  it('guards text that a spreadsheet would run as a formula', () => {
    const csv = transactionsCsv(
      [tx({ description: '=HYPERLINK("x")', note: '+1 more' })],
      accounts,
      categories,
      items,
    );
    expect(csv.split('\r\n')[1]).toBe('2026-08-01,expense,-1.00,Checking,,,,"\'=HYPERLINK(""x"")",\'+1 more');
  });
});
