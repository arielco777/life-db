import { setup } from './helpers';
import { backfillGoalProgress } from '@/data/sqlite';
import { naturalId } from '@/domain/ids';
import { parseExport } from '@/domain/importFile';
import type { ExportFile } from '@/domain/transfer';

/** Progress history (V2.2 Phase 39, GOAL-8, design §2). */

type Ctx = Awaited<ReturnType<typeof setup>>;

const rows = (ctx: Ctx) =>
  ctx.db
    .prepare(
      'SELECT id, goal_id, mode, date, value, deleted_at FROM goal_progress ORDER BY goal_id, mode, date',
    )
    .all() as {
    id: string;
    goal_id: string;
    mode: string;
    date: string;
    value: number;
    deleted_at: string | null;
  }[];

const exportText = async ({ repos }: Ctx) =>
  JSON.stringify(await repos.transfer.exportAll({ appVersion: '1.2.3' }));
const exportOf = async (ctx: Ctx) => parseExport(await exportText(ctx));
const withoutDate = ({ exportedAt: _, ...rest }: ExportFile) => rest;

const books = {
  title: 'Read 20 books',
  progressMode: 'numeric',
  progressTarget: 20,
  progressUnit: 'books',
} as const;

describe('migration 5 and the startup backfill (task 39.1)', () => {
  it('adds the goal_progress table with its unique index', async () => {
    const { db } = await setup();
    const cols = (db.prepare('PRAGMA table_info(goal_progress)').all() as { name: string }[]).map(
      (c) => c.name,
    );
    expect(cols).toEqual([
      'id',
      'goal_id',
      'mode',
      'date',
      'value',
      'created_at',
      'updated_at',
      'deleted_at',
    ]);
    const index = db
      .prepare("SELECT sql FROM sqlite_master WHERE type = 'index' AND name = 'ux_goal_progress'")
      .get() as { sql: string };
    expect(index.sql).toContain('UNIQUE INDEX ux_goal_progress ON goal_progress(goal_id, mode, date)');
  });

  it('gives each numeric or manual goal with an amount one point, dated its last change, once', async () => {
    // Goals in every mode as 1.2.2 left them: no history yet (the history is cleared below).
    const ctx = await setup('2026-10-05T12:00:00');
    const { repos, clock, driver } = ctx;
    const numeric = await repos.goals.create({ ...books, progressCurrent: 7 });
    clock.set('2026-11-20T09:00:00');
    const manual = await repos.goals.create({ title: 'Garden', progressMode: 'manual', progressManual: 40 });
    const empty = await repos.goals.create({
      title: 'No amount yet',
      progressMode: 'numeric',
      progressTarget: 5,
    });
    const milestones = await repos.goals.create({ title: 'Trip' });
    await repos.goals.addMilestone(milestones.id, { title: 'Book flights' });
    const deleted = await repos.goals.create({ title: 'Gone', progressMode: 'manual', progressManual: 10 });
    await repos.goals.remove(deleted.id);
    // Moved from manual to numeric: only the current mode's amount counts.
    const moved = await repos.goals.create({ title: 'Moved', progressMode: 'manual', progressManual: 30 });
    clock.set('2026-12-01T09:00:00');
    await repos.goals.update(moved.id, { progressMode: 'numeric', progressCurrent: 3, progressTarget: 10 });

    clock.set('2026-12-09T09:00:00');
    ctx.db.prepare('DELETE FROM goal_progress').run();
    expect(await backfillGoalProgress(driver, clock)).toBe(3);

    const byGoal = Object.fromEntries(rows(ctx).map((r) => [r.goal_id, r]));
    expect(Object.keys(byGoal).sort()).toEqual([numeric.id, manual.id, moved.id].sort());
    expect(byGoal[numeric.id]).toMatchObject({
      mode: 'numeric',
      date: '2026-10-05',
      value: 7,
      deleted_at: null,
    });
    expect(byGoal[manual.id]).toMatchObject({ mode: 'manual', date: '2026-11-20', value: 40 });
    expect(byGoal[moved.id]).toMatchObject({ mode: 'numeric', date: '2026-12-01', value: 3 });
    expect(byGoal[numeric.id]!.id).toBe(naturalId('goal_progress', numeric.id, 'numeric', '2026-10-05'));
    void empty;

    // Idempotent: a second start adds nothing and changes nothing.
    const before = rows(ctx);
    expect(await backfillGoalProgress(driver, clock)).toBe(0);
    expect(rows(ctx)).toEqual(before);
    expect(await repos.goals.progressHistory(numeric.id, 'numeric')).toEqual([
      { goalId: numeric.id, mode: 'numeric', date: '2026-10-05', value: 7 },
    ]);
  });

  it('skips goals that already have a point, so new goals never need it', async () => {
    const ctx = await setup('2026-12-09T09:00:00');
    await ctx.repos.goals.create({ ...books, progressCurrent: 2 });
    expect(rows(ctx)).toHaveLength(1);
    expect(await backfillGoalProgress(ctx.driver, ctx.clock)).toBe(0);
    expect(rows(ctx)).toHaveLength(1);
  });
});

