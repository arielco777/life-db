import { Fragment, useEffect, useId, useMemo, useState } from 'react';
import { Link, useSearchParams } from 'react-router-dom';
import {
  connectionSentence,
  factorLabel,
  timingLabel,
  valueText,
  verdict,
  type ConnectionNames,
  type Part,
} from './connectionText';
import type { DateRange } from '@/domain/repositories';
import {
  compare,
  DEFAULT_CONNECTION_RULES,
  eventKey,
  factorDays,
  factorKey,
  outcomeDays,
  parseFactorKey,
  strongestConnectionsSteps,
  type Comparison,
  type ConnectionInput,
} from '@/domain/services/connections';
import { addDays, rangeLength } from '@/domain/services/dates';
import { activeRange } from '@/domain/services/schedule';
import { valuesByHabit } from '@/domain/services/targets';
import type { Habit, ISODate } from '@/domain/types';
import { useEventsOverlapping } from '@/features/events/hooks';
import { useEntries } from '@/features/habits/entryHooks';
import { useHabits } from '@/features/habits/hooks';
import { useJournalTagDays } from '@/features/journal/hooks';
import { useTags } from '@/features/tags/hooks';

const RULES = DEFAULT_CONNECTION_RULES;
/** Days before the range whose factor the largest lag reads. */
const LEAD = Math.max(0, ...RULES.lags);
/** CORR-6: shorter periods can't have 14 days on each side. */
export const MIN_PERIOD_DAYS = 2 * RULES.minDaysEachSide;

/** CORR-6: with no period in the URL, Connections looks at the last 90 days. */
export const last90Days = (today: ISODate): DateRange => ({ from: addDays(today, -89), to: today });

/**
 * Analytics › Connections (CORR-6..9): the strongest connections of the period, then Compare.
 * Future days are left out: they have nothing logged yet.
 */
export function ConnectionsTab({ range: picked, today }: { range: DateRange; today: ISODate }) {
  const to = picked.to < today ? picked.to : today;
  const range = useMemo(() => ({ from: picked.from, to }), [picked.from, to]);
  const short = range.from > range.to || rangeLength(range) < MIN_PERIOD_DAYS;
  const span = { from: addDays(range.from, -LEAD), to: range.to };

  const habits = useHabits();
  const entries = useEntries(span);
  const events = useEventsOverlapping(span, !short);
  const tagDays = useJournalTagDays(span, !short);
  const tags = useTags();

  const input = useMemo<ConnectionInput | null>(
    () =>
      habits.data && entries.data && events.data && tagDays.data
        ? {
            habits: habits.data,
            values: valuesByHabit(entries.data),
            events: events.data,
            tagDays: tagDays.data,
          }
        : null,
    [habits.data, entries.data, events.data, tagDays.data],
  );
  const names = useMemo<ConnectionNames>(() => {
    const byId = new Map((habits.data ?? []).map((h) => [h.id, h]));
    const tagNames = new Map((tags.data ?? []).map((t) => [t.id, t.name]));
    return { habit: (id) => byId.get(id), tag: (id) => tagNames.get(id) };
  }, [habits.data, tags.data]);

  return (
    <>
      <p className="small muted">
        A connection means two things tend to happen together. It doesn’t prove one causes the other.
      </p>
      {short ? (
        <p>Pick a period of at least 4 weeks to look for connections.</p>
      ) : habits.error || entries.error || events.error || tagDays.error ? (
        <p className="error">Couldn’t load the data to compare.</p>
      ) : (
        <>
          <Strongest input={input} range={range} names={names} />
          <Compare input={input} range={range} names={names} />
        </>
      )}
    </>
  );
}

/**
 * Runs the strongest-connections search in slices of about a frame, so All time doesn't freeze
 * the page (NFR-27). Null until the result for these inputs is ready.
 */
function useStrongest(input: ConnectionInput | null, from: ISODate, to: ISODate): Comparison[] | null {
  const [done, setDone] = useState<{
    input: ConnectionInput;
    from: ISODate;
    to: ISODate;
    list: Comparison[];
  } | null>(null);
  useEffect(() => {
    if (!input) return;
    const steps = strongestConnectionsSteps(input, { from, to }, RULES);
    let timer: ReturnType<typeof setTimeout>;
    const run = () => {
      const started = performance.now();
      for (;;) {
        const r = steps.next();
        if (r.done) return setDone({ input, from, to, list: r.value });
        if (performance.now() - started > 16) {
          timer = setTimeout(run, 0);
          return;
        }
      }
    };
    timer = setTimeout(run, 0);
    return () => clearTimeout(timer);
  }, [input, from, to]);
  return done && done.input === input && done.from === from && done.to === to ? done.list : null;
}

/** Renders a sentence: habit names as links to their page, factor names in bold. */
function Sentence({ parts }: { parts: readonly Part[] }) {
  return (
    <>
      {parts.map((p, i) =>
        typeof p === 'string' ? (
          <Fragment key={i}>{p}</Fragment>
        ) : 'habit' in p ? (
          <Link key={i} to={`/habits/${p.habit.id}`}>
            {p.habit.name}
          </Link>
        ) : (
          <strong key={i}>{p.strong}</strong>
        ),
      )}
    </>
  );
}

