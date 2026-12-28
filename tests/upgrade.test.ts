import { createHash } from 'node:crypto';
import { createNodeDriver } from './nodeDriver';
import { setup } from './helpers';
import { backfillGoalProgress, LATEST_SCHEMA_VERSION, migrate, MIGRATIONS } from '@/data/sqlite';
import { DEFAULT_CATEGORY_IDS, DEFAULT_MONEY_CATEGORY_IDS, naturalId } from '@/domain/ids';
import { paceOf } from '@/domain/services/pace';
import { parseExport } from '@/domain/importFile';

/**
 * Upgrades, DIST-3. V1.1 and V1.5 were plain app updates: no migration, and reading an older
 * database with the newer screens changed nothing (tasks 15.2, 19.1). V1.6 adds migration 4
 * (duties): two new tables, and every existing row stays as it was (task 20.1, 24.1). V2.2
 * (1.2.3) adds migration 5 (goal_progress) and seeds it once at startup (task 42.1). V1.3.0
 * adds migration 6 (Money): four new tables and the seeded spending categories (task 59.1). No
 * release ever rewrites a migration an earlier one shipped.
 */

/** The migrations each release shipped. */
const UP_TO_V1_5 = MIGRATIONS.slice(0, 3);

/** SHA-256 of each migration as released in v1.0.0 (`git show v1.0.0:<file> | sha256sum`). */
const SHIPPED_IN_1_0 = {
  1: '71ec1b22c264f2478b457a28bb956d703bd3e0c086b7bc02f19b55afdfdd2eae',
  2: 'f54d59f20273ac7bcad01376b887335d1ddc0589ecf899ec0df2a1e23d5ce7a6',
  3: '728dde80cdc9f63a5c9ecab1d775b5e3834bd9f992e3d03eb2fdccdeeff6d2d7',
} as const;

/** Migration 4 as released in v1.1.6 and still in v1.2.2. */
const SHIPPED_IN_1_1_6 = { 4: '3968d7d502a11ad581df0e8f4ef1e7883f6175823772eb59b676b0e15196b168' } as const;

/** Migration 5 as released in v1.2.3 (`git show v1.2.3:<file> | sha256sum`). */
const SHIPPED_IN_1_2_3 = { 5: 'fcc884d374ba08461a772cf02ac8e84574f7b641679e4fb25cd18a2d969822ef' } as const;

/** Migration 6 as released in v1.3.0 (`git show v1.3.0:<file> | sha256sum`). */
const SHIPPED_IN_1_3_0 = { 6: 'cc39ce8e6d2956d39b23ff557ce1ab482143c47c63225214a6d6f836c92ba25d' } as const;

/** Migration 7 as released in v1.3.1 (`git show v1.3.1:<file> | sha256sum`). */
const SHIPPED_IN_1_3_1 = { 7: '837b2d91f92e960b395ae9ac2271c96153fe9541df62b9065969e69fd6097e14' } as const;

/** Migration 8 as released in v1.3.2 (`git show v1.3.2:<file> | sha256sum`). */
const SHIPPED_IN_1_3_2 = { 8: '6143a3b014c2c13c5c55f88bfec74bba07418ef98fecd506ddb6105457852056' } as const;

/** Migration 9 as released in v1.4.0 (`git show v1.4.0:<file> | sha256sum`). */
const SHIPPED_IN_1_4_0 = { 9: '9da4735c0bb2923480e10ce4ff62d358946bb4e560e8d25c408a96cf170904ac' } as const;

/**
 * Columns later migrations add to old tables, with the value every existing row gets. An
 * upgrade from an older version compares rows without them, after checking that value.
 */
const LATER_COLUMNS: Record<string, Record<string, unknown>> = {
  journal_entries: { keep_from_ai: 0 }, // V1.4.0, migration 9
};

function withoutLaterColumns(snap: Record<string, string[]>) {
  const out = { ...snap };
  for (const [table, cols] of Object.entries(LATER_COLUMNS)) {
    if (!out[table]) continue;
    out[table] = out[table]
      .map((json) => {
        const row = JSON.parse(json) as Record<string, unknown>;
        // Only on databases migrated far enough to have the column.
        for (const [col, value] of Object.entries(cols)) {
          if (!(col in row)) continue;
          expect(row[col], `${table}.${col}`).toEqual(value);
          delete row[col];
        }
        return JSON.stringify(row);
      })
      .sort();
  }
  return out;
}

/** Every row of every table (or of `only`), for before/after comparison. */
function snapshot(db: ReturnType<typeof createNodeDriver>['db'], only?: string[]) {
  const tables = (
    db
      .prepare(
        "SELECT name FROM sqlite_master WHERE type = 'table' AND name NOT LIKE 'sqlite_%' ORDER BY name",
      )
      .all() as { name: string }[]
  ).filter(({ name }) => !only || only.includes(name));
  return Object.fromEntries(
    tables.map(({ name }) => [
      name,
      // Some tables (FTS internals, WITHOUT ROWID) have no rowid: compare rows as sorted JSON.
      db
        .prepare(`SELECT * FROM "${name}"`)
        .all()
        .map((r) => JSON.stringify(r))
        .sort(),
    ]),
  );
}

