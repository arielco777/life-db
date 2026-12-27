import type { SqlParam, SqlStatement } from '../../driver';
import { n, placeholders, u, type RepoContext } from '../context';
import { accountGoalSeries } from '@/domain/services/accountGoal';
import { addDays } from '@/domain/services/dates';
import { clearTagsStatement, loadTagIds, setTagsStatements } from './tags';
import { DomainError } from '@/domain/errors';
import { naturalId, newId } from '@/domain/ids';
import type { GoalFilter, GoalRepository, NewGoal } from '@/domain/repositories';
import { isoMonth, newGoalSchema, newMilestoneSchema, parseOrThrow } from '@/domain/schemas';
import type { Goal, GoalProgressPoint, ISODate, ISOMonth, Milestone, UUID } from '@/domain/types';

interface GoalRow {
  id: string;
  title: string;
  description: string | null;
  category_id: string | null;
  priority: Goal['priority'];
  status: Goal['status'];
  progress_mode: Goal['progressMode'];
  progress_manual: number | null;
  progress_current: number | null;
  progress_target: number | null;
  progress_unit: string | null;
  start_date: string | null;
  target_date: string | null;
  completed_at: string | null;
  sort_order: number;
  created_at: string;
  updated_at: string;
}

interface MilestoneRow {
  id: string;
  goal_id: string;
  title: string;
  target_date: string | null;
  completed_at: string | null;
  sort_order: number;
  created_at: string;
  updated_at: string;
}

const toMilestone = (r: MilestoneRow): Milestone => ({
  id: r.id,
  goalId: r.goal_id,
  title: r.title,
  targetDate: u(r.target_date),
  completedAt: u(r.completed_at),
  sortOrder: r.sort_order,
  createdAt: r.created_at,
  updatedAt: r.updated_at,
});

interface Links {
  milestones: Milestone[];
  habitIds: UUID[];
  months: ISOMonth[];
  tagIds: UUID[];
  accountIds: UUID[];
}

/**
 * An account-balance goal (SAV-1) is stored as a numeric goal in `$` with live goal_accounts
 * rows (V1.3.2 design §2.1): the domain sees `progressMode: 'account'`.
 */
const toGoal = (r: GoalRow, links: Links): Goal => ({
  id: r.id,
  title: r.title,
  description: u(r.description),
  categoryId: u(r.category_id),
  priority: r.priority,
  status: r.status,
  progressMode: r.progress_mode === 'numeric' && links.accountIds.length > 0 ? 'account' : r.progress_mode,
  progressManual: u(r.progress_manual),
  progressCurrent: u(r.progress_current),
  progressTarget: u(r.progress_target),
  progressUnit: u(r.progress_unit),
  startDate: u(r.start_date),
  targetDate: u(r.target_date),
  completedAt: u(r.completed_at),
  sortOrder: r.sort_order,
  ...links,
  createdAt: r.created_at,
  updatedAt: r.updated_at,
});

const COLUMNS = [
  'title',
  'description',
  'category_id',
  'priority',
  'status',
  'progress_mode',
  'progress_manual',
  'progress_current',
  'progress_target',
  'progress_unit',
  'start_date',
  'target_date',
  'completed_at',
] as const;

type ValidGoal = ReturnType<typeof validate>;

/** Validates and fills defaults. `completedAt` is decided by the caller from the status. */
function validate(input: NewGoal) {
  const g = parseOrThrow(newGoalSchema, input);
  return {
    ...g,
    description: g.description || undefined,
    progressUnit: g.progressUnit || undefined,
    priority: g.priority ?? 'medium',
    status: g.status ?? 'active',
    progressMode: g.progressMode ?? 'milestones',
    accountIds: g.progressMode === 'account' ? [...new Set(g.accountIds ?? [])] : [],
  };
}