/** The URL search for a comparison, keeping the tab and the period. */
function useCompareSearch() {
  const [params] = useSearchParams();
  return (c: Pick<Comparison, 'factor' | 'outcomeId' | 'lag'>) => {
    const next = new URLSearchParams(params);
    next.set('tab', 'connections');
    next.set('when', factorKey(c.factor.ref));
    next.set('look', c.outcomeId);
    next.set('lag', String(c.lag));
    return `?${next.toString()}`;
  };
}

function Strongest({
  input,
  range,
  names,
}: {
  input: ConnectionInput | null;
  range: DateRange;
  names: ConnectionNames;
}) {
  const ids = useId();
  const list = useStrongest(input, range.from, range.to);
  const searchFor = useCompareSearch();
  const shown = (list ?? []).flatMap((c) => {
    const parts = connectionSentence(c, names);
    return parts ? [{ c, parts }] : [];
  });
  return (
    <section className="stack-sm" aria-labelledby={`${ids}-h`}>
      <h2 id={`${ids}-h`}>Strongest connections</h2>
      {list === null ? (
        <p className="muted" role="status">
          Looking for connections…
        </p>
      ) : shown.length === 0 ? (
        <p className="small muted">No clear connections in this period.</p>
      ) : (
        <ul className="plain stack-sm connection-list">
          {shown.map(({ c, parts }) => {
            const outcome = names.habit(c.outcomeId)!;
            return (
              <li key={`${factorKey(c.factor.ref)}|${c.outcomeId}`}>
                <Sentence parts={parts} />{' '}
                <Link
                  to={searchFor(c)}
                  replace
                  className="compare-link"
                  aria-label={`Compare ${factorLabel(c.factor, names)} and ${outcome.name}`}
                >
                  Compare →
                </Link>
              </li>
            );
          })}
        </ul>
      )}
    </section>
  );
}

interface FactorOption {
  key: string;
  label: string;
}

/** CORR-8's When choices for the period, grouped; a factor that can't be used isn't offered. */
function factorOptions(input: ConnectionInput, range: DateRange, names: ConnectionNames) {
  const usable = (key: string) => !!factorDays(parseFactorKey(key)!, input, range, LEAD);
  const habits: FactorOption[] = [...input.habits]
    .sort((a, b) => Number(!!a.archivedAt) - Number(!!b.archivedAt) || a.sortOrder - b.sortOrder)
    .map((h) => ({ key: `habit:${h.id}`, label: h.archivedAt ? `${h.name} (archived)` : h.name }))
    .filter((o) => usable(o.key));
  const spelled = new Map<string, { name: string; start: ISODate }>();
  for (const e of input.events) {
    const k = eventKey(e.name);
    const seen = spelled.get(k);
    if (!seen || e.startDate > seen.start) spelled.set(k, { name: e.name.trim(), start: e.startDate });
  }
  const events: FactorOption[] = [...spelled]
    .map(([k, v]) => ({ key: `event:${k}`, label: v.name }))
    .sort((a, b) => a.label.localeCompare(b.label));
  const tags: FactorOption[] = [...new Set(input.tagDays.flatMap((d) => d.tagIds))]
    .flatMap((id) => {
      const name = names.tag(id);
      return name === undefined ? [] : [{ key: `tag:${id}`, label: `#${name}` }];
    })
    .sort((a, b) => a.label.localeCompare(b.label));
  return { habits, events, tags };
}