describe('upgrading a V1.0 database to V1.1 (task 15.2, DIST-3)', () => {
  it('leaves the migrations 1.0 shipped untouched', () => {
    expect(LATEST_SCHEMA_VERSION).toBe(10);
    expect(MIGRATIONS.map((m) => m.version)).toEqual([1, 2, 3, 4, 5, 6, 7, 8, 9, 10]);
    for (const m of UP_TO_V1_5) {
      // Files are read as UTF-8 text; hashing the same bytes git stores.
      const sha = createHash('sha256').update(m.sql, 'utf8').digest('hex');
      expect(sha, `migration ${m.version} (${m.name}) changed since v1.0.0`).toBe(
        SHIPPED_IN_1_0[m.version as keyof typeof SHIPPED_IN_1_0],
      );
    }
  });

  it('opens a V1.0 database with real-looking data and changes nothing', async () => {
    // A database as V1.0 left it: habits, entries, journal, categories, tags, settings.
    const { driver, db, repos, clock } = await setup('2026-08-14T12:00:00', { migrations: UP_TO_V1_5 });
    const travel = await repos.tags.getOrCreate('travel');
    const custom = await repos.categories.create({ name: 'Music', color: '#884488' });
    await repos.categories.archive(DEFAULT_CATEGORY_IDS.money, true);
    const run = await repos.habits.create({
      name: 'Run',
      type: 'duration',
      target: { value: 30, op: 'at_least', period: 'day' },
      categoryId: DEFAULT_CATEGORY_IDS.health,
      startDate: '2026-01-01',
      tagIds: [travel.id],
    });
    const gym = await repos.habits.create({
      name: 'Gym',
      type: 'boolean',
      frequency: { type: 'weekdays', days: ['mon', 'wed', 'fri'], restOnOtherDays: true },
      startDate: '2026-01-01',
    });
    const piano = await repos.habits.create({ name: 'Piano', type: 'rating', categoryId: custom.id });
    for (let d = 1; d <= 31; d++) {
      const date = `2026-07-${String(d).padStart(2, '0')}`;
      await repos.entries.set(run.id, date, 20 + d);
      if (d % 2) await repos.entries.set(gym.id, date, 1, d === 7 ? 'felt strong' : undefined);
    }
    await repos.entries.set(piano.id, '2026-08-14', 7);
    await repos.entries.clear(run.id, '2026-07-31');
    await repos.habits.archive(gym.id, true);
    await repos.journal.create({
      entryDate: '2026-07-04',
      title: 'Beach',
      body: 'Swam in the sea',
      tagIds: [travel.id],
    });
    const gone = await repos.journal.create({ entryDate: '2026-07-05', body: 'Deleted later' });
    // Deleted the way 1.0 deleted (today's remove also clears AI excerpts, a later table).
    await driver.execute('UPDATE journal_entries SET deleted_at = updated_at WHERE id = ?', [gone.id]);
    await repos.settings.set('week_start', 'sun');
    await repos.settings.set('day_start_hour', 3);
    await repos.settings.set('onboarding.completed', true);

    const before = snapshot(db);
    clock.advance(86_400_000);

    // Startup in V1.1: the migration step has nothing to do, so no pre-migration backup.
    const beforeMigrate = vi.fn();
    expect(await migrate(driver, { clock, beforeMigrate, migrations: UP_TO_V1_5 })).toEqual({
      from: 3,
      to: 3,
    });
    expect(beforeMigrate).not.toHaveBeenCalled();

    // What the V1.1 screens read: goals and month goals, events and markers, search,
    // analytics' habits and entries, tag views, the daily and monthly views.
    const aug = { from: '2026-08-01', to: '2026-08-31' };
    expect(await repos.goals.list()).toEqual([]);
    expect(await repos.goals.forMonth('2026-08')).toEqual([]);
    expect(await repos.goals.forHabit(run.id)).toEqual([]);
    expect(await repos.events.list()).toEqual([]);
    expect(await repos.events.overlapping(aug)).toEqual([]);
    expect((await repos.search.search('beach')).hits.map((h) => h.title)).toEqual(['Beach']);
    expect((await repos.search.search('run')).hits.map((h) => h.id)).toEqual([run.id]);
    expect((await repos.search.search('travel')).tags).toEqual([{ id: travel.id, name: 'travel', count: 2 }]);
    expect(await repos.tags.taggedWith(travel.id)).toHaveLength(2);
    expect(await repos.habits.activeOn({ from: '2026-07-01', to: '2026-08-31' })).toHaveLength(3);
    expect(await repos.entries.forRange({ from: '2026-06-01', to: '2026-08-31' })).toHaveLength(
      31 + 16 + 1 - 1,
    );
    expect((await repos.entries.get(gym.id, '2026-07-07'))?.note).toBe('felt strong');
    expect(await repos.journal.list()).toMatchObject({ entries: [{ title: 'Beach' }] });
    expect((await repos.settings.getAll()).week_start).toBe('sun');

    expect(snapshot(db)).toEqual(before);
  });

  it('a V1.0 database opened by V1.1 still opens in V1.0 afterwards (no schema change)', async () => {
    const { driver, db } = await setup(undefined, { migrations: UP_TO_V1_5 });
    const schema = () => db.prepare('SELECT type, name, sql FROM sqlite_master ORDER BY type, name').all();
    const before = schema();
    await migrate(driver, { migrations: UP_TO_V1_5 });
    expect(schema()).toEqual(before);
    // V1.0's runner (same migrations) sees nothing pending, so a downgrade opens it too.
    expect(await migrate(driver, { migrations: MIGRATIONS.slice(0, 3) })).toEqual({ from: 3, to: 3 });
  });
});

