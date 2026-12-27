import type { SqlParam } from '../../driver';
import { placeholders, u, type RepoContext } from '../context';
import {
  hasSearchFilters,
  type SearchFilters,
  type SearchHit,
  type SearchOffsets,
  type SearchRepository,
  type SearchResults,
  type SearchType,
  type TagHit,
} from '@/domain/repositories';
import { normalizeTagName } from '@/domain/schemas';
import { MARK_END, MARK_START, searchTokens, toFtsQuery } from '@/domain/services/searchQuery';
import type { GoalStatus } from '@/domain/types';

interface HitRow {
  type: SearchHit['type'];
  id: string;
  src: string;
  src_title: string;
  snip: string;
  rank: number;
  title: string | null;
  date: string | null;
  end_date: string | null;
  category_id: string | null;
  archived_at: string | null;
  status: GoalStatus | null;
}

const RECORD_TYPES = ['journal_entry', 'habit', 'goal', 'life_event'] as const;
type RecordType = (typeof RECORD_TYPES)[number];

/**
 * Browsing (SRCH-9): each record type's table, its date for "newest first" and for the date
 * filter's overlap, and the text whose first line stands in for a snippet.
 */
const BROWSE: Record<
  RecordType,
  {
    table: string;
    select: string;
    order: string;
    overlap: string;
    overlapParams: (f: string, t: string) => string[];
  }
> = {
  journal_entry: {
    table: 'journal_entries',
    select: `nullif(t.title, '') AS title, t.entry_date AS date, NULL AS end_date, NULL AS archived_at,
             NULL AS status, t.body AS text`,
    order: 't.entry_date DESC, t.created_at DESC',
    overlap: 't.entry_date BETWEEN ? AND ?',
    overlapParams: (f, t) => [f, t],
  },
  habit: {
    table: 'habits',
    select: `t.name AS title, NULL AS date, NULL AS end_date, t.archived_at, NULL AS status,
             t.description AS text`,
    order: 'coalesce(t.start_date, substr(t.created_at, 1, 10)) DESC, t.created_at DESC',
    overlap: "t.start_date <= ? AND coalesce(t.end_date, '9999-12-31') >= ?",
    overlapParams: (f, t) => [t, f],
  },
  goal: {
    table: 'goals',
    select: `t.title AS title, NULL AS date, NULL AS end_date, NULL AS archived_at, t.status,
             t.description AS text`,
    order: 'coalesce(t.start_date, substr(t.created_at, 1, 10)) DESC, t.created_at DESC',
    overlap: `coalesce(t.start_date, substr(t.created_at, 1, 10)) <= ?
              AND coalesce(t.completed_at, t.target_date, '9999-12-31') >= ?`,
    overlapParams: (f, t) => [t, f],
  },
  life_event: {
    table: 'life_events',
    select: `t.name AS title, t.start_date AS date, t.end_date, NULL AS archived_at, NULL AS status,
             t.description AS text`,
    order: 't.start_date DESC, t.created_at DESC',
    overlap: 't.start_date <= ? AND coalesce(t.end_date, t.start_date) >= ?',
    overlapParams: (f, t) => [t, f],
  },
};

interface BrowseRow {
  id: string;
  title: string | null;
  date: string | null;
  end_date: string | null;
  category_id: string | null;
  archived_at: string | null;
  status: GoalStatus | null;
  text: string | null;
}

/** The first line of a record's text, as the result's second line (no match to highlight). */
const firstLine = (text: string | null): string => {
  const line = (text ?? '').trim().split('\n', 1)[0]!.trim();
  return line.length > 120 ? `${line.slice(0, 119)}…` : line;
};

/**
 * Search (design §6.7). One FTS5 query over the index the triggers keep in sync, joined back
 * to the source tables for live-ness, titles and filters. Milestone matches resolve to their
 * goal. Tags are matched by name with LIKE.
 */
