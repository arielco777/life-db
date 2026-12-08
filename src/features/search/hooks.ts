import { keepPreviousData, useQueries, useQuery } from '@tanstack/react-query';
import { useEffect, useState } from 'react';
import { useRepositories } from '@/app/RepositoryProvider';
import {
  hasSearchFilters,
  type SearchFilters,
  type SearchResults,
  type SearchType,
} from '@/domain/repositories';
import { toFtsQuery } from '@/domain/services/searchQuery';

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
