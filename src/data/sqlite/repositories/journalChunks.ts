import type { SqlParam, SqlStatement } from '../../driver';
import type { RepoContext } from '../context';
import { naturalId } from '@/domain/ids';
import type { JournalChunkRepository, StoredChunk } from '@/domain/repositories';

/** Entries that may be indexed (SEM-2): live, and not kept from the companion. */
const INDEXABLE = 'j.deleted_at IS NULL AND j.keep_from_ai = 0';

/**
 * SEM-4: an entry's vectors and state row, gone at once. Used in the same transaction as
 * deleting the entry or marking it *Keep from companion*. Without `entryId`, the whole index
 * (an import, journal access turned off, Clear search index).
 */
export function clearChunksStatements(entryId?: string): SqlStatement[] {
  return entryId
    ? [
        { sql: 'DELETE FROM journal_chunks WHERE entry_id = ?', params: [entryId] },
        { sql: 'DELETE FROM journal_index_state WHERE entry_id = ?', params: [entryId] },
      ]
    : [{ sql: 'DELETE FROM journal_chunks' }, { sql: 'DELETE FROM journal_index_state' }];
}

interface ChunkRow {
  id: string;
  entry_id: string;
  seq: number;
  start: number;
  length: number;
  vector: string;
  dims: number;
}

