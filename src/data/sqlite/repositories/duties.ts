import type { SqlStatement } from '../../driver';
import type { RepoContext } from '../context';
import { DomainError } from '@/domain/errors';
import { naturalId, newId } from '@/domain/ids';
import type { DutyRepository } from '@/domain/repositories';
import { dutyTitleSchema, MAX_DUTIES_PER_DAY, parseOrThrow } from '@/domain/schemas';
import { isISODate } from '@/domain/services/clock';
import { countsFor, isOpen } from '@/domain/services/duties';
import { WEEKDAYS, type Duty, type DutyCheck, type Weekday } from '@/domain/types';

interface DutyRow {
  id: string;
  weekday: Weekday;
  title: string;
  sort_order: number;
  counts_from: string;
  created_at: string;
  updated_at: string;
}

const toDuty = (r: DutyRow): Duty => ({
  id: r.id,
  weekday: r.weekday,
  title: r.title,
  sortOrder: r.sort_order,
  countsFrom: r.counts_from,
  createdAt: r.created_at,
  updatedAt: r.updated_at,
});

export const dutyCheckId = (dutyId: string, date: string) => naturalId('duty_check', dutyId, date);

const WEEKDAY_ORDER = `CASE weekday ${WEEKDAYS.map((d, i) => `WHEN '${d}' THEN ${i}`).join(' ')} END`;

