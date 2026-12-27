import { setup } from './helpers';
import { DEFAULT_MONEY_CATEGORY_IDS as CAT } from '@/domain/ids';
import { parseExport } from '@/domain/importFile';
import type { ExportFile } from '@/domain/transfer';

// Money in export format 4 (V1.3.0 design §2.4, task 55.1, MNY-13).

type Ctx = Awaited<ReturnType<typeof setup>>;

const exportText = async ({ repos }: Ctx) =>
  JSON.stringify(await repos.transfer.exportAll({ appVersion: '1.3.0' }));
const exportOf = async (ctx: Ctx) => parseExport(await exportText(ctx));
const withoutDate = ({ exportedAt: _, ...rest }: ExportFile) => rest;

/** Two accounts, a custom category, a recurring item with a recorded payment, and deletions. */
async function seed(ctx: Ctx) {
  const { repos, clock } = ctx;
  const checking = await repos.accounts.create({
    name: 'Checking',
    kind: 'checking',
    openingBalanceCents: 100000,
    openingDate: '2026-01-01',
    note: 'Main account',
  });
  const visa = await repos.accounts.create({ name: 'Visa', kind: 'credit_card', openingBalanceCents: -2000 });
  const coffee = await repos.moneyCategories.create({ name: 'Coffee', kind: 'expense' });
  const rent = await repos.recurringItems.create({
    name: 'Rent',
    type: 'expense',
    amountCents: 165000,
    accountId: checking.id,
    categoryId: CAT.housing,
    frequency: 'monthly',
    firstDate: '2026-01-01',
    nextDue: '2026-08-01',
  });
  const paid = await repos.recurringItems.record(rent.id, '2026-08-01', {
    type: 'expense',
    amountCents: 165000,
    date: '2026-08-01',
    accountId: checking.id,
    categoryId: CAT.housing,
    description: 'Rent',
  });
  const latte = await repos.transactions.create({
    type: 'expense',
    amountCents: 575,
    date: '2026-08-10',
    accountId: visa.id,
    categoryId: coffee.id,
    description: 'Latte',
    note: 'With Sam',
  });
  await repos.transactions.create({
    type: 'transfer',
    amountCents: 30000,
    date: '2026-08-12',
    accountId: checking.id,
    toAccountId: visa.id,
  });
  const gym = await repos.recurringItems.create({
    name: 'Gym',
    type: 'expense',
    amountCents: 4000,
    accountId: visa.id,
    frequency: 'monthly',
    firstDate: '2026-01-20',
  });
  clock.advance();
  await repos.transactions.remove(latte.id);
  await repos.recurringItems.remove(gym.id);
  return { checking, visa, coffee, rent, paid, latte, gym };
}

