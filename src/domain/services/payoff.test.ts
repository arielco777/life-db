import { monthlyInterest, payoff, paymentSource, withExtra } from './payoff';

describe('payoff (DEBT-3)', () => {
  it('matches the amortization formula: $10,000 at 6% paying $200 a month', () => {
    // Closed form: n = −ln(1 − rP/A) / ln(1 + r) = 57.68 months, about $1,536.03 in interest.
    expect(payoff(1000000, 600, 20000, '2026-12')).toEqual({
      kind: 'paid',
      month: '2031-10',
      months: 58,
      interestCents: 153616,
    });
  });

  it('with no interest, divides what’s owed by the payment, the last payment partial', () => {
    expect(payoff(120000, 0, 10000, '2026-12')).toEqual({
      kind: 'paid',
      month: '2027-12',
      months: 12,
      interestCents: 0,
    });
    expect(payoff(125000, 0, 10000, '2026-12')).toMatchObject({ months: 13 });
  });

  it('rounds each month’s interest to the cent', () => {
    expect(monthlyInterest(1240000, 650)).toBe(6717); // 12,400 × 6.5% ÷ 12 = 67.1667
    expect(monthlyInterest(124050, 2399)).toBe(2480); // 1,240.50 × 23.99% ÷ 12 = 24.7996
  });

  it('never pays off when the payment doesn’t cover the first month’s interest', () => {
    // $24,000 at 6%: $120.00 of interest a month.
    expect(payoff(2400000, 600, 12000, '2026-12')).toEqual({ kind: 'never', minimumCents: 12000 });
    expect(payoff(2400000, 600, 11999, '2026-12')).toEqual({ kind: 'never', minimumCents: 12000 });
    expect(payoff(2400000, 600, 12001, '2026-12').kind).toBe('too_long');
  });

  it('says more than 50 years past 600 months', () => {
    expect(payoff(2400000, 600, 12500, '2026-12')).toEqual({ kind: 'too_long' });
    expect(payoff(60000000, 0, 100000, '2026-12')).toMatchObject({ kind: 'paid', months: 600 });
    expect(payoff(60000100, 0, 100000, '2026-12')).toEqual({ kind: 'too_long' });
  });

  it('nothing owed is paid now', () => {
    expect(payoff(0, 2399, 5000, '2026-12')).toEqual({
      kind: 'paid',
      month: '2026-12',
      months: 0,
      interestCents: 0,
    });
  });
});

describe('withExtra (DEBT-4)', () => {
  it('gives the faster payoff, months sooner and interest saved', () => {
    expect(withExtra(1240000, 650, 45000, 10000, '2026-12')).toEqual({
      base: { kind: 'paid', month: '2029-06', months: 30, interestCents: 106563 },
      faster: { kind: 'paid', month: '2029-01', months: 25, interestCents: 86100 },
      monthsSooner: 5,
      interestSavedCents: 20463,
    });
  });

  it('has no comparison when the base payment never pays it off', () => {
    const r = withExtra(2400000, 600, 10000, 5000, '2026-12');
    expect(r.base.kind).toBe('never');
    expect(r.faster.kind).toBe('paid');
    expect(r.monthsSooner).toBeNull();
    expect(r.interestSavedCents).toBeNull();
  });
});

describe('paymentSource (DEBT-2)', () => {
  const transfer = (over: object) => ({
    type: 'transfer' as const,
    toAccountId: 'loan',
    frequency: 'monthly' as const,
    amountCents: 45000,
    ...over,
  });

  it('uses the account’s payment first', () => {
    expect(paymentSource({ id: 'loan', monthlyPaymentCents: 50000 }, [transfer({})])).toEqual({
      kind: 'account',
      cents: 50000,
    });
  });

  it('else the monthly equivalent of live transfers into it', () => {
    const items = [
      transfer({}),
      transfer({ frequency: 'weekly', amountCents: 1000 }), // 43.33 a month
      transfer({ toAccountId: 'other' }),
      transfer({ stoppedAt: 'x' }),
      transfer({ deletedAt: 'x' }),
      { ...transfer({}), type: 'expense' as const },
    ];
    expect(paymentSource({ id: 'loan' }, items)).toEqual({ kind: 'transfers', cents: 45000 + 4333 });
    expect(paymentSource({ id: 'loan' }, [])).toEqual({ kind: 'none' });
  });
});
