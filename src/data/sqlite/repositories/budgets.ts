import type { RepoContext } from '../context';
import { DomainError } from '@/domain/errors';
import { naturalId } from '@/domain/ids';
import type { BudgetRepository } from '@/domain/repositories';
import type { SpentByCategory } from '@/domain/services/budgets';
import { isoMonth, parseOrThrow, setBudgetSchema } from '@/domain/schemas';
import { endOfMonth } from '@/domain/services/dates';
import type { Budget, BudgetMonth, UUID } from '@/domain/types';

interface BudgetRow {
  id: string;
  category_id: string | null;
  created_at: string;
  updated_at: string;
}

interface BudgetMonthRow {
  id: string;
  budget_id: string;
  from_month: string;
  amount_cents: number | null;
  carry_over: number;
  created_at: string;
  updated_at: string;
}

/** A budget's natural ID (FC-5): from its category, or `'total'`. */
export const budgetId = (categoryId: UUID | null) => naturalId('budget', categoryId ?? 'total');
/** A month row's natural ID: from its budget and month. */
export const budgetMonthId = (id: UUID, fromMonth: string) => naturalId('budget_month', id, fromMonth);

const toBudget = (r: BudgetRow): Budget => ({
  id: r.id,
  categoryId: r.category_id,
  createdAt: r.created_at,
  updatedAt: r.updated_at,
});

const toBudgetMonth = (r: BudgetMonthRow): BudgetMonth => ({
  id: r.id,
  budgetId: r.budget_id,
  fromMonth: r.from_month,
  amountCents: r.amount_cents,
  carryOver: r.carry_over === 1,
  createdAt: r.created_at,
  updatedAt: r.updated_at,
});

/** Budgets (V1.3.1, design §2.2): amounts by month, natural IDs, no stored carry-over. */
export function createBudgetRepository(ctx: RepoContext): BudgetRepository {
  const { db } = ctx;

  /** BUD-1: a category budget needs a live expense category. */
  const checkCategory = async (categoryId: UUID | null) => {
    if (categoryId === null) return;
    const rows = await db.query<{ kind: string }>(
      'SELECT kind FROM money_categories WHERE id = ? AND deleted_at IS NULL',
      [categoryId],
    );
    if (!rows[0]) throw new DomainError('not_found', 'Category not found');
    if (rows[0].kind !== 'expense')
      throw new DomainError('validation', 'Only expense categories can have a budget');
  };

  /** Creates or revives the budget, and upserts its row for `fromMonth`, in one transaction. */
  const write = async (
    categoryId: UUID | null,
    fromMonth: string,
    amount: number | null,
    carryOver: boolean,
  ) => {
    const now = ctx.now();
    const id = budgetId(categoryId);
    await db.transaction([
      {
        sql: `INSERT INTO budgets (id, category_id, created_at, updated_at) VALUES (?, ?, ?, ?)
              ON CONFLICT(id) DO UPDATE SET deleted_at = NULL, updated_at = excluded.updated_at`,
        params: [id, categoryId, now, now],
      },
      {
        sql: `INSERT INTO budget_months (id, budget_id, from_month, amount_cents, carry_over, created_at, updated_at)
              VALUES (?, ?, ?, ?, ?, ?, ?)
              ON CONFLICT(id) DO UPDATE SET amount_cents = excluded.amount_cents,
                carry_over = excluded.carry_over, updated_at = excluded.updated_at, deleted_at = NULL`,
        params: [budgetMonthId(id, fromMonth), id, fromMonth, amount, carryOver ? 1 : 0, now, now],
      },
    ]);
  };

  return {
    async list() {
      const rows = await db.query<BudgetRow>('SELECT * FROM budgets WHERE deleted_at IS NULL');
      return rows.map(toBudget);
    },
    async months() {
      const rows = await db.query<BudgetMonthRow>(
        `SELECT m.* FROM budget_months m JOIN budgets b ON b.id = m.budget_id
         WHERE m.deleted_at IS NULL AND b.deleted_at IS NULL ORDER BY m.budget_id, m.from_month`,
      );
      return rows.map(toBudgetMonth);
    },
    async set(categoryId, fromMonth, amountCents, carryOver) {
      const b = parseOrThrow(setBudgetSchema, { categoryId, fromMonth, amountCents, carryOver });
      await checkCategory(b.categoryId);
      await write(b.categoryId, b.fromMonth, b.amountCents, b.carryOver);
    },
    async remove(categoryId, fromMonth) {
      const month = parseOrThrow(isoMonth, fromMonth);
      const rows = await db.query<{ n: number }>(
        'SELECT count(*) AS n FROM budgets WHERE id = ? AND deleted_at IS NULL',
        [budgetId(categoryId)],
      );
      if (!rows[0]?.n) throw new DomainError('not_found', 'Budget not found');
      await write(categoryId, month, null, false);
    },
    async spent(from, to) {
      return db.query<SpentByCategory>(
        `SELECT category_id AS categoryId, substr(date, 1, 7) AS month, SUM(amount_cents) AS cents
         FROM transactions
         WHERE deleted_at IS NULL AND type = 'expense' AND recurring_id IS NULL AND date BETWEEN ? AND ?
         GROUP BY 1, 2`,
        [`${from}-01`, endOfMonth(`${to}-01`)],
      );
    },
  };
}