function Compare({
  input,
  range,
  names,
}: {
  input: ConnectionInput | null;
  range: DateRange;
  names: ConnectionNames;
}) {
  const ids = useId();
  const [params, setParams] = useSearchParams();
  const options = useMemo(() => (input ? factorOptions(input, range, names) : null), [input, range, names]);

  const all = options ? [...options.habits, ...options.events, ...options.tags] : [];
  const when = all.some((o) => o.key === params.get('when')) ? params.get('when')! : '';
  const whenHabit = when.startsWith('habit:') ? when.slice('habit:'.length) : null;
  // Look at: habits with days in the period, never the habit picked in When.
  const outcomes = (input?.habits ?? []).filter((h) => h.id !== whenHabit && activeRange(h, range));
  const look = outcomes.some((h) => h.id === params.get('look')) ? params.get('look')! : '';
  const askedLag = Number(params.get('lag') ?? 0);
  const lag = RULES.lags.includes(askedLag) ? askedLag : RULES.lags[0]!;

  const set = (patch: Record<string, string>) =>
    setParams(
      (p) => {
        const next = new URLSearchParams(p);
        for (const [k, v] of Object.entries(patch)) {
          if (v) next.set(k, v);
          else next.delete(k);
        }
        return next;
      },
      { replace: true },
    );

  const result = useMemo(() => {
    if (!input || !when || !look) return null;
    const factor = factorDays(parseFactorKey(when)!, input, range, LEAD);
    const outcome = input.habits.find((h) => h.id === look);
    if (!factor || !outcome) return null;
    const values = input.values.get(outcome.id) ?? new Map<ISODate, number>();
    return { c: compare(factor, outcome, outcomeDays(outcome, values, range), lag, RULES), outcome };
  }, [input, when, look, lag, range]);

  const sentence = result && connectionSentence(result.c, names);
  return (
    <section className="stack-sm compare" aria-labelledby={`${ids}-h`}>
      <h2 id={`${ids}-h`}>Compare</h2>
      <div className="compare-choices">
        <div className="field">
          <label htmlFor={`${ids}-when`}>When</label>
          <select
            id={`${ids}-when`}
            value={when}
            disabled={!options}
            onChange={(e) => {
              const v = e.target.value;
              set({ when: v, ...(v === `habit:${look}` ? { look: '' } : {}) });
            }}
          >
            <option value="">Choose…</option>
            {options && (
              <>
                {options.habits.length > 0 && (
                  <optgroup label="Habits">
                    {options.habits.map((o) => (
                      <option key={o.key} value={o.key}>
                        {o.label}
                      </option>
                    ))}
                  </optgroup>
                )}
                {options.events.length > 0 && (
                  <optgroup label="Events">
                    {options.events.map((o) => (
                      <option key={o.key} value={o.key}>
                        {o.label}
                      </option>
                    ))}
                  </optgroup>
                )}
                {options.tags.length > 0 && (
                  <optgroup label="Journal tags">
                    {options.tags.map((o) => (
                      <option key={o.key} value={o.key}>
                        {o.label}
                      </option>
                    ))}
                  </optgroup>
                )}
              </>
            )}
          </select>
        </div>
        <div className="field">
          <label htmlFor={`${ids}-look`}>Look at</label>
          <select
            id={`${ids}-look`}
            value={look}
            disabled={!options}
            onChange={(e) => set({ look: e.target.value })}
          >
            <option value="">Choose…</option>
            {outcomes.map((h) => (
              <option key={h.id} value={h.id}>
                {h.archivedAt ? `${h.name} (archived)` : h.name}
              </option>
            ))}
          </select>
        </div>
        <div className="field">
          <label htmlFor={`${ids}-lag`}>Timing</label>
          <select
            id={`${ids}-lag`}
            value={lag}
            onChange={(e) => set({ lag: e.target.value === '0' ? '' : e.target.value })}
          >
            {RULES.lags.map((l) => (
              <option key={l} value={l}>
                {timingLabel(l)}
              </option>
            ))}
          </select>
        </div>
      </div>
      {!options ? (
        <p className="muted">Loading…</p>
      ) : !result || !sentence ? (
        <p className="small muted">Pick what to compare.</p>
      ) : (
        <div className="stack-sm compare-result" aria-live="polite">
          <p>
            <Sentence parts={sentence} />
          </p>
          <CompareBars c={result.c} outcome={result.outcome} />
          <Verdict {...verdict(result.c, result.outcome, RULES)} />
        </div>
      )}
    </section>
  );
}

/** The verdict in words, never colour alone (NFR-29). */
function Verdict({ word, detail }: { word: string; detail: string }) {
  return (
    <p className="compare-verdict">
      <strong>{word}</strong> · {detail}
    </p>
  );
}

/**
 * Two bars on one scale (CORR-8, NFR-29): 0 to the larger average, or the rating scale. Each
 * row carries its average and day count as text; the bars themselves are decoration.
 */
function CompareBars({ c, outcome }: { c: Comparison; outcome: Habit }) {
  const [lo, hi] =
    outcome.type === 'rating'
      ? [outcome.ratingScale?.min ?? 1, outcome.ratingScale?.max ?? 10]
      : outcome.type === 'boolean'
        ? [0, 1]
        : [0, Math.max(c.with.average ?? 0, c.without.average ?? 0) || 1];
  const rows = [
    { label: 'With', side: c.with },
    { label: 'Without', side: c.without },
  ];
  return (
    <dl className="compare-bars">
      {rows.map(({ label, side }) => {
        const share = side.average === null ? 0 : Math.min(1, Math.max(0, (side.average - lo) / (hi - lo)));
        return (
          <div key={label} className="compare-bar-row">
            <dt>{label}</dt>
            <dd>
              <svg className="compare-bar" viewBox="0 0 100 10" preserveAspectRatio="none" aria-hidden="true">
                <rect className="compare-bar-track" x="0" y="0" width="100" height="10" rx="2" />
                {share > 0 && (
                  <rect
                    className={`compare-bar-fill ${label === 'With' ? 'with' : 'without'}`}
                    x="0"
                    y="0"
                    width={share * 100}
                    height="10"
                    rx="2"
                  />
                )}
              </svg>
              <span className="compare-bar-value">
                {side.average === null ? '–' : valueText(outcome, side.average)} · {side.days} days
              </span>
            </dd>
          </div>
        );
      })}
    </dl>
  );
}
