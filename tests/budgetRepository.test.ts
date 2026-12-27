import { setup } from './helpers';
import { DEFAULT_MONEY_CATEGORY_IDS as CAT } from '@/domain/ids';
import { parseExport } from '@/domain/importFile';
import { budgetId, budgetMonthId } from '@/data/sqlite/repositories/budgets';
import type { ExportFile } from '@/domain/transfer';

// Budgets (V1.3.1, tasks 60.2 and 60.4; BUD-1..5, BUD-13, MNY-10).

type Ctx = Awaited<ReturnType<typeof setup>>;

const exportText = async ({ repos }: Ctx) =>
  JSON.stringify(await repos.transfer.exportAll({ appVersion: '1.3.1' }));
const exportOf = async (ctx: Ctx) => parseExport(await exportText(ctx));
const withoutDate = ({ exportedAt: _, ...rest }: ExportFile) => rest;

const months = async ({ repos }: Ctx) =>
  (await repos.budgets.months()).map((m) => [m.budgetId, m.fromMonth, m.amountCents, m.carryOver]);

describe('BudgetRepository (BUD-1..4)', () => {
  it('sets a category budget and the total, with natural IDs', async () => {
    const ctx = await setup();
    await ctx.repos.budgets.set(CAT.groceries, '2026-08', 60000, false);
    await ctx.repos.budgets.set(null, '2026-08', 250000, true);
    const list = await ctx.repos.budgets.list();
    expect(list.map((b) => [b.id, b.categoryId]).sort()).toEqual(
      [
        [budgetId(CAT.groceries), CAT.groceries],
        [budgetId(null), null],
      ].sort(),
    );
    expect((await ctx.repos.budgets.months()).map((m) => m.id).sort()).toEqual(
      [budgetMonthId(budgetId(CAT.groceries), '2026-08'), budgetMonthId(budgetId(null), '2026-08')].sort(),
    );
  });

  it('a change in the same month upserts; a later month’s row is kept', async () => {
    const ctx = await setup();
    const g = budgetId(CAT.groceries);
    await ctx.repos.budgets.set(CAT.groceries, '2026-09', 70000, false); // planned for next month
    await ctx.repos.budgets.set(CAT.groceries, '2026-08', 60000, false);
    await ctx.repos.budgets.set(CAT.groceries, '2026-08', 65000, true);
    expect(await months(ctx)).toEqual([
      [g, '2026-08', 65000, true],
      [g, '2026-09', 70000, false],
    ]);
  });

  it('remove writes a row with no amount; set again later revives it', async () => {
    const ctx = await setup();
    const g = budgetId(CAT.groceries);
    await ctx.repos.budgets.set(CAT.groceries, '2026-06', 60000, true);
    await ctx.repos.budgets.remove(CAT.groceries, '2026-08');
    expect(await months(ctx)).toEqual([
      [g, '2026-06', 60000, true],
      [g, '2026-08', null, false],
    ]);
    await ctx.repos.budgets.set(CAT.groceries, '2026-10', 50000, false);
    expect((await months(ctx)).at(-1)).toEqual([g, '2026-10', 50000, false]);
    await expect(ctx.repos.budgets.remove(CAT.travel, '2026-08')).rejects.toThrow('Budget not found');
  });

  it('refuses income categories, unknown categories and bad amounts or months', async () => {
    const { repos } = await setup();
    await expect(repos.budgets.set(CAT.salary, '2026-08', 100, false)).rejects.toThrow(
      'Only expense categories',
    );
    await expect(repos.budgets.set('nope', '2026-08', 100, false)).rejects.toThrow('Category not found');
    await expect(repos.budgets.set(CAT.groceries, '2026-08', 0, false)).rejects.toThrow('amount');
    await expect(repos.budgets.set(CAT.groceries, '2026-13', 100, false)).rejects.toThrow('month');
  });

  it('deleting a category deletes its budget; a new category budget is a new one (MNY-10)', async () => {
    const ctx = await setup();
    const coffee = await ctx.repos.moneyCategories.create({ name: 'Coffee', kind: 'expense' });
    await ctx.repos.budgets.set(coffee.id, '2026-08', 5000, false);
    await ctx.repos.budgets.set(null, '2026-08', 5000, false);
    await ctx.repos.moneyCategories.remove(coffee.id);
    expect((await ctx.repos.budgets.list()).map((b) => b.categoryId)).toEqual([null]);
    expect(await months(ctx)).toEqual([[budgetId(null), '2026-08', 5000, false]]);
  });

  it('archiving a category keeps its budget', async () => {
    const { repos } = await setup();
    await repos.budgets.set(CAT.gifts, '2026-08', 5000, false);
    await repos.moneyCategories.archive(CAT.gifts);
    expect(await repos.budgets.list()).toHaveLength(1);
  });
});

