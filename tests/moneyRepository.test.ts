import { setup } from './helpers';
import { AccountInUseError, StaleOccurrenceError } from '@/domain/errors';
import { DEFAULT_MONEY_CATEGORY_IDS as CAT } from '@/domain/ids';
import { balanceOf } from '@/domain/services/money';
import type { NewTransaction } from '@/domain/repositories';

// The fake clock starts on Friday, 2026-08-14 at noon: the logical today.
const TODAY = '2026-08-14';
type Ctx = Awaited<ReturnType<typeof setup>>;

async function accounts({ repos }: Ctx) {
  const checking = await repos.accounts.create({
    name: 'Checking',
    kind: 'checking',
    openingBalanceCents: 100000,
    openingDate: '2026-01-01',
  });
  const visa = await repos.accounts.create({
    name: 'Visa',
    kind: 'credit_card',
    openingBalanceCents: -50000,
    openingDate: '2026-01-01',
  });
  return { checking, visa };
}

const expense = (
  accountId: string,
  amountCents: number,
  date: string,
  extra: Partial<NewTransaction> = {},
): NewTransaction => ({
  type: 'expense',
  amountCents,
  date,
  accountId,
  ...extra,
});

describe('accounts (MNY-3..5)', () => {
  it('adds, edits, orders, archives and restores', async () => {
    const ctx = await setup();
    const { repos } = ctx;
    const wallet = await repos.accounts.create({ name: ' Wallet ', kind: 'cash', openingBalanceCents: 6200 });
    expect(wallet).toMatchObject({ name: 'Wallet', openingDate: TODAY, sortOrder: 1 });
    expect(wallet.note).toBeUndefined();
    const { checking } = await accounts(ctx);
    await expect(
      repos.accounts.create({ name: 'wallet', kind: 'cash', openingBalanceCents: 0 }),
    ).rejects.toThrow(/already exists/);
    await expect(repos.accounts.create({ name: '', kind: 'cash', openingBalanceCents: 0 })).rejects.toThrow(
      /Name is required/,
    );

    const edited = await repos.accounts.update(wallet.id, { name: 'Cash', note: 'In the drawer' });
    expect(edited).toMatchObject({ name: 'Cash', note: 'In the drawer', kind: 'cash' });
    expect((await repos.accounts.update(wallet.id, { note: null })).note).toBeUndefined();

    await repos.accounts.reorder([checking.id, wallet.id]);
    expect((await repos.accounts.list()).map((a) => a.name)).toEqual(['Checking', 'Cash', 'Visa']);
    await repos.accounts.archive(wallet.id);
    expect((await repos.accounts.list()).map((a) => a.name)).toEqual(['Checking', 'Visa']);
    expect(
      (await repos.accounts.list({ includeArchived: true })).find((a) => a.id === wallet.id)?.archivedAt,
    ).toBeDefined();
    await repos.accounts.restore(wallet.id);
    expect(await repos.accounts.list()).toHaveLength(3);
  });

  it('deletes only an account nothing uses', async () => {
    const ctx = await setup();
    const { repos } = ctx;
    const { checking, visa } = await accounts(ctx);
    const spare = await repos.accounts.create({ name: 'Spare', kind: 'savings', openingBalanceCents: 0 });
    await repos.transactions.create({
      type: 'transfer',
      amountCents: 100,
      date: TODAY,
      accountId: checking.id,
      toAccountId: visa.id,
    });
    await repos.recurringItems.create({
      name: 'Rent',
      type: 'expense',
      amountCents: 165000,
      accountId: spare.id,
      frequency: 'monthly',
      firstDate: '2026-01-01',
    });
    expect(await repos.accounts.usage(visa.id)).toBe(1);
    await expect(repos.accounts.remove(visa.id)).rejects.toBeInstanceOf(AccountInUseError);
    await expect(repos.accounts.remove(spare.id)).rejects.toBeInstanceOf(AccountInUseError);
    const empty = await repos.accounts.create({ name: 'Empty', kind: 'cash', openingBalanceCents: 0 });
    await repos.accounts.remove(empty.id);
    expect(await repos.accounts.get(empty.id)).toBeNull();
  });

  it('balances: starting balance plus moves on or after the starting date, in SQL (MNY-4)', async () => {
    const ctx = await setup();
    const { repos } = ctx;
    const { checking, visa } = await accounts(ctx);
    await repos.transactions.create({
      type: 'income',
      amountCents: 240000,
      date: '2026-02-01',
      accountId: checking.id,
      categoryId: CAT.salary,
    });
    await repos.transactions.create(expense(checking.id, 5420, '2026-02-02', { categoryId: CAT.groceries }));
    await repos.transactions.create(expense(visa.id, 2000, '2026-02-03'));
    await repos.transactions.create({
      type: 'transfer',
      amountCents: 30000,
      date: '2026-02-04',
      accountId: checking.id,
      toAccountId: visa.id,
    });
    await repos.transactions.create(expense(checking.id, 999, '2025-12-31')); // before the starting date
    const gone = await repos.transactions.create(expense(checking.id, 777, '2026-02-05'));
    await repos.transactions.remove(gone.id);
    const balances = await repos.accounts.balances();
    expect(balances.get(checking.id)).toBe(100000 + 240000 - 5420 - 30000);
    expect(balances.get(visa.id)).toBe(-50000 - 2000 + 30000);
  });

  it('SQL balances match balanceOf on random data (task 54.2)', async () => {
    const ctx = await setup();
    const { repos } = ctx;
    let seed = 7;
    const rand = (n: number) => (((seed = (seed * 48271) % 2147483647) % n) + n) % n;
    const kinds = ['cash', 'checking', 'savings', 'credit_card'] as const;
    const list = [];
    for (let i = 0; i < 5; i++)
      list.push(
        await repos.accounts.create({
          name: `A${i}`,
          kind: kinds[i % 4]!,
          openingBalanceCents: rand(200000) - 100000,
          openingDate: `2026-0${1 + rand(6)}-${String(1 + rand(28)).padStart(2, '0')}`,
        }),
      );
    for (let i = 0; i < 200; i++) {
      const a = list[rand(5)]!;
      const date = `2026-0${1 + rand(7)}-${String(1 + rand(28)).padStart(2, '0')}`;
      const type = (['expense', 'income', 'transfer'] as const)[rand(3)]!;
      const other = list.filter((x) => x.id !== a.id)[rand(4)]!;
      await repos.transactions.create({
        type,
        amountCents: 1 + rand(100000),
        date,
        accountId: a.id,
        ...(type === 'transfer' ? { toAccountId: other.id } : {}),
      });
    }
    const all = (await repos.transactions.list({}, { limit: 1000, offset: 0 })).rows;
    expect(all).toHaveLength(200);
    const sql = await repos.accounts.balances();
    for (const a of list) expect(sql.get(a.id), a.name).toBe(balanceOf(a, all));
  });
});

