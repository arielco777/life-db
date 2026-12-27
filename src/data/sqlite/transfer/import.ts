import type { SqlParam, SqlStatement } from '../../driver';
import { aiPrivacySweepStatements } from '../repositories/aiChats';
import { clearChunksStatements } from '../repositories/journalChunks';
import type { RepoContext } from '../context';
import { isValidSetting } from '../repositories/settings';
import { DomainError } from '@/domain/errors';
import { DEFAULT_MONEY_CATEGORY_IDS } from '@/domain/ids';
import {
  expectedNaturalId,
  referencedTable,
  REFERENCES,
  TABLE_LABELS,
  type ImportMode,
  type ImportPlan,
  type TableCounts,
} from '@/domain/importFile';
import {
  EXPORT_TABLE_NAMES,
  EXPORT_TABLES,
  exportColumns,
  snakeCase,
  type ExportFile,
  type ExportTable,
} from '@/domain/transfer';

/**
 * Import (V1.5 design §4): `plan` checks a parsed export against the app's data and
 * counts what will change, reading only; `apply` writes it in one transaction.
 */

type Row = Record<string, unknown> & { id: string; updatedAt: string; deletedAt: string | null };
type AppRow = { updatedAt: string; deletedAt: string | null; name?: string; kind?: string };
type AppIndex = Record<ExportTable, Map<string, AppRow>>;

const rowsOf = (file: ExportFile, table: ExportTable) => file[table] as unknown as Row[];
const isLive = (r: { deletedAt: string | null }) => r.deletedAt === null;
const zero = (): TableCounts => ({ add: 0, update: 0, remove: 0, unchanged: 0 });

/** "a habit", "an account". */
const article = (noun: string) => `${/^[aeiou]/.test(noun) ? 'an' : 'a'} ${noun}`;

const fail = (message: string): never => {
  throw new DomainError('validation', message);
};

/** id, updated_at, deleted_at (and the name, for tags, categories and accounts) of every app row. */
async function loadAppIndex(ctx: RepoContext): Promise<AppIndex> {
  const out = {} as AppIndex;
  for (const table of EXPORT_TABLE_NAMES) {
    const withName = ['tags', 'categories', 'accounts', 'moneyCategories'].includes(table);
    const withKind = table === 'moneyCategories';
    const rows = await ctx.db.query<{
      id: string;
      updated_at: string;
      deleted_at: string | null;
      name?: string;
      kind?: string;
    }>(
      `SELECT id, updated_at, deleted_at${withName ? ', name' : ''}${withKind ? ', kind' : ''} FROM ${EXPORT_TABLES[table].sql}`,
    );
    out[table] = new Map(
      rows.map((r) => [
        r.id,
        { updatedAt: r.updated_at, deletedAt: r.deleted_at, name: r.name, kind: r.kind },
      ]),
    );
  }
  return out;
}

/**
 * IMP-4: a tag, custom category or spending category in the file with the same name as a
 * *different* live one in the app is combined with the app's (TAG-4 merge): the file's
 * record is dropped, and everything that used it moves to the app's. Tag links get their
 * natural ID again, because it includes the tag's ID. Same-name accounts are renamed
 * instead. Returns the rewritten file and how many were combined or renamed.
 */
