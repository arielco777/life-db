/** Local calendar date, `YYYY-MM-DD`. Never time-zone shifted (NFR-11). */
export type ISODate = string;
/** Local calendar month, `YYYY-MM`. */
export type ISOMonth = string;
/** ISO-8601 UTC timestamp, e.g. `2026-08-14T09:30:00.000Z`. */
export type Timestamp = string;
export type UUID = string;

export type Priority = 'low' | 'medium' | 'high';
export type Weekday = 'mon' | 'tue' | 'wed' | 'thu' | 'fri' | 'sat' | 'sun';
export const WEEKDAYS: readonly Weekday[] = ['mon', 'tue', 'wed', 'thu', 'fri', 'sat', 'sun'];

export type HabitType = 'boolean' | 'number' | 'duration' | 'rating';

export interface HabitTarget {
  value: number;
  op: 'at_least' | 'at_most';
  period: 'day' | 'week' | 'month';
}

export type HabitFrequency =
  | { type: 'daily' }
  | {
      type: 'weekdays';
      days: Weekday[];
      /**
       * HAB-5. The other days are rest days — the habit shouldn't be done on them. Logging
       * one is still allowed but flagged. Absent/false: the other days are optional.
       */
      restOnOtherDays?: boolean;
    }
  | { type: 'times_per_week'; count: number };

export interface RatingScale {
  min: number;
  max: number;
}

export interface Habit {
  id: UUID;
  name: string;
  description?: string;
  type: HabitType;
  /** Number habits only (HAB-3). */
  unit?: string;
  /** Rating habits only. */
  ratingScale?: RatingScale;
  target?: HabitTarget;
  frequency: HabitFrequency;
  categoryId?: UUID;
  priority: Priority;
  startDate: ISODate;
  endDate?: ISODate;
  archivedAt?: Timestamp;
  sortOrder: number;
  tagIds: UUID[];
  createdAt: Timestamp;
  updatedAt: Timestamp;
}

/**
 * One observation of a habit on one date.
 * Encoding: boolean 0/1 · number as-is · duration in whole minutes · rating integer in scale.
 */
export interface HabitEntry {
  id: UUID;
  habitId: UUID;
  date: ISODate;
  value: number;
  note?: string;
  createdAt: Timestamp;
  updatedAt: Timestamp;
}

export interface Category {
  id: UUID;
  name: string;
  color?: string;
  icon?: string;
  sortOrder: number;
  isDefault: boolean;
  archivedAt?: Timestamp;
  createdAt: Timestamp;
  updatedAt: Timestamp;
}

export interface Tag {
  id: UUID;
  name: string;
  color?: string;
  createdAt: Timestamp;
  updatedAt: Timestamp;
}

export type TaggableType = 'habit' | 'goal' | 'journal_entry' | 'life_event';

export interface JournalEntry {
  id: UUID;
  entryDate: ISODate;
  title?: string;
  body: string;
  categoryId?: UUID;
  tagIds: UUID[];
  /** AI-15 (V1.4.0): the AI companion never reads this entry. */
  keepFromAi: boolean;
  createdAt: Timestamp;
  updatedAt: Timestamp;
}

/** Something that happened: a day or a range of days, e.g. a vacation (EVT-1). */
export interface LifeEvent {
  id: UUID;
  name: string;
  description?: string;
  startDate: ISODate;
  /** Last day, inclusive. Absent for a one-day event. */
  endDate?: ISODate;
  categoryId?: UUID;
  tagIds: UUID[];
  createdAt: Timestamp;
  updatedAt: Timestamp;
}

export type GoalStatus = 'not_started' | 'active' | 'paused' | 'completed' | 'abandoned';
export const GOAL_STATUSES: readonly GoalStatus[] = [
  'not_started',
  'active',
  'paused',
  'completed',
  'abandoned',
];

/**
 * GOAL-4: how a goal's progress is measured. `account` (V1.3.2, SAV-1): the balance of linked
 * accounts against a target in dollars.
 */
export type ProgressMode = 'milestones' | 'manual' | 'numeric' | 'account';

export interface Milestone {
  id: UUID;
  goalId: UUID;
  title: string;
  targetDate?: ISODate;
  /** Logical date the milestone was ticked off; absent while not done (GOAL-3). */
  completedAt?: ISODate;
  sortOrder: number;
  createdAt: Timestamp;
  updatedAt: Timestamp;
}

export interface Goal {
  id: UUID;
  title: string;
  description?: string;
  categoryId?: UUID;
  priority: Priority;
  status: GoalStatus;
  progressMode: ProgressMode;
  /** `manual` mode: 0–100. Kept when switching modes, so switching back restores it. */
  progressManual?: number;
  /** `numeric` mode: current / target with a unit, e.g. 7 / 20 books. */
  progressCurrent?: number;
  progressTarget?: number;
  progressUnit?: string;
  startDate?: ISODate;
  targetDate?: ISODate;
  /** Logical date the goal was marked completed (GOAL-2). */
  completedAt?: ISODate;
  sortOrder: number;
  /** In user order. */
  milestones: Milestone[];
  /** Linked habits (GOAL-5). */
  habitIds: UUID[];
  /** Months this is a "monthly goal" for, `YYYY-MM`, ascending (GOAL-6). */
  months: ISOMonth[];
  tagIds: UUID[];
  /** `account` mode: the accounts whose balances it counts (SAV-1); empty otherwise. */
  accountIds: UUID[];
  /** `account` mode: those accounts' total balance when the goal was read (SAV-1). */
  accountBalanceCents?: Cents;
  createdAt: Timestamp;
  updatedAt: Timestamp;
}

