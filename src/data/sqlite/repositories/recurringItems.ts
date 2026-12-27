import { n, u, type RepoContext } from '../context';
import { checkTransaction, insertTransaction, toTransaction, type TransactionRow } from './transactions';
import { DomainError, StaleOccurrenceError } from '@/domain/errors';
import { newId } from '@/domain/ids';
import type { NewRecurringItem, RecurringItemRepository } from '@/domain/repositories';
import { newRecurringItemSchema, parseOrThrow } from '@/domain/schemas';
import { after, isOccurrence, nextOnOrAfter } from '@/domain/services/recurring';
import type { Frequency, ISODate, RecurringItem, TransactionType } from '@/domain/types';

interface RecurringRow {
  id: string;
  name: string;
  type: TransactionType;
  amount_cents: number;
  account_id: string;
  to_account_id: string | null;
  category_id: string | null;
  frequency: Frequency;
  first_date: string;
  next_due: string;
  note: string | null;
  stopped_at: string | null;
  sort_order: number;
  created_at: string;
  updated_at: string;
  deleted_at: string | null;
}

const toItem = (r: RecurringRow): RecurringItem => ({
  id: r.id,
  name: r.name,
  type: r.type,
  amountCents: r.amount_cents,
  accountId: r.account_id,
  toAccountId: u(r.to_account_id),
  categoryId: u(r.category_id),
  frequency: r.frequency,
  firstDate: r.first_date,
  nextDue: r.next_due,
  note: u(r.note),
  stoppedAt: u(r.stopped_at),
  sortOrder: r.sort_order,
  deletedAt: u(r.deleted_at),
  createdAt: r.created_at,
  updatedAt: r.updated_at,
});

const blank = (s: string | undefined) => (s ? s : undefined);

