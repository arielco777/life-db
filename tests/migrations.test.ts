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
    expect(await migrate(driver, { migrations: MIGRATIONS.filter((m) => m.version <= 7) })).toEqual({
      from: 6,
      to: 7,
    });
    expect(await driver.query('SELECT id, name FROM accounts')).toEqual([{ id: 'a1', name: 'Cash' }]);
    expect(await driver.query('SELECT count(*) AS n FROM money_categories')).toEqual([{ n: 13 }]);
    for (const t of ['budgets', 'budget_months'])
      expect(await driver.query(`SELECT count(*) AS n FROM ${t}`)).toEqual([{ n: 0 }]);
  });

  describe('7 → 8 rebuilds accounts and recurring items with foreign keys off (V1.3.2, tasks 63.1, 63.2)', () => {
    const upTo7 = MIGRATIONS.filter((m) => m.version <= 7);
    const fkOn = async (driver: ReturnType<typeof createNodeDriver>) =>
      (await driver.query<{ foreign_keys: number }>('PRAGMA foreign_keys'))[0]!.foreign_keys;

    /** A schema 7 database with accounts, a recurring item, transactions and a budget. */
    async function populated() {
      const driver = createNodeDriver();
      await migrate(driver, { migrations: upTo7 });
      const s = (sql: string) => driver.execute(sql);
      await s(
        "INSERT INTO accounts (id, name, kind, opening_balance_cents, opening_date, sort_order, archived_at, created_at, updated_at) VALUES ('a1', 'Checking', 'checking', 1000, '2026-01-01', 1, NULL, 'c', 'u'), ('a2', 'Visa', 'credit_card', -500, '2026-02-01', 2, 'x', 'c', 'u')",
      );
      await s(
        "INSERT INTO recurring_items (id, name, type, amount_cents, account_id, category_id, frequency, first_date, next_due, created_at, updated_at) VALUES ('r1', 'Rent', 'expense', 900, 'a1', '0190a6e0-0000-7000-8001-000000000003', 'monthly', '2026-01-01', '2026-09-01', 'c', 'u')",
      );
      await s(
        "INSERT INTO transactions (id, type, amount_cents, date, account_id, to_account_id, recurring_id, created_at, updated_at) VALUES ('t1', 'expense', 900, '2026-08-01', 'a1', NULL, 'r1', 'c', 'u'), ('t2', 'transfer', 300, '2026-08-02', 'a1', 'a2', NULL, 'c', 'u')",
      );
      await s("INSERT INTO budgets (id, category_id, created_at, updated_at) VALUES ('b1', NULL, 'c', 'u')");
      return driver;
    }
    const dump = (driver: ReturnType<typeof createNodeDriver>) =>
      Promise.all(
        ['accounts', 'recurring_items', 'transactions', 'budgets'].map((t) =>
          driver.query(`SELECT * FROM ${t} ORDER BY id`),
        ),
      );

    it('keeps every row and reference, and turns foreign keys back on', async () => {
      const driver = await populated();
      const [accounts, items, ...rest] = await dump(driver);
      expect(await migrate(driver)).toEqual({ from: 7, to: 10 });
      const [accounts8, items8, ...rest8] = await dump(driver);
      expect(accounts8).toEqual(accounts!.map((a) => ({ ...a, apr_bps: null, monthly_payment_cents: null })));
      expect(items8).toEqual(items!.map((r) => ({ ...r, to_account_id: null })));
      expect(rest8).toEqual(rest);
      expect(await driver.query('PRAGMA foreign_key_check')).toEqual([]);
      expect(await fkOn(driver)).toBe(1);
      expect(await driver.query('SELECT count(*) AS n FROM goal_accounts')).toEqual([{ n: 0 }]);
      // The new constraints hold, and references still point into the rebuilt tables.
      await expect(
        driver.execute(
          "INSERT INTO accounts (id, name, kind, opening_balance_cents, opening_date, apr_bps, created_at, updated_at) VALUES ('a3', 'Cash', 'cash', 0, '2026-01-01', 500, 'c', 'u')",
        ),
      ).rejects.toThrow(/CHECK/);
      await driver.execute(
        "INSERT INTO accounts (id, name, kind, opening_balance_cents, opening_date, apr_bps, monthly_payment_cents, created_at, updated_at) VALUES ('a4', 'Car loan', 'loan', -1240000, '2026-01-01', 650, 45000, 'c', 'u')",
      );
      await expect(
        driver.execute(
          "INSERT INTO recurring_items (id, name, type, amount_cents, account_id, frequency, first_date, next_due, created_at, updated_at) VALUES ('r2', 'Loan', 'transfer', 45000, 'a1', 'monthly', '2026-01-01', '2026-09-01', 'c', 'u')",
        ),
      ).rejects.toThrow(/CHECK/);
      await driver.execute(
        "INSERT INTO recurring_items (id, name, type, amount_cents, account_id, to_account_id, frequency, first_date, next_due, created_at, updated_at) VALUES ('r2', 'Loan', 'transfer', 45000, 'a1', 'a4', 'monthly', '2026-01-01', '2026-09-01', 'c', 'u')",
      );
      await expect(
        driver.execute(
          "INSERT INTO transactions (id, type, amount_cents, date, account_id, created_at, updated_at) VALUES ('t9', 'expense', 1, '2026-08-01', 'missing', 'c', 'u')",
        ),
      ).rejects.toThrow(/FOREIGN KEY/);
    });

    it('a failing step leaves schema 7, every row, and foreign keys on', async () => {
      const driver = await populated();
      const before = await dump(driver);
      const broken = {
        version: 8,
        name: 'broken',
        foreignKeysOff: true,
        sql: 'CREATE TABLE accounts_new (id TEXT); DROP TABLE accounts; SELECT no_such_function();',
      };
      await expect(migrate(driver, { migrations: [...upTo7, broken] })).rejects.toThrow(/no_such_function/);
      expect(await currentSchemaVersion(driver)).toBe(7);
      expect(await dump(driver)).toEqual(before);
      expect(await fkOn(driver)).toBe(1);
    });

    it('a step that leaves a reference pointing nowhere is undone', async () => {
      const driver = await populated();
      const before = await dump(driver);
      const dangling = {
        version: 8,
        name: 'dangling',
        foreignKeysOff: true,
        sql: "DELETE FROM accounts WHERE id = 'a2';",
      };
      await expect(migrate(driver, { migrations: [...upTo7, dangling] })).rejects.toThrow(
        'pointing to missing ones',
      );
      expect(await currentSchemaVersion(driver)).toBe(7);
      expect(await dump(driver)).toEqual(before);
      expect(await fkOn(driver)).toBe(1);
    });

    it('reads the flag from the file', () => {
      expect(MIGRATIONS.find((m) => m.version === 8)?.foreignKeysOff).toBe(true);
      expect(MIGRATIONS.filter((m) => m.foreignKeysOff).map((m) => m.version)).toEqual([8]);
    });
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
