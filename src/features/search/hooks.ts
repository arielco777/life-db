import { keepPreviousData, useQueries, useQuery } from '@tanstack/react-query';
import { useEffect, useState } from 'react';
import { useRepositories } from '@/app/RepositoryProvider';
import {
  hasSearchFilters,
  type SearchFilters,
  type SearchResults,
  type SearchType,
} from '@/domain/repositories';
import { useIndexerSnapshot, useJournalIndexer } from '@/app/JournalIndexerProvider';
import { entryText } from '@/domain/services/ai/chunks';
import { excerptAround, toFtsQuery } from '@/domain/services/searchQuery';
import type { ISODate, UUID } from '@/domain/types';
import { meaningSearch } from '@/features/ask/companionJournal';
import { useSettings } from '@/features/settings/hooks';
import { usePlatform } from '@/platform/PlatformProvider';

/** How long typing must pause before searching (SRCH-5, design §6.7). */
export const SEARCH_DEBOUNCE_MS = 150;
/** Records per group before *Show more* (SRCH-9). */
export const GROUP_SIZE = 20;
/** Text search returns the best matches across groups, then pages them on screen. */
const TEXT_LIMIT = 100;

/** `value`, but only once it has stopped changing for `ms`. */
export function useDebounced<T>(value: T, ms: number): T {
  const [settled, setSettled] = useState(value);
  useEffect(() => {
    const t = setTimeout(() => setSettled(value), ms);
    return () => clearTimeout(t);
  }, [value, ms]);
  return settled;
}

const searchKey = (q: string, filters: SearchFilters, limit: number, page?: [SearchType, number]) =>
  ['search', q, filters, limit, ...(page ?? [])] as const;

/**
 * Results for what's typed, updating while typing (SRCH-5), or with nothing typed, the
 * records the filters match (SRCH-9, *browsing*). Filters apply at once; text after a pause.
 * The previous results stay on screen while the next ones load, so the list doesn't flash.
 */
export function useSearch(query: string, filters: SearchFilters = {}) {
  const { search } = useRepositories();
  const q = useDebounced(query.trim(), SEARCH_DEBOUNCE_MS);
  const browsing = q === '' && hasSearchFilters(filters);
  const searchable = toFtsQuery(q) !== null || browsing;
  const limit = browsing ? GROUP_SIZE : TEXT_LIMIT;
  const result = useQuery({
    queryKey: searchKey(q, filters, limit),
    queryFn: () => search.search(q, filters, limit),
    enabled: searchable,
    placeholderData: keepPreviousData,
    // Records change underneath; always search afresh.
    staleTime: 0,
    gcTime: 30_000,
  });
  return { ...result, q, browsing, searchable, settled: q === query.trim() };
}

/**
 * Browsing's later pages (*Show more*, SRCH-9): for each type shown `pages[type]` pages deep,
 * pages 2… of that type alone, in order.
 */
export function useMorePages(
  browsing: boolean,
  filters: SearchFilters,
  pages: Partial<Record<SearchType, number>>,
): Partial<Record<SearchType, SearchResults[]>> {
  const { search } = useRepositories();
  const wanted = browsing
    ? (Object.entries(pages) as [SearchType, number][]).flatMap(([type, n]) =>
        Array.from({ length: n - 1 }, (_, i) => [type, i + 1] as [SearchType, number]),
      )
    : [];
  const results = useQueries({
    queries: wanted.map(([type, page]) => ({
      queryKey: searchKey('', filters, GROUP_SIZE, [type, page]),
      queryFn: () =>
        search.search('', { ...filters, types: [type] }, GROUP_SIZE, { [type]: page * GROUP_SIZE }),
      staleTime: 0,
      gcTime: 30_000,
    })),
  });
  const out: Partial<Record<SearchType, SearchResults[]>> = {};
  wanted.forEach(([type], i) => {
    const data = results[i]?.data;
    if (data) (out[type] ??= []).push(data);
  });
  return out;
}

/** One entry found by meaning, ready to show (SEM-5). */
export interface MeaningItem {
  id: UUID;
  title?: string;
  date: ISODate;
  /** The start of its most similar part, as the entry reads now. */
  snippet: string;
}

/** How much of the matching part a result shows. */
const MEANING_SNIPPET_CHARS = 140;

/**
 * Journal entries similar in meaning to what's typed (SEM-5, SEM-6): only when the companion,
 * journal access and a search model are on and part of the index is built, and never while
 * browsing. Entries the word search already lists aren't repeated (`shown`). A new search,
 * or a setting turned off, cancels the one before: the query's key changes, and TanStack
 * aborts a fetch nobody watches any more. Within 2 s (`meaningSearch` keeps the limit).
 * An index made by another model is built again (SEM-3); until then there are only word results.
 */
export function useMeaningSearch(q: string, filters: SearchFilters, shown: ReadonlySet<UUID>) {
  const repos = useRepositories();
  const { ai } = usePlatform();
  const settings = useSettings();
  const indexer = useJournalIndexer();
  const index = useIndexerSnapshot();
  const allowed =
    settings['ai.enabled'] &&
    settings['ai.journal_access'] &&
    !!settings['ai.embed_model'] &&
    (index.state === 'indexing' || index.state === 'ready' || index.state === 'failed') &&
    index.ready > 0;
  const enabled =
    allowed && toFtsQuery(q) !== null && (!filters.types?.length || filters.types.includes('journal_entry'));
  const result = useQuery({
    queryKey: [
      'search',
      'meaning',
      q,
      filters,
      enabled,
      settings['ai.embed_model'],
      settings['ai.model'],
      settings['ai.program'],
      settings['ai.port'],
    ] as const,
    queryFn: async ({ signal }): Promise<MeaningItem[]> => {
      const { matches, stale } = await meaningSearch(repos, ai, settings, q, filters, signal, {
        recheck: true,
      });
      if (stale) {
        await indexer.clear();
        // A failed search isn't kept, so the same words are searched again on the new index.
        throw new Error('The search index is being built again.');
      }
      const items: MeaningItem[] = [];
      for (const m of matches) {
        const entry = await repos.journal.get(m.entryId);
        if (!entry || entry.keepFromAi) continue;
        const text = entryText(entry.title, entry.body);
        let part = text.slice(m.start, m.start + m.length);
        // The first part starts with the title, which the result shows already.
        const heading = entryText(entry.title, '');
        if (m.start === 0 && entry.title && part.startsWith(heading)) part = part.slice(heading.length);
        items.push({
          id: entry.id,
          ...(entry.title ? { title: entry.title } : {}),
          date: entry.entryDate,
          snippet: excerptAround(part, [], MEANING_SNIPPET_CHARS),
        });
      }
      return items;
    },
    enabled,
    // A failed search shows nothing more; running it again would only repeat the wait.
    retry: false,
    // Once shown, the section doesn't change (design §4.2).
    staleTime: 30_000,
    gcTime: 30_000,
  });
  const items = (result.data ?? []).filter((i) => !shown.has(i.id));
  return {
    enabled,
    checking: enabled && result.isPending,
    items,
    /** While the index is being built, how far it is, for "(still learning your journal: 40%)". */
    learning:
      index.state === 'indexing' && index.total > 0 ? Math.floor((index.ready / index.total) * 100) : null,
  };
}
