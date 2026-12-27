import { isUniqueViolation } from '../../driver';
import { u, type RepoContext } from '../context';
import { DomainError } from '@/domain/errors';
import { newId } from '@/domain/ids';
import type { MoneyCategoryRepository } from '@/domain/repositories';
import { newMoneyCategorySchema, parseOrThrow } from '@/domain/schemas';
import type { MoneyCategory, MoneyCategoryKind } from '@/domain/types';

interface MoneyCategoryRow {
  id: string;
  name: string;
  kind: MoneyCategoryKind;
  sort_order: number;
  is_default: number;
  archived_at: string | null;
  created_at: string;
  updated_at: string;
}

const toCategory = (r: MoneyCategoryRow): MoneyCategory => ({
  id: r.id,
  name: r.name,
  kind: r.kind,
  sortOrder: r.sort_order,
  isDefault: r.is_default === 1,
  archivedAt: u(r.archived_at),
  createdAt: r.created_at,
  updatedAt: r.updated_at,
});

const duplicate = (name: string, kind: MoneyCategoryKind) =>
  new DomainError('conflict', `An ${kind} category named "${name}" already exists`);

/** Spending categories (MNY-10): their own list, apart from the life categories. */
export function createMoneyCategoryRepository(ctx: RepoContext): MoneyCategoryRepository {
  const { db } = ctx;
  const get = async (id: string) => {
    const rows = await db.query<MoneyCategoryRow>(
      'SELECT * FROM money_categories WHERE id = ? AND deleted_at IS NULL',
      [id],
    );
    return rows[0] ? toCategory(rows[0]) : null;
  };
  const setArchived = async (id: string, archived: boolean) => {
    const now = ctx.now();
    await db.execute(
      'UPDATE money_categories SET archived_at = ?, updated_at = ? WHERE id = ? AND deleted_at IS NULL',
      [archived ? now : null, now, id],
    );
  };

  return {
    async list({ includeArchived = false } = {}) {
      const rows = await db.query<MoneyCategoryRow>(
        `SELECT * FROM money_categories WHERE deleted_at IS NULL ${includeArchived ? '' : 'AND archived_at IS NULL'}
         ORDER BY sort_order, name COLLATE NOCASE`,
      );
      return rows.map(toCategory);
    },
    async create(input) {
      const c = parseOrThrow(newMoneyCategorySchema, input);
      const now = ctx.now();
      const id = newId();
      try {
        await db.execute(
          `INSERT INTO money_categories (id, name, kind, sort_order, created_at, updated_at)
           VALUES (?, ?, ?, (SELECT coalesce(max(sort_order), 0) + 1 FROM money_categories), ?, ?)`,
          [id, c.name, c.kind, now, now],
        );
      } catch (e) {
        if (isUniqueViolation(e)) throw duplicate(c.name, c.kind);
        throw e;
      }
      return (await get(id))!;
    },
    async rename(id, name) {
      const current = await get(id);
      if (!current) throw new DomainError('not_found', 'Category not found');
      const c = parseOrThrow(newMoneyCategorySchema, { name, kind: current.kind });
      try {
        await db.execute('UPDATE money_categories SET name = ?, updated_at = ? WHERE id = ?', [
          c.name,
          ctx.now(),
          id,
        ]);
      } catch (e) {
        if (isUniqueViolation(e)) throw duplicate(c.name, c.kind);
        throw e;
      }
      return (await get(id))!;
    },
    async reorder(ids) {
      const now = ctx.now();
      await db.transaction(
        ids.map((id, i) => ({
          sql: 'UPDATE money_categories SET sort_order = ?, updated_at = ? WHERE id = ?',
          params: [i + 1, now, id],
        })),
      );
    },
    archive: (id) => setArchived(id, true),
    restore: (id) => setArchived(id, false),
    async usage(id) {
      const rows = await db.query<{ n: number }>(
        'SELECT count(*) AS n FROM transactions WHERE deleted_at IS NULL AND category_id = ?',
        [id],
      );
      return rows[0]?.n ?? 0;
    },
    async remove(id) {
      const now = ctx.now();
      await db.transaction([
        {
          sql: 'UPDATE transactions SET category_id = NULL, updated_at = ? WHERE category_id = ? AND deleted_at IS NULL',
          params: [now, id],
        },
        {
          sql: 'UPDATE recurring_items SET category_id = NULL, updated_at = ? WHERE category_id = ? AND deleted_at IS NULL',
          params: [now, id],
        },
        {
          sql: `UPDATE budget_months SET deleted_at = ?, updated_at = ?
                WHERE deleted_at IS NULL AND budget_id IN (SELECT id FROM budgets WHERE category_id = ?)`,
          params: [now, now, id],
        },
        {
          sql: 'UPDATE budgets SET deleted_at = ?, updated_at = ? WHERE category_id = ? AND deleted_at IS NULL',
          params: [now, now, id],
        },
        {
          sql: 'UPDATE money_categories SET deleted_at = ?, updated_at = ? WHERE id = ? AND deleted_at IS NULL',
          params: [now, now, id],
        },
      ]);
    },
  };
}