const columnValues = (g: ValidGoal, completedAt: string | undefined): SqlParam[] => [
  g.title,
  n(g.description),
  n(g.categoryId),
  g.priority,
  g.status,
  g.progressMode === 'account' ? 'numeric' : g.progressMode,
  n(g.progressManual),
  n(g.progressCurrent),
  n(g.progressTarget),
  g.progressMode === 'account' ? '$' : n(g.progressUnit),
  n(g.startDate),
  n(g.targetDate),
  n(completedAt),
];

/** Domain Goal → NewGoal-shaped input (for patching). Links are patched separately. */
const asInput = (g: Goal): NewGoal => ({
  title: g.title,
  description: g.description,
  categoryId: g.categoryId,
  priority: g.priority,
  status: g.status,
  progressMode: g.progressMode,
  progressManual: g.progressManual,
  progressCurrent: g.progressCurrent,
  progressTarget: g.progressTarget,
  progressUnit: g.progressUnit,
  startDate: g.startDate,
  targetDate: g.targetDate,
  accountIds: g.accountIds,
});

/** Statements making the goal's live linked accounts exactly `accountIds` (SAV-1, natural IDs). */
function setAccountsStatements(now: string, goalId: UUID, accountIds: readonly UUID[]): SqlStatement[] {
  const ids = [...new Set(accountIds)];
  return [
    {
      sql: `UPDATE goal_accounts SET deleted_at = ?, updated_at = ?
            WHERE goal_id = ? AND deleted_at IS NULL
            ${ids.length ? `AND account_id NOT IN (${placeholders(ids.length)})` : ''}`,
      params: [now, now, goalId, ...ids],
    },
    ...ids.map((accountId) => ({
      sql: `INSERT INTO goal_accounts (id, goal_id, account_id, created_at, updated_at, deleted_at)
            VALUES (?, ?, ?, ?, ?, NULL)
            ON CONFLICT(id) DO UPDATE SET deleted_at = NULL, updated_at = excluded.updated_at
            WHERE goal_accounts.deleted_at IS NOT NULL`,
      params: [naturalId('goal_account', goalId, accountId), goalId, accountId, now, now],
    })),
  ];
}

/** Statements making the goal's live linked habits exactly `habitIds` (FC-5 natural IDs). */
function setHabitsStatements(now: string, goalId: UUID, habitIds: readonly UUID[]): SqlStatement[] {
  const ids = [...new Set(habitIds)];
  return [
    {
      sql: `UPDATE goal_habits SET deleted_at = ?, updated_at = ?
            WHERE goal_id = ? AND deleted_at IS NULL
            ${ids.length ? `AND habit_id NOT IN (${placeholders(ids.length)})` : ''}`,
      params: [now, now, goalId, ...ids],
    },
    ...ids.map((habitId) => ({
      sql: `INSERT INTO goal_habits (id, goal_id, habit_id, created_at, updated_at, deleted_at)
            VALUES (?, ?, ?, ?, ?, NULL)
            ON CONFLICT(id) DO UPDATE SET deleted_at = NULL, updated_at = excluded.updated_at
            WHERE goal_habits.deleted_at IS NOT NULL`,
      params: [naturalId('goal_habit', goalId, habitId), goalId, habitId, now, now],
    })),
  ];
}

/** Statements making the goal's live months exactly `months` (FC-5 natural IDs). */
function setMonthsStatements(now: string, goalId: UUID, months: readonly ISOMonth[]): SqlStatement[] {
  const list = [...new Set(months)];
  return [
    {
      sql: `UPDATE goal_months SET deleted_at = ?, updated_at = ?
            WHERE goal_id = ? AND deleted_at IS NULL
            ${list.length ? `AND month NOT IN (${placeholders(list.length)})` : ''}`,
      params: [now, now, goalId, ...list],
    },
    ...list.map((month) => ({
      sql: `INSERT INTO goal_months (id, goal_id, month, created_at, updated_at, deleted_at)
            VALUES (?, ?, ?, ?, ?, NULL)
            ON CONFLICT(id) DO UPDATE SET deleted_at = NULL, updated_at = excluded.updated_at
            WHERE goal_months.deleted_at IS NOT NULL`,
      params: [naturalId('goal_month', goalId, month), goalId, month, now, now],
    })),
  ];
}

