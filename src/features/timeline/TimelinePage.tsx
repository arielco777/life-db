import { Fragment, useEffect, useId, useRef, useState } from 'react';
import { Link, useNavigate, useSearchParams } from 'react-router-dom';
import { KIND_LABELS, timelineSentence, type Part, type TextHabit } from './timelineText';
import { useTimeline } from './useTimeline';
import { itemMonth, TIMELINE_KINDS, type TimelineItem, type TimelineKind } from '@/domain/services/timeline';
import type { ISODate, ISOMonth } from '@/domain/types';
import { MONTH_NAMES } from '@/features/month/labels';
import { useFormatDate, useToday } from '@/features/settings/hooks';

/** The filter's words, and how each kind is written in the URL (TIME-8). */
const KIND_FILTERS: Record<TimelineKind, { label: string; param: string }> = {
  event: { label: 'Events', param: 'events' },
  goal: { label: 'Goals', param: 'goals' },
  habit: { label: 'Habits', param: 'habits' },
  record: { label: 'Records', param: 'records' },
  change: { label: 'Changes', param: 'changes' },
};
/** `category=none` in the URL: items without a category. */
const NONE = 'none';

export const EMPTY_TIMELINE =
  'Nothing on your timeline yet. Life events, goals, milestones and habits will appear here as you add them.';
export const NOTHING_MATCHES = 'Nothing matches these filters.';

/** Kinds from `?kinds=events,goals`; all of them when the parameter is missing. */
function kindsFrom(params: URLSearchParams): Set<TimelineKind> {
  const raw = params.get('kinds');
  if (raw === null) return new Set(TIMELINE_KINDS);
  const wanted = raw.split(',');
  return new Set(TIMELINE_KINDS.filter((k) => wanted.includes(KIND_FILTERS[k].param)));
}

interface MonthGroup {
  month: ISOMonth;
  items: TimelineItem[];
}
interface YearGroup {
  year: number;
  months: MonthGroup[];
}

/** Items (already newest first) under their year and month. */
function groupByYear(items: readonly TimelineItem[]): YearGroup[] {
  const years: YearGroup[] = [];
  for (const item of items) {
    const month = itemMonth(item);
    const year = Number(month.slice(0, 4));
    let y = years.at(-1);
    if (y?.year !== year) years.push((y = { year, months: [] }));
    let m = y.months.at(-1);
    if (m?.month !== month) y.months.push((m = { month, items: [] }));
    m.items.push(item);
  }
  return years;
}

/**
 * /timeline (TIME-1..9): what happened, newest first, by year and month. Kind and category
 * filters live in the URL. The current year and the one before show first; older years are
 * added near the end of the page, or with *Show earlier years*.
 */