/**
 * A numeric or manual goal's amount on the day it changed (GOAL-8). `account` points are never
 * stored: they're a savings goal's balance, worked out from its accounts (SAV-3).
 */
export interface GoalProgressPoint {
  goalId: UUID;
  mode: 'numeric' | 'manual' | 'account';
  /** Logical date of the change (SET-4). */
  date: ISODate;
  /** Numeric: the current value; manual: the percentage, 0–100; account: dollars. */
  value: number;
}

/** One thing to do on a weekday, every week (DUTY-1). */
export interface Duty {
  id: UUID;
  weekday: Weekday;
  title: string;
  sortOrder: number;
  /** Logical date it was created or last moved; earlier dates don't count (DUTY-9). */
  countsFrom: ISODate;
  createdAt: Timestamp;
  updatedAt: Timestamp;
}

/** A duty done for one occurrence (DUTY-7). `checkedOn` is `date` (on time) or the day after (late). */
export interface DutyCheck {
  dutyId: UUID;
  date: ISODate;
  checkedOn: ISODate;
}

// ───────── Money (V1.3.0, design §2.2) ─────────

/** An amount in whole cents, an integer; never a float of dollars (NFR-39). */
export type Cents = number;
export type AccountKind = 'cash' | 'checking' | 'savings' | 'credit_card' | 'loan' | 'mortgage';
export const ACCOUNT_KINDS: readonly AccountKind[] = [
  'cash',
  'checking',
  'savings',
  'credit_card',
  'loan',
  'mortgage',
];
/** Accounts that hold what's owed (DEBT-1): their balance is below zero while owing. */
export const DEBT_KINDS: readonly AccountKind[] = ['credit_card', 'loan', 'mortgage'];
export const isDebtKind = (kind: AccountKind): boolean => DEBT_KINDS.includes(kind);
export type TransactionType = 'expense' | 'income' | 'transfer';
export type MoneyCategoryKind = 'expense' | 'income';
export type Frequency = 'weekly' | 'monthly' | 'yearly';

/** Somewhere money is kept or owed (MNY-3). A credit card's debt is a negative balance. */
export interface Account {
  id: UUID;
  name: string;
  kind: AccountKind;
  openingBalanceCents: Cents;
  /** The logical date the starting balance applies from. */
  openingDate: ISODate;
  note?: string;
  sortOrder: number;
  archivedAt?: Timestamp;
  /** Debts only (DEBT-2): yearly interest in basis points, 23.99% = 2399. */
  aprBps?: number;
  /** Debts only (DEBT-2): what's paid in each month, for estimates. */
  monthlyPaymentCents?: Cents;
  createdAt: Timestamp;
  updatedAt: Timestamp;
}

/** What a transaction was for (MNY-10); separate from the life categories. */
export interface MoneyCategory {
  id: UUID;
  name: string;
  kind: MoneyCategoryKind;
  sortOrder: number;
  isDefault: boolean;
  archivedAt?: Timestamp;
  createdAt: Timestamp;
  updatedAt: Timestamp;
}

/** An expense or income that repeats on a schedule (MNY-15). */
export interface RecurringItem {
  id: UUID;
  name: string;
  /** Transfers since V1.3.2 (MNY-20). */
  type: TransactionType;
  /** The usual amount. */
  amountCents: Cents;
  /** A transfer's from account. */
  accountId: UUID;
  /** Transfers only: the account it goes to. */
  toAccountId?: UUID;
  categoryId?: UUID;
  frequency: Frequency;
  /** The anchor: occurrence 0. */
  firstDate: ISODate;
  /** The oldest occurrence not yet recorded or skipped (MNY-17). */
  nextDue: ISODate;
  note?: string;
  /** Set while stopped (MNY-16). */
  stoppedAt?: Timestamp;
  sortOrder: number;
  /** Set on deleted items, which are only listed to name old links (MNY-16). */
  deletedAt?: Timestamp;
  createdAt: Timestamp;
  updatedAt: Timestamp;
}

/** One movement of money on a date (MNY-6). */
export interface Transaction {
  id: UUID;
  type: TransactionType;
  amountCents: Cents;
  date: ISODate;
  /** Expense and income: the account. Transfer: the account it leaves. */
  accountId: UUID;
  /** Transfers only: the account it goes to. */
  toAccountId?: UUID;
  /** Expenses and incomes only; none is Uncategorized. */
  categoryId?: UUID;
  /** Expenses and incomes only: the recurring item it belongs to (MNY-18). */
  recurringId?: UUID;
  description?: string;
  note?: string;
  createdAt: Timestamp;
  updatedAt: Timestamp;
}

