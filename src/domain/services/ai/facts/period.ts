import type { DateRange } from '../../../repositories';
import type { ISODate } from '../../../types';
import { dutyStats } from '../../duties';
import { measureOf } from '../../measure';
import { valuesByHabit, type ValuesByDate } from '../../targets';
import { eventItems, goalItems } from '../../timeline';
import type { ResolvedQuestion } from '../resolve';
import {
  analyticsLink,
  eventLink,
  factHabit,
  goalLink,
  historyLink,
  moneyLink,
  type CompanionRepositories,
  type Fact,
  type FactContext,
} from './types';

const EMPTY: ValuesByDate = new Map();
/** Transactions summed for one period; past this, the total says it's partial. */
const MAX_TRANSACTIONS = 10_000;

/**
 * Day or period questions (AI-10): the events in it, goals started, completed or reaching a
 * milestone, each habit with anything logged (its measure over those days, with how many
 * days it rests on), duties done, and money in and out.
 */
export async function periodFacts(
  repos: CompanionRepositories,
  q: ResolvedQuestion,
  ctx: FactContext,
): Promise<Fact[]> {
  const [habits, goals, duties] = await Promise.all([
    repos.habits.list({ includeArchived: true }),
    repos.goals.list(),
    repos.duties.list(),
  ]);
  const earliest = habits.reduce<ISODate>((min, h) => (h.startDate < min ? h.startDate : min), ctx.today);
  const range: DateRange = { from: q.period.from ?? earliest, to: q.period.to };
  const [events, entries, checks, tx] = await Promise.all([
    repos.events.overlapping(range),
    repos.entries.forRange(range),
    duties.length ? repos.duties.checks(range.from, range.to) : Promise.resolve([]),
    repos.transactions.list({ from: range.from, to: range.to }, { limit: MAX_TRANSACTIONS, offset: 0 }),
  ]);
  const facts: Fact[] = [];
  const shown = habits.map(factHabit);

  for (const item of eventItems(events, ctx.today))
    facts.push({ kind: 'timeline', item, habits: shown, link: eventLink(item.eventId) });
  for (const item of goalItems(goals, ctx.today, ctx.dayStartHour))
    if (item.date >= range.from && item.date <= range.to)
      facts.push({ kind: 'timeline', item, habits: shown, link: goalLink(item.goalId) });

  const byHabit = valuesByHabit(entries);
  const opts = { weekStart: ctx.weekStart, today: ctx.today };
  for (const h of habits) {
    const values = byHabit.get(h.id) ?? EMPTY;
    if (!values.size) continue; // nothing logged: nothing to say about it
    const from = range.from < h.startDate ? h.startDate : range.from;
    const days = { from, to: range.to };
    const measure = measureOf(h, values, days, opts);
    if (measure.value === null) continue;
    facts.push({
      kind: 'measure',
      habit: factHabit(h),
      range: days,
      measure,
      before: null,
      link: historyLink(h.id),
    });
  }

  if (duties.length) {
    const { total } = dutyStats(duties, checks, range, ctx.today);
    if (total.occurrences)
      facts.push({
        kind: 'duties',
        range,
        onTime: total.onTime,
        late: total.late,
        missed: total.missed,
        link: analyticsLink('duties', range),
      });
  }

  let incomeCents = 0;
  let expenseCents = 0;
  for (const t of tx.rows)
    if (t.type === 'income') incomeCents += t.amountCents;
    else if (t.type === 'expense') expenseCents += t.amountCents;
  if (tx.rows.length)
    facts.push({
      kind: 'money_period',
      range,
      incomeCents,
      expenseCents,
      count: tx.total,
      link: moneyLink('transactions'),
    });

  return facts.length ? facts : [{ kind: 'nothing', about: 'period', range, link: '/timeline' }];
}
