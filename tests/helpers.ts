import { createNodeDriver } from './nodeDriver';
import { createRepositories, migrate } from '@/data/sqlite';
import type { Migration } from '@/data/sqlite/migrate';
import type { SqlDriver, SqlParam } from '@/data/driver';
import type { Clock } from '@/domain/services/clock';

/** A controllable clock; `advance` moves time forward so updated_at values differ. */
export function fakeClock(start = '2026-08-14T12:00:00') {
  let t = new Date(start).getTime();
  const clock: Clock & { set(iso: string): void; advance(ms?: number): void } = {
    now: () => new Date(t),
    set: (iso) => {
      t = new Date(iso).getTime();
    },
    advance: (ms = 1000) => {
      t += ms;
    },
  };
  return clock;
}

/** A migrated in-memory database. `migrations` builds an older schema (upgrade tests). */
export async function setup(start?: string, { migrations }: { migrations?: Migration[] } = {}) {
  const driver = createNodeDriver();
  const clock = fakeClock(start);
  await migrate(driver, { clock, migrations });
  const repos = createRepositories(driver, clock);
  return { driver, clock, repos, db: driver.db };
}

interface Hold {
  match: (kind: string, sql: string) => boolean;
  used: boolean;
  fail: boolean;
  reached: () => void;
  gate: Promise<void>;
}

/**
 * Wraps a driver so chosen calls can be held and released later, in another order (V1.2.5,
 * SAVE-5, audit 2026-12-25). That is what the Rust side allows: every `db_*` command is async
 * and they race for one `Mutex<Connection>`, which serves them in no particular order.
 */
export function gatedDriver(inner: SqlDriver) {
  const holds: Hold[] = [];
  let closed = false;
  let writes = 0;
  const notOpen = () => new Error('The database is not open.');
  const pass = async <T>(kind: string, sql: string, run: () => Promise<T>): Promise<T> => {
    if (closed) throw notOpen();
    const h = holds.find((x) => !x.used && x.match(kind, sql));
    if (h) {
      h.used = true;
      h.reached();
      await h.gate;
      if (h.fail) throw new Error('disk I/O error');
    }
    if (closed) throw notOpen();
    const result = await run();
    if (kind !== 'query') writes++;
    return result;
  };
  const driver: SqlDriver = {
    query: <T>(sql: string, params?: SqlParam[]) => pass('query', sql, () => inner.query<T>(sql, params)),
    execute: (sql, params) => pass('execute', sql, () => inner.execute(sql, params)),
    transaction: (statements) =>
      pass('transaction', statements[0]?.sql ?? '', () => inner.transaction(statements)),
    runScript: (sql) => inner.runScript(sql),
  };
  return {
    driver,
    /**
     * Holds the next call matching `match` until `release()`. `reached` resolves once it's
     * held. With `fail`, the call fails when released instead of running.
     */
    hold(match: Hold['match'], { fail = false } = {}) {
      let release!: () => void;
      let reached!: () => void;
      const reachedP = new Promise<void>((r) => (reached = r));
      const gate = new Promise<void>((r) => (release = r));
      holds.push({ match, used: false, fail, reached, gate });
      return { reached: reachedP, release };
    },
    /** How many writes (`execute`, `transaction`) have run. */
    writes: () => writes,
    /** What `lock_now` does to the Rust state: every later call fails as not open. */
    close: () => {
      closed = true;
    },
  };
}