type ProgressMode = GoalProgressPoint['mode'];

/** The amount a goal has in a progress mode, or undefined (no history in milestone mode). */
function amountIn(g: { progressCurrent?: number; progressManual?: number }, mode: ProgressMode) {
  return mode === 'numeric' ? g.progressCurrent : g.progressManual;
}

/**
 * GOAL-8: today's point for a goal and mode. The natural ID makes a later change the
 * same day update the row, and two devices' points for that day merge to one (FC-5).
 */
function progressStatement(now: string, goalId: UUID, mode: ProgressMode, date: ISODate, value: number) {
  return {
    sql: `INSERT INTO goal_progress (id, goal_id, mode, date, value, created_at, updated_at, deleted_at)
          VALUES (?, ?, ?, ?, ?, ?, ?, NULL)
          ON CONFLICT(id) DO UPDATE SET value = excluded.value, updated_at = excluded.updated_at,
            deleted_at = NULL`,
    params: [naturalId('goal_progress', goalId, mode, date), goalId, mode, date, value, now, now],
  };
}

/**
 * The point a change records, if any (design §2.3): the goal is in numeric or manual mode
 * with an amount, and either the amount changed or the goal just switched into that mode.
 */
function changedProgress(
  before: { progressMode: Goal['progressMode']; progressCurrent?: number; progressManual?: number } | null,
  after: { progressMode: Goal['progressMode']; progressCurrent?: number; progressManual?: number },
): { mode: ProgressMode; value: number } | null {
  const mode = after.progressMode;
  if (mode !== 'numeric' && mode !== 'manual') return null;
  const value = amountIn(after, mode);
  if (value === undefined) return null;
  if (before && before.progressMode === mode && amountIn(before, mode) === value) return null;
  return { mode, value };
}

interface ProgressRow {
  goal_id: string;
  mode: ProgressMode;
  date: string;
  value: number;
}
const toPoint = (r: ProgressRow): GoalProgressPoint => ({
  goalId: r.goal_id,
  mode: r.mode,
  date: r.date,
  value: r.value,
});

/** SAV-1: a savings goal's accounts must be live asset accounts (archived ones it already counts stay). */
async function requireAssetAccounts(
  ctx: RepoContext,
  accountIds: readonly UUID[],
  kept: readonly UUID[] = [],
) {
  const ids = [...new Set(accountIds)];
  if (!ids.length) return;
  const rows = await ctx.db.query<{ id: string; kind: string; archived_at: string | null }>(
    `SELECT id, kind, archived_at FROM accounts WHERE deleted_at IS NULL AND id IN (${placeholders(ids.length)})`,
    ids,
  );
  const ok = rows.filter(
    (r) => ['cash', 'checking', 'savings'].includes(r.kind) && (!r.archived_at || kept.includes(r.id)),
  );
  if (ok.length !== ids.length)
    throw new DomainError('validation', 'accountIds: Pick cash, checking or savings accounts');
}

/** Rejects habit IDs that don't exist (or are deleted), so links never dangle. */
async function requireHabits(ctx: RepoContext, habitIds: readonly UUID[]) {
  const ids = [...new Set(habitIds)];
  if (!ids.length) return;
  const rows = await ctx.db.query<{ id: string }>(
    `SELECT id FROM habits WHERE deleted_at IS NULL AND id IN (${placeholders(ids.length)})`,
    ids,
  );
  if (rows.length !== ids.length) throw new DomainError('validation', 'Unknown habit');
}