describe('recording progress in the goal repository (task 39.2)', () => {
  it('records on create and update at the logical date, one point a day, nothing for the same value', async () => {
    const ctx = await setup('2026-12-01T10:00:00');
    const { repos, clock } = ctx;
    const goal = await repos.goals.create({ ...books, progressCurrent: 7 });
    expect(await repos.goals.progressHistory(goal.id, 'numeric')).toEqual([
      { goalId: goal.id, mode: 'numeric', date: '2026-12-01', value: 7 },
    ]);

    clock.set('2026-12-03T10:00:00');
    await repos.goals.update(goal.id, { progressCurrent: 8 });
    clock.advance(60_000);
    await repos.goals.update(goal.id, { progressCurrent: 9 }); // same day: the last one stays
    // Before 4 a.m. it is still the 3rd (SET-4).
    clock.set('2026-12-04T03:30:00');
    await repos.goals.update(goal.id, { progressCurrent: 10 });
    const sameDay = rows(ctx);

    clock.set('2026-12-05T10:00:00');
    await repos.goals.update(goal.id, { progressCurrent: 10 }); // unchanged
    await repos.goals.update(goal.id, { title: 'Read 20 novels' }); // no amount change
    expect(rows(ctx)).toEqual(sameDay);
    expect((await repos.goals.progressHistory(goal.id, 'numeric')).map((p) => [p.date, p.value])).toEqual([
      ['2026-12-01', 7],
      ['2026-12-03', 10],
    ]);
  });

  it('records nothing for milestone goals or goals without an amount', async () => {
    const ctx = await setup('2026-12-01T10:00:00');
    const { repos } = ctx;
    const trip = await repos.goals.create({ title: 'Trip' });
    await repos.goals.addMilestone(trip.id, { title: 'Flights' });
    const empty = await repos.goals.create({ title: 'Save', progressMode: 'numeric', progressTarget: 1000 });
    await repos.goals.update(empty.id, { progressTarget: 2000 });
    expect(rows(ctx)).toEqual([]);
  });

  it('keeps each mode’s history when switching, and starts the new mode’s that day', async () => {
    const ctx = await setup('2026-12-01T10:00:00');
    const { repos, clock } = ctx;
    const goal = await repos.goals.create({ title: 'Garden', progressMode: 'manual', progressManual: 20 });
    clock.set('2026-12-02T10:00:00');
    await repos.goals.update(goal.id, { progressMode: 'numeric', progressCurrent: 3, progressTarget: 12 });
    clock.set('2026-12-03T10:00:00');
    await repos.goals.update(goal.id, { progressCurrent: 4 });
    // Back to manual with the kept percentage: today's manual point.
    clock.set('2026-12-04T10:00:00');
    await repos.goals.update(goal.id, { progressMode: 'manual' });
    // To milestones: nothing.
    clock.set('2026-12-05T10:00:00');
    await repos.goals.update(goal.id, { progressMode: 'milestones' });

    expect((await repos.goals.progressHistory(goal.id, 'manual')).map((p) => [p.date, p.value])).toEqual([
      ['2026-12-01', 20],
      ['2026-12-04', 20],
    ]);
    expect((await repos.goals.progressHistory(goal.id, 'numeric')).map((p) => [p.date, p.value])).toEqual([
      ['2026-12-02', 3],
      ['2026-12-03', 4],
    ]);
  });

  it('progressHistoryFor returns every live point of the given goals', async () => {
    const ctx = await setup('2026-12-01T10:00:00');
    const { repos, clock } = ctx;
    const a = await repos.goals.create({ ...books, progressCurrent: 1 });
    const b = await repos.goals.create({ title: 'Garden', progressMode: 'manual', progressManual: 5 });
    const c = await repos.goals.create({ ...books, title: 'Other', progressCurrent: 9 });
    clock.set('2026-12-02T10:00:00');
    await repos.goals.update(a.id, { progressCurrent: 2 });

    const points = await repos.goals.progressHistoryFor([a.id, b.id]);
    expect(points.filter((p) => p.goalId === a.id).map((p) => p.value)).toEqual([1, 2]);
    expect(points.filter((p) => p.goalId === b.id).map((p) => p.value)).toEqual([5]);
    expect(points.some((p) => p.goalId === c.id)).toBe(false);
    expect(await repos.goals.progressHistoryFor([])).toEqual([]);
  });

  it('remove soft-deletes the history with the goal (GOAL-7)', async () => {
    const ctx = await setup('2026-12-01T10:00:00');
    const { repos, clock } = ctx;
    const goal = await repos.goals.create({ ...books, progressCurrent: 1 });
    clock.set('2026-12-02T10:00:00');
    await repos.goals.update(goal.id, { progressCurrent: 2 });
    await repos.goals.remove(goal.id);
    expect(rows(ctx)).toHaveLength(2);
    expect(rows(ctx).every((r) => r.deleted_at !== null)).toBe(true);
    expect(await repos.goals.progressHistory(goal.id, 'numeric')).toEqual([]);
  });
});

