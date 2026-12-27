import type { DateRange, Repositories } from '../../../repositories';
import type { Account, Cents, Goal, Habit, ISODate, ISOMonth, MoneyCategory, UUID } from '../../../types';
import type { BudgetMonthState, BudgetStatus } from '../../budgets';
import type { Comparison } from '../../connections';
import type { Measure } from '../../measure';
import type { MonthTotal } from '../../money';
import type { NetWorthPoint } from '../../netWorth';
import type { GoalPace } from '../../pace';
import type { TimelineItem } from '../../timeline';
import type { WeekStart } from '../../schedule';
import type { Trend } from '../../trends';

/**
 * Every repository but the journal and search: what facts and the ask runner are given, so
 * journal text can only come through `companionJournal` (NFR-52, design §4.5).
 */
export type CompanionRepositories = Omit<Repositories, 'journal' | 'search'>;

/** The repositories without the journal and search, as an object that really lacks them. */
export function companionRepositories(repos: Repositories): CompanionRepositories {
  const out: Partial<Repositories> = { ...repos };
  delete out.journal;
  delete out.search;
  return out as CompanionRepositories;
}

/** One row per date with a journal entry and its tag IDs; no text (connections' tag factors). */
export type TagDays = (range: DateRange) => Promise<{ date: ISODate; tagIds: UUID[] }[]>;

export interface FactContext {
  today: ISODate;
  weekStart: WeekStart;
  dayStartHour: number;
  /**
   * Journal tag days for connections, from `companionTagDays`: empty with journal access off,
   * and without entries kept from the companion (AI-14, AI-15).
   */
  tagDays: TagDays;
}

/** At most this many facts go to the model for one answer (AI-11). */
export const MAX_FACTS = 20;

/** Habits as the text helpers need them, with the ID for links and connection names. */
export type FactHabit = Pick<
  Habit,
  'id' | 'name' | 'type' | 'unit' | 'ratingScale' | 'target' | 'archivedAt' | 'frequency'
>;
export type FactGoal = Pick<Goal, 'id' | 'title' | 'status' | 'progressMode' | 'progressUnit' | 'targetDate'>;

/**
 * A fact: plain data carrying the same domain results the pages show (design §4.3). The
 * feature layer's `factText` turns each into a sentence with the pages' own helpers. Every
 * fact has the link of the page it comes from.
 */
export type Fact = { link: string } & (
  | {
      kind: 'measure';
      habit: FactHabit;
      range: DateRange;
      measure: Measure;
      /** The same number of days just before, when it had enough data. */
      before: Measure | null;
    }
  | { kind: 'trend'; habit: FactHabit; trend: Trend }
  /** Records, events, goal and habit milestones and monthly changes: timeline items. */
  | { kind: 'timeline'; item: TimelineItem; habits: FactHabit[] }
  | { kind: 'connection'; comparison: Comparison; habits: FactHabit[]; tagNames: Record<UUID, string> }
  | { kind: 'pace'; goal: FactGoal; pace: GoalPace; overdue: number }
  /** A goal without a pace (no target date, or not active): where it stands. */
  | { kind: 'goal'; goal: FactGoal; amount: number | null; target: number | null; overdue: number }
  | { kind: 'money_month'; totals: MonthTotal; partial: boolean }
  | {
      kind: 'category';
      month: ISOMonth;
      category: Pick<MoneyCategory, 'id' | 'name'> | null;
      cents: Cents;
      share: number;
    }
  | {
      kind: 'budget';
      month: ISOMonth;
      category: Pick<MoneyCategory, 'id' | 'name'> | null;
      state: BudgetMonthState;
      status: BudgetStatus;
    }
  | { kind: 'net_worth'; now: NetWorthPoint; change: { month: Cents; year: Cents } }
  | { kind: 'account'; account: Pick<Account, 'id' | 'name' | 'kind'>; balance: Cents }
  | { kind: 'money_period'; range: DateRange; incomeCents: Cents; expenseCents: Cents; count: number }
  | { kind: 'duties'; range: DateRange; onTime: number; late: number; missed: number }
  /** Too little data for a number the pages would show (AI-11). */
  | {
      kind: 'insufficient';
      subject: string;
      what: 'habit' | 'connections';
      range: DateRange;
      basis: number;
      needed: number;
      /** Yes/no habits count scheduled days, the others logged days. */
      unit: 'logged' | 'scheduled' | 'period';
    }
  /** Nothing of this kind in the period, so the model can say so rather than guess. */
  | {
      kind: 'nothing';
      about: 'habits' | 'changes' | 'connections' | 'goals' | 'money' | 'period';
      range: DateRange;
    }
);

export const habitLink = (id: UUID) => `/habits/${id}`;
export const historyLink = (id: UUID) => `/habits/${id}#history`;
export const goalLink = (id: UUID) => `/goals/${id}`;
export const eventLink = (id: UUID) => `/events/${id}`;
const query = (params: Record<string, string>) => new URLSearchParams(params).toString();
export const analyticsLink = (tab: string, range?: DateRange) =>
  `/analytics?${query(range ? { tab, period: 'custom', from: range.from, to: range.to } : { tab })}`;
export const moneyLink = (tab: string, month?: ISOMonth) =>
  `/money?${query(month ? { tab, month } : { tab })}`;
export const accountLink = (id: UUID) => `/money/accounts/${id}`;

/** The habit fields facts carry: no notes, nothing beyond what the text needs. */
export const factHabit = (h: Habit): FactHabit => ({
  id: h.id,
  name: h.name,
  type: h.type,
  frequency: h.frequency,
  ...(h.unit !== undefined ? { unit: h.unit } : {}),
  ...(h.ratingScale !== undefined ? { ratingScale: h.ratingScale } : {}),
  ...(h.target !== undefined ? { target: h.target } : {}),
  ...(h.archivedAt !== undefined ? { archivedAt: h.archivedAt } : {}),
});

export const factGoal = (g: Goal): FactGoal => ({
  id: g.id,
  title: g.title,
  status: g.status,
  progressMode: g.progressMode,
  ...(g.progressUnit !== undefined ? { progressUnit: g.progressUnit } : {}),
  ...(g.targetDate !== undefined ? { targetDate: g.targetDate } : {}),
});