// ───────── Budgets (V1.3.1, design §2.2) ─────────

/** A monthly spending limit on one expense category, or on all other spending (BUD-1, BUD-2). */
export interface Budget {
  id: UUID;
  /** Null for the total budget. */
  categoryId: UUID | null;
  createdAt: Timestamp;
  updatedAt: Timestamp;
}

/** A budget's amount from a month on (BUD-3, BUD-4); a null amount is "removed from then on". */
export interface BudgetMonth {
  id: UUID;
  budgetId: UUID;
  fromMonth: ISOMonth;
  amountCents: Cents | null;
  carryOver: boolean;
  createdAt: Timestamp;
  updatedAt: Timestamp;
}

export interface Settings {
  'profile.display_name': string;
  week_start: 'mon' | 'sun';
  /** SET-4: hour (0–6) at which a new logical day begins. */
  day_start_hour: number;
  theme: 'light' | 'dark' | 'system';
  date_format: string;
  'backup.auto_enabled': boolean;
  'backup.keep_count': number;
  'updates.enabled': boolean;
  /** DIST-2: when updates were last checked (ISO timestamp), '' if never. */
  'updates.last_checked': string;
  'onboarding.completed': boolean;
  /** Daily view: group habits by category (DAY-4). */
  'day.group_by_category': boolean;
  /** AI-1 (V1.4.0): use the AI companion. */
  'ai.enabled': boolean;
  /** The chosen Ollama model, '' if none yet. */
  'ai.model': string;
  /** AI-14: let the companion read the journal. */
  'ai.journal_access': boolean;
  /** AI-8: delete chats whose last message is older than this many days; 0 = never. */
  'ai.chats_keep_days': 0 | 30 | 90 | 365;
  /** AI-4: the first-use note was dismissed. */
  'ai.intro_seen': boolean;
  /** SEM-1 (V1.4.1): the chosen search model, '' if none. None is chosen automatically. */
  'ai.embed_model': string;
  /** AI-20 (V1.4.2): the AI program on this computer. */
  'ai.program': AiProgram;
  /** AI-20: the port it listens on at 127.0.0.1, 1024–65535. */
  'ai.port': number;
  /** AI-25: an access key for a program started with one; '' for none. Never logged or shown. */
  'ai.api_key': string;
}

/** The AI program on this computer (V1.4.2, AI-20). Saved in settings: never rename one. */
export type AiProgram = 'ollama' | 'llama_cpp' | 'openai';

export const DEFAULT_SETTINGS: Settings = {
  'profile.display_name': '',
  week_start: 'mon',
  day_start_hour: 4,
  theme: 'system',
  date_format: 'MMM d, yyyy',
  'backup.auto_enabled': true,
  'backup.keep_count': 7,
  'updates.enabled': true,
  'updates.last_checked': '',
  'onboarding.completed': false,
  'day.group_by_category': false,
  'ai.enabled': false,
  'ai.model': '',
  'ai.journal_access': false,
  'ai.chats_keep_days': 0,
  'ai.intro_seen': false,
  'ai.embed_model': '',
  'ai.program': 'ollama',
  'ai.port': 11434,
  'ai.api_key': '',
};

// ───────── AI companion (V1.4.0) ─────────

/** A saved conversation with the AI companion (AI-8). */
export interface AiChat {
  id: UUID;
  /** The first question, cut to 60 characters, or the user's own name for it. */
  title: string;
  createdAt: Timestamp;
  /** When its last message was added: cleanup goes by this (AI-8). */
  updatedAt: Timestamp;
}

export type AiRole = 'user' | 'assistant';
/** `clarify` asks which record was meant; `notice` and `error` are the companion's own messages. */
export type AiMessageKind = 'text' | 'clarify' | 'notice' | 'error';
export type AiMessageStatus = 'done' | 'stopped' | 'error';

/** One fact an answer was given, as sent: its citation number, sentence and link (design §2.1). */
export interface AiSource {
  n: number;
  text: string;
  link: string;
}

/** A clarify message's choice: what to show, and the record it stands for. */
export interface AiOption {
  label: string;
  id: UUID;
}

/** A journal excerpt an answer was given (design §2.1). */
export interface AiExcerpt {
  n: number;
  entryId: UUID;
  entryDate: ISODate;
  title?: string;
  /** '' once cleared. */
  text: string;
  /** False once the entry was deleted or kept from the companion: text and title are blank. */
  available: boolean;
}

export interface AiMessage {
  id: UUID;
  chatId: UUID;
  seq: number;
  role: AiRole;
  kind: AiMessageKind;
  content: string;
  status: AiMessageStatus;
  /** Assistant: the resolved question (JSON as saved), for follow-ups. */
  route?: unknown;
  sources: AiSource[];
  excerpts: AiExcerpt[];
  options: AiOption[];
  model?: string;
  createdAt: Timestamp;
  updatedAt: Timestamp;
}

/**
 * One message sent to the model (design §3.2, §4.1, §4.4): what the prompt builders produce and
 * `PlatformService.ai` sends to Ollama's /api/chat.
 */
export interface AiChatMessage {
  role: 'system' | 'user' | 'assistant';
  content: string;
}
