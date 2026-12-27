import { useEffect, useId, useRef, useState } from 'react';
import { useNavigate } from 'react-router-dom';
import { FilterPopover } from './FilterPopover';
import { GROUP_SIZE, useMeaningSearch, useMorePages, useSearch } from './hooks';
import { activeFilterCount, useSearchBoxRef, useSearchState } from './SearchProvider';
import { Snippet, useResultGroups, type ResultGroup, type ResultItem } from './SearchResults';
import { useFormatDate } from '@/features/settings/hooks';
import type { SearchType } from '@/domain/repositories';

const isMac = typeof navigator !== 'undefined' && /Mac|iPhone|iPad/.test(navigator.platform);

/** One row the keyboard can reach in the results: a record, or a group's *Show more*. */
type Option = { kind: 'item'; group: ResultGroup; item: ResultItem } | { kind: 'more'; group: ResultGroup };

const optionsOf = (groups: ResultGroup[]): Option[] =>
  groups.flatMap((group) => [
    ...group.items.map((item): Option => ({ kind: 'item', group, item })),
    ...(group.items.length < group.total ? [{ kind: 'more', group } as Option] : []),
  ]);

/**
 * The search box at the top of the navigation (SRCH-6..11): a combobox with a filter button.
 * Results open beside the navigation (`sidebar`) or in place of its links (`drawer`, with
 * *Back to menu*). ↓ moves into the results, Enter opens one; Escape closes the filters, then
 * the results, then clears the text.
 */
