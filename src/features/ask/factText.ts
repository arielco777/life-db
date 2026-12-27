import type { DateRange } from '@/domain/repositories';
import type { Fact, FactHabit } from '@/domain/services/ai/facts';
import { addDays, rangeLength } from '@/domain/services/dates';
import { formatPercent } from '@/domain/services/format';
import { formatAmount, monthExpenses, monthNet } from '@/domain/services/money';
import type { AiSource, Habit, ISODate } from '@/domain/types';
import { partsText, connectionSentence } from '@/features/analytics/connectionText';
import {
  measurePhrase,
  measureText,
  targetNote,
  trendHeadline,
  whatChangedSentence,
} from '@/features/analytics/trendText';
import { amountText, overdueText, paceParts } from '@/features/goals/paceText';
import { leftText, spentOfText, STATUS_TEXT } from '@/features/money/budgetText';
import { monthTitle } from '@/features/month/labels';
import { KIND_LABELS, plainText, timelineSentence } from '@/features/timeline/timelineText';

/**
 * Facts in words (AI-11, design §4.3), with the pages' own helpers so Ask's wording and numbers
 * match theirs. What's sent to the model and saved as a source is this sentence and the link.
 */
export interface FactTextContext {
  today: ISODate;
  /** In the user's date format (SET). */
  formatDate: (d: ISODate) => string;
}

const plural = (n: number, one: string, many = `${one}s`) => `${n} ${n === 1 ? one : many}`;

/** "Aug 14, 2026", or "Jul 16, 2026 – Aug 14, 2026". */
export function rangeText(r: DateRange, fmt: (d: ISODate) => string): string {
  return r.from === r.to ? `on ${fmt(r.from)}` : `from ${fmt(r.from)} to ${fmt(r.to)}`;
}

const cap = (t: string) => t.charAt(0).toUpperCase() + t.slice(1);

/** "+$120.00" / "−$80.00". */
const signed = (cents: number) => (cents > 0 ? `+${formatAmount(cents)}` : formatAmount(cents));

const NOTHING = {
  habits: 'No habits to look at',
  changes: 'Nothing on the timeline',
  connections: 'No clear connections found',
  goals: 'No active goals',
  money: 'No accounts set up in Money yet, so there is no money data',
  period: 'Nothing logged, no events, duties or transactions',
} as const;