describe('progress history in export and import (task 39.3, format 3)', () => {
  /** A goal edited on two days (the Phase 39 "done when"), and a deleted goal's history. */
  async function seed(ctx: Ctx) {
    const { repos, clock } = ctx;
    const goal = await repos.goals.create({ ...books, progressCurrent: 7 });
    clock.set('2026-12-03T10:00:00');
    await repos.goals.update(goal.id, { progressCurrent: 9 });
    const gone = await repos.goals.create({ title: 'Gone', progressMode: 'manual', progressManual: 10 });
    await repos.goals.remove(gone.id);
    return { goal, gone };
  }

  it('export → replace → export gives the same file, history and tombstones included (NFR-14)', async () => {
    const a = await setup('2026-12-01T10:00:00');
    const { goal, gone } = await seed(a);
    const file = await exportOf(a);
    expect(file).toMatchObject({ format: 7, schemaVersion: 10 });
    const live = file.goalProgress.filter((p) => p.deletedAt === null);
    expect(live.sort((x, y) => ('date' in x && 'date' in y && x.date < y.date ? -1 : 1))).toEqual([
      expect.objectContaining({ goalId: goal.id, mode: 'numeric', date: '2026-12-01', value: 7 }),
      expect.objectContaining({ goalId: goal.id, mode: 'numeric', date: '2026-12-03', value: 9 }),
    ]);
    // A deleted point keeps its natural-ID parts, not its value.
    const tomb = file.goalProgress.find((p) => p.deletedAt !== null)!;
    expect(Object.keys(tomb).sort()).toEqual([
      'createdAt',
      'date',
      'deletedAt',
      'goalId',
      'id',
      'mode',
      'updatedAt',
    ]);
    expect(tomb).toMatchObject({ goalId: gone.id });

    const b = await setup('2026-12-20T10:00:00');
    const plan = await b.repos.transfer.plan(file, 'replace');
    expect(plan.counts.goalProgress).toMatchObject({ add: 2 });
    await b.repos.transfer.apply(plan);
    expect(withoutDate(await exportOf(b))).toEqual(withoutDate(file));
    expect(await b.repos.goals.progressHistory(goal.id, 'numeric')).toEqual(
      await a.repos.goals.progressHistory(goal.id, 'numeric'),
    );
  });

  it('format 1 and 2 files still import, with an empty history', async () => {
    const a = await setup('2026-12-01T10:00:00');
    const { goal } = await seed(a);
    const rest = JSON.parse(await exportText(a));
    delete rest.goalProgress;
    const v16 = JSON.stringify({ ...rest, format: 2, schemaVersion: 4, appVersion: '1.2.2' });
    delete rest.duties;
    delete rest.dutyChecks;
    const v15 = JSON.stringify({ ...rest, format: 1, schemaVersion: 3, appVersion: '1.1.5' });

    for (const text of [v16, v15]) {
      const file = parseExport(text);
      expect(file).toMatchObject({ format: 7, goalProgress: [] });
      const b = await setup('2026-12-10T10:00:00');
      await b.repos.transfer.apply(await b.repos.transfer.plan(file, 'merge'));
      expect((await b.repos.goals.get(goal.id))?.progressCurrent).toBe(9);
      expect(await b.repos.goals.progressHistory(goal.id, 'numeric')).toEqual([]);
    }
  });

  it('merge: points from two devices combine, the same day by last change', async () => {
    const a = await setup('2026-12-01T10:00:00');
    const { goal } = await seed(a);
    const b = await setup('2026-12-01T10:00:00');
    await b.repos.transfer.apply(await b.repos.transfer.plan(await exportOf(a), 'replace'));

    // A records the 5th; B, later the same day, records the 5th too and then the 6th.
    a.clock.set('2026-12-05T10:00:00');
    b.clock.set('2026-12-05T11:00:00');
    await a.repos.goals.update(goal.id, { progressCurrent: 11 });
    await b.repos.goals.update(goal.id, { progressCurrent: 12 });
    b.clock.set('2026-12-06T10:00:00');
    await b.repos.goals.update(goal.id, { progressCurrent: 13 });

    await a.repos.transfer.apply(await a.repos.transfer.plan(await exportOf(b), 'merge'));
    expect((await a.repos.goals.progressHistory(goal.id, 'numeric')).map((p) => [p.date, p.value])).toEqual([
      ['2026-12-01', 7],
      ['2026-12-03', 9],
      ['2026-12-05', 12],
      ['2026-12-06', 13],
    ]);
  });

  it('rejects a point with a hand-edited ID or pointing to no goal (IMP-2)', async () => {
    const a = await setup('2026-12-01T10:00:00');
    const { goal } = await seed(a);
    const raw = JSON.parse(await exportText(a));
    const edited = {
      ...raw,
      goalProgress: raw.goalProgress.map((p: { id: string }, i: number) =>
        i === 0 ? { ...p, id: goal.id } : p,
      ),
    };
    expect(() => parseExport(JSON.stringify(edited))).toThrow('goal progress point #1');

    const orphan = { ...raw, goals: [], goalHabits: [], goalMonths: [], goalMilestones: [], entityTags: [] };
    const b = await setup('2026-12-01T10:00:00');
    await expect(b.repos.transfer.plan(parseExport(JSON.stringify(orphan)), 'merge')).rejects.toThrow(
      'a goal progress point refers to a goal that isn’t in the file or in Life DB',
    );
  });
});
