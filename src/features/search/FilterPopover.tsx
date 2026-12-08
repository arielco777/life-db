import { useId } from 'react';
import { ALL_GROUPS } from './SearchResults';
import type { SearchFilters, SearchType } from '@/domain/repositories';
import { isISODate } from '@/domain/services/clock';
import { CategoryFilter, type CategoryFilterValue } from '@/features/categories/CategoryFilter';
import { useCategories } from '@/features/categories/hooks';
import { useTags } from '@/features/tags/hooks';

const ALL_TYPES = ALL_GROUPS.map((g) => g.type);

/**
 * The search filters (SRCH-8, SRCH-4): record types, date range, category and tag. They
 * apply as they change; closing the popover keeps them. No type ticked off means every type.
 */
export function FilterPopover({
  id,
  filters,
  onChange,
}: {
  id: string;
  filters: SearchFilters;
  onChange(filters: SearchFilters): void;
}) {
  const ids = useId();
  const { data: categories = [] } = useCategories();
  const { data: tags = [] } = useTags();
  const types = filters.types ?? ALL_TYPES;

  const set = (patch: Partial<SearchFilters>) => {
    const next: SearchFilters = { ...filters, ...patch };
    for (const k of Object.keys(next) as (keyof SearchFilters)[]) if (next[k] === undefined) delete next[k];
    onChange(next);
  };
  const toggle = (type: SearchType, on: boolean) => {
    const next = on ? [...types, type] : types.filter((t) => t !== type);
    // All ticked is no filter; the last type can't be ticked off (that would match nothing).
    if (next.length === 0) return;
    set({ types: next.length === ALL_TYPES.length ? undefined : ALL_TYPES.filter((t) => next.includes(t)) });
  };
  const category: CategoryFilterValue = filters.categoryId === null ? 'none' : (filters.categoryId ?? 'all');
  const date = (v: string) => (isISODate(v) ? v : undefined);

  return (
    <div id={id} role="group" aria-label="Search filters" className="popover filter-popover">
      <fieldset className="field">
        <legend>Types</legend>
        <div className="filter-types">
          {ALL_GROUPS.map((g) => (
            <label className="row check-row" key={g.type}>
              <input
                type="checkbox"
                checked={types.includes(g.type)}
                onChange={(e) => toggle(g.type, e.target.checked)}
              />
              <span>{g.label}</span>
            </label>
          ))}
        </div>
      </fieldset>
      <fieldset className="field">
        <legend>Dates</legend>
        <div className="row filter-dates">
          <input
            type="date"
            aria-label="From"
            value={filters.from ?? ''}
            max={filters.to}
            onChange={(e) => set({ from: date(e.target.value) })}
          />
          <span aria-hidden>–</span>
          <input
            type="date"
            aria-label="To"
            value={filters.to ?? ''}
            min={filters.from}
            onChange={(e) => set({ to: date(e.target.value) })}
          />
        </div>
      </fieldset>
      <div className="field">
        <label htmlFor={`${ids}-cat`}>Category</label>
        <CategoryFilter
          id={`${ids}-cat`}
          value={category}
          onChange={(v) => set({ categoryId: v === 'all' ? undefined : v === 'none' ? null : v })}
          usedCategoryIds={[undefined, ...categories.map((c) => c.id)]}
        />
      </div>
      <div className="field">
        <label htmlFor={`${ids}-tag`}>Tag</label>
        <select
          id={`${ids}-tag`}
          value={filters.tagId ?? ''}
          onChange={(e) => set({ tagId: e.target.value || undefined })}
        >
          <option value="">Any tag</option>
          {tags.map((t) => (
            <option key={t.id} value={t.id}>
              #{t.name}
            </option>
          ))}
        </select>
      </div>
      <button
        type="button"
        className="secondary"
        disabled={Object.keys(filters).length === 0}
        onClick={() => onChange({})}
      >
        Clear filters
      </button>
    </div>
  );
}