export function createSearchRepository(ctx: RepoContext): SearchRepository {
  const { db } = ctx;
  const empty = (): SearchResults => ({ hits: [], tags: [] });

  /** SRCH-9: no text, at least one filter. One plain query per type, newest first. */
  async function browse(
    types: Set<SearchType>,
    filters: SearchFilters,
    limit: number,
    offsets: SearchOffsets,
  ): Promise<SearchResults> {
    const counts: Partial<Record<SearchType, number>> = {};
    const pages = await Promise.all(
      RECORD_TYPES.filter((type) => types.has(type)).map(async (type) => {
        const b = BROWSE[type];
        const where = ['t.deleted_at IS NULL'];
        const params: SqlParam[] = [];
        if (filters.from || filters.to) {
          where.push(`(${b.overlap})`);
          params.push(...b.overlapParams(filters.from ?? '0000-01-01', filters.to ?? '9999-12-31'));
        }
        if (filters.categoryId === null) where.push('t.category_id IS NULL');
        else if (filters.categoryId) {
          where.push('t.category_id = ?');
          params.push(filters.categoryId);
        }
        if (filters.tagId) {
          where.push(`EXISTS (SELECT 1 FROM entity_tags et WHERE et.entity_type = '${type}' AND et.entity_id = t.id
                      AND et.tag_id = ? AND et.deleted_at IS NULL)`);
          params.push(filters.tagId);
        }
        // AI-15: entries kept from the companion are left out before anything else.
        if (filters.excludeKeptFromAi && type === 'journal_entry') where.push('t.keep_from_ai = 0');
        const from = `FROM ${b.table} t WHERE ${where.join(' AND ')}`;
        const [rows, [count]] = await Promise.all([
          db.query<BrowseRow>(
            `SELECT t.id, t.category_id, ${b.select} ${from} ORDER BY ${b.order} LIMIT ? OFFSET ?`,
            [...params, limit, offsets[type] ?? 0],
          ),
          db.query<{ n: number }>(`SELECT count(*) AS n ${from}`, params),
        ]);
        counts[type] = count!.n;
        return rows.map((r): SearchHit => ({
          type,
          id: r.id,
          title: u(r.title),
          snippet: firstLine(r.text),
          date: u(r.date),
          endDate: u(r.end_date),
          categoryId: u(r.category_id),
          archived: type === 'habit' ? !!r.archived_at : undefined,
          status: u(r.status),
        }));
      }),
    );

    // Tags have no date or category, and can't carry a tag: only when none of those is set.
    let tags: TagHit[] = [];
    if (
      types.has('tag') &&
      !filters.from &&
      !filters.to &&
      filters.categoryId === undefined &&
      !filters.tagId
    ) {
      const [rows, [count]] = await Promise.all([
        db.query<TagHit>(
          `SELECT t.id, t.name,
                  (SELECT count(*) FROM entity_tags et WHERE et.tag_id = t.id AND et.deleted_at IS NULL) AS count
           FROM tags t WHERE t.deleted_at IS NULL ORDER BY t.name LIMIT ? OFFSET ?`,
          [limit, offsets.tag ?? 0],
        ),
        db.query<{ n: number }>('SELECT count(*) AS n FROM tags WHERE deleted_at IS NULL'),
      ]);
      tags = rows;
      counts.tag = count!.n;
    }
    return { hits: pages.flat(), tags, counts };
  }

  return {
    async search(query, filters = {}, limit = 100, offsets = {}) {
      const types = new Set<SearchType>(filters.types?.length ? filters.types : [...RECORD_TYPES, 'tag']);
      if (!query.trim()) return hasSearchFilters(filters) ? browse(types, filters, limit, offsets) : empty();
      const match = toFtsQuery(query);
      if (!match) return empty();

      const recordTypes = RECORD_TYPES.filter((t) => types.has(t));
      const where: string[] = ['coalesce(j.id, hb.id, g.id, e.id) IS NOT NULL'];
      const params: SqlParam[] = [match];
      where.push(`r.type IN (${placeholders(recordTypes.length || 1)})`);
      params.push(...(recordTypes.length ? recordTypes : ['none']));

      if (filters.from || filters.to) {
        const from = filters.from ?? '0000-01-01';
        const to = filters.to ?? '9999-12-31';
        // Each record's span: a journal entry's day, an event's days, a habit's run, a goal's
        // start (or creation) to its completion or target date.
        where.push(`(
          (r.type = 'journal_entry' AND j.entry_date BETWEEN ? AND ?) OR
          (r.type = 'life_event' AND e.start_date <= ? AND coalesce(e.end_date, e.start_date) >= ?) OR
          (r.type = 'habit' AND hb.start_date <= ? AND coalesce(hb.end_date, '9999-12-31') >= ?) OR
          (r.type = 'goal' AND coalesce(g.start_date, substr(g.created_at, 1, 10)) <= ?
             AND coalesce(g.completed_at, g.target_date, '9999-12-31') >= ?))`);
        params.push(from, to, to, from, to, from, to, from);
      }
      if (filters.categoryId === null)
        where.push('coalesce(j.category_id, hb.category_id, g.category_id, e.category_id) IS NULL');
      else if (filters.categoryId) {
        where.push('coalesce(j.category_id, hb.category_id, g.category_id, e.category_id) = ?');
        params.push(filters.categoryId);
      }
      if (filters.tagId) {
        where.push(`EXISTS (SELECT 1 FROM entity_tags et WHERE et.entity_type = r.type AND et.entity_id = r.id
                    AND et.tag_id = ? AND et.deleted_at IS NULL)`);
        params.push(filters.tagId);
      }
      if (filters.excludeKeptFromAi) where.push("(r.type <> 'journal_entry' OR j.keep_from_ai = 0)");

      // Titles weigh 5× bodies; the unindexed columns get 0.
      const rows = await db.query<HitRow>(
        `WITH hits AS (
           SELECT entity_type, entity_id, title AS src_title,
                  snippet(search_index, -1, '${MARK_START}', '${MARK_END}', '…', 12) AS snip,
                  bm25(search_index, 0, 0, 0, 5.0, 1.0) AS rank
           FROM search_index WHERE search_index MATCH ?
         ), r AS (
           SELECT CASE WHEN h.entity_type = 'goal_milestone' THEN 'goal' ELSE h.entity_type END AS type,
                  CASE WHEN h.entity_type = 'goal_milestone' THEN m.goal_id ELSE h.entity_id END AS id,
                  h.entity_type AS src, h.src_title, h.snip, h.rank
           FROM hits h
           LEFT JOIN goal_milestones m ON h.entity_type = 'goal_milestone' AND m.id = h.entity_id
                                       AND m.deleted_at IS NULL
         )
         SELECT r.type, r.id, r.src, r.src_title, r.snip, r.rank,
                nullif(coalesce(j.title, hb.name, g.title, e.name), '') AS title,
                coalesce(j.entry_date, e.start_date) AS date, e.end_date,
                coalesce(j.category_id, hb.category_id, g.category_id, e.category_id) AS category_id,
                hb.archived_at, g.status
         FROM r
         LEFT JOIN journal_entries j ON r.type = 'journal_entry' AND j.id = r.id AND j.deleted_at IS NULL
         LEFT JOIN habits hb ON r.type = 'habit' AND hb.id = r.id AND hb.deleted_at IS NULL
         LEFT JOIN goals g ON r.type = 'goal' AND g.id = r.id AND g.deleted_at IS NULL
         LEFT JOIN life_events e ON r.type = 'life_event' AND e.id = r.id AND e.deleted_at IS NULL
         WHERE ${where.join(' AND ')}
         ORDER BY r.rank, date DESC, r.id
         LIMIT ?`,
        [...params, limit * 2], // headroom for goals matched both directly and through milestones
      );

      // A goal can match itself and several milestones: keep its best match only.
      const seen = new Set<string>();
      const hits: SearchHit[] = [];
      for (const r of rows) {
        const key = `${r.type}:${r.id}`;
        if (seen.has(key)) continue;
        seen.add(key);
        hits.push({
          type: r.type,
          id: r.id,
          title: u(r.title),
          snippet: r.snip,
          milestone: r.src === 'goal_milestone' ? r.src_title : undefined,
          date: u(r.date),
          endDate: u(r.end_date),
          categoryId: u(r.category_id),
          archived: r.type === 'habit' ? !!r.archived_at : undefined,
          status: u(r.status),
        });
        if (hits.length === limit) break;
      }

      // Tags have no category or date, so those filters leave them out.
      let tags: TagHit[] = [];
      const tagFilters = filters.from || filters.to || filters.categoryId !== undefined || filters.tagId;
      if (types.has('tag') && !tagFilters) {
        const words = searchTokens(query).map((w) => normalizeTagName(w).replace(/[\\%_]/g, (c) => `\\${c}`));
        tags = await db.query<TagHit>(
          `SELECT t.id, t.name,
                  (SELECT count(*) FROM entity_tags et WHERE et.tag_id = t.id AND et.deleted_at IS NULL) AS count
           FROM tags t
           WHERE t.deleted_at IS NULL AND ${words.map(() => "t.name LIKE ? ESCAPE '\\'").join(' AND ')}
           ORDER BY (t.name LIKE ? ESCAPE '\\') DESC, t.name
           LIMIT 20`,
          [...words.map((w) => `%${w}%`), `${words[0]}%`],
        );
      }
      return { hits, tags };
    },
  };
}