describe('upgrading a V1.1/V1.5 database to V1.6 (tasks 19.1, 20.1, 24.1, DIST-3)', () => {
  it('migrates a V1.5 database to the latest schema and changes none of its rows', async () => {
    const { driver, db, repos, clock } = await setup('2026-11-22T12:00:00', { migrations: UP_TO_V1_5 });
    const run = await repos.habits.create({ name: 'Run', type: 'duration', startDate: '2026-01-01' });
    await repos.entries.set(run.id, '2026-11-20', 30);
    // Goals written as V1.5 wrote them (today's repository reads newer tables).
    const at = '2026-11-22T12:00:00.000Z';
    db.prepare(
      `INSERT INTO goals (id, title, priority, status, progress_mode, sort_order, created_at, updated_at)
       VALUES ('g1', 'Run a 10k', 'medium', 'active', 'milestones', 1, ?, ?)`,
    ).run(at, at);
    db.prepare(
      'INSERT INTO goal_habits (id, goal_id, habit_id, created_at, updated_at) VALUES (?, ?, ?, ?, ?)',
    ).run(naturalId('goal_habit', 'g1', run.id), 'g1', run.id, at, at);
    db.prepare(
      'INSERT INTO goal_months (id, goal_id, month, created_at, updated_at) VALUES (?, ?, ?, ?, ?)',
    ).run(naturalId('goal_month', 'g1', '2026-11'), 'g1', '2026-11', at, at);
    db.prepare(
      `INSERT INTO goal_milestones (id, goal_id, title, sort_order, created_at, updated_at)
       VALUES ('m1', 'g1', 'First 5k', 1, ?, ?)`,
    ).run(at, at);
    await repos.events.create({ name: 'Trip to Lyon', startDate: '2026-07-01', endDate: '2026-07-05' });
    await repos.journal.create({ entryDate: '2026-11-21', body: 'Felt good' });
    await repos.settings.set('onboarding.completed', true);

    const old = (
      db.prepare("SELECT name FROM sqlite_master WHERE type = 'table'").all() as { name: string }[]
    ).map((t) => t.name);
    const before = snapshot(db, old);
    clock.advance(86_400_000);
    // V1.6 adds the duties tables and V2.2 goal_progress, with a backup first (NFR-3); nothing
    // else changes.
    const beforeMigrate = vi.fn();
    expect(await migrate(driver, { clock, beforeMigrate })).toEqual({ from: 3, to: 10 });
    expect(beforeMigrate).toHaveBeenCalledWith(3, 10);
    expect(withoutLaterColumns(snapshot(db, old))).toEqual({
      ...before,
      schema_migrations: expect.any(Array),
    });
    expect(db.prepare('SELECT version FROM schema_migrations ORDER BY version').all()).toEqual([
      { version: 1 },
      { version: 2 },
      { version: 3 },
      { version: 4 },
      { version: 5 },
      { version: 6 },
      { version: 7 },
      { version: 8 },
      { version: 9 },
      { version: 10 },
    ]);
    expect(await repos.duties.list()).toEqual([]);

    // What reads the data since V1.5: an export (format 2, with empty duties), and the
    // preview of importing it.
    const file = parseExport(JSON.stringify(await repos.transfer.exportAll({ appVersion: '1.1.6' })));
    expect(file).toMatchObject({
      format: 7,
      schemaVersion: 10,
      duties: [],
      dutyChecks: [],
      goalProgress: [],
    });
    expect(file.goals.map((g) => 'title' in g && g.title)).toEqual(['Run a 10k']);
    const plan = await repos.transfer.plan(file, 'merge');
    for (const c of Object.values(plan.counts)) expect(c).toMatchObject({ add: 0, update: 0, remove: 0 });
    await repos.transfer.plan(file, 'replace');

    expect(withoutLaterColumns(snapshot(db, old))).toEqual({
      ...before,
      schema_migrations: expect.any(Array),
    });

    // And the new tables work on the upgraded database, without touching the old rows.
    const [mop] = await repos.duties.saveDay('sun', [{ title: 'Mop' }], '2026-11-23');
    await repos.duties.setCheck(mop!.id, '2026-11-29', true, '2026-11-29');
    expect(await repos.duties.checks('2026-11-29', '2026-11-29')).toHaveLength(1);
    expect(withoutLaterColumns(snapshot(db, old))).toEqual({
      ...before,
      schema_migrations: expect.any(Array),
    });
  });
});