describe('Money in export and import (format 4, now 5)', () => {
  it('export → replace → export gives the same file; tombstones keep refs, never amounts or text', async () => {
    const a = await setup();
    const { latte, gym, checking } = await seed(a);
    const file = await exportOf(a);
    expect(file).toMatchObject({ format: 7, schemaVersion: 10 });
    expect(file.accounts).toHaveLength(2);
    expect(file.moneyCategories).toHaveLength(14);
    expect(file.recurringItems).toHaveLength(2);
    expect(file.transactions).toHaveLength(3);
    expect(file.accounts.find((x) => x.id === checking.id)).toMatchObject({
      name: 'Checking',
      kind: 'checking',
      openingBalanceCents: 100000,
      note: 'Main account',
    });
    expect(file.transactions.find((t) => t.id === latte.id)).toEqual({
      id: latte.id,
      accountId: latte.accountId,
      toAccountId: null,
      categoryId: latte.categoryId,
      recurringId: null,
      createdAt: expect.any(String),
      updatedAt: expect.any(String),
      deletedAt: expect.any(String),
    });
    expect(Object.keys(file.recurringItems.find((r) => r.id === gym.id)!).sort()).toEqual([
      'accountId',
      'categoryId',
      'createdAt',
      'deletedAt',
      'id',
      'toAccountId',
      'updatedAt',
    ]);

    const b = await setup('2026-08-20T10:00:00');
    await b.repos.accounts.create({ name: 'Old wallet', kind: 'cash', openingBalanceCents: 500 });
    const plan = await b.repos.transfer.plan(file, 'replace');
    expect(plan.counts.accounts).toMatchObject({ add: 2, remove: 1 });
    expect(plan.counts.transactions).toMatchObject({ add: 2, remove: 0 });
    expect(plan.counts.recurringItems).toMatchObject({ add: 1 });
    await b.repos.transfer.apply(plan);
    expect(withoutDate(await exportOf(b))).toEqual(withoutDate(file));
    expect(await b.repos.accounts.balances()).toEqual(await a.repos.accounts.balances());
    expect(await b.repos.recurringItems.list()).toEqual(await a.repos.recurringItems.list());
  });

  it('a format 3 file imports with empty Money, and the seeded spending categories stay', async () => {
    const a = await setup();
    await a.repos.habits.create({ name: 'Run', type: 'duration', startDate: '2026-01-01' });
    const rest = JSON.parse(await exportText(a));
    for (const t of [
      'accounts',
      'moneyCategories',
      'recurringItems',
      'transactions',
      'budgets',
      'budgetMonths',
    ])
      delete rest[t];
    const v126 = JSON.stringify({ ...rest, format: 3, schemaVersion: 5, appVersion: '1.2.6' });

    const file = parseExport(v126);
    expect(file).toMatchObject({
      format: 7,
      accounts: [],
      moneyCategories: [],
      recurringItems: [],
      transactions: [],
    });
    const b = await setup();
    await seed(b);
    const plan = await b.repos.transfer.plan(file, 'replace');
    expect(plan.counts.moneyCategories).toMatchObject({ add: 0, remove: 1 }); // Coffee; the 13 seeded stay
    await b.repos.transfer.apply(plan);
    expect((await b.repos.moneyCategories.list()).map((c) => c.id)).toEqual(Object.values(CAT));
    expect(await b.repos.accounts.list()).toEqual([]);
    expect((await b.repos.habits.list()).map((h) => h.name)).toEqual(['Run']);
  });

  it('merge keeps the newer copy, combines same-name categories and renames same-name accounts', async () => {
    const a = await setup();
    const { paid, coffee } = await seed(a);
    const b = await setup();
    const bCoffee = await b.repos.moneyCategories.create({ name: 'coffee', kind: 'expense' });
    const bChecking = await b.repos.accounts.create({
      name: 'Checking',
      kind: 'checking',
      openingBalanceCents: 0,
    });
    a.clock.advance();
    await a.repos.transactions.update(paid.id, { note: 'Paid late' });

    const plan = await b.repos.transfer.plan(await exportOf(a), 'merge');
    expect(plan.combined).toEqual({ tags: 0, categories: 0, moneyCategories: 1 });
    expect(plan.renamedAccounts).toBe(1);
    expect(plan.counts.transactions).toMatchObject({ add: 2, unchanged: 1 }); // the deletion of Latte
    await b.repos.transfer.apply(plan);

    const names = (await b.repos.accounts.list()).map((x) => x.name);
    expect(names).toEqual(['Checking', 'Checking (imported)', 'Visa']);
    expect((await b.repos.accounts.get(bChecking.id))!.openingBalanceCents).toBe(0);
    expect((await b.repos.moneyCategories.list()).some((c) => c.id === coffee.id)).toBe(false);
    expect((await b.repos.transactions.get(paid.id))!.note).toBe('Paid late');
    expect(await b.repos.moneyCategories.usage(bCoffee.id)).toBe(0); // Latte was deleted on a

    // Merging the same file again changes nothing.
    const again = await b.repos.transfer.plan(await exportOf(a), 'merge');
    expect(again.counts.transactions).toMatchObject({ add: 0, update: 0, remove: 0 });
  });

  it('refuses a transaction pointing to an account that is nowhere', async () => {
    const a = await setup();
    await seed(a);
    const file = await exportOf(a);
    const broken = { ...file, accounts: file.accounts.filter((x) => !('name' in x) || x.name !== 'Visa') };
    const b = await setup();
    await expect(b.repos.transfer.plan(broken, 'replace')).rejects.toThrow(
      'a transaction refers to an account that isn’t in the file',
    );
  });
});