export function createGoalRepository(ctx: RepoContext): GoalRepository {
  const { db } = ctx;

  /** MNY-4 balances of the given accounts (savings goals' amounts, SAV-1), in one query. */
  const accountBalances = async (accountIds: UUID[]): Promise<Map<UUID, number>> => {
    const ids = [...new Set(accountIds)];
    if (ids.length === 0) return new Map();
    // MNY-4 balances, filtered by account in each branch so the account indexes are used.
    const rows = await db.query<{ id: string; balance: number }>(
      `SELECT a.id, a.opening_balance_cents + coalesce((
                SELECT sum(CASE type WHEN 'income' THEN amount_cents ELSE -amount_cents END)
                  FROM transactions
                 WHERE deleted_at IS NULL AND account_id = a.id AND date >= a.opening_date), 0)
              + coalesce((
                SELECT sum(amount_cents)
                  FROM transactions
                 WHERE deleted_at IS NULL AND to_account_id = a.id AND date >= a.opening_date), 0) AS balance
         FROM accounts a
        WHERE a.id IN (${placeholders(ids.length)})`,
      ids,
    );
    return new Map(rows.map((r) => [r.id, r.balance]));
  };

  /**
   * SAV-3: savings goals' balance series, from the day before they were created (or their
   * start date) so pace's window always has a real starting point.
   */
  const accountSeries = async (goals: Goal[]): Promise<GoalProgressPoint[]> => {
    const saving = goals.filter((g) => g.progressMode === 'account');
    if (saving.length === 0) return [];
    const today = await ctx.today();
    const startOf = (g: Goal) => g.startDate ?? addDays(g.createdAt.slice(0, 10), -1);
    const from = saving.map(startOf).reduce((min, d) => (d < min ? d : min));
    const ids = [...new Set(saving.flatMap((g) => g.accountIds))];
    // One query for every goal: each account's change per day after the earliest start, using
    // the account indexes (MNY-4: nothing before an account's starting date counts).
    const rows = await db.query<{ account: string; date: string; cents: number }>(
      `SELECT m.account, m.date, sum(m.delta) AS cents FROM (
         SELECT account_id AS account, date,
                CASE type WHEN 'income' THEN amount_cents ELSE -amount_cents END AS delta
           FROM transactions
          WHERE deleted_at IS NULL AND account_id IN (${placeholders(ids.length)}) AND date > ?
         UNION ALL
         SELECT to_account_id, date, amount_cents
           FROM transactions
          WHERE deleted_at IS NULL AND to_account_id IN (${placeholders(ids.length)}) AND date > ?
       ) m JOIN accounts a ON a.id = m.account AND m.date >= a.opening_date
       GROUP BY m.account, m.date`,
      [...ids, from, ...ids, from],
    );
    const out: GoalProgressPoint[] = [];
    for (const g of saving) {
      const start = startOf(g);
      const mine = new Set(g.accountIds);
      const changes = rows.filter((r) => mine.has(r.account) && r.date > start);
      out.push(...accountGoalSeries(g.id, g.accountBalanceCents ?? 0, changes, start, today));
    }
    return out;
  };

  /** Loads milestones, habit links, months and tags for many goals with one query each. */
  const hydrate = async (rows: GoalRow[]): Promise<Goal[]> => {
    if (rows.length === 0) return [];
    const ids = rows.map((r) => r.id);
    const links = new Map<UUID, Links>(
      ids.map((id) => [id, { milestones: [], habitIds: [], months: [], tagIds: [], accountIds: [] }]),
    );
    for (let i = 0; i < ids.length; i += 500) {
      const chunk = ids.slice(i, i + 500);
      const inChunk = `IN (${placeholders(chunk.length)})`;
      const [milestones, habits, months, accounts] = await Promise.all([
        db.query<MilestoneRow>(
          `SELECT * FROM goal_milestones WHERE deleted_at IS NULL AND goal_id ${inChunk}
           ORDER BY sort_order, created_at`,
          chunk,
        ),
        db.query<{ goal_id: string; habit_id: string }>(
          `SELECT gh.goal_id, gh.habit_id FROM goal_habits gh
           JOIN habits h ON h.id = gh.habit_id AND h.deleted_at IS NULL
           WHERE gh.deleted_at IS NULL AND gh.goal_id ${inChunk}
           ORDER BY h.sort_order, h.created_at`,
          chunk,
        ),
        db.query<{ goal_id: string; month: string }>(
          `SELECT goal_id, month FROM goal_months WHERE deleted_at IS NULL AND goal_id ${inChunk}
           ORDER BY month`,
          chunk,
        ),
        db.query<{ goal_id: string; account_id: string }>(
          `SELECT ga.goal_id, ga.account_id FROM goal_accounts ga
           JOIN accounts a ON a.id = ga.account_id AND a.deleted_at IS NULL
           WHERE ga.deleted_at IS NULL AND ga.goal_id ${inChunk}
           ORDER BY a.sort_order, a.name`,
          chunk,
        ),
      ]);
      for (const a of accounts) links.get(a.goal_id)?.accountIds.push(a.account_id);
      for (const m of milestones) links.get(m.goal_id)?.milestones.push(toMilestone(m));
      for (const h of habits) links.get(h.goal_id)?.habitIds.push(h.habit_id);
      for (const m of months) links.get(m.goal_id)?.months.push(m.month);
    }
    const tags = await loadTagIds(ctx, 'goal', ids);
    const balances = await accountBalances([...links.values()].flatMap((l) => l.accountIds));
    return rows.map((r) => {
      const l = links.get(r.id)!;
      const goal = toGoal(r, { ...l, tagIds: tags.get(r.id) ?? [] });
      if (goal.progressMode === 'account')
        goal.accountBalanceCents = l.accountIds.reduce((sum, a) => sum + (balances.get(a) ?? 0), 0);
      return goal;
    });
  };

  const get = async (id: UUID) => {
    const rows = await db.query<GoalRow>('SELECT * FROM goals WHERE id = ? AND deleted_at IS NULL', [id]);
    return rows[0] ? (await hydrate(rows))[0]! : null;
  };
  const requireGoal = async (id: UUID) => {
    const g = await get(id);
    if (!g) throw new DomainError('not_found', 'Goal not found');
    return g;
  };

  const getMilestone = async (id: UUID) => {
    const rows = await db.query<MilestoneRow>(
      `SELECT m.* FROM goal_milestones m JOIN goals g ON g.id = m.goal_id AND g.deleted_at IS NULL
       WHERE m.id = ? AND m.deleted_at IS NULL`,
      [id],
    );
    if (!rows[0]) throw new DomainError('not_found', 'Milestone not found');
    return toMilestone(rows[0]);
  };

  const ORDER = 'ORDER BY g.sort_order, g.created_at';

  return {
    async list(filter: GoalFilter = {}) {
      const where = ['g.deleted_at IS NULL'];
      const params: SqlParam[] = [];
      if (filter.status?.length) {
        where.push(`g.status IN (${placeholders(filter.status.length)})`);
        params.push(...filter.status);
      }
      if (filter.categoryId === null) where.push('g.category_id IS NULL');
      else if (filter.categoryId) {
        where.push('g.category_id = ?');
        params.push(filter.categoryId);
      }
      return hydrate(
        await db.query<GoalRow>(`SELECT g.* FROM goals g WHERE ${where.join(' AND ')} ${ORDER}`, params),
      );
    },
    get,
    async forMonth(month) {
      parseOrThrow(isoMonth, month);
      return hydrate(
        await db.query<GoalRow>(
          `SELECT g.* FROM goals g
           WHERE g.deleted_at IS NULL AND EXISTS (
             SELECT 1 FROM goal_months gm WHERE gm.goal_id = g.id AND gm.month = ? AND gm.deleted_at IS NULL)
           ${ORDER}`,
          [month],
        ),
      );
    },
    async forHabit(habitId) {
      return hydrate(
        await db.query<GoalRow>(
          `SELECT g.* FROM goals g
           WHERE g.deleted_at IS NULL AND EXISTS (
             SELECT 1 FROM goal_habits gh WHERE gh.goal_id = g.id AND gh.habit_id = ? AND gh.deleted_at IS NULL)
           ${ORDER}`,
          [habitId],
        ),
      );
    },
    async create(input) {
      const g = validate(input);
      await requireHabits(ctx, g.habitIds ?? []);
      await requireAssetAccounts(ctx, g.accountIds);
      const today = await ctx.today();
      const completedAt = g.status === 'completed' ? today : undefined;
      const id = newId();
      const now = ctx.now();
      const point = changedProgress(null, g);
      await db.transaction([
        {
          sql: `INSERT INTO goals (id, ${COLUMNS.join(', ')}, sort_order, created_at, updated_at)
                VALUES (?, ${placeholders(COLUMNS.length)},
                        (SELECT coalesce(max(sort_order), 0) + 1 FROM goals WHERE deleted_at IS NULL), ?, ?)`,
          params: [id, ...columnValues(g, completedAt), now, now],
        },
        ...setTagsStatements(now, 'goal', id, g.tagIds ?? []),
        ...(g.habitIds?.length ? setHabitsStatements(now, id, g.habitIds) : []),
        ...(g.months?.length ? setMonthsStatements(now, id, g.months) : []),
        ...(g.accountIds.length ? setAccountsStatements(now, id, g.accountIds) : []),
        ...(point ? [progressStatement(now, id, point.mode, today, point.value)] : []),
      ]);
      return (await get(id))!;
    },
    async update(id, patch) {
      const current = await requireGoal(id);
      const merged = { ...asInput(current) } as Record<string, unknown>;
      for (const [k, v] of Object.entries(patch)) if (v !== undefined) merged[k] = v === null ? undefined : v;
      const g = validate(merged as unknown as NewGoal);
      if (patch.habitIds) await requireHabits(ctx, patch.habitIds);
      await requireAssetAccounts(ctx, g.accountIds, current.accountIds);
      const point = changedProgress(current, g);
      const today =
        point || (g.status === 'completed' && current.status !== 'completed') ? await ctx.today() : '';
      const completedAt =
        g.status !== 'completed' ? undefined : current.status === 'completed' ? current.completedAt : today;
      const now = ctx.now();
      await db.transaction([
        {
          sql: `UPDATE goals SET ${COLUMNS.map((c) => `${c} = ?`).join(', ')}, updated_at = ? WHERE id = ?`,
          params: [...columnValues(g, completedAt), now, id],
        },
        ...(patch.tagIds !== undefined ? setTagsStatements(now, 'goal', id, patch.tagIds ?? []) : []),
        ...(patch.habitIds !== undefined ? setHabitsStatements(now, id, patch.habitIds ?? []) : []),
        ...(patch.months !== undefined ? setMonthsStatements(now, id, patch.months ?? []) : []),
        // Leaving account mode unlinks its accounts; the numeric fields stay for switching back.
        ...setAccountsStatements(now, id, g.accountIds),
        ...(point ? [progressStatement(now, id, point.mode, today, point.value)] : []),
      ]);
      return (await get(id))!;
    },
    async remove(id) {
      const now = ctx.now();
      const soft = (table: string): SqlStatement => ({
        sql: `UPDATE ${table} SET deleted_at = ?, updated_at = ? WHERE goal_id = ? AND deleted_at IS NULL`,
        params: [now, now, id],
      });
      await db.transaction([
        soft('goal_milestones'),
        soft('goal_habits'),
        soft('goal_months'),
        soft('goal_progress'),
        soft('goal_accounts'),
        clearTagsStatement(now, 'goal', id),
        {
          sql: 'UPDATE goals SET deleted_at = ?, updated_at = ? WHERE id = ? AND deleted_at IS NULL',
          params: [now, now, id],
        },
      ]);
    },
    async reorder(ids) {
      const now = ctx.now();
      await db.transaction(
        ids.map((id, i) => ({
          sql: 'UPDATE goals SET sort_order = ?, updated_at = ? WHERE id = ?',
          params: [i + 1, now, id],
        })),
      );
    },

    async addMilestone(goalId, input) {
      await requireGoal(goalId);
      const m = parseOrThrow(newMilestoneSchema, input);
      const id = newId();
      const now = ctx.now();
      await db.execute(
        `INSERT INTO goal_milestones (id, goal_id, title, target_date, sort_order, created_at, updated_at)
         VALUES (?, ?, ?, ?,
                 (SELECT coalesce(max(sort_order), 0) + 1 FROM goal_milestones
                  WHERE goal_id = ? AND deleted_at IS NULL), ?, ?)`,
        [id, goalId, m.title, n(m.targetDate), goalId, now, now],
      );
      return getMilestone(id);
    },
    async updateMilestone(id, patch) {
      const current = await getMilestone(id);
      const merged: Record<string, unknown> = { title: current.title, targetDate: current.targetDate };
      for (const [k, v] of Object.entries(patch)) if (v !== undefined) merged[k] = v === null ? undefined : v;
      const m = parseOrThrow(newMilestoneSchema, merged);
      await db.execute('UPDATE goal_milestones SET title = ?, target_date = ?, updated_at = ? WHERE id = ?', [
        m.title,
        n(m.targetDate),
        ctx.now(),
        id,
      ]);
      return getMilestone(id);
    },
    async setMilestoneDone(id, done) {
      const current = await getMilestone(id);
      if (!!current.completedAt === done) return current;
      await db.execute('UPDATE goal_milestones SET completed_at = ?, updated_at = ? WHERE id = ?', [
        done ? await ctx.today() : null,
        ctx.now(),
        id,
      ]);
      return getMilestone(id);
    },
    async reorderMilestones(goalId, ids) {
      const now = ctx.now();
      await db.transaction(
        ids.map((id, i) => ({
          sql: 'UPDATE goal_milestones SET sort_order = ?, updated_at = ? WHERE id = ? AND goal_id = ?',
          params: [i + 1, now, id, goalId],
        })),
      );
    },
    async removeMilestone(id) {
      const now = ctx.now();
      const { changes } = await db.execute(
        'UPDATE goal_milestones SET deleted_at = ?, updated_at = ? WHERE id = ? AND deleted_at IS NULL',
        [now, now, id],
      );
      if (!changes) throw new DomainError('not_found', 'Milestone not found');
    },

    async setHabits(goalId, habitIds) {
      await requireGoal(goalId);
      await requireHabits(ctx, habitIds);
      await db.transaction(setHabitsStatements(ctx.now(), goalId, habitIds));
    },
    async setMonths(goalId, months) {
      await requireGoal(goalId);
      for (const m of months) parseOrThrow(isoMonth, m);
      await db.transaction(setMonthsStatements(ctx.now(), goalId, months));
    },

    async progressHistory(goalId, mode) {
      if (mode === 'account') {
        const g = await get(goalId);
        return g ? accountSeries([g]) : [];
      }
      const rows = await db.query<ProgressRow>(
        `SELECT goal_id, mode, date, value FROM goal_progress
         WHERE goal_id = ? AND mode = ? AND deleted_at IS NULL ORDER BY date`,
        [goalId, mode],
      );
      return rows.map(toPoint);
    },
    async progressHistoryFor(goalIds) {
      const ids = [...new Set(goalIds)];
      const out: GoalProgressPoint[] = [];
      for (let i = 0; i < ids.length; i += 500) {
        const chunk = ids.slice(i, i + 500);
        const rows = await db.query<ProgressRow>(
          `SELECT goal_id, mode, date, value FROM goal_progress
           WHERE deleted_at IS NULL AND goal_id IN (${placeholders(chunk.length)})
           ORDER BY goal_id, mode, date`,
          chunk,
        );
        out.push(...rows.map(toPoint));
        const accountGoals = await hydrate(
          await db.query<GoalRow>(
            `SELECT g.* FROM goals g WHERE g.deleted_at IS NULL AND g.id IN (${placeholders(chunk.length)})
               AND EXISTS (SELECT 1 FROM goal_accounts ga WHERE ga.goal_id = g.id AND ga.deleted_at IS NULL)`,
            chunk,
          ),
        );
        out.push(...(await accountSeries(accountGoals)));
      }
      return out;
    },
  };
}