describe('upgrading a 1.2.2 database to 1.2.3 (V2.2, task 42.1, DIST-3)', () => {
  it('leaves migration 4 as 1.1.6 shipped it', () => {
    const m = MIGRATIONS.find((x) => x.version === 4)!;
    expect(createHash('sha256').update(m.sql, 'utf8').digest('hex')).toBe(SHIPPED_IN_1_1_6[4]);
  });

  it('keeps every goal and gives each numeric or manual goal its first history point', async () => {
    // A 1.2.2 database (schema 4). Goals are written as 1.2.2 wrote them: no history table yet.
    const { driver, db, repos, clock } = await setup('2026-12-09T12:00:00', {
      migrations: MIGRATIONS.slice(0, 4),
    });
    const goal = db.prepare(
      `INSERT INTO goals (id, title, status, progress_mode, progress_manual, progress_current, progress_target,
                          progress_unit, start_date, target_date, sort_order, created_at, updated_at)
       VALUES (?, ?, 'active', ?, ?, ?, ?, ?, ?, ?, ?, ?, ?)`,
    );
    const rows = [
      [
        'g-books',
        'Read 20 books',
        'numeric',
        null,
        7,
        20,
        'books',
        '2026-06-01',
        '2026-12-31',
        1,
        '2026-10-15T09:00:00.000Z',
      ],
      [
        'g-garden',
        'Garden',
        'manual',
        40,
        null,
        null,
        null,
        '2026-03-01',
        '2027-03-01',
        2,
        '2026-11-20T18:30:00.000Z',
      ],
      ['g-empty', 'Save up', 'numeric', null, null, 1000, '€', null, null, 3, '2026-09-01T08:00:00.000Z'],
      [
        'g-trip',
        'Trip',
        'milestones',
        55,
        3,
        10,
        null,
        '2026-01-01',
        '2026-12-01',
        4,
        '2026-08-01T08:00:00.000Z',
      ],
    ] as const;
    for (const [id, title, mode, manual, current, target, unit, start, end, order, at] of rows)
      goal.run(
        id,
        title,
        mode,
        manual,
        current,
        target,
        unit,
        start,
        end,
        order,
        '2026-01-05T10:00:00.000Z',
        at,
      );
    db.prepare(
      `INSERT INTO goal_milestones (id, goal_id, title, completed_at, sort_order, created_at, updated_at)
       VALUES ('m1', 'g-trip', 'Flights', '2026-05-01', 1, '2026-01-05T10:00:00.000Z', '2026-05-01T10:00:00.000Z')`,
    ).run();
    const before = snapshot(db);

    // Startup in 1.2.3: back up, migrate 4 → 5, then the backfill.
    clock.advance(86_400_000);
    const beforeMigrate = vi.fn();
    expect(await migrate(driver, { clock, beforeMigrate })).toEqual({ from: 4, to: 10 });
    expect(beforeMigrate).toHaveBeenCalledWith(4, 10);
    expect(await backfillGoalProgress(driver, clock)).toBe(2);

    // Every row that was there is unchanged.
    const after = snapshot(db, Object.keys(before));
    expect(after).toEqual({ ...before, schema_migrations: expect.any(Array) });

    // One point each for the numeric and manual goals with an amount, dated their last change.
    expect(
      db.prepare('SELECT id, goal_id, mode, date, value FROM goal_progress ORDER BY goal_id').all(),
    ).toEqual([
      {
        id: naturalId('goal_progress', 'g-books', 'numeric', '2026-10-15'),
        goal_id: 'g-books',
        mode: 'numeric',
        date: '2026-10-15',
        value: 7,
      },
      {
        id: naturalId('goal_progress', 'g-garden', 'manual', '2026-11-20'),
        goal_id: 'g-garden',
        mode: 'manual',
        date: '2026-11-20',
        value: 40,
      },
    ]);

    // A second start changes nothing; the goals read as before, with a pace.
    expect(await backfillGoalProgress(driver, clock)).toBe(0);
    const books = (await repos.goals.get('g-books'))!;
    expect(books).toMatchObject({ title: 'Read 20 books', progressCurrent: 7, progressTarget: 20 });
    const history = await repos.goals.progressHistory('g-books', 'numeric');
    expect(paceOf(books, history, '2026-12-10')).toMatchObject({ verdict: 'behind', amount: 7, target: 20 });
    expect((await repos.goals.list()).map((g) => g.id)).toEqual(['g-books', 'g-garden', 'g-empty', 'g-trip']);

    // And the 1.2.3 repository records new points on the upgraded database.
    await repos.goals.update('g-books', { progressCurrent: 8 });
    expect((await repos.goals.progressHistory('g-books', 'numeric')).map((p) => p.value)).toEqual([7, 8]);
  });
});