/** Search by meaning's index (V1.4.1 design §2.3). A cache: hard deletes, never exported. */
export function createJournalChunkRepository(ctx: RepoContext): JournalChunkRepository {
  const { db } = ctx;
  return {
    async forModel(model, entryIds) {
      if (entryIds && !entryIds.length) return [];
      const only = entryIds ? `AND c.entry_id IN (${entryIds.map(() => '?').join(', ')})` : '';
      const rows = await db.query<ChunkRow>(
        `SELECT c.id, c.entry_id, c.seq, c.start, c.length, c.vector, c.dims
           FROM journal_chunks c JOIN journal_entries j ON j.id = c.entry_id
          WHERE c.model = ? AND ${INDEXABLE} ${only}
          ORDER BY c.entry_id, c.seq`,
        [model, ...(entryIds ?? [])],
      );
      return rows.map((r): StoredChunk => ({
        id: r.id,
        entryId: r.entry_id,
        seq: r.seq,
        start: r.start,
        length: r.length,
        vector: r.vector,
        dims: r.dims,
      }));
    },
    async indexable(entryIds, filters) {
      if (!entryIds.length) return new Map();
      const conditions: string[] = [];
      const params: SqlParam[] = [];
      if (filters.from) {
        conditions.push('j.entry_date >= ?');
        params.push(filters.from);
      }
      if (filters.to) {
        conditions.push('j.entry_date <= ?');
        params.push(filters.to);
      }
      if (filters.categoryId === null) conditions.push('j.category_id IS NULL');
      else if (filters.categoryId) {
        conditions.push('j.category_id = ?');
        params.push(filters.categoryId);
      }
      if (filters.tagId) {
        conditions.push(`EXISTS (SELECT 1 FROM entity_tags et WHERE et.entity_type = 'journal_entry'
                         AND et.entity_id = j.id AND et.tag_id = ? AND et.deleted_at IS NULL)`);
        params.push(filters.tagId);
      }
      const rows = await db.query<{ id: string; ok: number }>(
        `SELECT j.id, ${conditions.length ? `(${conditions.join(' AND ')})` : '1'} AS ok
           FROM journal_entries j
          WHERE j.id IN (${entryIds.map(() => '?').join(', ')}) AND ${INDEXABLE}`,
        [...params, ...entryIds],
      );
      return new Map(rows.map((r) => [r.id, !!r.ok]));
    },
    async hashes(entryId, model) {
      const rows = await db.query<{ seq: number; content_hash: string }>(
        'SELECT seq, content_hash FROM journal_chunks WHERE entry_id = ? AND model = ?',
        [entryId, model],
      );
      return new Map(rows.map((r) => [r.seq, r.content_hash]));
    },
    async replace(entryId, entryUpdatedAt, model, digest, chunks) {
      const now = ctx.now();
      // Every statement checks the entry is still indexable and unchanged since it was read.
      const unchanged = `EXISTS (SELECT 1 FROM journal_entries j WHERE j.id = ? AND j.updated_at = ? AND ${INDEXABLE})`;
      const guard = [entryId, entryUpdatedAt];
      const stmts: SqlStatement[] = [
        {
          sql: `DELETE FROM journal_chunks WHERE entry_id = ? AND model = ? AND seq >= ? AND ${unchanged}`,
          params: [entryId, model, chunks.length, ...guard],
        },
      ];
      for (const c of chunks) {
        const id = naturalId('journal_chunk', entryId, String(c.seq), model);
        // A chunk without a vector is unchanged: it keeps its stored vector (and when it was
        // made), and its offsets follow. Taken in the SELECT: NOT NULL is checked before upsert.
        const kept = (column: string) => `(SELECT ${column} FROM journal_chunks WHERE id = ?)`;
        stmts.push({
          sql: `INSERT INTO journal_chunks
                  (id, entry_id, seq, model, content_hash, start, length, vector, dims, created_at)
                SELECT ?, ?, ?, ?, ?, ?, ?, coalesce(?, ${kept('vector')}), coalesce(?, ${kept('dims')}),
                       CASE WHEN ? IS NULL THEN ${kept('created_at')} ELSE ? END
                 WHERE ${unchanged}
                ON CONFLICT(id) DO UPDATE SET
                  content_hash = excluded.content_hash, start = excluded.start, length = excluded.length,
                  vector = excluded.vector, dims = excluded.dims, created_at = excluded.created_at`,
          params: [
            id,
            entryId,
            c.seq,
            model,
            c.contentHash,
            c.start,
            c.length,
            c.vector,
            id,
            c.dims,
            id,
            c.vector,
            id,
            now,
            ...guard,
          ],
        });
      }
      // `indexed_at` holds the entry's `updated_at` as it was indexed, not the time now: an entry
      // is current when the two are equal. Comparing with the clock would leave an entry whose
      // `updated_at` is ahead of it (a clock change, an import from another computer) pending
      // forever, indexed again in every batch.
      stmts.push({
        sql: `INSERT INTO journal_index_state (entry_id, model, model_digest, indexed_at)
              SELECT ?, ?, ?, ? WHERE ${unchanged}
              ON CONFLICT(entry_id, model) DO UPDATE SET
                model_digest = excluded.model_digest, indexed_at = excluded.indexed_at`,
        params: [entryId, model, digest, entryUpdatedAt, ...guard],
      });
      await db.transaction(stmts);
    },
    async removeEntry(entryId) {
      await db.transaction(clearChunksStatements(entryId));
    },
    async removeAll() {
      await db.transaction(clearChunksStatements());
    },
    async removeOtherModels(model, digest) {
      if (!digest) {
        await db.transaction([
          { sql: 'DELETE FROM journal_chunks WHERE model <> ?', params: [model] },
          { sql: 'DELETE FROM journal_index_state WHERE model <> ?', params: [model] },
        ]);
        return;
      }
      // Made by another digest, or by an unknown one when the model is known to have changed.
      const outdated = `model_digest <> ? AND (model_digest <> '' OR EXISTS (
        SELECT 1 FROM journal_index_state o WHERE o.model = ? AND o.model_digest NOT IN ('', ?)))`;
      await db.transaction([
        {
          sql: `DELETE FROM journal_chunks
                 WHERE model <> ?
                    OR entry_id IN (SELECT entry_id FROM journal_index_state
                                     WHERE model = ? AND ${outdated})`,
          params: [model, model, digest, model, digest],
        },
        {
          sql: `DELETE FROM journal_index_state WHERE model <> ? OR (${outdated})`,
          params: [model, digest, model, digest],
        },
        {
          sql: "UPDATE journal_index_state SET model_digest = ? WHERE model = ? AND model_digest = ''",
          params: [digest, model],
        },
      ]);
    },
    async dims(model) {
      const [row] = await db.query<{ dims: number }>(
        'SELECT dims FROM journal_chunks WHERE model = ? LIMIT 1',
        [model],
      );
      return row?.dims ?? null;
    },
    async pending(model, limit) {
      const rows = await db.query<{ id: string }>(
        `SELECT j.id FROM journal_entries j
           LEFT JOIN journal_index_state s ON s.entry_id = j.id AND s.model = ?
          WHERE ${INDEXABLE} AND (s.entry_id IS NULL OR j.updated_at <> s.indexed_at)
          ORDER BY j.updated_at, j.id
          LIMIT ?`,
        [model, limit],
      );
      return rows.map((r) => r.id);
    },
    async count(model) {
      const [row] = await db.query<{ total: number; ready: number }>(
        `SELECT count(*) AS total,
                count(CASE WHEN s.indexed_at = j.updated_at THEN 1 END) AS ready
           FROM journal_entries j
           LEFT JOIN journal_index_state s ON s.entry_id = j.id AND s.model = ?
          WHERE ${INDEXABLE}`,
        [model],
      );
      return { ready: row?.ready ?? 0, total: row?.total ?? 0 };
    },
  };
}
