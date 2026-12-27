import type { SqlParam } from '../../driver';
import { n, u, type RepoContext } from '../context';
import { DomainError } from '@/domain/errors';
import { newId } from '@/domain/ids';
import type { NewTransaction, TransactionFilters, TransactionRepository } from '@/domain/repositories';
import { newTransactionSchema, parseOrThrow } from '@/domain/schemas';
import { endOfMonth } from '@/domain/services/dates';
import type { Transaction, TransactionType } from '@/domain/types';

export interface TransactionRow {
  id: string;
  type: TransactionType;
  amount_cents: number;
  date: string;
  account_id: string;
  to_account_id: string | null;
  category_id: string | null;
  recurring_id: string | null;
  description: string | null;
  note: string | null;
  created_at: string;
  updated_at: string;
}

export const toTransaction = (r: TransactionRow): Transaction => ({
  id: r.id,
  type: r.type,
  amountCents: r.amount_cents,
  date: r.date,
  accountId: r.account_id,
  toAccountId: u(r.to_account_id),
  categoryId: u(r.category_id),
  recurringId: u(r.recurring_id),
  description: u(r.description),
  note: u(r.note),
  createdAt: r.created_at,
  updatedAt: r.updated_at,
});

const blank = (s: string | undefined) => (s ? s : undefined);

/**
 * Validates a transaction against the rules and the data (MNY-6): the shape, a date no
 * later than today, accounts that exist, and a category and recurring item of its type.
 * Archived accounts and categories, and stopped or deleted items, are allowed: a recorded
 * item or an edited transaction keeps what it has (design §2.3).
 */
export async function checkTransaction(ctx: RepoContext, input: unknown): Promise<NewTransaction> {
  const t = parseOrThrow(newTransactionSchema, input);
  if (t.date > (await ctx.today()))
    throw new DomainError('validation', 'date: A transaction can’t be after today');
  const ids = [t.accountId, ...(t.toAccountId ? [t.toAccountId] : [])];
  const accounts = await ctx.db.query<{ id: string }>(
    `SELECT id FROM accounts WHERE deleted_at IS NULL AND id IN (${ids.map(() => '?').join(', ')})`,
    ids,
  );
  if (accounts.length !== new Set(ids).size)
    throw new DomainError('validation', 'accountId: Account not found');
  if (t.categoryId) {
    const [c] = await ctx.db.query<{ kind: string }>(
      'SELECT kind FROM money_categories WHERE id = ? AND deleted_at IS NULL',
      [t.categoryId],
    );
    if (!c) throw new DomainError('validation', 'categoryId: Category not found');
    if (c.kind !== t.type) throw new DomainError('validation', `categoryId: Pick an ${t.type} category`);
  }
  if (t.recurringId) {
    const [r] = await ctx.db.query<{ type: string }>('SELECT type FROM recurring_items WHERE id = ?', [
      t.recurringId,
    ]);
    if (!r) throw new DomainError('validation', 'recurringId: Recurring item not found');
    if (r.type !== t.type)
      throw new DomainError('validation', `recurringId: Pick an ${t.type} recurring item`);
  }
  return { ...t, description: blank(t.description), note: blank(t.note) };
}

/**
 * The INSERT for a checked transaction. With a `guard` (an SQL condition and its
 * parameters), the row is only inserted when the condition holds.
 */
export function insertTransaction(
  id: string,
  t: NewTransaction,
  now: string,
  guard?: { sql: string; params: SqlParam[] },
): { sql: string; params: SqlParam[] } {
  const values = '?, ?, ?, ?, ?, ?, ?, ?, ?, ?, ?, ?';
  return {
    sql: `INSERT INTO transactions (id, type, amount_cents, date, account_id, to_account_id, category_id,
            recurring_id, description, note, created_at, updated_at)
          ${guard ? `SELECT ${values} WHERE ${guard.sql}` : `VALUES (${values})`}`,
    params: [
      id,
      t.type,
      t.amountCents,
      t.date,
      t.accountId,
      n(t.toAccountId),
      n(t.categoryId),
      n(t.recurringId),
      n(t.description),
      n(t.note),
      now,
      now,
      ...(guard?.params ?? []),
    ],
  };
}