describe('upgrading a 1.2.3 database to 1.2.4, 1.2.5 and 1.2.6 (tasks 45.1, 49.1, 52.1, DIST-3)', () => {
  it('adds no migration and leaves migration 5 as 1.2.3 shipped it', () => {
    // 1.3.0 adds migration 6 (Money); 5 stays as shipped.
    const m = MIGRATIONS.find((x) => x.version === 5)!;
    expect(createHash('sha256').update(m.sql, 'utf8').digest('hex')).toBe(SHIPPED_IN_1_2_3[5]);
  });
});

describe('upgrading a 1.2.6 database to 1.3.0 (V1.3.0, task 59.1, DIST-3)', () => {
  it('adds the Money tables and spending categories, and changes none of the existing rows', async () => {
    // A 1.2.6 database (schema 5), with a little of everything written the way 1.2.6 wrote it.
    const { driver, db, repos, clock } = await setup('2026-12-26T12:00:00', {
      migrations: MIGRATIONS.slice(0, 5),
    });
    const run = await repos.habits.create({
      name: 'Run',
      type: 'duration',
      startDate: '2026-01-01',
      categoryId: DEFAULT_CATEGORY_IDS.health,
    });
    await repos.entries.set(run.id, '2026-12-24', 30, 'easy');
    db.prepare(
      `INSERT INTO goals (id, title, priority, status, progress_mode, start_date, sort_order, created_at, updated_at)
       VALUES ('g1', 'Read 20 books', 'medium', 'active', 'milestones', '2026-06-01', 1, ?, ?)`,
    ).run('2026-12-26T12:00:00.000Z', '2026-12-26T12:00:00.000Z');
    await repos.journal.create({ entryDate: '2026-12-25', title: 'Holiday', body: 'Quiet day' });
    await repos.events.create({ name: 'Trip', startDate: '2026-11-01', tagIds: [] });
    await repos.duties.saveDay('sat', [{ title: 'Mop' }], '2026-12-01');
    const old = (
      db
        .prepare("SELECT name FROM sqlite_master WHERE type = 'table' AND name NOT LIKE 'sqlite_%'")
        .all() as {
        name: string;
      }[]
    ).map((t) => t.name);
    expect(old).not.toContain('accounts');
    const before = snapshot(db, old);

    // Startup in 1.3.0: back up, then migrate 5 → 6.
    clock.advance(86_400_000);
    const beforeMigrate = vi.fn();
    expect(await migrate(driver, { clock, beforeMigrate })).toEqual({ from: 5, to: 10 });
    expect(beforeMigrate).toHaveBeenCalledWith(5, 10);
    expect(withoutLaterColumns(snapshot(db, old))).toEqual({
      ...before,
      schema_migrations: expect.any(Array),
    });
    expect((await repos.moneyCategories.list()).map((c) => c.id)).toEqual(
      Object.values(DEFAULT_MONEY_CATEGORY_IDS),
    );

    // Money works on the upgraded database, and an export carries it (format 4).
    const checking = await repos.accounts.create({
      name: 'Checking',
      kind: 'checking',
      openingBalanceCents: 10000,
    });
    await repos.transactions.create({
      type: 'expense',
      amountCents: 2500,
      date: '2026-12-27',
      accountId: checking.id,
      categoryId: DEFAULT_MONEY_CATEGORY_IDS.groceries,
    });
    expect((await repos.accounts.balances()).get(checking.id)).toBe(7500);
    const file = parseExport(JSON.stringify(await repos.transfer.exportAll({ appVersion: '1.3.0' })));
    expect(file).toMatchObject({ format: 7, schemaVersion: 10 });
    expect(file.transactions).toHaveLength(1);
    expect(file.habitEntries).toHaveLength(1);
    expect(withoutLaterColumns(snapshot(db, old))).toEqual({
      ...before,
      schema_migrations: expect.any(Array),
    });
  });
});