function combineSameNames(file: ExportFile, app: AppIndex) {
  type Named = 'tags' | 'categories' | 'moneyCategories' | 'accounts';
  /** Tags and categories match by name; spending categories by kind and name (MNY-10). */
  const keyOf = (table: Named, r: Record<string, unknown>) =>
    `${table === 'moneyCategories' ? `${String(r.kind)}:` : ''}${String(r.name).toLowerCase()}`;
  const remapFor = (table: Named) => {
    const fileById = new Map(rowsOf(file, table).map((r) => [r.id, r]));
    // App records this merge will delete can't absorb anything.
    const willBeDeleted = (id: string, a: AppRow) => {
      const f = fileById.get(id);
      return !!f && !isLive(f) && f.updatedAt > a.updatedAt;
    };
    const byName = new Map<string, string>();
    for (const [id, a] of app[table])
      if (a.deletedAt === null && a.name !== undefined && !willBeDeleted(id, a))
        byName.set(keyOf(table, a), id);
    const remap = new Map<string, string>();
    for (const r of rowsOf(file, table)) {
      if (!isLive(r)) continue;
      const target = byName.get(keyOf(table, r));
      if (target && target !== r.id) remap.set(r.id, target);
    }
    return { remap, taken: new Set([...byName.keys()]) };
  };
  const tags = remapFor('tags').remap;
  const categories = remapFor('categories').remap;
  const moneyCategories = remapFor('moneyCategories').remap;
  // Accounts aren't combined: their balances would mix. One with the name of a different
  // account in the app is kept apart under a new name, "Checking (imported)".
  const accountClash = remapFor('accounts');
  const renamed = new Map<string, string>();
  const taken = new Set([
    ...accountClash.taken,
    ...rowsOf(file, 'accounts')
      .filter(isLive)
      .map((r) => keyOf('accounts', r)),
  ]);
  for (const id of accountClash.remap.keys()) {
    const r = rowsOf(file, 'accounts').find((a) => a.id === id)!;
    let name = `${String(r.name).slice(0, 69)} (imported)`;
    for (let n = 2; taken.has(name.toLowerCase()); n++)
      name = `${String(r.name).slice(0, 65)} (imported ${n})`;
    taken.add(name.toLowerCase());
    renamed.set(id, name);
  }
  const combined = { tags: tags.size, categories: categories.size, moneyCategories: moneyCategories.size };
  if (tags.size === 0 && categories.size === 0 && moneyCategories.size === 0 && renamed.size === 0)
    return { file, combined, renamedAccounts: 0 };

  const out = { ...file } as Record<string, unknown>;
  const moveCategory = (map: Map<string, string>) => (r: Row) =>
    typeof r.categoryId === 'string' && map.has(r.categoryId)
      ? { ...r, categoryId: map.get(r.categoryId) }
      : r;
  out.tags = file.tags.filter((t) => !tags.has(t.id));
  out.categories = file.categories.filter((c) => !categories.has(c.id));
  for (const table of ['habits', 'goals', 'journalEntries', 'lifeEvents'] as const)
    out[table] = rowsOf(file, table).map(moveCategory(categories));
  out.moneyCategories = file.moneyCategories.filter((c) => !moneyCategories.has(c.id));
  for (const table of ['recurringItems', 'transactions'] as const)
    out[table] = rowsOf(file, table).map(moveCategory(moneyCategories));
  out.accounts = rowsOf(file, 'accounts').map((a) =>
    renamed.has(a.id) ? { ...a, name: renamed.get(a.id) } : a,
  );
  // Two links can become the same one (the entity was tagged with both): keep the newest.
  const newest = (rows: Row[]) => {
    const byId = new Map<string, Row>();
    for (const r of rows) {
      const prev = byId.get(r.id);
      if (!prev || r.updatedAt > prev.updatedAt) byId.set(r.id, r);
    }
    return [...byId.values()].sort((a, b) => (a.id < b.id ? -1 : 1));
  };
  out.entityTags = newest(
    rowsOf(file, 'entityTags').map((r) => {
      const moved = tags.has(r.tagId as string) ? { ...r, tagId: tags.get(r.tagId as string) } : r;
      return { ...moved, id: expectedNaturalId('entityTags', moved)! } as Row;
    }),
  );
  // A budget on a combined spending category moves to the app's category, and its ID (and its
  // month rows' IDs) follow, so it lines up with the app's budget on it (V1.3.1 design §2.3).
  const budgetIds = new Map<string, string>();
  out.budgets = newest(
    rowsOf(file, 'budgets').map((r) => {
      const moved = moveCategory(moneyCategories)(r);
      const id = expectedNaturalId('budgets', moved)!;
      if (id !== r.id) budgetIds.set(r.id, id);
      return { ...moved, id } as Row;
    }),
  );
  out.budgetMonths = newest(
    rowsOf(file, 'budgetMonths').map((r) => {
      const moved = budgetIds.has(r.budgetId as string)
        ? { ...r, budgetId: budgetIds.get(r.budgetId as string) }
        : r;
      return { ...moved, id: expectedNaturalId('budgetMonths', moved)! } as Row;
    }),
  );
  return { file: out as ExportFile, combined, renamedAccounts: renamed.size };
}

/**
 * IMP-2: every reference points to a record in the file or (merge) in the app. A live
 * record pointing nowhere makes the file unimportable; a deletion pointing nowhere is
 * dropped, since there's nothing left for it to delete.
 */
function checkReferences(file: ExportFile, app: AppIndex | null) {
  const fileIds = Object.fromEntries(
    EXPORT_TABLE_NAMES.map((t) => [t, new Set(rowsOf(file, t).map((r) => r.id))]),
  ) as Record<ExportTable, Set<string>>;
  const exists = (t: ExportTable, id: string) => fileIds[t].has(id) || !!app?.[t].has(id);
  let dropped = 0;
  const out = { ...file } as Record<string, unknown>;
  for (const table of EXPORT_TABLE_NAMES) {
    const refs = REFERENCES[table];
    if (!refs) continue;
    out[table] = rowsOf(file, table).filter((r) => {
      for (const ref of refs) {
        const v = r[ref.column];
        if (v === null || v === undefined) continue; // optional, or not kept by a tombstone
        const target = referencedTable(ref, r);
        if (exists(target, String(v))) continue;
        if (!isLive(r)) {
          dropped++;
          return false;
        }
        return fail(
          `This export can’t be imported: ${article(TABLE_LABELS[table].one)} refers to ${article(TABLE_LABELS[target].one)} that isn’t in the file${app ? ' or in Life DB' : ''}.`,
        );
      }
      return true;
    });
  }
  return { file: out as ExportFile, dropped };
}

