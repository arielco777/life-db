import { isUniqueViolation } from '../../driver';
import { n, u, type RepoContext } from '../context';
import { AccountInUseError, DomainError } from '@/domain/errors';
import { newId } from '@/domain/ids';
import type { AccountRepository } from '@/domain/repositories';
import { newAccountSchema, parseOrThrow } from '@/domain/schemas';
import type { Account, AccountKind } from '@/domain/types';

interface AccountRow {
  id: string;
  name: string;
  kind: AccountKind;
  opening_balance_cents: number;
  opening_date: string;
  note: string | null;
  sort_order: number;
  archived_at: string | null;
  created_at: string;
  updated_at: string;
}

const toAccount = (r: AccountRow): Account => ({
  id: r.id,
  name: r.name,
  kind: r.kind,
  openingBalanceCents: r.opening_balance_cents,
  openingDate: r.opening_date,
  note: u(r.note),
  sortOrder: r.sort_order,
  archivedAt: u(r.archived_at),
  createdAt: r.created_at,
  updatedAt: r.updated_at,
});

const duplicate = (name: string) => new DomainError('conflict', `An account named "${name}" already exists`);
const blank = (s: string | undefined) => (s ? s : undefined);

/** Accounts (MNY-3..5). Balances are computed in SQL, never stored (NFR-38). */
export function createAccountRepository(ctx: RepoContext): AccountRepository {
  const { db } = ctx;
  const get = async (id: string) => {
    const rows = await db.query<AccountRow>('SELECT * FROM accounts WHERE id = ? AND deleted_at IS NULL', [
      id,
    ]);
    return rows[0] ? toAccount(rows[0]) : null;
  };
  const setArchived = async (id: string, archived: boolean) => {
    const now = ctx.now();
    await db.execute(
      'UPDATE accounts SET archived_at = ?, updated_at = ? WHERE id = ? AND deleted_at IS NULL',
      [archived ? now : null, now, id],
    );
  };
  const usage = async (id: string) => {
    const rows = await db.query<{ n: number }>(
      `SELECT (SELECT count(*) FROM transactions
                WHERE deleted_at IS NULL AND (account_id = ? OR to_account_id = ?))
            + (SELECT count(*) FROM recurring_items WHERE deleted_at IS NULL AND account_id = ?) AS n`,
      [id, id, id],
    );
    return rows[0]?.n ?? 0;
  };

  return {
    async list({ includeArchived = false } = {}) {
      const rows = await db.query<AccountRow>(
        `SELECT * FROM accounts WHERE deleted_at IS NULL ${includeArchived ? '' : 'AND archived_at IS NULL'}
         ORDER BY sort_order, name COLLATE NOCASE`,
      );
      return rows.map(toAccount);
    },
    get,
    async create(input) {
      const a = parseOrThrow(newAccountSchema, {
        ...input,
        openingDate: input.openingDate ?? (await ctx.today()),
      });
      const now = ctx.now();
      const id = newId();
      try {
        await db.execute(
          `INSERT INTO accounts (id, name, kind, opening_balance_cents, opening_date, note, sort_order, created_at, updated_at)
           VALUES (?, ?, ?, ?, ?, ?, (SELECT coalesce(max(sort_order), 0) + 1 FROM accounts), ?, ?)`,
          [id, a.name, a.kind, a.openingBalanceCents, a.openingDate, n(blank(a.note)), now, now],
        );
      } catch (e) {
        if (isUniqueViolation(e)) throw duplicate(a.name);
        throw e;
      }
      return (await get(id))!;
    },
    async update(id, patch) {
      const current = await get(id);
      if (!current) throw new DomainError('not_found', 'Account not found');
      const merged = { ...current, ...patch };
      const a = parseOrThrow(newAccountSchema, {
        name: merged.name,
        kind: merged.kind,
        openingBalanceCents: merged.openingBalanceCents,
        openingDate: merged.openingDate,
        note: merged.note ?? undefined,
      });
      try {
        await db.execute(
          `UPDATE accounts SET name = ?, kind = ?, opening_balance_cents = ?, opening_date = ?, note = ?, updated_at = ?
           WHERE id = ?`,
          [a.name, a.kind, a.openingBalanceCents, a.openingDate, n(blank(a.note)), ctx.now(), id],
        );
      } catch (e) {
        if (isUniqueViolation(e)) throw duplicate(a.name);
        throw e;
      }
      return (await get(id))!;
    },
    async reorder(ids) {
      const now = ctx.now();
      await db.transaction(
        ids.map((id, i) => ({
          sql: 'UPDATE accounts SET sort_order = ?, updated_at = ? WHERE id = ?',
          params: [i + 1, now, id],
        })),
      );
    },
    archive: (id) => setArchived(id, true),
    restore: (id) => setArchived(id, false),
    usage,
    async remove(id) {
      if ((await usage(id)) > 0) throw new AccountInUseError();
      const now = ctx.now();
      await db.execute(
        'UPDATE accounts SET deleted_at = ?, updated_at = ? WHERE id = ? AND deleted_at IS NULL',
        [now, now, id],
      );
    },
    async balances() {
      // Each transaction moves money on one or two sides; only moves on or after the
      // account's starting date count (MNY-4).
      const rows = await db.query<{ id: string; balance: number }>(
        `WITH moves AS (
           SELECT account_id AS account, date,
                  CASE type WHEN 'income' THEN amount_cents ELSE -amount_cents END AS delta
             FROM transactions WHERE deleted_at IS NULL
           UNION ALL
           SELECT to_account_id, date, amount_cents
             FROM transactions WHERE deleted_at IS NULL AND to_account_id IS NOT NULL
         )
         SELECT a.id, a.opening_balance_cents + coalesce(sum(m.delta), 0) AS balance
           FROM accounts a
           LEFT JOIN moves m ON m.account = a.id AND m.date >= a.opening_date
          WHERE a.deleted_at IS NULL
          GROUP BY a.id`,
      );
      return new Map(rows.map((r) => [r.id, r.balance]));
    },
  };
}