describe('upgrading a 1.3.0 database to 1.3.1 (V1.3.1, task 62.1, DIST-3)', () => {
  it('leaves migration 6 as 1.3.0 shipped it', () => {
    const m = MIGRATIONS.find((x) => x.version === 6)!;
    expect(createHash('sha256').update(m.sql, 'utf8').digest('hex')).toBe(SHIPPED_IN_1_3_0[6]);
  });

  it('adds the empty budget tables and changes none of the existing rows', async () => {
    // A 1.3.0 database (schema 6), with Money and a little of everything else.
    const { driver, db, repos, clock } = await setup('2026-12-27T12:00:00', {
      migrations: MIGRATIONS.slice(0, 6),
    });
    const run = await repos.habits.create({ name: 'Run', type: 'duration', startDate: '2026-01-01' });
    await repos.entries.set(run.id, '2026-12-24', 30);
    await repos.journal.create({ entryDate: '2026-12-25', body: 'Quiet day' });
    // An account as 1.3.0 wrote it (today's repository writes newer columns).
    const checking = { id: 'a1' };
    db.prepare(
      `INSERT INTO accounts (id, name, kind, opening_balance_cents, opening_date, sort_order, created_at, updated_at)
       VALUES ('a1', 'Checking', 'checking', 10000, '2026-12-01', 1, ?, ?)`,
    ).run('2026-12-27T12:00:00.000Z', '2026-12-27T12:00:00.000Z');
    const coffee = await repos.moneyCategories.create({ name: 'Coffee', kind: 'expense' });
    await repos.transactions.create({
      type: 'expense',
      amountCents: 2500,
      date: '2026-12-20',
      accountId: checking.id,
      categoryId: coffee.id,
    });
    const old = (
      db
        .prepare("SELECT name FROM sqlite_master WHERE type = 'table' AND name NOT LIKE 'sqlite_%'")
        .all() as { name: string }[]
    ).map((t) => t.name);
    expect(old).not.toContain('budgets');
    const before = snapshot(db, old);

    // Startup in 1.3.1: back up, then migrate 6 → 7.
    clock.advance(86_400_000);
    const beforeMigrate = vi.fn();
    expect(await migrate(driver, { clock, beforeMigrate, migrations: MIGRATIONS.slice(0, 7) })).toEqual({
      from: 6,
      to: 7,
    });
    expect(beforeMigrate).toHaveBeenCalledWith(6, 7);
    expect(withoutLaterColumns(snapshot(db, old))).toEqual({
      ...before,
      schema_migrations: expect.any(Array),
    });
    expect(await repos.budgets.list()).toEqual([]);

    // Budgets work on the upgraded database and count the old spending.
    await repos.budgets.set(coffee.id, '2026-12', 2000, false);
    expect(await repos.budgets.spent('2026-12', '2026-12')).toEqual([
      { categoryId: coffee.id, month: '2026-12', cents: 2500 },
    ]);
    // Then on to the latest schema, and an export carries them.
    await migrate(driver, { clock });
    const file = parseExport(JSON.stringify(await repos.transfer.exportAll({ appVersion: '1.3.1' })));
    expect(file).toMatchObject({ format: 7, schemaVersion: 10 });
    expect(file.budgets).toHaveLength(1);
    expect(file.transactions).toHaveLength(1);
  });
});

