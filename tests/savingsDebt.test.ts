import { setup } from './helpers';
import { AccountInUseError } from '@/domain/errors';
import { DEFAULT_MONEY_CATEGORY_IDS as CAT, naturalId } from '@/domain/ids';
import { parseExport } from '@/domain/importFile';
import type { ExportFile } from '@/domain/transfer';

// Savings, debt and net worth data (V1.3.2, tasks 63.3, 63.4, 64.4; MNY-5, MNY-20..22,
// DEBT-1, DEBT-2, NET-3, SAV-1, SAV-3).

// The fake clock starts on Friday, 2026-08-14 at noon: the logical today.
type Ctx = Awaited<ReturnType<typeof setup>>;

async function accounts({ repos }: Ctx) {
  const checking = await repos.accounts.create({
    name: 'Checking',
    kind: 'checking',
    openingBalanceCents: 100000,
    openingDate: '2026-06-01',
  });
  const savings = await repos.accounts.create({
    name: 'Savings',
    kind: 'savings',
    openingBalanceCents: 500000,
    openingDate: '2026-06-01',
  });
  const loan = await repos.accounts.create({
    name: 'Car loan',
    kind: 'loan',
    openingBalanceCents: -1240000,
    openingDate: '2026-07-01',
    aprBps: 650,
    monthlyPaymentCents: 45000,
  });
  return { checking, savings, loan };
}

const transfer = (from: string, to: string, amountCents: number, date: string) => ({
  type: 'transfer' as const,
  amountCents,
  date,
  accountId: from,
  toAccountId: to,
});

describe('debt accounts (DEBT-1, DEBT-2)', () => {
  it('stores an APR and payment on debts, and drops them when the kind changes to an asset', async () => {
    const ctx = await setup();
    const { loan } = await accounts(ctx);
    expect(loan).toMatchObject({ kind: 'loan', aprBps: 650, monthlyPaymentCents: 45000 });
    const mortgage = await ctx.repos.accounts.update(loan.id, {
      kind: 'mortgage',
      monthlyPaymentCents: null,
    });
    expect(mortgage).toMatchObject({ kind: 'mortgage', aprBps: 650 });
    expect(mortgage.monthlyPaymentCents).toBeUndefined();
    const cash = await ctx.repos.accounts.update(loan.id, { kind: 'cash' });
    expect(cash.aprBps).toBeUndefined();
  });

  it('refuses an APR on an asset, or one above 99.99%', async () => {
    const { repos } = await setup();
    await expect(
      repos.accounts.create({ name: 'Wallet', kind: 'cash', openingBalanceCents: 0, aprBps: 100 }),
    ).rejects.toThrow('Only debts');
    await expect(
      repos.accounts.create({ name: 'Card', kind: 'credit_card', openingBalanceCents: 0, aprBps: 10000 }),
    ).rejects.toThrow('APR');
  });
});

describe('monthEnds and dailyChanges (NET-3, SAV-3)', () => {
  it('gives each account’s balance at each month’s end, from its starting month', async () => {
    const ctx = await setup();
    const { checking, savings, loan } = await accounts(ctx);
    await ctx.repos.transactions.create({
      type: 'expense',
      amountCents: 2000,
      date: '2026-06-10',
      accountId: checking.id,
    });
    await ctx.repos.transactions.create(transfer(checking.id, loan.id, 45000, '2026-07-05'));
    await ctx.repos.transactions.create(transfer(checking.id, savings.id, 10000, '2026-08-01'));
    // Before the loan's starting date: doesn't count for it (MNY-4).
    await ctx.repos.transactions.create({
      type: 'expense',
      amountCents: 999,
      date: '2026-06-20',
      accountId: loan.id,
    });

    const ends = await ctx.repos.accounts.monthEnds('2026-06', '2026-08');
    const of = (id: string) => ends.filter((e) => e.accountId === id).map((e) => [e.month, e.balance]);
    expect(of(checking.id)).toEqual([
      ['2026-06', 98000],
      ['2026-07', 53000],
      ['2026-08', 43000],
    ]);
    expect(of(savings.id)).toEqual([
      ['2026-06', 500000],
      ['2026-07', 500000],
      ['2026-08', 510000],
    ]);
    expect(of(loan.id)).toEqual([
      ['2026-07', -1195000],
      ['2026-08', -1195000],
    ]);
    expect((await ctx.repos.accounts.monthEnds('2026-08', '2026-08')).length).toBe(3);

    expect(await ctx.repos.accounts.dailyChanges([checking.id, savings.id], '2026-07-01')).toEqual([
      { accountId: checking.id, date: '2026-07-05', cents: -45000 },
      { accountId: checking.id, date: '2026-08-01', cents: -10000 },
      { accountId: savings.id, date: '2026-08-01', cents: 10000 },
    ]);
    expect(await ctx.repos.accounts.dailyChanges([], '2026-07-01')).toEqual([]);
  });
});

