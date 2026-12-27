import {
  balanceOf,
  formatAmount,
  formatPlainAmount,
  MAX_CENTS,
  monthExpenses,
  monthNet,
  parseAmount,
  signedCents,
  withShares,
} from './money';

describe('parseAmount (MNY-6, NFR-39)', () => {
  it.each([
    ['12', 1200],
    ['12.5', 1250],
    ['12.05', 1205],
    ['0.01', 1],
    ['.5', 50],
    ['$1,200.00', 120000],
    ['1,234,567.89', 123456789],
    ['  $54.20 ', 5420],
    ['999,999,999.99', MAX_CENTS],
    ['999999999.99', MAX_CENTS],
  ])('%s → %i cents', (text, cents) => expect(parseAmount(text)).toBe(cents));

  it.each([
    '',
    '$',
    '.',
    '0',
    '0.00',
    '-5',
    '12.345',
    '1,20',
    '12,00.00',
    '1,2345',
    'abc',
    '1e3',
    '1 000',
    '$$5',
    '1000000000',
    '1,000,000,000.00',
  ])('rejects "%s"', (text) => expect(parseAmount(text)).toBeNull());

  it('never goes through floating point: 0.29 is 29 cents, 4.35 is 435', () => {
    // 0.29 * 100 is 28.999999999999996 in floating point.
    expect(parseAmount('0.29')).toBe(29);
    expect(parseAmount('4.35')).toBe(435);
  });
});

describe('formatting (NFR-39, NFR-40)', () => {
  it('formats dollars with the minus sign U+2212', () => {
    expect(formatAmount(120050)).toBe('$1,200.50');
    expect(formatAmount(5)).toBe('$0.05');
    expect(formatAmount(0)).toBe('$0.00');
    expect(formatAmount(-8000)).toBe('−$80.00');
    expect(formatAmount(MAX_CENTS)).toBe('$999,999,999.99');
    expect(formatAmount(-MAX_CENTS)).toBe('−$999,999,999.99');
  });

  it('plain amounts for CSV, with an ASCII minus and no separators', () => {
    expect(formatPlainAmount(-8000)).toBe('-80.00');
    expect(formatPlainAmount(120050)).toBe('1200.50');
    expect(formatPlainAmount(7)).toBe('0.07');
    expect(formatPlainAmount(MAX_CENTS)).toBe('999999999.99');
  });

  it('sums of many cents stay exact', () => {
    // 0.1 + 0.2 !== 0.3 in dollars; in cents it is.
    expect(parseAmount('0.1')! + parseAmount('0.2')!).toBe(parseAmount('0.3'));
    const tenCents = Array.from({ length: 1000 }, () => parseAmount('0.10')!);
    expect(formatAmount(tenCents.reduce((a, b) => a + b, 0))).toBe('$100.00');
  });
});

const tx = (
  type: 'expense' | 'income' | 'transfer',
  amountCents: number,
  date: string,
  accountId = 'a',
  toAccountId?: string,
) => ({
  type,
  amountCents,
  date,
  accountId,
  ...(toAccountId ? { toAccountId } : {}),
});

describe('signedCents and balanceOf (MNY-4)', () => {
  it('signs by type, per account or for income and expenses', () => {
    expect(signedCents(tx('expense', 500, '2026-01-01'), 'a')).toBe(-500);
    expect(signedCents(tx('income', 500, '2026-01-01'), 'a')).toBe(500);
    expect(signedCents(tx('income', 500, '2026-01-01'), 'b')).toBe(0);
    const move = tx('transfer', 300, '2026-01-01', 'a', 'b');
    expect([signedCents(move, 'a'), signedCents(move, 'b'), signedCents(move, 'c')]).toEqual([-300, 300, 0]);
    expect([
      signedCents(tx('expense', 5, 'd')),
      signedCents(tx('income', 5, 'd')),
      signedCents(move),
    ]).toEqual([-5, 5, 0]);
  });

  it('adds everything on or after the starting date, transfers both ways', () => {
    const checking = { id: 'a', openingBalanceCents: 100000, openingDate: '2026-03-01' };
    const txs = [
      tx('income', 50000, '2026-02-28'), // before the starting date: already in the balance
      tx('income', 240000, '2026-03-01'),
      tx('expense', 5420, '2026-03-02'),
      tx('transfer', 30000, '2026-03-03', 'a', 'visa'),
      tx('transfer', 1000, '2026-03-04', 'savings', 'a'),
      tx('expense', 999, '2026-03-05', 'other'),
    ];
    expect(balanceOf(checking, txs)).toBe(100000 + 240000 - 5420 - 30000 + 1000);
  });

  it('a credit card owes: its debt is negative, payments bring it up', () => {
    const visa = { id: 'visa', openingBalanceCents: -124050, openingDate: '2026-03-01' };
    const txs = [tx('expense', 2000, '2026-03-02', 'visa'), tx('transfer', 30000, '2026-03-03', 'a', 'visa')];
    expect(balanceOf(visa, txs)).toBe(-124050 - 2000 + 30000);
  });
});

describe('month totals (MNY-11, MNY-12, MNY-18)', () => {
  it('net is income minus recurring and other expenses', () => {
    const t = {
      month: '2026-12',
      incomeCents: 480000,
      recurringExpenseCents: 218000,
      otherExpenseCents: 93542,
    };
    expect(monthExpenses(t)).toBe(311542);
    expect(monthNet(t)).toBe(168458);
  });

  it('shares, largest first', () => {
    const rows = withShares([
      { categoryId: 'a', cents: 100 },
      { categoryId: 'b', cents: 300 },
      { categoryId: null, cents: 0 },
    ]);
    expect(rows.map((r) => [r.categoryId, r.share])).toEqual([
      ['b', 0.75],
      ['a', 0.25],
      [null, 0],
    ]);
    expect(withShares([{ cents: 0 }])[0]!.share).toBe(0);
  });
});