export function NavSearch({ variant, onNavigate }: { variant: 'sidebar' | 'drawer'; onNavigate?(): void }) {
  const ids = useId();
  const navigate = useNavigate();
  const s = useSearchState();
  const boxRef = useSearchBoxRef();
  const rootRef = useRef<HTMLDivElement>(null);
  const filterButtonRef = useRef<HTMLButtonElement>(null);

  const { data, browsing, searchable, settled, isFetching, q } = useSearch(s.text, s.filters);
  // *Show more* and the highlighted row belong to one search: new text or filters reset them.
  const sig = JSON.stringify([q, s.filters]);
  const [view, setView] = useState<{
    sig: string;
    pages: Partial<Record<SearchType, number>>;
    active: number;
  }>({ sig, pages: {}, active: -1 });
  const current = view.sig === sig ? view : { sig, pages: {}, active: -1 };
  const more = useMorePages(browsing, s.filters, current.pages);
  const wordGroups = useResultGroups(searchable ? data : undefined, more, current.pages, GROUP_SIZE);
  // SEM-5: entries similar in meaning, after the journal's word matches, none repeated.
  const listed = new Set(
    searchable && data && !browsing
      ? data.hits.filter((h) => h.type === 'journal_entry').map((h) => h.id)
      : [],
  );
  const meaning = useMeaningSearch(browsing || !settled ? '' : q, s.filters, listed);
  const formatDate = useFormatDate();
  const meaningGroup: ResultGroup | null =
    meaning.enabled && (meaning.checking || meaning.items.length)
      ? {
          id: 'meaning',
          type: 'journal_entry',
          label: `Similar in meaning${meaning.learning !== null ? ` (still learning your journal: ${meaning.learning}%)` : ''}`,
          noun: 'similar entries',
          total: meaning.items.length,
          items: meaning.items.map((m) => ({
            key: `meaning:${m.id}`,
            path: `/journal/${m.id}`,
            title: m.title ?? formatDate(m.date),
            details: m.title ? formatDate(m.date) : undefined,
            snippet: m.snippet || undefined,
          })),
        }
      : null;
  const groups = meaningGroup ? withMeaning(wordGroups, meaningGroup) : wordGroups;
  const options = optionsOf(groups);
  const active = Math.min(current.active, options.length - 1);
  const shown = s.open && s.active;
  const count = activeFilterCount(s.filters);
  const resultsId = `${ids}-results`;
  const optionId = (i: number) => `${ids}-opt-${i}`;

  // A click outside the box, its filters and its results closes them (SRCH-7, SRCH-8).
  useEffect(() => {
    if (!shown && !s.filtersOpen) return;
    const onDown = (e: MouseEvent) => {
      if (rootRef.current?.contains(e.target as Node)) return;
      s.setOpen(false);
      s.setFiltersOpen(false);
    };
    document.addEventListener('mousedown', onDown);
    return () => document.removeEventListener('mousedown', onDown);
  }, [shown, s]);

  // Keep the highlighted row in view as ↑/↓ move.
  useEffect(() => {
    if (active >= 0) document.getElementById(optionId(active))?.scrollIntoView?.({ block: 'nearest' });
  });

  const setActive = (i: number) => setView({ ...current, active: i });
  const choose = (o: Option) => {
    if (o.kind === 'more') {
      setView({
        ...current,
        pages: { ...current.pages, [o.group.type]: (current.pages[o.group.type] ?? 1) + 1 },
      });
      return;
    }
    s.setOpen(false);
    onNavigate?.();
    navigate(o.item.path);
  };

  const onKeyDown = (e: React.KeyboardEvent<HTMLInputElement>) => {
    if (e.key === 'ArrowDown') {
      e.preventDefault();
      if (!shown) s.setOpen(true);
      else setActive(Math.min(options.length - 1, active + 1));
    } else if (e.key === 'ArrowUp') {
      e.preventDefault();
      setActive(Math.max(-1, active - 1));
    } else if (e.key === 'Enter') {
      const o = options[active];
      if (shown && o) {
        e.preventDefault();
        choose(o);
      }
    } else if (e.key === 'Escape') {
      // One step at a time; with nothing left to close, Escape reaches the drawer.
      if (s.filtersOpen) s.setFiltersOpen(false);
      else if (shown) s.setOpen(false);
      else if (s.text) s.setText('');
      else return;
      e.preventDefault();
      e.stopPropagation();
    }
  };

  const status = !shown
    ? ''
    : !searchable
      ? 'Type to search. Words match their beginnings, so “fren” finds “French”.'
      : !data || !settled
        ? 'Searching…'
        : groups.length === 0
          ? q
            ? `Nothing matches “${q}”${count ? ' with these filters' : ''}.`
            : 'Nothing matches these filters.'
          : '';
  const total = groups.reduce((n, g) => n + g.total, 0);

  return (
    <div ref={rootRef} className={`nav-search nav-search-${variant}`}>
      <div className="search-field">
        <input
          ref={boxRef}
          type="search"
          role="combobox"
          aria-label="Search"
          aria-expanded={shown}
          aria-controls={resultsId}
          aria-autocomplete="list"
          aria-activedescendant={shown && active >= 0 ? optionId(active) : undefined}
          aria-keyshortcuts={isMac ? 'Meta+K' : 'Control+K'}
          placeholder="Search…"
          value={s.text}
          onChange={(e) => {
            s.setText(e.target.value);
            s.setOpen(true);
          }}
          onFocus={() => s.active && s.setOpen(true)}
          onKeyDown={onKeyDown}
        />
        <button
          ref={filterButtonRef}
          type="button"
          className="icon filter-button"
          aria-label={count ? `Filters, ${count} active` : 'Filters'}
          aria-expanded={s.filtersOpen}
          aria-controls={`${ids}-filters`}
          onClick={() => s.setFiltersOpen(!s.filtersOpen)}
        >
          <span aria-hidden>⧩</span>
          {count > 0 && (
            <span className="filter-count" aria-hidden>
              {count}
            </span>
          )}
        </button>
      </div>

      {s.filtersOpen && (
        <div
          onKeyDown={(e) => {
            if (e.key === 'Escape') {
              e.stopPropagation();
              s.setFiltersOpen(false);
              filterButtonRef.current?.focus();
            }
          }}
        >
          <FilterPopover
            id={`${ids}-filters`}
            filters={s.filters}
            onChange={(f) => {
              s.setFilters(f);
              s.setOpen(true);
            }}
          />
        </div>
      )}

      <div
        className={variant === 'drawer' ? 'search-results-inline' : 'popover search-results-popover'}
        hidden={!shown}
      >
        {variant === 'drawer' && (
          <button type="button" className="secondary back-to-menu" onClick={() => s.setOpen(false)}>
            <span aria-hidden>←</span> Back to menu
          </button>
        )}
        <p className="sr-only" role="status">
          {shown && searchable && data && settled && !isFetching
            ? `${total} ${total === 1 ? 'result' : 'results'}`
            : ''}
        </p>
        {status && <p className="small muted search-status">{status}</p>}
        <div
          id={resultsId}
          role="listbox"
          aria-label="Search results"
          className={`search-listbox${isFetching || !settled ? ' refreshing' : ''}`}
        >
          {shown &&
            groups.map((g) => (
              <div
                key={g.id ?? g.type}
                role="group"
                aria-labelledby={`${ids}-g-${g.id ?? g.type}`}
                className="search-group"
              >
                <div id={`${ids}-g-${g.id ?? g.type}`} className="search-group-title">
                  {g.label} {!g.id && <span className="muted">· {g.total}</span>}
                </div>
                {g === meaningGroup && !g.items.length && (
                  <div className="small muted search-checking">Checking…</div>
                )}
                {options.map((o, i) =>
                  o.group !== g ? null : (
                    <div
                      key={o.kind === 'item' ? o.item.key : `more:${g.id ?? g.type}`}
                      id={optionId(i)}
                      role="option"
                      aria-selected={i === active}
                      className={`search-option${o.kind === 'more' ? ' search-more' : ''}${i === active ? ' active' : ''}`}
                      onMouseDown={(e) => e.preventDefault()} // keep focus in the box
                      onMouseMove={() => i !== active && setActive(i)}
                      onClick={() => choose(o)}
                    >
                      {o.kind === 'more' ? (
                        `Show more ${g.noun}`
                      ) : (
                        <>
                          <span className="search-option-title">{o.item.title}</span>
                          {o.item.details && <span className="small muted">{o.item.details}</span>}
                          {o.item.snippet && (
                            <span className="small">
                              <Snippet text={o.item.snippet} />
                            </span>
                          )}
                        </>
                      )}
                    </div>
                  ),
                )}
              </div>
            ))}
        </div>
      </div>
    </div>
  );
}

/** *Similar in meaning* goes right after Journal, or where Journal would be. */
function withMeaning(groups: ResultGroup[], meaning: ResultGroup): ResultGroup[] {
  const journal = groups.findIndex((g) => g.type === 'journal_entry');
  const at = journal >= 0 ? journal + 1 : 0;
  return [...groups.slice(0, at), meaning, ...groups.slice(at)];
}