describe('recurring transfers (MNY-20, MNY-21)', () => {
  it('records a transfer linked to its item, and never counts it as spending or income', async () => {
    const ctx = await setup();
    const { checking, loan } = await accounts(ctx);
    const item = await ctx.repos.recurringItems.create({
      name: 'Loan payment',
      type: 'transfer',
      amountCents: 45000,
      accountId: checking.id,
      toAccountId: loan.id,
      frequency: 'monthly',
      firstDate: '2026-08-01',
      nextDue: '2026-08-01',
    });
    expect(item).toMatchObject({ type: 'transfer', toAccountId: loan.id });
    const t = await ctx.repos.recurringItems.record(item.id, '2026-08-01', {
      ...transfer(checking.id, loan.id, 45000, '2026-08-01'),
      recurringId: item.id,
    });
    expect(t).toMatchObject({ type: 'transfer', toAccountId: loan.id, recurringId: item.id });
    expect((await ctx.repos.recurringItems.get(item.id))!.nextDue).toBe('2026-09-01');
    expect((await ctx.repos.accounts.balances()).get(loan.id)).toBe(-1240000 + 45000);

    // MNY-21: not spending, income or recurring expenses anywhere.
    expect(await ctx.repos.transactions.monthTotals('2026-08', '2026-08')).toEqual([]);
    expect(await ctx.repos.transactions.recurringTotals('2026-08')).toEqual([]);
    expect(await ctx.repos.budgets.spent('2026-08', '2026-08')).toEqual([]);
    expect(
      (await ctx.repos.transactions.list({ spending: 'recurring' }, { limit: 10, offset: 0 })).total,
    ).toBe(0);
    expect((await ctx.repos.transactions.list({ spending: 'other' }, { limit: 10, offset: 0 })).total).toBe(
      0,
    );
    expect(await ctx.repos.recurringItems.usage(item.id)).toBe(1);
  });

  it('needs a different to account and no category', async () => {
    const ctx = await setup();
    const { checking } = await accounts(ctx);
    const base = {
      name: 'Savings',
      type: 'transfer' as const,
      amountCents: 100,
      accountId: checking.id,
      frequency: 'monthly' as const,
      firstDate: '2026-08-01',
    };
    await expect(ctx.repos.recurringItems.create(base)).rejects.toThrow('to account');
    await expect(ctx.repos.recurringItems.create({ ...base, toAccountId: checking.id })).rejects.toThrow(
      'two different accounts',
    );
    await expect(ctx.repos.recurringItems.create({ ...base, toAccountId: 'missing' })).rejects.toThrow(
      'Account not found',
    );
    await expect(
      ctx.repos.recurringItems.create({ ...base, toAccountId: 'x', categoryId: CAT.housing }),
    ).rejects.toThrow('no category');
  });
});

describe('savings goals (SAV-1, SAV-3, MNY-5)', () => {
  it('stores an account goal as numeric in $, reads it back as account mode with its balance', async () => {
    const ctx = await setup();
    const { checking, savings } = await accounts(ctx);
    const goal = await ctx.repos.goals.create({
      title: 'Emergency fund',
      progressMode: 'account',
      progressTarget: 10000,
      accountIds: [savings.id, checking.id],
      startDate: '2026-07-01',
      targetDate: '2027-12-31',
    });
    expect(goal).toMatchObject({
      progressMode: 'account',
      progressTarget: 10000,
      progressUnit: '$',
      accountIds: [checking.id, savings.id],
      accountBalanceCents: 600000,
    });
    const [row] = await ctx.driver.query<{ progress_mode: string }>(
      'SELECT progress_mode FROM goals WHERE id = ?',
      [goal.id],
    );
    expect(row!.progress_mode).toBe('numeric');
    // No GOAL-8 points are stored for account goals.
    expect(await ctx.driver.query('SELECT * FROM goal_progress')).toEqual([]);

    await ctx.repos.transactions.create({
      type: 'income',
      amountCents: 5000,
      date: '2026-08-10',
      accountId: savings.id,
    });
    expect((await ctx.repos.goals.get(goal.id))!.accountBalanceCents).toBe(605000);
    expect(await ctx.repos.goals.progressHistory(goal.id, 'account')).toEqual([
      { goalId: goal.id, mode: 'account', date: '2026-07-01', value: 6000 },
      { goalId: goal.id, mode: 'account', date: '2026-08-09', value: 6000 },
      { goalId: goal.id, mode: 'account', date: '2026-08-10', value: 6050 },
    ]);
    expect(
      (await ctx.repos.goals.progressHistoryFor([goal.id])).filter((p) => p.mode === 'account'),
    ).toHaveLength(3);
  });

  it('switching to numeric unlinks the accounts and keeps the numeric value', async () => {
    const ctx = await setup();
    const { savings } = await accounts(ctx);
    const goal = await ctx.repos.goals.create({
      title: 'Books',
      progressMode: 'numeric',
      progressCurrent: 7,
      progressTarget: 20,
      progressUnit: 'books',
    });
    const saving = await ctx.repos.goals.update(goal.id, {
      progressMode: 'account',
      progressTarget: 5000,
      accountIds: [savings.id],
    });
    expect(saving).toMatchObject({ progressMode: 'account', progressCurrent: 7, accountIds: [savings.id] });
    const back = await ctx.repos.goals.update(goal.id, { progressMode: 'numeric', progressUnit: 'books' });
    expect(back).toMatchObject({ progressMode: 'numeric', progressCurrent: 7, accountIds: [] });
    expect(back.accountBalanceCents).toBeUndefined();
  });

  it('needs live asset accounts and a target', async () => {
    const ctx = await setup();
    const { savings, loan } = await accounts(ctx);
    const base = { title: 'Fund', progressMode: 'account' as const, progressTarget: 100 };
    await expect(ctx.repos.goals.create(base)).rejects.toThrow('at least one account');
    await expect(ctx.repos.goals.create({ ...base, accountIds: [loan.id] })).rejects.toThrow(
      'cash, checking or savings',
    );
    await expect(
      ctx.repos.goals.create({ title: 'Fund', progressMode: 'account', accountIds: [savings.id] }),
    ).rejects.toThrow('target amount');
    await ctx.repos.accounts.archive(savings.id);
    await expect(ctx.repos.goals.create({ ...base, accountIds: [savings.id] })).rejects.toThrow(
      'cash, checking or savings',
    );
  });

  it('an account a goal counts, or a recurring transfer goes to, is in use (MNY-5)', async () => {
    const ctx = await setup();
    const { checking, savings, loan } = await accounts(ctx);
    const goal = await ctx.repos.goals.create({
      title: 'Fund',
      progressMode: 'account',
      progressTarget: 100,
      accountIds: [savings.id],
    });
    expect(await ctx.repos.accounts.usage(savings.id)).toBe(1);
    await expect(ctx.repos.accounts.remove(savings.id)).rejects.toThrow(AccountInUseError);
    await ctx.repos.goals.remove(goal.id);
    expect(await ctx.repos.accounts.usage(savings.id)).toBe(0);

    await ctx.repos.recurringItems.create({
      name: 'Loan',
      type: 'transfer',
      amountCents: 100,
      accountId: checking.id,
      toAccountId: loan.id,
      frequency: 'monthly',
      firstDate: '2026-08-01',
    });
    expect(await ctx.repos.accounts.usage(loan.id)).toBe(1);
  });
});