export async function planImport(ctx: RepoContext, input: ExportFile, mode: ImportMode): Promise<ImportPlan> {
  const app = await loadAppIndex(ctx);
  const combinedResult =
    mode === 'merge'
      ? combineSameNames(input, app)
      : { file: input, combined: { tags: 0, categories: 0, moneyCategories: 0 }, renamedAccounts: 0 };
  const { file, dropped } = checkReferences(combinedResult.file, mode === 'merge' ? app : null);

  const counts = Object.fromEntries(EXPORT_TABLE_NAMES.map((t) => [t, zero()])) as Record<
    ExportTable,
    TableCounts
  >;
  for (const table of EXPORT_TABLE_NAMES) {
    const c = counts[table];
    if (mode === 'replace') {
      c.add = rowsOf(file, table).filter(isLive).length;
      // Seeded spending categories the file doesn't have are kept (see applyImport).
      const kept = (id: string) =>
        table === 'moneyCategories' &&
        (Object.values(DEFAULT_MONEY_CATEGORY_IDS) as string[]).includes(id) &&
        !rowsOf(file, table).some((r) => r.id === id);
      c.remove = [...app[table]].filter(([id, a]) => isLive(a) && !kept(id)).length;
      continue;
    }
    for (const r of rowsOf(file, table)) {
      const a = app[table].get(r.id);
      if (!a) {
        if (isLive(r)) c.add++;
        else c.unchanged++; // a deletion of something the app never had
      } else if (r.updatedAt > a.updatedAt) {
        if (isLive(r)) c.update++;
        else if (isLive(a)) c.remove++;
        else c.unchanged++;
      } else c.unchanged++;
    }
  }
  return {
    mode,
    file,
    counts,
    combined: combinedResult.combined,
    renamedAccounts: combinedResult.renamedAccounts,
    droppedDeletions: dropped,
  };
}

// ───────── apply ─────────

/** Rows per multi-row statement: few statements, well under SQLite's parameter limit. */
const BATCH = 200;

/**
 * Values for a deleted record's required columns when a replace inserts it (design §4.3).
 * Deleted rows are never read; these exist only so the deletion can be merged later.
 */
function tombstoneFill(table: ExportTable, r: Row): Record<string, unknown> {
  const day = r.createdAt ? String(r.createdAt).slice(0, 10) : '2000-01-01';
  switch (table) {
    case 'categories':
    case 'tags':
    case 'lifeEvents':
      return table === 'lifeEvents' ? { name: '', startDate: day } : { name: '' };
    case 'habits':
      return { name: '', type: 'boolean', startDate: day };
    case 'habitEntries':
      return { value: 0 };
    case 'goals':
      return { title: '' };
    case 'goalMilestones':
      return { title: '' };
    case 'journalEntries':
      return { entryDate: day, body: '' };
    case 'aiChats':
      return { title: 'Deleted chat' };
    case 'aiMessages':
      return { role: 'user', content: '' };
    case 'aiMessageExcerpts':
      return { n: 1, entryDate: day, text: '' };
    case 'duties':
      return { weekday: 'mon', title: '-', countsFrom: day };
    case 'dutyChecks':
      return { checkedOn: r.date };
    case 'goalProgress':
      return { value: 0 };
    case 'accounts':
      return { name: '-', kind: 'cash', openingBalanceCents: 0, openingDate: day };
    case 'moneyCategories':
      return { name: '-', kind: 'expense' };
    case 'recurringItems':
      return {
        name: '-',
        type: r.toAccountId ? 'transfer' : 'expense',
        amountCents: 1,
        frequency: 'monthly',
        firstDate: day,
        nextDue: day,
      };
    case 'transactions':
      return { type: r.toAccountId ? 'transfer' : 'expense', amountCents: 1, date: day };
    default:
      return {};
  }
}

function sqlValue(table: ExportTable, key: string, v: unknown): SqlParam {
  if ((EXPORT_TABLES[table].booleans as readonly string[]).includes(key)) return v ? 1 : 0;
  return (v ?? null) as SqlParam;
}