const monthRange = (month: string) => [`${month}-01`, endOfMonth(`${month}-01`)] as const;
/** `%` and `_` in the search text are matched literally. */
const likeText = (text: string) => `%${text.replace(/[\\%_]/g, (c) => `\\${c}`)}%`;

function where(f: TransactionFilters): { sql: string; params: SqlParam[] } {
  const parts = ['deleted_at IS NULL'];
  const params: SqlParam[] = [];
  if (f.month) {
    parts.push('date BETWEEN ? AND ?');
    params.push(...monthRange(f.month));
  }
  if (f.from) {
    parts.push('date >= ?');
    params.push(f.from);
  }
  if (f.to) {
    parts.push('date <= ?');
    params.push(f.to);
  }
  if (f.accountId) {
    parts.push('(account_id = ? OR to_account_id = ?)');
    params.push(f.accountId, f.accountId);
  }
  if (f.type) {
    parts.push('type = ?');
    params.push(f.type);
  }
  if (f.categoryId === 'none') parts.push("category_id IS NULL AND type <> 'transfer'");
  else if (f.categoryId) {
    parts.push('category_id = ?');
    params.push(f.categoryId);
  }
  if (f.spending === 'recurring') parts.push("recurring_id IS NOT NULL AND type <> 'transfer'");
  if (f.spending === 'other') parts.push("recurring_id IS NULL AND type <> 'transfer'");
  const text = f.text?.trim();
  if (text) {
    parts.push("(description LIKE ? ESCAPE '\\' OR note LIKE ? ESCAPE '\\')");
    params.push(likeText(text), likeText(text));
  }
  return { sql: parts.join(' AND '), params };
}

