import { createContext, useContext, useMemo, useState, type ReactNode, type RefObject } from 'react';
import { hasSearchFilters, type SearchFilters } from '@/domain/repositories';

/**
 * The navigation's search (SRCH-6..11): its text, filters and open panels. Lives at the app
 * shell, above the routes, so it survives page changes (SRCH-11); not in the URL.
 */
export interface SearchState {
  text: string;
  setText(text: string): void;
  filters: SearchFilters;
  setFilters(filters: SearchFilters): void;
  /** Wants the results shown; they show only when there's text or a filter (SRCH-7). */
  open: boolean;
  setOpen(open: boolean): void;
  filtersOpen: boolean;
  setFiltersOpen(open: boolean): void;
  /** Something to look for: text, or at least one filter (SRCH-9). */
  active: boolean;
  /** Ctrl/Cmd+K and `/search`: focus the box, opening the drawer first when narrow (SRCH-6). */
  focus(): void;
}

const SearchContext = createContext<SearchState | null>(null);
/** The box on screen (sidebar or drawer), for focusing it. Apart from the state: it's a ref. */
const BoxRefContext = createContext<RefObject<HTMLInputElement | null>>({ current: null });
export const useSearchBoxRef = () => useContext(BoxRefContext);

export function useSearchState(): SearchState {
  const s = useContext(SearchContext);
  if (!s) throw new Error('useSearchState outside SearchProvider');
  return s;
}

/** How many filters are set, for "Filters, 2 active" (SRCH-8). A date range counts once. */
export const activeFilterCount = (f: SearchFilters): number =>
  [!!f.types?.length, !!(f.from || f.to), f.categoryId !== undefined, !!f.tagId].filter(Boolean).length;

/** `focus` comes from the shell, which knows whether the drawer must open first. */
export function SearchProvider({
  focus,
  boxRef,
  children,
}: {
  focus(): void;
  boxRef: RefObject<HTMLInputElement | null>;
  children: ReactNode;
}) {
  const [text, setText] = useState('');
  const [filters, setFilters] = useState<SearchFilters>({});
  const [open, setOpen] = useState(false);
  const [filtersOpen, setFiltersOpen] = useState(false);
  const value = useMemo<SearchState>(
    () => ({
      text,
      setText,
      filters,
      setFilters,
      open,
      setOpen,
      filtersOpen,
      setFiltersOpen,
      active: !!text.trim() || hasSearchFilters(filters),
      focus,
    }),
    [text, filters, open, filtersOpen, focus],
  );
  return (
    <BoxRefContext.Provider value={boxRef}>
      <SearchContext.Provider value={value}>{children}</SearchContext.Provider>
    </BoxRefContext.Provider>
  );
}
