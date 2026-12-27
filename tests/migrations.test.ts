import { createNodeDriver } from './nodeDriver';
import {
  currentSchemaVersion,
  DatabaseTooNewError,
  LATEST_SCHEMA_VERSION,
  migrate,
  MIGRATIONS,
} from '@/data/sqlite/migrate';
import { DEFAULT_CATEGORY_IDS, DEFAULT_MONEY_CATEGORY_IDS } from '@/domain/ids';

describe('migrations', () => {
  it('apply from scratch and record every version', async () => {
    const driver = createNodeDriver();
    const result = await migrate(driver);
    expect(result).toEqual({ from: 0, to: LATEST_SCHEMA_VERSION });
    expect(await currentSchemaVersion(driver)).toBe(LATEST_SCHEMA_VERSION);
    const rows = await driver.query<{ version: number }>(
      'SELECT version FROM schema_migrations ORDER BY version',
    );
    expect(rows.map((r) => r.version)).toEqual(MIGRATIONS.map((m) => m.version));
  });

  it('are idempotent and do not call beforeMigrate when nothing is pending', async () => {
    const driver = createNodeDriver();
    await migrate(driver);
    const before = vi.fn();
    expect(await migrate(driver, { beforeMigrate: before })).toEqual({
      from: LATEST_SCHEMA_VERSION,
      to: LATEST_SCHEMA_VERSION,
    });
    expect(before).not.toHaveBeenCalled();
  });

  it('call beforeMigrate (backup hook) only when upgrading an existing DB', async () => {
    const driver = createNodeDriver();
    const fresh = vi.fn();
    await migrate(driver, { migrations: MIGRATIONS.slice(0, 1), beforeMigrate: fresh });
    expect(fresh).not.toHaveBeenCalled();
    const upgrade = vi.fn();
    await migrate(driver, { beforeMigrate: upgrade });
    expect(upgrade).toHaveBeenCalledWith(1, LATEST_SCHEMA_VERSION);
  });

  it('roll back every pending migration if one fails (DIST-3)', async () => {
    const driver = createNodeDriver();
    await migrate(driver, { migrations: MIGRATIONS.slice(0, 1) });
    const bad = { version: 9000, name: 'bad', sql: 'SELECT * FROM no_such_table;' };
    await expect(migrate(driver, { migrations: [...MIGRATIONS, bad] })).rejects.toThrow();
    // The migrations after 0001 ran fine before 9000 failed, but they were undone with it.
    expect(await currentSchemaVersion(driver)).toBe(1);
  });

  it('roll back a failing migration completely', async () => {
    const driver = createNodeDriver();
    await migrate(driver);
    const bad = {
      version: 999,
      name: 'bad',
      sql: 'CREATE TABLE half_done (x INTEGER); SELECT * FROM no_such_table;',
    };
    await expect(migrate(driver, { migrations: [...MIGRATIONS, bad] })).rejects.toThrow();
    expect(await currentSchemaVersion(driver)).toBe(LATEST_SCHEMA_VERSION);
    const t = await driver.query("SELECT name FROM sqlite_master WHERE name = 'half_done'");
    expect(t).toHaveLength(0);
  });

  it('refuse a database from a newer app version', async () => {
    const driver = createNodeDriver();
    await migrate(driver);
    await driver.execute("INSERT INTO schema_migrations VALUES (9999, 'future', '2030-01-01T00:00:00.000Z')");
    await expect(migrate(driver)).rejects.toBeInstanceOf(DatabaseTooNewError);
  });

  it('seed the 8 default categories with the fixed IDs from ids.ts', async () => {
    const driver = createNodeDriver();
    await migrate(driver);
    const cats = await driver.query<{ id: string; name: string; is_default: number }>(
      'SELECT id, name, is_default FROM categories ORDER BY sort_order',
    );
    expect(cats.map((c) => c.name)).toEqual([
      'Health',
      'Work',
      'Money',
      'Learning',
      'Relationships',
      'Home',
      'Personal',
      'Leisure',
    ]);
    expect(cats.map((c) => c.id)).toEqual(Object.values(DEFAULT_CATEGORY_IDS));
    expect(cats.every((c) => c.is_default === 1)).toBe(true);
  });

  it('5 → 6 adds Money with the 13 spending categories and keeps existing data (V1.3.0, task 53.1)', async () => {
    const driver = createNodeDriver();
    await migrate(driver, { migrations: MIGRATIONS.filter((m) => m.version <= 5) });
    await driver.execute(
      "INSERT INTO habits (id, name, type, start_date, created_at, updated_at) VALUES ('h1', 'Run', 'boolean', '2026-01-01', 'n', 'n')",
    );
    expect(await migrate(driver, { migrations: MIGRATIONS.filter((m) => m.version <= 6) })).toEqual({
      from: 5,
      to: 6,
    });
    expect(await driver.query('SELECT id, name FROM habits')).toEqual([{ id: 'h1', name: 'Run' }]);
    for (const t of ['accounts', 'money_categories', 'recurring_items', 'transactions'])
      expect(
        await driver.query(`SELECT count(*) AS n FROM sqlite_master WHERE type = 'table' AND name = ?`, [t]),
      ).toEqual([{ n: 1 }]);
    const cats = await driver.query<{ id: string; kind: string; is_default: number }>(
      'SELECT id, kind, is_default FROM money_categories ORDER BY sort_order',
    );
    expect(cats.map((c) => c.id)).toEqual(Object.values(DEFAULT_MONEY_CATEGORY_IDS));
    expect(cats.map((c) => c.kind)).toEqual([...Array(11).fill('expense'), 'income', 'income']);
    expect(cats.every((c) => c.is_default === 1)).toBe(true);
  });

  it('6 → 7 adds the empty budget tables and keeps existing data (V1.3.1, task 60.1)', async () => {
    const driver = createNodeDriver();
    await migrate(driver, { migrations: MIGRATIONS.filter((m) => m.version <= 6) });
    await driver.execute(
      "INSERT INTO accounts (id, name, kind, opening_balance_cents, opening_date, created_at, updated_at) VALUES ('a1', 'Cash', 'cash', 500, '2026-01-01', 'n', 'n')",
    );
    expect(await migrate(driver)).toEqual({ from: 6, to: 7 });
    expect(await driver.query('SELECT id, name FROM accounts')).toEqual([{ id: 'a1', name: 'Cash' }]);
    expect(await driver.query('SELECT count(*) AS n FROM money_categories')).toEqual([{ n: 13 }]);
    for (const t of ['budgets', 'budget_months'])
      expect(await driver.query(`SELECT count(*) AS n FROM ${t}`)).toEqual([{ n: 0 }]);
  });

  it('enforce foreign keys', async () => {
    const driver = createNodeDriver();
    await migrate(driver);
    await expect(
      driver.execute(
        "INSERT INTO habit_entries (id, habit_id, date, value, created_at, updated_at) VALUES ('x', 'missing', '2026-01-01', 1, 'n', 'n')",
      ),
    ).rejects.toThrow(/FOREIGN KEY/);
  });
});