describe('export format 6 (MNY-22)', () => {
  const exportText = async ({ repos }: Ctx) =>
    JSON.stringify(await repos.transfer.exportAll({ appVersion: '1.3.2' }));
  const withoutDate = ({ exportedAt: _, ...rest }: ExportFile) => rest;

  it('carries debts, recurring transfers and savings goal accounts; replace gives the same file', async () => {
    const a = await setup();
    const { checking, savings, loan } = await accounts(a);
    await a.repos.recurringItems.create({
      name: 'Loan payment',
      type: 'transfer',
      amountCents: 45000,
      accountId: checking.id,
      toAccountId: loan.id,
      frequency: 'monthly',
      firstDate: '2026-08-01',
    });
    const goal = await a.repos.goals.create({
      title: 'Fund',
      progressMode: 'account',
      progressTarget: 100,
      accountIds: [savings.id, checking.id],
    });
    a.clock.advance();
    await a.repos.goals.update(goal.id, { accountIds: [savings.id] });

    const file = parseExport(await exportText(a));
    expect(file).toMatchObject({ format: 7, schemaVersion: 10 });
    expect(file.accounts.find((x) => x.id === loan.id)).toMatchObject({
      aprBps: 650,
      monthlyPaymentCents: 45000,
    });
    expect(file.recurringItems[0]).toMatchObject({ type: 'transfer', toAccountId: loan.id });
    expect(file.goals[0]).toMatchObject({ progressMode: 'numeric', progressUnit: '$' });
    expect(file.goalAccounts.map((g) => [g.accountId, g.deletedAt === null]).sort()).toEqual(
      [
        [checking.id, false],
        [savings.id, true],
      ].sort(),
    );
    expect(file.goalAccounts.every((g) => g.id === naturalId('goal_account', g.goalId, g.accountId))).toBe(
      true,
    );

    const b = await setup();
    await b.repos.transfer.apply(await b.repos.transfer.plan(file, 'replace'));
    expect(withoutDate(parseExport(await exportText(b)))).toEqual(withoutDate(file));
    expect((await b.repos.goals.get(goal.id))!.progressMode).toBe('account');
  });

  it('a format 5 file imports with no debts details, transfers or goal accounts', async () => {
    const a = await setup();
    await accounts(a);
    const raw = JSON.parse(await exportText(a));
    delete raw.goalAccounts;
    for (const acc of raw.accounts) {
      delete acc.aprBps;
      delete acc.monthlyPaymentCents;
      if (acc.kind === 'loan') acc.kind = 'credit_card';
    }
    const file = parseExport(JSON.stringify({ ...raw, format: 5, schemaVersion: 7, appVersion: '1.3.1' }));
    expect(file.format).toBe(7);
    expect(file.goalAccounts).toEqual([]);
    expect(file.accounts.every((x) => 'aprBps' in x && x.aprBps === null)).toBe(true);
  });
});