describe('spending categories (MNY-10)', () => {
  it('are seeded, can be added, renamed, archived, reordered and deleted', async () => {
    const { repos } = await setup();
    const seeded = await repos.moneyCategories.list();
    expect(seeded.map((c) => c.name)).toEqual([
      'Groceries',
      'Dining out',
      'Housing',
      'Utilities',
      'Transport',
      'Health',
      'Shopping',
      'Entertainment',
      'Travel',
      'Gifts',
      'Other',
      'Salary',
      'Other income',
    ]);
    expect(seeded.map((c) => c.id)).toEqual(Object.values(CAT));
    expect(seeded.filter((c) => c.kind === 'income').map((c) => c.name)).toEqual(['Salary', 'Other income']);

    const coffee = await repos.moneyCategories.create({ name: 'Coffee', kind: 'expense' });
    // Unique per kind, case ignored.
    await expect(repos.moneyCategories.create({ name: 'coffee', kind: 'expense' })).rejects.toThrow(
      /already exists/,
    );
    await repos.moneyCategories.create({ name: 'Coffee', kind: 'income' });
    expect((await repos.moneyCategories.rename(coffee.id, 'Cafés')).name).toBe('Cafés');
    await repos.moneyCategories.archive(coffee.id);
    expect((await repos.moneyCategories.list()).some((c) => c.id === coffee.id)).toBe(false);
    await repos.moneyCategories.restore(coffee.id);
    expect((await repos.moneyCategories.list()).some((c) => c.id === coffee.id)).toBe(true);
  });

  it('deleting one makes its transactions and items uncategorized', async () => {
    const ctx = await setup();
    const { repos } = ctx;
    const { checking } = await accounts(ctx);
    const t = await repos.transactions.create(
      expense(checking.id, 1200, TODAY, { categoryId: CAT.diningOut }),
    );
    const item = await repos.recurringItems.create({
      name: 'Lunch club',
      type: 'expense',
      amountCents: 5000,
      accountId: checking.id,
      categoryId: CAT.diningOut,
      frequency: 'monthly',
      firstDate: '2026-01-01',
    });
    expect(await repos.moneyCategories.usage(CAT.diningOut)).toBe(1);
    await repos.moneyCategories.remove(CAT.diningOut);
    expect((await repos.transactions.get(t.id))!.categoryId).toBeUndefined();
    expect((await repos.recurringItems.get(item.id))!.categoryId).toBeUndefined();
    expect(
      (await repos.moneyCategories.list({ includeArchived: true })).some((c) => c.id === CAT.diningOut),
    ).toBe(false);
  });
});