/** The fact as one sentence, or null when what it names is gone (a deleted habit). */
export function factText(fact: Fact, ctx: FactTextContext): string | null {
  const fmt = ctx.formatDate;
  switch (fact.kind) {
    case 'measure': {
      const { habit: h, measure: m, before } = fact;
      const days = h.type === 'boolean' ? plural(m.basis, 'scheduled day') : plural(m.basis, 'logged day');
      // Its own sentence with its own dates: "in the 30 days before" was misread by small models.
      const len = rangeLength(fact.range);
      const earlier = { from: addDays(fact.range.from, -len), to: addDays(fact.range.from, -1) };
      const then =
        before?.value != null
          ? ` Before that, ${rangeText(earlier, fmt)}: ${measureText(h, before.value)}.`
          : '';
      return `${h.name}: ${measurePhrase(h, m.value)} ${rangeText(fact.range, fmt)} (${days}).${then}`;
    }
    case 'trend': {
      const { habit: h, trend: t } = fact;
      if (t.status === 'up' || t.status === 'down') {
        const toward = targetNote(t);
        return `${h.name}: ${whatChangedSentence(h, t).replace(/\.$/, '')}${toward ? `, ${toward}` : ''}.`;
      }
      const head = trendHeadline(h, t);
      return head && t.recent.measure.value !== null
        ? `${h.name}: ${head.toLowerCase()} at ${measureText(h, t.recent.measure.value)} in the last 30 days compared with the 90 before.`
        : null;
    }
    case 'timeline': {
      const habits = new Map(fact.habits.map((h) => [h.id, h]));
      const parts = timelineSentence(fact.item, habits, fmt);
      if (!parts) return null;
      const text = plainText(parts);
      const item = fact.item;
      // Records say when, or models guess (a June record was called July). Streaks carry their dates.
      const when =
        item.kind === 'record'
          ? item.what === 'day'
            ? ` (${fmt(item.date)})`
            : item.what === 'month'
              ? ` (${monthTitle(item.month)})`
              : ''
          : 'date' in item && item.kind !== 'event'
            ? ` (${fmt(item.date)})`
            : '';
      return `${KIND_LABELS[fact.item.kind].word}: ${text}${when}${/[.!?]$/.test(text) ? '' : '.'}`;
    }
    case 'connection': {
      const byId = new Map<string, FactHabit>(fact.habits.map((h) => [h.id, h]));
      const parts = connectionSentence(fact.comparison, {
        // The sentence reads only the names, types, units, scales and targets facts carry.
        habit: (id) => byId.get(id) as Habit | undefined,
        tag: (id) => fact.tagNames[id],
      });
      return parts ? partsText(parts) : null;
    }
    case 'pace': {
      const { parts, verdict } = paceParts(fact.goal, fact.pace, ctx.today, fmt);
      const overdue = fact.overdue ? ` · ${overdueText(fact.overdue)}` : '';
      return `Goal ${fact.goal.title}: ${parts.join(' · ')} · ${verdict}${overdue}.`;
    }
    case 'goal': {
      const g = fact.goal;
      // A goal here has no pace: say so, or models call a bare "active" goal on track.
      const amount =
        fact.amount !== null && fact.target !== null
          ? ` Progress: ${amountText(g, fact.amount, fact.target)}.`
          : '';
      const overdue = fact.overdue ? ` ${cap(overdueText(fact.overdue))}.` : '';
      if (g.status !== 'active') return `Goal “${g.title}” is ${g.status}.${amount}${overdue}`;
      const when = g.targetDate
        ? ` Target date: ${fmt(g.targetDate)}. It has no target amount, so its pace can’t be judged.`
        : ' It has no target date, so its pace can’t be judged.';
      return `You have an active goal: “${g.title}”.${amount}${when}${overdue}`;
    }
    case 'money_month': {
      const t = fact.totals;
      const so = fact.partial ? ' (part of the month)' : '';
      return (
        `${monthTitle(t.month)}${so}: income ${formatAmount(t.incomeCents)}, spending ${formatAmount(monthExpenses(t))} ` +
        `(${formatAmount(t.recurringExpenseCents)} recurring, ${formatAmount(t.otherExpenseCents)} other), net ${signed(monthNet(t))}.`
      );
    }
    case 'category':
      return `${monthTitle(fact.month)}: ${formatAmount(fact.cents)} spent on ${fact.category?.name ?? 'Uncategorized'}, ${formatPercent(fact.share)} of spending.`;
    case 'budget': {
      const name = fact.category ? `${fact.category.name} budget` : 'Total budget';
      return `${name} in ${monthTitle(fact.month)}: ${spentOfText(fact.state)} spent, ${leftText(fact.state)} · ${STATUS_TEXT[fact.status].label}.`;
    }
    case 'net_worth': {
      const { now, change } = fact;
      return (
        `Net worth: ${formatAmount(now.netWorth)} (${formatAmount(now.assets)} in assets, ${formatAmount(now.owed)} owed); ` +
        `${signed(change.month)} this month, ${signed(change.year)} over 12 months.`
      );
    }
    case 'account':
      return `${fact.account.name}: balance ${formatAmount(fact.balance)}.`;
    case 'money_period':
      return `Money ${rangeText(fact.range, fmt)}: ${plural(fact.count, 'transaction')}, ${formatAmount(fact.incomeCents)} in and ${formatAmount(fact.expenseCents)} spent.`;
    case 'duties':
      return `Duties ${rangeText(fact.range, fmt)}: ${fact.onTime} done on time, ${fact.late} done late, ${fact.missed} missed.`;
    case 'insufficient':
      if (fact.what === 'connections')
        return `Not enough data for connections ${rangeText(fact.range, fmt)}: the period has ${plural(fact.basis, 'day')}, and connections need at least ${fact.needed}.`;
      return `Not enough data for ${fact.subject} ${rangeText(fact.range, fmt)}: only ${plural(fact.basis, `${fact.unit} day`)}, and ${fact.needed} are needed.`;
    case 'nothing':
      return `${NOTHING[fact.about]} ${rangeText(fact.range, fmt)}.`;
  }
}

/** The facts as numbered sources (AI-12): sentence and link, dropping any that can't be worded. */
export function factSources(facts: readonly Fact[], ctx: FactTextContext): Omit<AiSource, 'n'>[] {
  return facts.flatMap((f) => {
    const text = factText(f, ctx);
    return text ? [{ text, link: f.link }] : [];
  });
}