describe('upgrading a 1.3.1 database to 1.3.2 (V1.3.2, task 67.1, DIST-3, NFR-47)', () => {
  it('leaves migration 7 as 1.3.1 shipped it', () => {
    const m = MIGRATIONS.find((x) => x.version === 7)!;
    expect(createHash('sha256').update(m.sql, 'utf8').digest('hex')).toBe(SHIPPED_IN_1_3_1[7]);
  });

  it('rebuilds accounts, recurring items and transactions with every row and reference kept', async () => {
    // A 1.3.1 database (schema 7), written the way 1.3.1 wrote it.
    const { driver, db, repos, clock } = await setup('2026-12-27T12:00:00', {
      migrations: MIGRATIONS.slice(0, 7),
    });
    const at = '2026-12-27T12:00:00.000Z';
    const account = db.prepare(
      `INSERT INTO accounts (id, name, kind, opening_balance_cents, opening_date, sort_order, created_at, updated_at)
       VALUES (?, ?, ?, ?, '2026-12-01', ?, ?, ?)`,
    );
    account.run('a1', 'Checking', 'checking', 300000, 1, at, at);
    account.run('a2', 'Savings', 'savings', 500000, 2, at, at);
    account.run('a3', 'Visa', 'credit_card', -124050, 3, at, at);
    const rent = await repos.moneyCategories.create({ name: 'Rent', kind: 'expense' });
    db.prepare(
      `INSERT INTO recurring_items (id, name, type, amount_cents, account_id, category_id, frequency, first_date,
                                    next_due, sort_order, created_at, updated_at)
       VALUES ('r1', 'Rent', 'expense', 165000, 'a1', ?, 'monthly', '2026-01-01', '2027-01-01', 1, ?, ?)`,
    ).run(rent.id, at, at);
    await repos.transactions.create({
      type: 'expense',
      amountCents: 165000,
      date: '2026-12-01',
      accountId: 'a1',
      categoryId: rent.id,
      recurringId: 'r1',
    });
    await repos.transactions.create({
      type: 'transfer',
      amountCents: 20000,
      date: '2026-12-15',
      accountId: 'a1',
      toAccountId: 'a2',
    });
    await repos.budgets.set(rent.id, '2026-12', 170000, true);
    const old = (
      db
        .prepare("SELECT name FROM sqlite_master WHERE type = 'table' AND name NOT LIKE 'sqlite_%'")
        .all() as { name: string }[]
    ).map((t) => t.name);
    expect(old).not.toContain('goal_accounts');
    const before = snapshot(db, old);
    const balances = await repos.accounts.balances();

    // Startup in 1.3.2: back up, then migrate 7 → 8 with foreign keys off for the rebuilds.
    clock.advance(86_400_000);
    const beforeMigrate = vi.fn();
    expect(await migrate(driver, { clock, beforeMigrate })).toEqual({ from: 7, to: 10 });
    expect(beforeMigrate).toHaveBeenCalledWith(7, 10);
    // Every row is as it was; the rebuilt tables only gained empty columns.
    // Snapshot rows are sorted JSON; the rebuilt tables add their new columns at the end.
    const after = snapshot(db, old);
    const rows = (t: string) => (after[t] as string[]).map((r) => JSON.parse(r) as Record<string, unknown>);
    const without = (t: string, ...cols: string[]) =>
      rows(t)
        .map((r) => JSON.stringify(Object.fromEntries(Object.entries(r).filter(([k]) => !cols.includes(k)))))
        .sort();
    expect(rows('accounts').every((a) => a.apr_bps === null && a.monthly_payment_cents === null)).toBe(true);
    expect(rows('recurring_items').every((r) => r.to_account_id === null)).toBe(true);
    expect({
      ...after,
      accounts: without('accounts', 'apr_bps', 'monthly_payment_cents'),
      recurring_items: without('recurring_items', 'to_account_id'),
    }).toEqual({ ...before, schema_migrations: expect.any(Array) });
    expect(db.prepare('PRAGMA foreign_key_check').all()).toEqual([]);
    expect(db.prepare('PRAGMA foreign_keys').get()).toEqual({ foreign_keys: 1 });
    expect(await repos.accounts.balances()).toEqual(balances);

    // The new features work on the upgraded database, and an export carries them.
    const loan = await repos.accounts.create({
      name: 'Car loan',
      kind: 'loan',
      openingBalanceCents: -1240000,
      aprBps: 650,
      monthlyPaymentCents: 45000,
    });
    await repos.recurringItems.create({
      name: 'Loan payment',
      type: 'transfer',
      amountCents: 45000,
      accountId: 'a1',
      toAccountId: loan.id,
      frequency: 'monthly',
      firstDate: '2027-01-05',
    });
    const goal = await repos.goals.create({
      title: 'Emergency fund',
      progressMode: 'account',
      progressTarget: 10000,
      accountIds: ['a2'],
    });
    expect(goal.accountBalanceCents).toBe(520000);
    const file = parseExport(JSON.stringify(await repos.transfer.exportAll({ appVersion: '1.3.2' })));
    expect(file).toMatchObject({ format: 7, schemaVersion: 10 });
    expect(file.goalAccounts).toHaveLength(1);
    expect(file.budgets).toHaveLength(1);
    expect(file.transactions).toHaveLength(2);
  });
});

describe('1.3.3 (V1.3.3, task 69.1)', () => {
  it('leaves migration 8 as 1.3.2 shipped it (1.3.3 added none)', () => {
    const m = MIGRATIONS.find((x) => x.version === 8)!;
    expect(createHash('sha256').update(m.sql, 'utf8').digest('hex')).toBe(SHIPPED_IN_1_3_2[8]);
  });
});

describe('upgrading a 1.3.3 database to 1.4.0 (V1.4.0, task 75.1, DIST-3)', () => {
  it('adds the empty chat tables and Keep from companion (off), and changes none of the existing rows', async () => {
    // A 1.3.3 database (schema 8), with a little of everything.
    const { driver, db, repos, clock } = await setup('2026-12-27T12:00:00', {
      migrations: MIGRATIONS.slice(0, 8),
    });
    const sleep = await repos.habits.create({ name: 'Sleep', type: 'duration', startDate: '2026-01-01' });
    await repos.entries.set(sleep.id, '2026-12-24', 420);
    const goal = await repos.goals.create({ title: 'Learn French' });
    await repos.events.create({ name: 'Moved', startDate: '2026-12-01' });
    // A journal entry as 1.3.3 wrote it (today's repository writes keep_from_ai).
    db.prepare(
      `INSERT INTO journal_entries (id, entry_date, title, body, created_at, updated_at)
       VALUES ('j1', '2026-12-25', 'Move', 'Boxes everywhere', ?, ?)`,
    ).run('2026-12-27T12:00:00.000Z', '2026-12-27T12:00:00.000Z');
    const old = (
      db
        .prepare("SELECT name FROM sqlite_master WHERE type = 'table' AND name NOT LIKE 'sqlite_%'")
        .all() as { name: string }[]
    ).map((t) => t.name);
    expect(old).not.toContain('ai_chats');
    const before = snapshot(db, old);

    // Startup in 1.4.0: back up, then migrate 8 → 9.
    clock.advance(86_400_000);
    const beforeMigrate = vi.fn();
    expect(await migrate(driver, { clock, beforeMigrate, migrations: MIGRATIONS.slice(0, 9) })).toEqual({
      from: 8,
      to: 9,
    });
    expect(beforeMigrate).toHaveBeenCalledWith(8, 9);
    // Every old row is unchanged; the journal entry gets Keep from companion off.
    expect(withoutLaterColumns(snapshot(db, old))).toEqual({
      ...before,
      schema_migrations: expect.any(Array),
    });
    expect(await repos.aiChats.list()).toEqual([]);
    expect((await repos.journal.get('j1'))?.keepFromAi).toBe(false);
    expect(await repos.settings.get('ai.journal_access')).toBe(false);

    // Chats work on the upgraded database, and an export carries them with the old data.
    const chat = await repos.aiChats.create('How did I sleep?');
    await repos.aiChats.addMessage(chat.id, { role: 'user', content: 'How did I sleep?' });
    const file = parseExport(JSON.stringify(await repos.transfer.exportAll({ appVersion: '1.4.0' })));
    expect(file).toMatchObject({ format: 7, schemaVersion: 10 });
    expect(file.aiChats).toHaveLength(1);
    expect(file.goals.map((g) => g.id)).toContain(goal.id);
    expect(file.journalEntries).toHaveLength(1);
  });
});