describe('transactions (MNY-6..9)', () => {
  it('checks the rules: amount, date, transfers, category and item kinds', async () => {
    const ctx = await setup();
    const { repos } = ctx;
    const { checking, visa } = await accounts(ctx);
    const bad: [Partial<NewTransaction>, RegExp][] = [
      [{ amountCents: 0 }, /between \$0.01/],
      [{ amountCents: 1.5 }, /between \$0.01/],
      [{ amountCents: 100_000_000_000 }, /between \$0.01/],
      [{ date: '2026-08-15' }, /after today/],
      [{ toAccountId: visa.id }, /only a transfer/],
      [{ type: 'transfer' }, /needs a to account/],
      [{ type: 'transfer', toAccountId: checking.id }, /two different accounts/],
      [{ type: 'transfer', toAccountId: visa.id, categoryId: CAT.groceries }, /no category/],
      [{ categoryId: CAT.salary }, /Pick an expense category/],
      [{ accountId: 'nope' }, /Account not found/],
      [{ description: 'x'.repeat(201) }, /200 characters/],
      [{ note: 'x'.repeat(1001) }, /1,000 characters/],
    ];
    for (const [patch, message] of bad)
      await expect(
        repos.transactions.create({ ...expense(checking.id, 100, TODAY), ...patch }),
        JSON.stringify(patch),
      ).rejects.toThrow(message);
    const income = await repos.recurringItems.create({
      name: 'Pay',
      type: 'income',
      amountCents: 100,
      accountId: checking.id,
      frequency: 'weekly',
      firstDate: '2026-08-07',
    });
    await expect(
      repos.transactions.create(expense(checking.id, 100, TODAY, { recurringId: income.id })),
    ).rejects.toThrow(/Pick an expense recurring item/);
    // The database refuses broken rows too.
    await expect(
      ctx.driver.execute(
        "INSERT INTO transactions (id, type, amount_cents, date, account_id, to_account_id, created_at, updated_at) VALUES ('x', 'transfer', 1, '2026-01-01', ?, ?, 'n', 'n')",
        [checking.id, checking.id],
      ),
    ).rejects.toThrow(/CHECK/);
  });

  it('creates, edits (null clears) and deletes', async () => {
    const ctx = await setup();
    const { repos } = ctx;
    const { checking, visa } = await accounts(ctx);
    const t = await repos.transactions.create(
      expense(checking.id, 5420, TODAY, {
        categoryId: CAT.groceries,
        description: "Trader Joe's",
        note: ' ',
      }),
    );
    expect(t).toMatchObject({ amountCents: 5420, description: "Trader Joe's", categoryId: CAT.groceries });
    expect(t.note).toBeUndefined();
    const moved = await repos.transactions.update(t.id, {
      type: 'transfer',
      toAccountId: visa.id,
      categoryId: null,
      description: null,
    });
    expect(moved).toMatchObject({ type: 'transfer', toAccountId: visa.id });
    expect(moved.categoryId ?? moved.description).toBeUndefined();
    await repos.transactions.remove(t.id);
    expect(await repos.transactions.get(t.id)).toBeNull();
    expect(await repos.transactions.firstDate()).toBeNull();
  });

  it('lists newest first with filters and paging', async () => {
    const ctx = await setup();
    const { repos } = ctx;
    const { checking, visa } = await accounts(ctx);
    const rent = await repos.recurringItems.create({
      name: 'Rent',
      type: 'expense',
      amountCents: 165000,
      accountId: checking.id,
      categoryId: CAT.housing,
      frequency: 'monthly',
      firstDate: '2026-01-01',
    });
    const add = (t: NewTransaction) => repos.transactions.create(t);
    await add(
      expense(checking.id, 165000, '2026-07-01', {
        categoryId: CAT.housing,
        recurringId: rent.id,
        description: 'Rent',
      }),
    );
    await add(expense(visa.id, 1200, '2026-07-15', { description: '100% Cotton_shirt' }));
    await add(expense(checking.id, 5420, '2026-08-02', { categoryId: CAT.groceries, note: 'Trader JOE' }));
    await add({
      type: 'income',
      amountCents: 240000,
      date: '2026-08-07',
      accountId: checking.id,
      categoryId: CAT.salary,
    });
    await add({
      type: 'transfer',
      amountCents: 30000,
      date: '2026-08-10',
      accountId: checking.id,
      toAccountId: visa.id,
    });
    const amounts = async (f: Parameters<typeof repos.transactions.list>[0]) =>
      (await repos.transactions.list(f, { limit: 100, offset: 0 })).rows.map((r) => r.amountCents);

    expect(await amounts({})).toEqual([30000, 240000, 5420, 1200, 165000]);
    expect(await amounts({ month: '2026-07' })).toEqual([1200, 165000]);
    expect(await amounts({ accountId: visa.id })).toEqual([30000, 1200]);
    expect(await amounts({ type: 'income' })).toEqual([240000]);
    expect(await amounts({ categoryId: 'none' })).toEqual([1200]);
    expect(await amounts({ categoryId: CAT.groceries })).toEqual([5420]);
    expect(await amounts({ spending: 'recurring' })).toEqual([165000]);
    expect(await amounts({ spending: 'other' })).toEqual([240000, 5420, 1200]);
    expect(await amounts({ text: 'trader joe' })).toEqual([5420]);
    expect(await amounts({ text: '100%' })).toEqual([1200]);
    expect(await amounts({ text: 'n_s' })).toEqual([1200]);
    expect(await amounts({ text: '%' })).toEqual([1200]);
    expect(await amounts({ text: 'x_y' })).toEqual([]);

    const page = await repos.transactions.list({}, { limit: 2, offset: 2 });
    expect(page.rows.map((r) => r.amountCents)).toEqual([5420, 1200]);
    expect(page.total).toBe(5);
    expect(await repos.transactions.firstDate()).toBe('2026-07-01');
  });

  it('month, category and recurring totals; transfers and deleted rows excluded (MNY-11, MNY-12, MNY-18)', async () => {
    const ctx = await setup();
    const { repos } = ctx;
    const { checking, visa } = await accounts(ctx);
    const rent = await repos.recurringItems.create({
      name: 'Rent',
      type: 'expense',
      amountCents: 165000,
      accountId: checking.id,
      frequency: 'monthly',
      firstDate: '2026-01-01',
    });
    const phone = await repos.recurringItems.create({
      name: 'Phone',
      type: 'expense',
      amountCents: 4500,
      accountId: checking.id,
      frequency: 'monthly',
      firstDate: '2026-01-20',
    });
    const add = (t: NewTransaction) => repos.transactions.create(t);
    await add(expense(checking.id, 165000, '2026-07-01', { categoryId: CAT.housing, recurringId: rent.id }));
    await add(expense(checking.id, 4500, '2026-07-20', { categoryId: CAT.utilities, recurringId: phone.id }));
    await add(expense(checking.id, 6000, '2026-07-21', { categoryId: CAT.groceries }));
    await add(expense(checking.id, 4000, '2026-07-22', { categoryId: CAT.groceries }));
    await add(expense(checking.id, 1500, '2026-07-23'));
    await add({
      type: 'income',
      amountCents: 240000,
      date: '2026-07-31',
      accountId: checking.id,
      categoryId: CAT.salary,
    });
    await add({
      type: 'transfer',
      amountCents: 30000,
      date: '2026-07-10',
      accountId: checking.id,
      toAccountId: visa.id,
    });
    await add(expense(checking.id, 165000, '2026-08-01', { recurringId: rent.id }));
    const gone = await add(expense(checking.id, 99999, '2026-07-05'));
    await repos.transactions.remove(gone.id);

    expect(await repos.transactions.monthTotals('2026-06', '2026-08')).toEqual([
      { month: '2026-07', incomeCents: 240000, recurringExpenseCents: 169500, otherExpenseCents: 11500 },
      { month: '2026-08', incomeCents: 0, recurringExpenseCents: 165000, otherExpenseCents: 0 },
    ]);
    expect(await repos.transactions.categoryTotals('2026-07')).toEqual([
      { kind: 'income', categoryId: CAT.salary, cents: 240000 },
      { kind: 'expense', categoryId: CAT.housing, cents: 165000 },
      { kind: 'expense', categoryId: CAT.groceries, cents: 10000 },
      { kind: 'expense', categoryId: CAT.utilities, cents: 4500 },
      { kind: 'expense', categoryId: null, cents: 1500 },
    ]);
    expect(await repos.transactions.recurringTotals('2026-07')).toEqual([
      { recurringId: rent.id, cents: 165000 },
      { recurringId: phone.id, cents: 4500 },
    ]);
  });

  it("an account's transactions with the running balance, newest first", async () => {
    const ctx = await setup();
    const { repos } = ctx;
    const { checking, visa } = await accounts(ctx);
    await repos.transactions.create(expense(checking.id, 500, '2025-12-31')); // before the starting date
    await repos.transactions.create({
      type: 'income',
      amountCents: 10000,
      date: '2026-02-01',
      accountId: checking.id,
    });
    await repos.transactions.create(expense(checking.id, 2500, '2026-02-02'));
    await repos.transactions.create({
      type: 'transfer',
      amountCents: 3000,
      date: '2026-02-03',
      accountId: visa.id,
      toAccountId: checking.id,
    });
    await repos.transactions.create(expense(visa.id, 4444, '2026-02-04'));
    const { rows, total } = await repos.transactions.forAccount(checking.id, { limit: 10, offset: 0 });
    expect(total).toBe(4);
    expect(rows.map((r) => [r.date, r.balanceAfter])).toEqual([
      ['2026-02-03', 110500],
      ['2026-02-02', 107500],
      ['2026-02-01', 110000],
      ['2025-12-31', 100000],
    ]);
    expect((await repos.accounts.balances()).get(checking.id)).toBe(110500);
  });
});