/** Duties (V1.6 design §2.3). Deletes are soft underneath, so merges and sync can carry them. */
export function createDutyRepository(ctx: RepoContext): DutyRepository {
  const { db } = ctx;
  const requireWeekday = (w: string) => {
    if (!(WEEKDAYS as readonly string[]).includes(w))
      throw new DomainError('validation', `Invalid weekday: ${w}`);
  };
  const requireDate = (d: string) => {
    if (!isISODate(d)) throw new DomainError('validation', `Invalid date: ${d}`);
  };
  const dayOf = async (weekday: Weekday) =>
    (
      await db.query<DutyRow>(
        'SELECT * FROM duties WHERE weekday = ? AND deleted_at IS NULL ORDER BY sort_order, created_at',
        [weekday],
      )
    ).map(toDuty);
  /** Soft-deletes duties and their checks (DUTY-4, like HAB-9). */
  const removeStatements = (ids: string[], now: string): SqlStatement[] =>
    ids.flatMap((id) => [
      {
        sql: 'UPDATE duty_checks SET deleted_at = ?, updated_at = ? WHERE duty_id = ? AND deleted_at IS NULL',
        params: [now, now, id],
      },
      {
        sql: 'UPDATE duties SET deleted_at = ?, updated_at = ? WHERE id = ? AND deleted_at IS NULL',
        params: [now, now, id],
      },
    ]);

  return {
    async list() {
      const rows = await db.query<DutyRow>(
        `SELECT * FROM duties WHERE deleted_at IS NULL ORDER BY ${WEEKDAY_ORDER}, sort_order, created_at`,
      );
      return rows.map(toDuty);
    },

    async saveDay(weekday, items, today) {
      requireWeekday(weekday);
      requireDate(today);
      // Empty lines are ignored (DUTY-1).
      const wanted = items
        .map((i) => ({ id: i.id, title: i.title.trim() }))
        .filter((i) => i.title !== '')
        .map((i) => ({ ...i, title: parseOrThrow(dutyTitleSchema, i.title) }));
      if (wanted.length > MAX_DUTIES_PER_DAY)
        throw new DomainError('validation', `A day can hold at most ${MAX_DUTIES_PER_DAY} duties.`);
      const current = await dayOf(weekday);
      const byId = new Map(current.map((d) => [d.id, d]));
      for (const w of wanted)
        if (w.id && !byId.has(w.id)) throw new DomainError('not_found', 'That duty no longer exists.');

      const now = ctx.now();
      const stmts: SqlStatement[] = [];
      wanted.forEach((w, i) => {
        const existing = w.id ? byId.get(w.id) : undefined;
        if (!existing) {
          stmts.push({
            sql: `INSERT INTO duties (id, weekday, title, sort_order, counts_from, created_at, updated_at)
                  VALUES (?, ?, ?, ?, ?, ?, ?)`,
            params: [newId(), weekday, w.title, i, today, now, now],
          });
        } else if (existing.title !== w.title || existing.sortOrder !== i) {
          stmts.push({
            sql: 'UPDATE duties SET title = ?, sort_order = ?, updated_at = ? WHERE id = ?',
            params: [w.title, i, now, existing.id],
          });
        }
      });
      const keep = new Set(wanted.map((w) => w.id).filter(Boolean));
      stmts.push(
        ...removeStatements(
          current.filter((d) => !keep.has(d.id)).map((d) => d.id),
          now,
        ),
      );
      if (stmts.length) await db.transaction(stmts);
      return dayOf(weekday);
    },

    async moveDay(from, to, today) {
      requireWeekday(from);
      requireWeekday(to);
      requireDate(today);
      if (from === to) return;
      const [moving, target] = await Promise.all([dayOf(from), dayOf(to)]);
      if (moving.length === 0) return;
      if (target.length + moving.length > MAX_DUTIES_PER_DAY)
        throw new DomainError('validation', `A day can hold at most ${MAX_DUTIES_PER_DAY} duties.`);
      const now = ctx.now();
      // Moved duties start fresh on their new day (DUTY-3): they count from today.
      await db.transaction(
        moving.map((d, i) => ({
          sql: 'UPDATE duties SET weekday = ?, sort_order = ?, counts_from = ?, updated_at = ? WHERE id = ?',
          params: [to, target.length + i, today, now, d.id],
        })),
      );
    },

    async deleteDay(weekday) {
      requireWeekday(weekday);
      const ids = (await dayOf(weekday)).map((d) => d.id);
      if (ids.length) await db.transaction(removeStatements(ids, ctx.now()));
    },

    async checks(from, to) {
      requireDate(from);
      requireDate(to);
      const rows = await db.query<{ duty_id: string; date: string; checked_on: string }>(
        `SELECT c.duty_id, c.date, c.checked_on FROM duty_checks c JOIN duties d ON d.id = c.duty_id
         WHERE c.deleted_at IS NULL AND d.deleted_at IS NULL AND c.date BETWEEN ? AND ?
         ORDER BY c.date, c.duty_id`,
        [from, to],
      );
      return rows.map((r): DutyCheck => ({ dutyId: r.duty_id, date: r.date, checkedOn: r.checked_on }));
    },

    async setCheck(dutyId, date, checked, today) {
      requireDate(date);
      requireDate(today);
      const rows = await db.query<DutyRow>('SELECT * FROM duties WHERE id = ? AND deleted_at IS NULL', [
        dutyId,
      ]);
      if (!rows[0]) throw new DomainError('not_found', 'That duty no longer exists.');
      const duty = toDuty(rows[0]);
      if (!countsFor(duty, date))
        throw new DomainError('validation', `This duty isn’t on ${date === today ? 'today' : 'that day'}.`);
      // Checked here too, so a page left open past midnight can't write a closed day (DUTY-7).
      if (!isOpen(date, today))
        throw new DomainError(
          'validation',
          date > today
            ? 'A duty can’t be checked before its day.'
            : 'That day is closed and can no longer change.',
        );
      const now = ctx.now();
      const id = dutyCheckId(dutyId, date);
      if (checked) {
        // Revives an unchecked (soft-deleted) row; an already-checked one keeps its checkedOn.
        await db.execute(
          `INSERT INTO duty_checks (id, duty_id, date, checked_on, created_at, updated_at)
           VALUES (?, ?, ?, ?, ?, ?)
           ON CONFLICT(id) DO UPDATE SET
             checked_on = CASE WHEN duty_checks.deleted_at IS NULL THEN duty_checks.checked_on ELSE excluded.checked_on END,
             updated_at = CASE WHEN duty_checks.deleted_at IS NULL THEN duty_checks.updated_at ELSE excluded.updated_at END,
             deleted_at = NULL`,
          [id, dutyId, date, today, now, now],
        );
      } else {
        await db.execute(
          'UPDATE duty_checks SET deleted_at = ?, updated_at = ? WHERE id = ? AND deleted_at IS NULL',
          [now, now, id],
        );
      }
    },
  };
}
