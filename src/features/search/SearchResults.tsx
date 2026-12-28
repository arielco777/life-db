import type { SearchHit, SearchResults as Results, SearchType, TagHit } from '@/domain/repositories';
import { snippetParts } from '@/domain/services/searchQuery';
import { STATUS_LABELS } from '@/features/goals/describe';
import { useFormatDate } from '@/features/settings/hooks';

/** Where a result opens (SRCH-2). */
export const hitPath = (h: Pick<SearchHit, 'type' | 'id'>): string =>
  ({
    journal_entry: `/journal/${h.id}`,
    habit: `/habits/${h.id}`,
    goal: `/goals/${h.id}`,
    life_event: `/events/${h.id}`,
  })[h.type];
export const tagPath = (t: TagHit) => `/settings/tags/${t.id}`;

/** A snippet with its matches in `<mark>`, built from text nodes only (no HTML from data). */
export function Snippet({ text }: { text: string }) {
  return (
    <span className="snippet">
      {snippetParts(text).map((p, i) =>
        p.match ? <mark key={i}>{p.text}</mark> : <span key={i}>{p.text}</span>,
      )}
    </span>
  );
}

/** The headline of a result: its title, or for an untitled journal entry its date. */
export function useHitTitle() {
  const formatDate = useFormatDate();
  return (h: SearchHit) => h.title ?? (h.date ? formatDate(h.date) : 'Untitled');
}

/** A result's second line: dates, status, and the milestone it was found through. */
export function useHitDetails() {
  const formatDate = useFormatDate();
  return (h: SearchHit) =>
    [
      h.type === 'journal_entry' && h.title && h.date && formatDate(h.date),
      h.type === 'life_event' &&
        h.date &&
        (h.endDate ? `${formatDate(h.date)} – ${formatDate(h.endDate)}` : formatDate(h.date)),
      h.archived && 'Archived',
      h.status && h.status !== 'active' && STATUS_LABELS[h.status],
      h.milestone && `Milestone: ${h.milestone}`,
    ]
      .filter(Boolean)
      .join(' · ');
}

/** The groups the results popover lists, in order (SRCH-2): records, then tags. */
export const ALL_GROUPS: { type: SearchType; label: string; noun: string }[] = [
  { type: 'journal_entry', label: 'Journal', noun: 'journal entries' },
  { type: 'habit', label: 'Habits', noun: 'habits' },
  { type: 'goal', label: 'Goals', noun: 'goals' },
  { type: 'life_event', label: 'Events', noun: 'events' },
  { type: 'tag', label: 'Tags', noun: 'tags' },
];

export interface ResultItem {
  key: string;
  path: string;
  title: string;
  details?: string;
  snippet?: string;
}
export interface ResultGroup {
  /** Set when two groups share a type: *Similar in meaning* beside Journal. */
  id?: string;
  type: SearchType;
  label: string;
  noun: string;
  items: ResultItem[];
  /** How many match in all (the group's count). */
  total: number;
}

/**
 * The results as groups of at most `pages[type] × size` items (SRCH-7, SRCH-9). Text search
 * pages what it already has; browsing appends the later pages it fetched (`more`).
 */
export function useResultGroups(
  data: Results | undefined,
  more: Partial<Record<SearchType, Results[]>>,
  pages: Partial<Record<SearchType, number>>,
  size: number,
): ResultGroup[] {
  const title = useHitTitle();
  const details = useHitDetails();
  if (!data) return [];
  const browsing = !!data.counts;
  return ALL_GROUPS.flatMap(({ type, label, noun }) => {
    const pagesOf = [data, ...(more[type] ?? [])];
    const items: ResultItem[] =
      type === 'tag'
        ? pagesOf.flatMap((r) =>
            r.tags.map((t) => ({
              key: `tag:${t.id}`,
              path: tagPath(t),
              title: `#${t.name}`,
              details: `${t.count} ${t.count === 1 ? 'record' : 'records'}`,
            })),
          )
        : pagesOf.flatMap((r) =>
            r.hits
              .filter((h) => h.type === type)
              .map((h) => ({
                key: `${type}:${h.id}`,
                path: hitPath(h),
                title: title(h),
                details: details(h) || undefined,
                snippet: h.snippet || undefined,
              })),
          );
    const total = browsing ? (data.counts![type] ?? items.length) : items.length;
    const shown = browsing ? items : items.slice(0, (pages[type] ?? 1) * size);
    return total > 0 && shown.length > 0 ? [{ type, label, noun, items: shown, total }] : [];
  });
}