describe('spent (BUD-5)', () => {
  it('sums other spending by category and month; skips recurring, income, transfers and deleted', async () => {
    const { repos } = await setup();
    const a = await repos.accounts.create({ name: 'Checking', kind: 'checking', openingBalanceCents: 0 });
    const b = await repos.accounts.create({ name: 'Cash', kind: 'cash', openingBalanceCents: 0 });
    const tx = (amountCents: number, date: string, extra = {}) =>
      repos.transactions.create({ type: 'expense', amountCents, date, accountId: a.id, ...extra });
    await tx(1000, '2026-07-31', { categoryId: CAT.groceries });
    await tx(2000, '2026-08-01', { categoryId: CAT.groceries });
    await tx(3000, '2026-08-14', { categoryId: CAT.groceries });
    await tx(500, '2026-08-02');
    const gone = await tx(9999, '2026-08-03', { categoryId: CAT.groceries });
    await repos.transactions.remove(gone.id);
    await repos.transactions.create({
      type: 'income',
      amountCents: 7000,
      date: '2026-08-05',
      accountId: a.id,
    });
    await repos.transactions.create({
      type: 'transfer',
      amountCents: 7000,
      date: '2026-08-05',
      accountId: a.id,
      toAccountId: b.id,
    });
    const rent = await repos.recurringItems.create({
      name: 'Rent',
      type: 'expense',
      amountCents: 100000,
      accountId: a.id,
      categoryId: CAT.groceries,
      frequency: 'monthly',
      firstDate: '2026-08-01',
      nextDue: '2026-08-01',
    });
    await repos.recurringItems.record(rent.id, '2026-08-01', {
      type: 'expense',
      amountCents: 100000,
      date: '2026-08-01',
      accountId: a.id,
      categoryId: CAT.groceries,
      recurringId: rent.id,
    });

    const rows = await repos.budgets.spent('2026-08', '2026-08');
    expect(rows.sort((x, y) => String(x.categoryId).localeCompare(String(y.categoryId)))).toEqual([
      { categoryId: CAT.groceries, month: '2026-08', cents: 5000 },
      { categoryId: null, month: '2026-08', cents: 500 },
    ]);
    expect(await repos.budgets.spent('2026-07', '2026-08')).toHaveLength(3);
  });
});

describe('budgets in export and import (format 5, BUD-13)', () => {
  async function seed(ctx: Ctx) {
    const coffee = await ctx.repos.moneyCategories.create({ name: 'Coffee', kind: 'expense' });
    await ctx.repos.budgets.set(coffee.id, '2026-07', 5000, true);
    await ctx.repos.budgets.set(null, '2026-07', 200000, false);
    await ctx.repos.budgets.set(CAT.groceries, '2026-07', 60000, false);
    ctx.clock.advance();
    await ctx.repos.budgets.remove(null, '2026-08');
    await ctx.repos.moneyCategories.remove(CAT.groceries);
    return { coffee };
  }

  it('exports budgets and amounts, deleted ones as tombstones; replace gives the same file', async () => {
    const a = await setup();
    await seed(a);
    const file = await exportOf(a);
    expect(file.format).toBe(5);
    expect(file.budgets).toHaveLength(3);
    const groceries = file.budgets.find((b) => b.categoryId === CAT.groceries)!;
    expect(groceries.deletedAt).not.toBeNull();
    expect(Object.keys(groceries).sort()).toEqual([
      'categoryId',
      'createdAt',
      'deletedAt',
      'id',
      'updatedAt',
    ]);
    expect(
      file.budgetMonths.find((m) => m.budgetId === budgetId(null) && m.fromMonth === '2026-08'),
    ).toMatchObject({
      amountCents: null,
      carryOver: false,
      deletedAt: null,
    });

    const b = await setup();
    await b.repos.transfer.apply(await b.repos.transfer.plan(file, 'replace'));
    expect(withoutDate(await exportOf(b))).toEqual(withoutDate(file));
  });

  it('a format 4 file imports with no budgets', async () => {
    const a = await setup();
    const rest = JSON.parse(await exportText(a));
    delete rest.budgets;
    delete rest.budgetMonths;
    const file = parseExport(JSON.stringify({ ...rest, format: 4, schemaVersion: 6, appVersion: '1.3.0' }));
    expect(file).toMatchObject({ format: 5, budgets: [], budgetMonths: [] });
  });

  it('rejects a budget whose ID doesn’t match its category', async () => {
    const a = await setup();
    await a.repos.budgets.set(CAT.groceries, '2026-08', 100, false);
    const raw = JSON.parse(await exportText(a));
    raw.budgets[0].categoryId = CAT.travel;
    expect(() => parseExport(JSON.stringify(raw))).toThrow(/budget/);
  });

  it('merge: a budget on a same-name category moves to the app’s, and newer month rows win', async () => {
    const a = await setup();
    const coffee = await a.repos.moneyCategories.create({ name: 'Coffee', kind: 'expense' });
    await a.repos.budgets.set(coffee.id, '2026-07', 5000, true);
    a.clock.advance();
    await a.repos.budgets.set(coffee.id, '2026-08', 7000, true);
    const file = await exportOf(a);

    const b = await setup();
    const mine = await b.repos.moneyCategories.create({ name: 'coffee', kind: 'expense' });
    await b.repos.budgets.set(mine.id, '2026-08', 6000, false);
    const plan = await b.repos.transfer.plan(file, 'merge');
    expect(plan.combined.moneyCategories).toBe(1);
    await b.repos.transfer.apply(plan);

    expect((await b.repos.budgets.list()).map((x) => [x.id, x.categoryId])).toEqual([
      [budgetId(mine.id), mine.id],
    ]);
    // The file's August row is newer (the clock moved on before it), so it wins.
    expect(await months(b)).toEqual([
      [budgetId(mine.id), '2026-07', 5000, true],
      [budgetId(mine.id), '2026-08', 7000, true],
    ]);
  });
});