describe('upgrading a 1.4.0 database to 1.4.1 (V1.4.1, task 79.1, DIST-3)', () => {
  it('leaves migration 9 as 1.4.0 shipped it', () => {
    const m = MIGRATIONS.find((x) => x.version === 9)!;
    expect(createHash('sha256').update(m.sql, 'utf8').digest('hex')).toBe(SHIPPED_IN_1_4_0[9]);
  });

  it('adds the empty search index, changes none of the existing rows, and the index stays out of exports', async () => {
    // A 1.4.0 database (schema 9), with a little of everything, a chat and a kept entry.
    const { driver, db, repos, clock } = await setup('2026-12-27T12:00:00', {
      migrations: MIGRATIONS.slice(0, 9),
    });
    const sleep = await repos.habits.create({ name: 'Sleep', type: 'duration', startDate: '2026-01-01' });
    await repos.entries.set(sleep.id, '2026-12-24', 420);
    await repos.goals.create({ title: 'Learn French' });
    const open = await repos.journal.create({
      entryDate: '2026-12-25',
      title: 'Move',
      body: 'Boxes everywhere',
    });
    const kept = await repos.journal.create({ entryDate: '2026-12-26', body: 'Private' });
    // Kept as 1.4.0 kept it (today's repository also clears an index 1.4.0 didn't have).
    db.prepare('UPDATE journal_entries SET keep_from_ai = 1 WHERE id = ?').run(kept.id);
    const chat = await repos.aiChats.create('How did I sleep?');
    await repos.aiChats.addMessage(chat.id, { role: 'user', content: 'How did I sleep?' });
    await repos.settings.set('ai.journal_access', true);
    const old = (
      db
        .prepare("SELECT name FROM sqlite_master WHERE type = 'table' AND name NOT LIKE 'sqlite_%'")
        .all() as { name: string }[]
    ).map((t) => t.name);
    expect(old).not.toContain('journal_chunks');
    const before = snapshot(db, old);

    // Startup in 1.4.1: back up, then migrate 9 → 10.
    clock.advance(86_400_000);
    const beforeMigrate = vi.fn();
    expect(await migrate(driver, { clock, beforeMigrate, migrations: MIGRATIONS.slice(0, 10) })).toEqual({
      from: 9,
      to: 10,
    });
    expect(beforeMigrate).toHaveBeenCalledWith(9, 10);
    expect(snapshot(db, old)).toEqual({ ...before, schema_migrations: expect.any(Array) });
    // The index starts empty, with no search model chosen: nothing is indexed until one is.
    expect(db.prepare('SELECT count(*) AS n FROM journal_chunks').get()).toEqual({ n: 0 });
    expect(db.prepare('SELECT count(*) AS n FROM journal_index_state').get()).toEqual({ n: 0 });
    expect(await repos.settings.get('ai.embed_model')).toBe('');
    // Journal access stays as it was.
    expect(await repos.settings.get('ai.journal_access')).toBe(true);

    // Indexing works on the upgraded database, and leaves out the kept entry.
    const M = 'mxbai-embed-large:latest';
    expect(await repos.journalChunks.pending(M, 10)).toEqual([open.id]);
    expect(await repos.journalChunks.count(M)).toEqual({ ready: 0, total: 1 });

    // An export is the same format as 1.4.0's, with no index in it (SEM-9).
    const file = parseExport(JSON.stringify(await repos.transfer.exportAll({ appVersion: '1.4.1' })));
    expect(file).toMatchObject({ format: 7, schemaVersion: 10 });
    expect(JSON.stringify(file)).not.toMatch(/journal_chunks|journalChunks|journal_index_state/);
    expect(file.journalEntries).toHaveLength(2);
    expect(file.aiChats).toHaveLength(1);
  });
});