export function TimelinePage() {
  const ids = useId();
  const today = useToday();
  const [params] = useSearchParams();
  const navigate = useNavigate();
  const { items, habits, categories, error } = useTimeline();
  const [earlier, setEarlier] = useState(0);

  const kinds = kindsFrom(params);
  const category = params.get('category');
  const all = items ?? [];

  // The categories that have items, in the categories' order, then No category (TIME-8).
  const used = new Set(all.map((i) => i.categoryId ?? NONE));
  const options = [
    ...(categories ?? []).filter((c) => used.has(c.id)).map((c) => ({ value: c.id, label: c.name })),
    ...(used.has(NONE) ? [{ value: NONE, label: 'No category' }] : []),
  ];
  const chosen = options.some((o) => o.value === category) ? category : null;
  // The React Compiler memoises this on (items, kinds, category), so a filter change only
  // filters the computed items (TIME-8, NFR-35).
  const years = groupByYear(
    all.filter((i) => kinds.has(i.kind) && (chosen === null || (i.categoryId ?? NONE) === chosen)),
  );

  const recent = years.filter((y) => y.year >= Number(today.slice(0, 4)) - 1).length;
  const visible = years.slice(0, Math.max(1, recent + earlier));
  const more = visible.length < years.length;
  const showEarlier = () => setEarlier((n) => Math.max(n, visible.length - recent) + 1);

  /** Sets one URL parameter, keeping the others; going back restores the filters. */
  const update = (key: string, value: string | null) => {
    const next = new URLSearchParams(params);
    if (value === null) next.delete(key);
    else next.set(key, value);
    // Commas stay readable in the URL: `?kinds=events,goals` (TIME-8). `setSearchParams` would
    // encode them, so this navigates to the search string itself.
    const search = next.toString().replaceAll('%2C', ',');
    void navigate({ search: search ? `?${search}` : '' }, { replace: true });
  };
  const toggleKind = (k: TimelineKind) => {
    const next = new Set(kinds);
    if (next.has(k)) next.delete(k);
    else next.add(k);
    update(
      'kinds',
      next.size === TIMELINE_KINDS.length
        ? null
        : TIMELINE_KINDS.filter((x) => next.has(x))
            .map((x) => KIND_FILTERS[x].param)
            .join(','),
    );
  };

  const byId = new Map<string, TextHabit>((habits ?? []).map((h) => [h.id, h]));

  return (
    <section className="stack timeline">
      <h1 className="page-title">Timeline</h1>
      {error ? (
        <p className="error">Couldn’t load your timeline.</p>
      ) : items === null ? (
        <p className="muted">Loading…</p>
      ) : all.length === 0 ? (
        <p className="muted">{EMPTY_TIMELINE}</p>
      ) : (
        <>
          <div className="timeline-filters">
            <fieldset className="field">
              <legend>Kinds</legend>
              <div className="row timeline-kinds">
                {TIMELINE_KINDS.map((k) => (
                  <label className="check-row" key={k}>
                    <input type="checkbox" checked={kinds.has(k)} onChange={() => toggleKind(k)} />
                    <span>{KIND_FILTERS[k].label}</span>
                  </label>
                ))}
              </div>
            </fieldset>
            <div className="field timeline-category">
              <label htmlFor={`${ids}-cat`}>Category</label>
              <select
                id={`${ids}-cat`}
                value={chosen ?? ''}
                onChange={(e) => update('category', e.target.value || null)}
              >
                <option value="">All</option>
                {options.map((o) => (
                  <option key={o.value} value={o.value}>
                    {o.label}
                  </option>
                ))}
              </select>
            </div>
          </div>
          {years.length === 0 ? (
            <p className="muted">{NOTHING_MATCHES}</p>
          ) : (
            <>
              {visible.map((y) => (
                <section
                  key={y.year}
                  className="stack-sm timeline-year"
                  aria-labelledby={`${ids}-y${y.year}`}
                >
                  <h2 id={`${ids}-y${y.year}`}>{y.year}</h2>
                  {y.months.map((m) => (
                    <Fragment key={m.month}>
                      <h3 id={`${ids}-m${m.month}`}>{MONTH_NAMES[Number(m.month.slice(5)) - 1]}</h3>
                      <ul className="plain timeline-list" aria-labelledby={`${ids}-m${m.month}`}>
                        {m.items.map((item, i) => (
                          <ItemRow key={i} item={item} habits={byId} />
                        ))}
                      </ul>
                    </Fragment>
                  ))}
                </section>
              ))}
              {more && (
                <>
                  <EndSentinel onVisible={showEarlier} shown={visible.length} />
                  <button type="button" onClick={showEarlier}>
                    Show earlier years
                  </button>
                </>
              )}
            </>
          )}
        </>
      )}
    </section>
  );
}

/** One line: the date (or month), the kind in words, and the sentence (TIME-2, NFR-37). */
function ItemRow({ item, habits }: { item: TimelineItem; habits: ReadonlyMap<string, TextHabit> }) {
  const fmt = useFormatDate();
  const parts = timelineSentence(item, habits, (d) => fmt(d));
  if (!parts) return null;
  const kind = KIND_LABELS[item.kind];
  return (
    <li className="timeline-item">
      {'month' in item ? (
        <time dateTime={item.month}>{MONTH_NAMES[Number(item.month.slice(5)) - 1]}</time>
      ) : (
        <time dateTime={item.date}>{fmt(item.date as ISODate, false)}</time>
      )}
      <span className={`timeline-kind kind-${item.kind}`}>
        <span aria-hidden="true">{kind.symbol}</span> {kind.word}
      </span>
      <span className="timeline-text">
        <Sentence parts={parts} />
      </span>
    </li>
  );
}

function Sentence({ parts }: { parts: readonly Part[] }) {
  return (
    <>
      {parts.map((p, i) =>
        typeof p === 'string' ? (
          <Fragment key={i}>{p}</Fragment>
        ) : 'to' in p ? (
          <Link key={i} to={p.to}>
            {p.text}
          </Link>
        ) : (
          <strong key={i}>{p.strong}</strong>
        ),
      )}
    </>
  );
}

/**
 * Calls `onVisible` when the end of the list comes near the screen (TIME-9). It watches again
 * after each added year, so a short year right away brings the next one.
 */
function EndSentinel({ onVisible, shown }: { onVisible(): void; shown: number }) {
  const ref = useRef<HTMLDivElement>(null);
  const latest = useRef(onVisible);
  useEffect(() => {
    latest.current = onVisible;
  });
  useEffect(() => {
    const el = ref.current;
    if (!el || typeof IntersectionObserver === 'undefined') return;
    const io = new IntersectionObserver(
      (entries) => {
        if (entries.some((e) => e.isIntersecting)) latest.current();
      },
      { rootMargin: '400px 0px' },
    );
    io.observe(el);
    return () => io.disconnect();
  }, [shown]);
  return <div ref={ref} className="timeline-sentinel" aria-hidden="true" />;
}
