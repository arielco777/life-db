import type { DateRange } from '../../../repositories';
import type { ISODate } from '../../../types';
import { DEFAULT_CONNECTION_RULES, strongestConnections, type Comparison } from '../../connections';
import { addDays, rangeLength } from '../../dates';
import { valuesByHabit } from '../../targets';
import type { ResolvedQuestion } from '../resolve';
import { analyticsLink, factHabit, type CompanionRepositories, type Fact, type FactContext } from './types';

/** Connections' rules, as on the Connections tab (CORR-5). */
const RULES = DEFAULT_CONNECTION_RULES;
/** CORR-6: shorter periods can't have 14 days on each side. */
export const MIN_CONNECTION_DAYS = 2 * RULES.minDaysEachSide;
/** Connections given for one question. */
export const MAX_CONNECTIONS = 5;

const involves = (c: Comparison, ids: ReadonlySet<string>) =>
  ids.has(c.outcomeId) || (c.factor.ref.kind === 'habit' && ids.has(c.factor.ref.habitId));

/**
 * Connection questions (AI-10): the strongest connections of the period (CORR-7), or those
 * involving the named habits. Journal tags count only through `ctx.tagDays`, which is empty
 * with journal access off.
 */
export async function connectionFacts(
  repos: CompanionRepositories,
  q: ResolvedQuestion,
  ctx: FactContext,
): Promise<Fact[]> {
  const habits = await repos.habits.list({ includeArchived: true });
  const earliest = habits.reduce<ISODate>((min, h) => (h.startDate < min ? h.startDate : min), ctx.today);
  const range: DateRange = { from: q.period.from ?? earliest, to: q.period.to };
  const link = analyticsLink('connections', range);
  if (range.from > range.to || rangeLength(range) < MIN_CONNECTION_DAYS)
    return [
      {
        kind: 'insufficient',
        subject: 'connections',
        what: 'connections',
        range,
        basis: Math.max(0, rangeLength(range)),
        needed: MIN_CONNECTION_DAYS,
        unit: 'period',
        link,
      },
    ];

  const lead = Math.max(0, ...RULES.lags);
  const span = { from: addDays(range.from, -lead), to: range.to };
  const [entries, events, tagDays, tags] = await Promise.all([
    repos.entries.forRange(span),
    repos.events.overlapping(span),
    ctx.tagDays(span),
    repos.tags.list(),
  ]);
  const input = { habits, values: valuesByHabit(entries), events, tagDays };
  const named = new Set(q.habitIds);
  // Every connection, then the named habits' ones: the top 5 overall may not include them.
  const found = strongestConnections(input, range, {
    ...RULES,
    maxResults: named.size ? 1000 : MAX_CONNECTIONS,
  })
    .filter((c) => !named.size || involves(c, named))
    .slice(0, MAX_CONNECTIONS);
  if (!found.length) return [{ kind: 'nothing', about: 'connections', range, link }];

  const shown = habits.map(factHabit);
  const tagNames = Object.fromEntries(tags.map((t) => [t.id, t.name]));
  return found.map((comparison) => ({ kind: 'connection', comparison, habits: shown, tagNames, link }));
}
