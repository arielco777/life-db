import type { DateRange } from '../../../repositories';
import type { ISODate } from '../../../types';
import { monthOf } from '../../dates';
import { valuesByHabit } from '../../targets';
import { timelineItems, type TimelineItem } from '../../timeline';
import { trendWindows, whatChanged } from '../../trends';
import type { ResolvedQuestion } from '../resolve';
import {
  eventLink,
  factHabit,
  goalLink,
  habitLink,
  historyLink,
  type CompanionRepositories,
  type Fact,
  type FactContext,
} from './types';

/** Whether an item falls in the range: its date, its month overlapping, or an event overlapping. */
function inRange(item: TimelineItem, range: DateRange): boolean {
  if (item.kind === 'event')
    return item.from <= range.to && (item.to ?? (item.ongoing ? range.to : item.from)) >= range.from;
  if ('month' in item) return item.month >= monthOf(range.from) && item.month <= monthOf(range.to);
  return item.date >= range.from && item.date <= range.to;
}

/** Events first (they explain the rest), then monthly changes, goals, habits started or ended. */
const ORDER: Record<TimelineItem['kind'], number> = { event: 0, change: 1, goal: 2, habit: 3, record: 4 };

const linkOf = (item: TimelineItem): string => {
  switch (item.kind) {
    case 'event':
      return eventLink(item.eventId);
    case 'goal':
      return goalLink(item.goalId);
    case 'habit':
      return habitLink(item.habitId);
    case 'record':
    case 'change':
      return historyLink(item.habitId);
  }
};

/**
 * What-changed questions (AI-10): V2.0's *What changed* when the period reaches today, then the
 * timeline's items in the period (TIME) except records, events first. Journal entries aren't timeline items,
 * so no journal text comes this way (design §4.5).
 */
export async function whatChangedFacts(
  repos: CompanionRepositories,
  q: ResolvedQuestion,
  ctx: FactContext,
): Promise<Fact[]> {
  const [habits, goals, events] = await Promise.all([
    repos.habits.list({ includeArchived: true }),
    repos.goals.list(),
    repos.events.list(),
  ]);
  const earliest = habits.reduce<ISODate>((min, h) => (h.startDate < min ? h.startDate : min), ctx.today);
  const range: DateRange = { from: q.period.from ?? earliest, to: q.period.to };
  const entries = await repos.entries.forRange({ from: earliest, to: ctx.today });
  const byHabit = valuesByHabit(entries);
  const opts = { weekStart: ctx.weekStart, dayStartHour: ctx.dayStartHour };
  const facts: Fact[] = [];

  // The trend windows end today; they only describe a period that covers them.
  if (range.to === ctx.today && range.from <= trendWindows(ctx.today).recent.from)
    for (const t of whatChanged(habits, byHabit, ctx.today, opts)) {
      const h = habits.find((x) => x.id === t.habitId)!;
      facts.push({ kind: 'trend', habit: factHabit(h), trend: t, link: habitLink(h.id) });
    }

  const shown = habits.map(factHabit);
  const items = timelineItems({ habits, goals, events, valuesByHabit: byHabit }, ctx.today, opts)
    // Records (best, highest, streaks) stay with habit questions: in "what changed", models read
    // a dated record as a change ("August was the least satisfying month") (#181).
    .filter((i) => i.kind !== 'record' && inRange(i, range))
    .sort((a, b) => ORDER[a.kind] - ORDER[b.kind]); // stable: newest first within a kind
  for (const item of items) facts.push({ kind: 'timeline', item, habits: shown, link: linkOf(item) });

  return facts.length ? facts : [{ kind: 'nothing', about: 'changes', range, link: '/timeline' }];
}