/** Multi-row INSERTs of `rows`, all with the columns `keys`. `upsert`: newer wins (IMP-4). */
function inserts(
  table: ExportTable,
  keys: string[],
  rows: Record<string, unknown>[],
  upsert: boolean,
): SqlStatement[] {
  const sql = EXPORT_TABLES[table].sql;
  const cols = keys.map(snakeCase);
  const tuple = `(${cols.map(() => '?').join(', ')})`;
  const conflict = upsert
    ? ` ON CONFLICT(id) DO UPDATE SET ${cols
        .filter((c) => c !== 'id')
        .map((c) => `${c} = excluded.${c}`)
        .join(', ')} WHERE excluded.updated_at > ${sql}.updated_at`
    : '';
  const out: SqlStatement[] = [];
  for (let i = 0; i < rows.length; i += BATCH) {
    const batch = rows.slice(i, i + BATCH);
    out.push({
      sql: `INSERT INTO ${sql} (${cols.join(', ')}) VALUES ${batch.map(() => tuple).join(', ')}${conflict}`,
      params: batch.flatMap((r) => keys.map((k) => sqlValue(table, k, r[k]))),
    });
  }
  return out;
}

/** Merge: apply deletions that are newer than the app's record (IMP-4). */
function deletions(table: ExportTable, rows: Row[]): SqlStatement[] {
  const sql = EXPORT_TABLES[table].sql;
  const out: SqlStatement[] = [];
  for (let i = 0; i < rows.length; i += BATCH) {
    const batch = rows.slice(i, i + BATCH);
    out.push({
      sql: `UPDATE ${sql} SET deleted_at = v.column2, updated_at = v.column3
            FROM (VALUES ${batch.map(() => '(?, ?, ?)').join(', ')}) AS v
            WHERE ${sql}.id = v.column1 AND ${sql}.updated_at < v.column3`,
      params: batch.flatMap((r) => [r.id, r.deletedAt, r.updatedAt]),
    });
  }
  return out;
}

export async function applyImport(ctx: RepoContext, plan: ImportPlan): Promise<void> {
  const { file, mode } = plan;
  // SEM-3: an import clears search by meaning's index, to be rebuilt. First, so replacing
  // can delete journal entries the index points to.
  const stmts: SqlStatement[] = [...clearChunksStatements()];
  if (mode === 'replace') {
    // Emptying the search index first keeps the per-row delete triggers from scanning it.
    stmts.push({ sql: 'DELETE FROM search_index' });
    // The seeded spending categories stay unless the file has its own copy: a file older than
    // format 4 has none, and every install shares their IDs (design §2.4).
    const fileMoneyCategories = new Set(file.moneyCategories.map((c) => c.id));
    const keep = Object.values(DEFAULT_MONEY_CATEGORY_IDS).filter((id) => !fileMoneyCategories.has(id));
    for (const table of [...EXPORT_TABLE_NAMES].reverse())
      stmts.push(
        table === 'moneyCategories' && keep.length
          ? {
              sql: `DELETE FROM money_categories WHERE id NOT IN (${keep.map(() => '?').join(', ')})`,
              params: keep,
            }
          : { sql: `DELETE FROM ${EXPORT_TABLES[table].sql}` },
      );
    for (const table of EXPORT_TABLE_NAMES) {
      const rows = rowsOf(file, table);
      stmts.push(...inserts(table, exportColumns(table), rows.filter(isLive), false));
      const gone = rows.filter((r) => !isLive(r)).map((r) => ({ ...tombstoneFill(table, r), ...r }));
      if (gone.length) stmts.push(...inserts(table, Object.keys(gone[0]!), gone, false));
    }
    const now = ctx.now();
    for (const [key, value] of Object.entries(file.settings)) {
      if (!isValidSetting(key, value)) continue; // e.g. a date format this version doesn't offer
      stmts.push({
        sql: `INSERT INTO settings (key, value, updated_at) VALUES (?, ?, ?)
              ON CONFLICT(key) DO UPDATE SET value = excluded.value, updated_at = excluded.updated_at`,
        params: [key, JSON.stringify(value), now],
      });
    }
  } else {
    for (const table of EXPORT_TABLE_NAMES) {
      const rows = rowsOf(file, table);
      stmts.push(...inserts(table, exportColumns(table), rows.filter(isLive), true));
      stmts.push(
        ...deletions(
          table,
          rows.filter((r) => !isLive(r)),
        ),
      );
    }
  }
  // Imported deletions and "Keep from companion" leave no private text in chats (V1.4.0).
  stmts.push(...aiPrivacySweepStatements(ctx.now()));
  await ctx.db.transaction(stmts);
}