describe('recurring items (MNY-15..17)', () => {
  const rentInput = (accountId: string) => ({
    name: 'Rent',
    type: 'expense' as const,
    amountCents: 165000,
    accountId,
    categoryId: CAT.housing,
    frequency: 'monthly' as const,
    firstDate: '2026-01-31',
  });

  it('next due: the first occurrence on or after today, or a picked one', async () => {
    const ctx = await setup();
    const { repos } = ctx;
    const { checking } = await accounts(ctx);
    expect((await repos.recurringItems.create(rentInput(checking.id))).nextDue).toBe('2026-08-31');
    const future = await repos.recurringItems.create({
      ...rentInput(checking.id),
      name: 'Lease',
      firstDate: '2026-10-05',
    });
    expect(future.nextDue).toBe('2026-10-05');
    const picked = await repos.recurringItems.create({
      ...rentInput(checking.id),
      name: 'Gym',
      nextDue: '2026-09-30',
    });
    expect(picked.nextDue).toBe('2026-09-30');
    await expect(
      repos.recurringItems.create({ ...rentInput(checking.id), nextDue: '2026-09-15' }),
    ).rejects.toThrow(/on the schedule/);
    await expect(
      repos.recurringItems.create({ ...rentInput(checking.id), categoryId: CAT.salary }),
    ).rejects.toThrow(/expense category/);
  });

  it('a new schedule moves next due; other edits keep it; stop and resume', async () => {
    const ctx = await setup();
    const { repos, clock } = ctx;
    const { checking } = await accounts(ctx);
    const rent = await repos.recurringItems.create({ ...rentInput(checking.id), nextDue: '2026-09-30' });
    expect((await repos.recurringItems.update(rent.id, { amountCents: 170000 })).nextDue).toBe('2026-09-30');
    expect((await repos.recurringItems.update(rent.id, { firstDate: '2026-01-15' })).nextDue).toBe(
      '2026-08-15',
    );
    expect(
      (await repos.recurringItems.update(rent.id, { frequency: 'weekly', nextDue: '2026-08-27' })).nextDue,
    ).toBe('2026-08-27');
    expect((await repos.recurringItems.update(rent.id, { categoryId: null })).categoryId).toBeUndefined();

    await repos.recurringItems.stop(rent.id);
    expect(await repos.recurringItems.list()).toEqual([]);
    expect((await repos.recurringItems.list({ includeStopped: true }))[0]!.stoppedAt).toBeDefined();
    clock.set('2026-10-01T12:00:00');
    await repos.recurringItems.resume(rent.id, '2026-10-01');
    const resumed = (await repos.recurringItems.get(rent.id))!;
    expect(resumed.stoppedAt).toBeUndefined();
    // Weekly on Thursdays: Oct 1, 2026 is one.
    expect(resumed.nextDue).toBe('2026-10-01');
  });

  it('record inserts the linked transaction and advances, in one go; a stale occurrence writes nothing', async () => {
    const ctx = await setup();
    const { repos } = ctx;
    const { checking } = await accounts(ctx);
    const rent = await repos.recurringItems.create({ ...rentInput(checking.id), nextDue: '2026-06-30' });
    const t = await repos.recurringItems.record(
      rent.id,
      '2026-06-30',
      expense(checking.id, 170000, '2026-06-30', { categoryId: CAT.housing, description: 'Rent' }),
    );
    expect(t).toMatchObject({ recurringId: rent.id, amountCents: 170000, date: '2026-06-30' });
    expect((await repos.recurringItems.get(rent.id))!.nextDue).toBe('2026-07-31');
    expect(await repos.recurringItems.usage(rent.id)).toBe(1);

    // Recorded again from a view that still shows Jun 30: refused, nothing written.
    await expect(
      repos.recurringItems.record(rent.id, '2026-06-30', expense(checking.id, 1, TODAY)),
    ).rejects.toBeInstanceOf(StaleOccurrenceError);
    await expect(repos.recurringItems.skip(rent.id, '2026-06-30')).rejects.toBeInstanceOf(
      StaleOccurrenceError,
    );
    expect((await repos.transactions.list({}, { limit: 10, offset: 0 })).total).toBe(1);

    await repos.recurringItems.skip(rent.id, '2026-07-31');
    expect((await repos.recurringItems.get(rent.id))!.nextDue).toBe('2026-08-31');
    // A failing transaction (paying early is fine; a future date isn't) doesn't move the item.
    await expect(
      repos.recurringItems.record(rent.id, '2026-08-31', expense(checking.id, 100, '2026-09-01')),
    ).rejects.toThrow(/after today/);
    expect((await repos.recurringItems.get(rent.id))!.nextDue).toBe('2026-08-31');
  });

  it('the guard holds even when the item moves between the check and the write', async () => {
    const ctx = await setup();
    const { repos, driver } = ctx;
    const { checking } = await accounts(ctx);
    const rent = await repos.recurringItems.create({ ...rentInput(checking.id), nextDue: '2026-07-31' });
    // Another view skips the occurrence while this one is recording it.
    const transaction = driver.transaction.bind(driver);
    driver.transaction = async (statements) => {
      await driver.execute("UPDATE recurring_items SET next_due = '2026-08-31' WHERE id = ?", [rent.id]);
      return transaction(statements);
    };
    await expect(
      repos.recurringItems.record(rent.id, '2026-07-31', expense(checking.id, 100, TODAY)),
    ).rejects.toBeInstanceOf(StaleOccurrenceError);
    expect((await repos.transactions.list({}, { limit: 10, offset: 0 })).total).toBe(0);
    expect((await repos.recurringItems.get(rent.id))!.nextDue).toBe('2026-08-31');
  });

  it('deleting an item keeps its transactions linked; deleted items are listed on request', async () => {
    const ctx = await setup();
    const { repos } = ctx;
    const { checking } = await accounts(ctx);
    const rent = await repos.recurringItems.create({ ...rentInput(checking.id), nextDue: '2026-07-31' });
    const t = await repos.recurringItems.record(
      rent.id,
      '2026-07-31',
      expense(checking.id, 165000, '2026-07-31'),
    );
    await repos.recurringItems.remove(rent.id);
    expect(await repos.recurringItems.get(rent.id)).toBeNull();
    expect((await repos.transactions.get(t.id))!.recurringId).toBe(rent.id);
    expect((await repos.transactions.monthTotals('2026-07', '2026-07'))[0]!.recurringExpenseCents).toBe(
      165000,
    );
    const all = await repos.recurringItems.list({ includeDeleted: true, includeStopped: true });
    expect(all.map((i) => [i.name, !!i.deletedAt])).toEqual([['Rent', true]]);
    // An edit to the transaction keeps its link to the deleted item (MNY-19).
    expect((await repos.transactions.update(t.id, { amountCents: 160000 })).recurringId).toBe(rent.id);
  });
});