/** Transactions (MNY-6..9, MNY-11, MNY-12, MNY-18). Totals are SQL sums (NFR-38). */
export function createTransactionRepository(ctx: RepoContext): TransactionRepository {
  const { db } = ctx;
  const get = async (id: string) => {
    const rows = await db.query<TransactionRow>(
      'SELECT * FROM transactions WHERE id = ? AND deleted_at IS NULL',
      [id],
    );
    return rows[0] ? toTransaction(rows[0]) : null;
  };

  return {
    async list(filters, { limit, offset }) {
      const w = where(filters);
      const rows = await db.query<TransactionRow>(
        `SELECT * FROM transactions WHERE ${w.sql} ORDER BY date DESC, id DESC LIMIT ? OFFSET ?`,
        [...w.params, limit, offset],
      );
      const [count] = await db.query<{ n: number }>(
        `SELECT count(*) AS n FROM transactions WHERE ${w.sql}`,
        w.params,
      );
      return { rows: rows.map(toTransaction), total: count?.n ?? 0 };
    },
    get,
    async create(input) {
      const t = await checkTransaction(ctx, input);
      const id = newId();
      const ins = insertTransaction(id, t, ctx.now());
      await db.execute(ins.sql, ins.params);
      return (await get(id))!;
    },
    async update(id, patch) {
      const current = await get(id);
      if (!current) throw new DomainError('not_found', 'Transaction not found');
      const merged: Record<string, unknown> = { ...current, ...patch };
      for (const k of Object.keys(merged)) if (merged[k] === null) delete merged[k];
      const t = await checkTransaction(ctx, {
        type: merged.type,
        amountCents: merged.amountCents,
        date: merged.date,
        accountId: merged.accountId,
        toAccountId: merged.toAccountId,
        categoryId: merged.categoryId,
        recurringId: merged.recurringId,
        description: merged.description,
        note: merged.note,
      });
      await db.execute(
        `UPDATE transactions SET type = ?, amount_cents = ?, date = ?, account_id = ?, to_account_id = ?,
           category_id = ?, recurring_id = ?, description = ?, note = ?, updated_at = ?
         WHERE id = ? AND deleted_at IS NULL`,
        [
          t.type,
          t.amountCents,
          t.date,
          t.accountId,
          n(t.toAccountId),
          n(t.categoryId),
          n(t.recurringId),
          n(t.description),
          n(t.note),
          ctx.now(),
          id,
        ],
      );
      return (await get(id))!;
    },
    async remove(id) {
      const now = ctx.now();
      await db.execute(
        'UPDATE transactions SET deleted_at = ?, updated_at = ? WHERE id = ? AND deleted_at IS NULL',
        [now, now, id],
      );
    },
    async monthTotals(from, to) {
      const rows = await db.query<{ month: string; income: number; recurring: number; other: number }>(
        `SELECT substr(date, 1, 7) AS month,
                coalesce(sum(CASE WHEN type = 'income' THEN amount_cents END), 0) AS income,
                coalesce(sum(CASE WHEN type = 'expense' AND recurring_id IS NOT NULL THEN amount_cents END), 0) AS recurring,
                coalesce(sum(CASE WHEN type = 'expense' AND recurring_id IS NULL THEN amount_cents END), 0) AS other
           FROM transactions
          WHERE deleted_at IS NULL AND type <> 'transfer' AND date BETWEEN ? AND ?
          GROUP BY month ORDER BY month`,
        [`${from}-01`, endOfMonth(`${to}-01`)],
      );
      return rows.map((r) => ({
        month: r.month,
        incomeCents: r.income,
        recurringExpenseCents: r.recurring,
        otherExpenseCents: r.other,
      }));
    },
    async categoryTotals(month) {
      const rows = await db.query<{ kind: 'expense' | 'income'; category_id: string | null; cents: number }>(
        `SELECT type AS kind, category_id, sum(amount_cents) AS cents
           FROM transactions
          WHERE deleted_at IS NULL AND type <> 'transfer' AND date BETWEEN ? AND ?
          GROUP BY type, category_id ORDER BY cents DESC`,
        [...monthRange(month)],
      );
      return rows.map((r) => ({ kind: r.kind, categoryId: r.category_id, cents: r.cents }));
    },
    async recurringTotals(month) {
      const rows = await db.query<{ recurring_id: string; cents: number }>(
        `SELECT recurring_id, sum(amount_cents) AS cents
           FROM transactions
          WHERE deleted_at IS NULL AND type = 'expense' AND recurring_id IS NOT NULL AND date BETWEEN ? AND ?
          GROUP BY recurring_id ORDER BY cents DESC`,
        [...monthRange(month)],
      );
      return rows.map((r) => ({ recurringId: r.recurring_id, cents: r.cents }));
    },
    async forAccount(accountId, { limit, offset }) {
      // The running balance counts, oldest first, the moves on or after the starting date.
      const rows = await db.query<TransactionRow & { balance_after: number }>(
        `WITH a AS (SELECT opening_balance_cents AS opening, opening_date FROM accounts WHERE id = ?),
              t AS (SELECT transactions.*,
                           CASE WHEN type = 'transfer' AND to_account_id = ? THEN amount_cents
                                WHEN type = 'income' THEN amount_cents
                                ELSE -amount_cents END AS delta
                      FROM transactions
                     WHERE deleted_at IS NULL AND (account_id = ? OR to_account_id = ?)),
              r AS (SELECT t.*, (SELECT opening FROM a)
                           + sum(CASE WHEN t.date >= (SELECT opening_date FROM a) THEN delta ELSE 0 END)
                             OVER (ORDER BY t.date, t.id ROWS UNBOUNDED PRECEDING) AS balance_after
                      FROM t)
         SELECT * FROM r ORDER BY date DESC, id DESC LIMIT ? OFFSET ?`,
        [accountId, accountId, accountId, accountId, limit, offset],
      );
      const [count] = await db.query<{ n: number }>(
        'SELECT count(*) AS n FROM transactions WHERE deleted_at IS NULL AND (account_id = ? OR to_account_id = ?)',
        [accountId, accountId],
      );
      return {
        rows: rows.map((r) => ({ ...toTransaction(r), balanceAfter: r.balance_after })),
        total: count?.n ?? 0,
      };
    },
    async firstDate() {
      const [r] = await db.query<{ d: string | null }>(
        'SELECT min(date) AS d FROM transactions WHERE deleted_at IS NULL',
      );
      return r?.d ?? null;
    },
  };
}