/** Recurring items (MNY-15..17). Nothing is ever recorded without the user (design §6). */
export function createRecurringItemRepository(ctx: RepoContext): RecurringItemRepository {
  const { db } = ctx;
  const get = async (id: string) => {
    const rows = await db.query<RecurringRow>(
      'SELECT * FROM recurring_items WHERE id = ? AND deleted_at IS NULL',
      [id],
    );
    return rows[0] ? toItem(rows[0]) : null;
  };

  /** The shape, an account that exists, a category of the item's type, and a valid next due date. */
  async function check(input: unknown, nextDue: (item: NewRecurringItem) => ISODate | Promise<ISODate>) {
    const r = parseOrThrow(newRecurringItemSchema, input);
    for (const [field, id] of [
      ['accountId', r.accountId],
      ['toAccountId', r.toAccountId],
    ] as const) {
      if (!id) continue;
      const [account] = await db.query<{ id: string }>(
        'SELECT id FROM accounts WHERE id = ? AND deleted_at IS NULL',
        [id],
      );
      if (!account) throw new DomainError('validation', `${field}: Account not found`);
    }
    if (r.categoryId) {
      const [c] = await db.query<{ kind: string }>(
        'SELECT kind FROM money_categories WHERE id = ? AND deleted_at IS NULL',
        [r.categoryId],
      );
      if (!c) throw new DomainError('validation', 'categoryId: Category not found');
      if (c.kind !== r.type) throw new DomainError('validation', `categoryId: Pick an ${r.type} category`);
    }
    const due = await nextDue(r);
    if (!isOccurrence(r, due)) throw new DomainError('validation', 'nextDue: Pick a date on the schedule');
    return { ...r, nextDue: due, note: blank(r.note) };
  }

  const setStopped = async (id: string, stoppedAt: string | null, nextDue?: ISODate) => {
    const now = ctx.now();
    await db.execute(
      `UPDATE recurring_items SET stopped_at = ?, next_due = coalesce(?, next_due), updated_at = ?
       WHERE id = ? AND deleted_at IS NULL`,
      [stoppedAt, n(nextDue), now, id],
    );
  };

  return {
    async list({ includeStopped = false, includeDeleted = false } = {}) {
      const rows = await db.query<RecurringRow>(
        `SELECT * FROM recurring_items
          WHERE 1 = 1 ${includeDeleted ? '' : 'AND deleted_at IS NULL'} ${includeStopped ? '' : 'AND stopped_at IS NULL'}
          ORDER BY sort_order, name COLLATE NOCASE`,
      );
      return rows.map(toItem);
    },
    get,
    async create(input) {
      const today = await ctx.today();
      const r = await check(input, (i) => i.nextDue ?? nextOnOrAfter(i, today));
      const now = ctx.now();
      const id = newId();
      await db.execute(
        `INSERT INTO recurring_items (id, name, type, amount_cents, account_id, to_account_id, category_id, frequency,
           first_date, next_due, note, sort_order, created_at, updated_at)
         VALUES (?, ?, ?, ?, ?, ?, ?, ?, ?, ?, ?, (SELECT coalesce(max(sort_order), 0) + 1 FROM recurring_items), ?, ?)`,
        [
          id,
          r.name,
          r.type,
          r.amountCents,
          r.accountId,
          n(r.toAccountId),
          n(r.categoryId),
          r.frequency,
          r.firstDate,
          r.nextDue,
          n(r.note),
          now,
          now,
        ],
      );
      return (await get(id))!;
    },
    async update(id, patch) {
      const current = await get(id);
      if (!current) throw new DomainError('not_found', 'Recurring item not found');
      const merged: Record<string, unknown> = { ...current, ...patch };
      for (const k of Object.keys(merged)) if (merged[k] === null) delete merged[k];
      const today = await ctx.today();
      const r = await check(
        {
          name: merged.name,
          type: merged.type,
          amountCents: merged.amountCents,
          accountId: merged.accountId,
          toAccountId: merged.toAccountId,
          categoryId: merged.categoryId,
          frequency: merged.frequency,
          firstDate: merged.firstDate,
          nextDue: merged.nextDue,
          note: merged.note,
        },
        (i) => {
          // A new schedule starts again from today (MNY-15), unless a next due date was picked too.
          const moved = i.frequency !== current.frequency || i.firstDate !== current.firstDate;
          const picked = patch.nextDue && patch.nextDue !== current.nextDue;
          return moved && !picked ? nextOnOrAfter(i, today) : i.nextDue!;
        },
      );
      await db.execute(
        `UPDATE recurring_items SET name = ?, type = ?, amount_cents = ?, account_id = ?, to_account_id = ?,
           category_id = ?, frequency = ?, first_date = ?, next_due = ?, note = ?, updated_at = ?
         WHERE id = ?`,
        [
          r.name,
          r.type,
          r.amountCents,
          r.accountId,
          n(r.toAccountId),
          n(r.categoryId),
          r.frequency,
          r.firstDate,
          r.nextDue,
          n(r.note),
          ctx.now(),
          id,
        ],
      );
      return (await get(id))!;
    },
    async reorder(ids) {
      const now = ctx.now();
      await db.transaction(
        ids.map((id, i) => ({
          sql: 'UPDATE recurring_items SET sort_order = ?, updated_at = ? WHERE id = ?',
          params: [i + 1, now, id],
        })),
      );
    },
    stop: (id) => setStopped(id, ctx.now()),
    async resume(id, today) {
      const current = await get(id);
      if (!current) throw new DomainError('not_found', 'Recurring item not found');
      await setStopped(id, null, nextOnOrAfter(current, today));
    },
    async remove(id) {
      const now = ctx.now();
      await db.execute(
        'UPDATE recurring_items SET deleted_at = ?, updated_at = ? WHERE id = ? AND deleted_at IS NULL',
        [now, now, id],
      );
    },
    async usage(id) {
      const [r] = await db.query<{ n: number }>(
        'SELECT count(*) AS n FROM transactions WHERE deleted_at IS NULL AND recurring_id = ?',
        [id],
      );
      return r?.n ?? 0;
    },
    async record(id, occurrence, input) {
      const item = await get(id);
      if (!item || item.stoppedAt || item.nextDue !== occurrence) throw new StaleOccurrenceError(occurrence);
      const t = await checkTransaction(ctx, { ...input, recurringId: id });
      const txId = newId();
      const now = ctx.now();
      // Both statements are guarded by the occurrence, inside one transaction: if another
      // view recorded or skipped it in between, neither writes anything.
      const ins = insertTransaction(txId, t, now, {
        sql: `EXISTS (SELECT 1 FROM recurring_items
                       WHERE id = ? AND next_due = ? AND deleted_at IS NULL AND stopped_at IS NULL)`,
        params: [id, occurrence],
      });
      await db.transaction([
        ins,
        {
          sql: `UPDATE recurring_items SET next_due = ?, updated_at = ?
                 WHERE id = ? AND next_due = ? AND EXISTS (SELECT 1 FROM transactions WHERE id = ?)`,
          params: [after(item, occurrence), now, id, occurrence, txId],
        },
      ]);
      const [row] = await db.query<TransactionRow>('SELECT * FROM transactions WHERE id = ?', [txId]);
      if (!row) throw new StaleOccurrenceError(occurrence);
      return toTransaction(row);
    },
    async skip(id, occurrence) {
      const item = await get(id);
      if (!item) throw new StaleOccurrenceError(occurrence);
      const { changes } = await db.execute(
        `UPDATE recurring_items SET next_due = ?, updated_at = ?
          WHERE id = ? AND next_due = ? AND deleted_at IS NULL AND stopped_at IS NULL`,
        [after(item, occurrence), ctx.now(), id, occurrence],
      );
      if (changes === 0) throw new StaleOccurrenceError(occurrence);
    },
  };
}
