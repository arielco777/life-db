import type { SqlDriver } from '../driver';
import { nowUtc, systemClock, type Clock } from '@/domain/services/clock';

export interface Migration {
  version: number;
  name: string;
  sql: string;
  /**
   * Table rebuilds (V1.3.2 design §2.1, NFR-47): the runner turns foreign keys off around the
   * transaction and checks every reference inside it. Set by a first line of
   * `-- migrate: foreign-keys-off` in the file.
   */
  foreignKeysOff?: boolean;
}

const FK_OFF_MARKER = /^\s*--\s*migrate:\s*foreign-keys-off\b/;

const files = import.meta.glob('./migrations/*.sql', {
  query: '?raw',
  import: 'default',
  eager: true,
}) as Record<string, string>;

/** Bundled migrations, sorted by version. File names: `NNNN_name.sql`. */
export const MIGRATIONS: Migration[] = Object.entries(files)
  .map(([path, sql]) => {
    const m = /\/(\d{4})_([\w-]+)\.sql$/.exec(path);
    if (!m) throw new Error(`Bad migration file name: ${path}`);
    return { version: Number(m[1]), name: m[2]!, sql, foreignKeysOff: FK_OFF_MARKER.test(sql) };
  })
  .sort((a, b) => a.version - b.version);

export const LATEST_SCHEMA_VERSION = MIGRATIONS.at(-1)?.version ?? 0;

export class DatabaseTooNewError extends Error {
  constructor(
    readonly dbVersion: number,
    readonly appVersion: number,
  ) {
    super(`Database schema v${dbVersion} is newer than this app supports (v${appVersion}). Update the app.`);
    this.name = 'DatabaseTooNewError';
  }
}

/** Thrown when a migration run with foreign keys off leaves a reference pointing nowhere. */
export class BrokenReferencesError extends Error {
  constructor() {
    super('The database update left records pointing to missing ones, so it was undone.');
    this.name = 'BrokenReferencesError';
  }
}

/**
 * Fails the script's transaction when `PRAGMA foreign_key_check` finds anything: a SELECT
 * can't fail, so the count goes into a table whose CHECK rejects anything but 0.
 */
const FK_CHECK = `
CREATE TEMP TABLE _fk_check (problems INTEGER CHECK (problems = 0));
INSERT INTO _fk_check SELECT count(*) FROM pragma_foreign_key_check;
DROP TABLE _fk_check;`;

export async function currentSchemaVersion(driver: SqlDriver): Promise<number> {
  const exists = await driver.query<{ n: number }>(
    "SELECT count(*) AS n FROM sqlite_master WHERE type = 'table' AND name = 'schema_migrations'",
  );
  if (!exists[0]?.n) return 0;
  const rows = await driver.query<{ v: number | null }>('SELECT max(version) AS v FROM schema_migrations');
  return rows[0]?.v ?? 0;
}

export interface MigrateOptions {
  migrations?: Migration[];
  clock?: Clock;
  /** Called once before migrating an existing (non-empty) DB, e.g. to take a backup (NFR-3). */
  beforeMigrate?: (fromVersion: number, toVersion: number) => Promise<void>;
}

/**
 * Applies all pending migrations, with their schema_migrations rows, in one transaction.
 * Refuses to touch a DB created by a newer app version.
 */
export async function migrate(
  driver: SqlDriver,
  { migrations = MIGRATIONS, clock = systemClock, beforeMigrate }: MigrateOptions = {},
): Promise<{ from: number; to: number }> {
  const latest = migrations.at(-1)?.version ?? 0;
  const from = await currentSchemaVersion(driver);
  if (from > latest) throw new DatabaseTooNewError(from, latest);

  const pending = migrations.filter((m) => m.version > from);
  if (pending.length === 0) return { from, to: from };
  if (from > 0 && beforeMigrate) await beforeMigrate(from, latest);

  // All pending migrations in ONE transaction (DIST-3): if any step fails, the database
  // stays exactly at `from`, so the previous app version can still open it. Migrations must
  // therefore be transaction-safe (no VACUUM or BEGIN/COMMIT). A migration that rebuilds
  // tables sets `foreignKeysOff`: the runner, not the migration, turns foreign keys off before
  // the transaction (SQLite ignores the pragma inside one), checks every reference before
  // committing, and turns them on again whatever happens (NFR-47).
  const appliedAt = nowUtc(clock);
  const fkOff = pending.some((m) => m.foreignKeysOff);
  const script =
    pending
      .map(
        (m) =>
          `${m.sql}\n;\nINSERT INTO schema_migrations (version, name, applied_at) VALUES (${m.version}, '${m.name.replace(/'/g, "''")}', '${appliedAt}');`,
      )
      .join('\n') + (fkOff ? FK_CHECK : '');
  if (!fkOff) {
    await driver.runScript(script);
    return { from, to: latest };
  }
  await driver.execute('PRAGMA foreign_keys = OFF');
  try {
    await driver.runScript(script);
  } catch (e) {
    if (String((e as { message?: unknown })?.message ?? e).includes('problems = 0'))
      throw new BrokenReferencesError();
    throw e;
  } finally {
    await driver.execute('PRAGMA foreign_keys = ON');
  }
  return { from, to: latest };
}
