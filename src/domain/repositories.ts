import type {
  Account,
  AiChat,
  AiExcerpt,
  AiMessage,
  AiMessageKind,
  AiMessageStatus,
  AiOption,
  AiRole,
  AiSource,
  Timestamp,
  Budget,
  BudgetMonth,
  AccountKind,
  Category,
  Cents,
  Duty,
  DutyCheck,
  Goal,
  GoalProgressPoint,
  GoalStatus,
  Habit,
  HabitEntry,
  HabitFrequency,
  HabitTarget,
  HabitType,
  ISODate,
  ISOMonth,
  JournalEntry,
  LifeEvent,
  Milestone,
  MoneyCategory,
  MoneyCategoryKind,
  Priority,
  ProgressMode,
  RatingScale,
  Settings,
  Tag,
  TaggableType,
  Transaction,
  TransactionType,
  RecurringItem,
  Frequency,
  UUID,
  Weekday,
} from './types';
import type { ImportMode, ImportPlan } from './importFile';
import type { SpentByCategory } from './services/budgets';
import type { CategoryTotal, MonthTotal } from './services/money';
import type { ExportFile } from './transfer';

export interface DateRange {
  from: ISODate;
  to: ISODate;
}

// ───────── Categories & tags ─────────

export interface NewCategory {
  name: string;
  color?: string;
  icon?: string;
}
export type CategoryPatch = Partial<NewCategory>;

export interface CategoryRepository {
  list(opts?: { includeArchived?: boolean }): Promise<Category[]>;
  get(id: UUID): Promise<Category | null>;
  create(input: NewCategory): Promise<Category>;
  update(id: UUID, patch: CategoryPatch): Promise<Category>;
  archive(id: UUID, archived: boolean): Promise<void>;
  reorder(idsInOrder: UUID[]): Promise<void>;
  remove(id: UUID): Promise<void>;
}

export interface TagRepository {
  list(): Promise<Tag[]>;
  get(id: UUID): Promise<Tag | null>;
  /** Prefix search for autocomplete (TAG-2). */
  search(prefix: string, limit?: number): Promise<Tag[]>;
  /** Returns the existing tag with this normalized name, or creates it (TAG-2, TAG-3). */
  getOrCreate(name: string): Promise<Tag>;
  rename(id: UUID, name: string): Promise<Tag>;
  /** Moves every tagged record from `sourceId` onto `targetId`, then deletes the source (TAG-4). */
  merge(sourceId: UUID, targetId: UUID): Promise<void>;
  remove(id: UUID): Promise<void>;
  tagsOf(entityType: TaggableType, entityId: UUID): Promise<UUID[]>;
  setTags(entityType: TaggableType, entityId: UUID, tagIds: UUID[]): Promise<void>;
  /** Number of live records carrying each tag; tags with none are absent (TAG-4, TAG-5). */
  usageCounts(): Promise<Map<UUID, number>>;
  /** All records carrying the tag (TAG-5). */
  taggedWith(tagId: UUID): Promise<{ entityType: TaggableType; entityId: UUID }[]>;
}

// ───────── Habits ─────────

export interface NewHabit {
  name: string;
  description?: string;
  type: HabitType;
  unit?: string;
  ratingScale?: RatingScale;
  target?: HabitTarget;
  frequency?: HabitFrequency;
  categoryId?: UUID;
  priority?: Priority;
  /** Defaults to the logical today. */
  startDate?: ISODate;
  endDate?: ISODate;
  tagIds?: UUID[];
}

/** `null` clears an optional field. */
export type HabitPatch = {
  [K in keyof NewHabit]?: NewHabit[K] | null;
};

export interface HabitRepository {
  list(opts?: { includeArchived?: boolean }): Promise<Habit[]>;
  /**
   * Habits relevant to a date range (DAY-1, MON-1, MON-8): not deleted, overlapping the
   * range by start/end date, and either not archived or with entries inside the range.
   */
  activeOn(range: DateRange): Promise<Habit[]>;
  get(id: UUID): Promise<Habit | null>;
  hasEntries(id: UUID): Promise<boolean>;
  create(input: NewHabit): Promise<Habit>;
  /**
   * Throws `type_locked` when changing the type, or a rating habit's scale, of a habit that
   * has entries (HAB-2): existing values would no longer fit.
   */
  update(id: UUID, patch: HabitPatch): Promise<Habit>;
  archive(id: UUID, archived: boolean): Promise<void>;
  /** Soft-deletes the habit and its entries, tags and goal links (HAB-9). */
  remove(id: UUID): Promise<void>;
  reorder(idsInOrder: UUID[]): Promise<void>;
}

export interface HabitEntryRepository {
  forRange(range: DateRange, habitIds?: UUID[]): Promise<HabitEntry[]>;
  get(habitId: UUID, date: ISODate): Promise<HabitEntry | null>;
  /**
   * Sets the value for (habit, date): an upsert on the natural ID that also revives a
   * cleared entry (ENT-1, FC-5). `note: undefined` keeps the existing note, `null` clears it.
   */
  set(habitId: UUID, date: ISODate, value: number, note?: string | null): Promise<HabitEntry>;
  /** Removes the value: "not logged" (ENT-2). */
  clear(habitId: UUID, date: ISODate): Promise<void>;
}

// ───────── Journal ─────────

export interface NewJournalEntry {
  entryDate: ISODate;
  title?: string;
  body?: string;
  categoryId?: UUID;
  tagIds?: UUID[];
}
export type JournalPatch = {
  [K in keyof NewJournalEntry]?: NewJournalEntry[K] | null;
};

export interface JournalFilter {
  from?: ISODate;
  to?: ISODate;
  /** A category, or null for entries without one. */
  categoryId?: UUID | null;
  tagId?: UUID;
}

/** What the journal's filters can offer: categories and tags used by any entry (CAT-5). */
export interface JournalFacets {
  /** Includes null when some entry has no category. */
  categoryIds: (UUID | null)[];
  tagIds: UUID[];
}

export interface JournalCursor {
  entryDate: ISODate;
  createdAt: string;
  id: UUID;
}

export interface JournalPage {
  entries: JournalEntry[];
  next?: JournalCursor;
}

export interface JournalRepository {
  forDate(date: ISODate): Promise<JournalEntry[]>;
  /** Reverse chronological, keyset-paginated (JRN-5). */
  list(filter?: JournalFilter, page?: { after?: JournalCursor; limit?: number }): Promise<JournalPage>;
  /** Categories and tags in use by entries, for the feed's filters. */
  facets(): Promise<JournalFacets>;
  /**
   * CORR-1 (V2.1): one row per date in the range with a journal entry, oldest first, with
   * the tags of all that day's entries merged. A day whose entries have no tags still has a
   * row, with an empty list: it is a "without" day for every tag.
   */
  tagDays(
    range: DateRange,
    opts?: { /** AI-15: leave out entries kept from the companion. */ excludeKeptFromAi?: boolean },
  ): Promise<{ date: ISODate; tagIds: UUID[] }[]>;
  get(id: UUID): Promise<JournalEntry | null>;
  create(input: NewJournalEntry): Promise<JournalEntry>;
  update(id: UUID, patch: JournalPatch): Promise<JournalEntry>;
  /**
   * AI-15: the only writer of *Keep from companion*. Turning it on also clears the entry's
   * excerpts from saved answers (design §2.1). Removing an entry clears them too.
   */
  setKeepFromAi(id: UUID, on: boolean): Promise<void>;
  remove(id: UUID): Promise<void>;
}

// ───────── Goals ─────────

export interface NewGoal {
  title: string;
  description?: string;
  categoryId?: UUID;
  priority?: Priority;
  /** Defaults to `active` (GOAL-2). */
  status?: GoalStatus;
  /** Defaults to `milestones` (GOAL-4). */
  progressMode?: ProgressMode;
  progressManual?: number;
  progressCurrent?: number;
  progressTarget?: number;
  progressUnit?: string;
  startDate?: ISODate;
  targetDate?: ISODate;
  tagIds?: UUID[];
  habitIds?: UUID[];
  months?: ISOMonth[];
  /** `account` mode (SAV-1): live asset accounts, at least one. */
  accountIds?: UUID[];
}

/** `null` clears an optional field. */
export type GoalPatch = {
  [K in keyof NewGoal]?: NewGoal[K] | null;
};

export interface GoalFilter {
  status?: GoalStatus[];
  /** A category, or null for goals without one. */
  categoryId?: UUID | null;
}

export interface NewMilestone {
  title: string;
  targetDate?: ISODate;
}
export type MilestonePatch = {
  [K in keyof NewMilestone]?: NewMilestone[K] | null;
};

export interface GoalRepository {
  /** In user order, with milestones, linked habits, months and tags. */
  list(filter?: GoalFilter): Promise<Goal[]>;
  get(id: UUID): Promise<Goal | null>;
  /** Goals marked as goals for this month (GOAL-6, MON-7). */
  forMonth(month: ISOMonth): Promise<Goal[]>;
  /** Goals linked to this habit (GOAL-5). */
  forHabit(habitId: UUID): Promise<Goal[]>;
  create(input: NewGoal): Promise<Goal>;
  /**
   * Becoming `completed` records today's logical date in `completedAt`; leaving it clears
   * the date (GOAL-2). `tagIds`, `habitIds` and `months` replace the whole set when given.
   */
  update(id: UUID, patch: GoalPatch): Promise<Goal>;
  /** Soft-deletes the goal with its milestones, habit links, months, tags and progress history (GOAL-7). */
  remove(id: UUID): Promise<void>;
  reorder(idsInOrder: UUID[]): Promise<void>;

  addMilestone(goalId: UUID, input: NewMilestone): Promise<Milestone>;
  updateMilestone(id: UUID, patch: MilestonePatch): Promise<Milestone>;
  /** Done records today's logical date; not done clears it (GOAL-3). */
  setMilestoneDone(id: UUID, done: boolean): Promise<Milestone>;
  reorderMilestones(goalId: UUID, idsInOrder: UUID[]): Promise<void>;
  removeMilestone(id: UUID): Promise<void>;

  /** Makes the goal's linked habits exactly `habitIds` (GOAL-5). Links use natural IDs (FC-5). */
  setHabits(goalId: UUID, habitIds: UUID[]): Promise<void>;
  /** Makes the goal's months exactly `months` (GOAL-6). Rows use natural IDs (FC-5). */
  setMonths(goalId: UUID, months: ISOMonth[]): Promise<void>;

  /**
   * GOAL-8: live progress points of one goal and mode, oldest first. `create` and `update`
   * record them: a new amount (or a switch into numeric or manual with one) records today's.
   * `account`: a savings goal's balance at the end of its start day and each later day with a
   * change, from its accounts' transactions (SAV-3); never stored.
   */
  progressHistory(goalId: UUID, mode: GoalProgressPoint['mode']): Promise<GoalProgressPoint[]>;
  /**
   * Every live point of these goals, both modes, oldest first per goal (one query); for
   * savings goals, their balance series too (`mode: 'account'`, SAV-3).
   */
  progressHistoryFor(goalIds: UUID[]): Promise<GoalProgressPoint[]>;
}

// ───────── Life events ─────────

export interface NewLifeEvent {
  name: string;
  description?: string;
  startDate: ISODate;
  /** Last day of a range, inclusive; absent for a one-day event (EVT-1). */
  endDate?: ISODate;
  categoryId?: UUID;
  tagIds?: UUID[];
}
export type LifeEventPatch = {
  [K in keyof NewLifeEvent]?: NewLifeEvent[K] | null;
};

export interface LifeEventRepository {
  /** Newest first (EVT-3). */
  list(): Promise<LifeEvent[]>;
  /** Events covering any day of the range, oldest first (EVT-2, DAY-1, MON-6). */
  overlapping(range: DateRange): Promise<LifeEvent[]>;
  get(id: UUID): Promise<LifeEvent | null>;
  create(input: NewLifeEvent): Promise<LifeEvent>;
  update(id: UUID, patch: LifeEventPatch): Promise<LifeEvent>;
  /** Soft-deletes the event and its tags (EVT-3). */
  remove(id: UUID): Promise<void>;
}

// ───────── Search ─────────

/** The kinds of record search finds (SRCH-1). Milestone matches come back as their goal. */
export type SearchType = 'journal_entry' | 'habit' | 'goal' | 'life_event' | 'tag';

export interface SearchFilters {
  /** Only these kinds; all when empty or absent. */
  types?: SearchType[];
  /**
   * Records from this date range: journal entries by date, events, habits and goals
   * overlapping it. Tags aren't dated, so a date filter leaves them out.
   */
  from?: ISODate;
  to?: ISODate;
  /** A category, or null for records without one. Leaves tags out. */
  categoryId?: UUID | null;
  /** Records carrying this tag. Leaves tags out. */
  tagId?: UUID;
  /** AI-15: leave out journal entries kept from the companion. Not a filter by itself. */
  excludeKeptFromAi?: boolean;
}

export interface SearchHit {
  type: Exclude<SearchType, 'tag'>;
  id: UUID;
  /** Name or title; absent for an untitled journal entry. */
  title?: string;
  /** Text around the match, with matches between MARK_START and MARK_END (searchQuery.ts). */
  snippet: string;
  /** A goal found through one of its milestones: that milestone's title. */
  milestone?: string;
  /** Journal entry date, or an event's first day. */
  date?: ISODate;
  endDate?: ISODate;
  categoryId?: UUID;
  /** Habit archived, or goal status, to show next to the result. */
  archived?: boolean;
  status?: GoalStatus;
}

export interface TagHit {
  id: UUID;
  name: string;
  /** Live records carrying the tag. */
  count: number;
}

export interface SearchResults {
  /** By relevance, then newest first (SRCH-3). Browsing: by type, newest first (SRCH-9). */
  hits: SearchHit[];
  tags: TagHit[];
  /** Browsing only: how many records of each type match, beyond the page returned. */
  counts?: Partial<Record<SearchType, number>>;
}

/** Per type, how many records to skip: the next page of a group (SRCH-9's *Show more*). */
export type SearchOffsets = Partial<Record<SearchType, number>>;

export interface SearchRepository {
  /**
   * Full-text search over every record type plus tag names (SRCH-1…4). With no text but at
   * least one filter it browses (SRCH-9): every matching record, `limit` per type from
   * `offsets`, newest first. With neither it returns nothing.
   */
  search(
    query: string,
    filters?: SearchFilters,
    limit?: number,
    offsets?: SearchOffsets,
  ): Promise<SearchResults>;
}

/** At least one filter is set (SRCH-8, SRCH-9). */
export const hasSearchFilters = (f: SearchFilters): boolean =>
  !!f.types?.length || !!f.from || !!f.to || f.categoryId !== undefined || !!f.tagId;

// ───────── Settings ─────────

export interface SettingsRepository {
  getAll(): Promise<Settings>;
  get<K extends keyof Settings>(key: K): Promise<Settings[K]>;
  set<K extends keyof Settings>(key: K, value: Settings[K]): Promise<void>;
}

// ───────── Aggregate ─────────

// ───────── Duties (V1.6) ─────────

export interface DutyRepository {
  /** Live duties, ordered by weekday (Monday first) then their order in the day. */
  list(): Promise<Duty[]>;
  /**
   * Replaces a weekday's list in one transaction (DUTY-1, DUTY-3, DUTY-4): items with an id
   * are updated (text, order), items without one are added (counting from `today`), live
   * duties not in the list are deleted with their checks. Empty texts are skipped; an empty
   * list deletes the day. Returns the day's duties.
   */
  saveDay(weekday: Weekday, items: { id?: UUID; title: string }[], today: ISODate): Promise<Duty[]>;
  /**
   * Moves a day to another weekday (DUTY-3): its duties go after the target day's own and
   * count from `today`.
   */
  moveDay(from: Weekday, to: Weekday, today: ISODate): Promise<void>;
  /** Deletes a weekday's duties and their history (DUTY-4). */
  deleteDay(weekday: Weekday): Promise<void>;
  /** Live checks of live duties with date in [from, to]. */
  checks(from: ISODate, to: ISODate): Promise<DutyCheck[]>;
  /**
   * Checks or unchecks a duty for the occurrence on `date` (DUTY-7). Refuses with a
   * DomainError when `date` isn't the duty's weekday or isn't open on `today`.
   */
  setCheck(dutyId: UUID, date: ISODate, checked: boolean, today: ISODate): Promise<void>;
}

// ───────── Money (V1.3.0, design §2.3) ─────────

/** `null` clears an optional field in a patch. */
type Patch<T> = { [K in keyof T]?: T[K] | null };

export interface NewAccount {
  name: string;
  kind: AccountKind;
  /** Signed: a credit card's debt is negative (MNY-3). */
  openingBalanceCents: Cents;
  /** Defaults to the logical today. */
  openingDate?: ISODate;
  note?: string;
  /** Debts only (DEBT-2). */
  aprBps?: number;
  monthlyPaymentCents?: Cents;
}
export type AccountPatch = Patch<NewAccount>;

export interface AccountRepository {
  /** Live accounts in user order; archived ones only when asked. */
  list(opts?: { includeArchived?: boolean }): Promise<Account[]>;
  get(id: UUID): Promise<Account | null>;
  create(input: NewAccount): Promise<Account>;
  update(id: UUID, patch: AccountPatch): Promise<Account>;
  reorder(idsInOrder: UUID[]): Promise<void>;
  archive(id: UUID): Promise<void>;
  restore(id: UUID): Promise<void>;
  /** Live transactions, recurring items (stopped included) and savings goals that use the account. */
  usage(id: UUID): Promise<number>;
  /** Throws AccountInUseError when anything uses it (MNY-5). */
  remove(id: UUID): Promise<void>;
  /** MNY-4: every live account's balance (archived included), in one query. */
  balances(): Promise<Map<UUID, Cents>>;
  /**
   * NET-3: each live account's balance at the end of each month from `from` to `to`, from the
   * month of its starting date on. One GROUP BY (account, month).
   */
  monthEnds(from: ISOMonth, to: ISOMonth): Promise<{ accountId: UUID; month: ISOMonth; balance: Cents }[]>;
  /** SAV-3: each account's net change per day, on days from `from` with any (and on or after its start). */
  dailyChanges(
    accountIds: UUID[],
    from: ISODate,
  ): Promise<{ accountId: UUID; date: ISODate; cents: Cents }[]>;
}

export interface NewMoneyCategory {
  name: string;
  kind: MoneyCategoryKind;
}

export interface MoneyCategoryRepository {
  list(opts?: { includeArchived?: boolean }): Promise<MoneyCategory[]>;
  create(input: NewMoneyCategory): Promise<MoneyCategory>;
  /** Renames it; the kind never changes. */
  rename(id: UUID, name: string): Promise<MoneyCategory>;
  reorder(idsInOrder: UUID[]): Promise<void>;
  archive(id: UUID): Promise<void>;
  restore(id: UUID): Promise<void>;
  /** Live transactions using it (MNY-10's question). */
  usage(id: UUID): Promise<number>;
  /**
   * Deletes it, makes its transactions and recurring items uncategorized, and deletes its
   * budget (MNY-10, BUD-13), in one transaction.
   */
  remove(id: UUID): Promise<void>;
}

export interface NewRecurringItem {
  name: string;
  type: TransactionType;
  amountCents: Cents;
  accountId: UUID;
  /** Transfers only (MNY-20). */
  toAccountId?: UUID;
  categoryId?: UUID;
  frequency: Frequency;
  firstDate: ISODate;
  /** An occurrence of the schedule; by default the first one on or after today (MNY-15). */
  nextDue?: ISODate;
  note?: string;
}
export type RecurringItemPatch = Patch<NewRecurringItem>;

export interface RecurringItemRepository {
  /** Live items in user order; stopped and deleted ones (for old links' names) only when asked. */
  list(opts?: { includeStopped?: boolean; includeDeleted?: boolean }): Promise<RecurringItem[]>;
  get(id: UUID): Promise<RecurringItem | null>;
  create(input: NewRecurringItem): Promise<RecurringItem>;
  /** A new frequency or first date moves `nextDue` to the first occurrence on or after today. */
  update(id: UUID, patch: RecurringItemPatch): Promise<RecurringItem>;
  reorder(idsInOrder: UUID[]): Promise<void>;
  stop(id: UUID): Promise<void>;
  /** Live again, due next on the first occurrence on or after `today`. */
  resume(id: UUID, today: ISODate): Promise<void>;
  /** Soft delete: transactions keep their link (MNY-16). */
  remove(id: UUID): Promise<void>;
  /** Live transactions linked to it. */
  usage(id: UUID): Promise<number>;
  /**
   * MNY-17: records `occurrence` (which must still be `nextDue`): inserts the transaction,
   * linked to the item, and moves the item to its next occurrence, in one transaction.
   * Throws StaleOccurrenceError and writes nothing when it was recorded or skipped meanwhile.
   */
  record(id: UUID, occurrence: ISODate, input: NewTransaction): Promise<Transaction>;
  /** MNY-17: skips `occurrence`, with the same guard as `record`. */
  skip(id: UUID, occurrence: ISODate): Promise<void>;
}

export interface NewTransaction {
  type: TransactionType;
  amountCents: Cents;
  date: ISODate;
  accountId: UUID;
  toAccountId?: UUID;
  categoryId?: UUID;
  recurringId?: UUID;
  description?: string;
  note?: string;
}
export type TransactionPatch = Patch<NewTransaction>;

/** MNY-9's filters. `categoryId: 'none'` is Uncategorized. */
export interface TransactionFilters {
  month?: ISOMonth;
  /** Inclusive date limits, for the CSV export (MNY-14). */
  from?: ISODate;
  to?: ISODate;
  accountId?: UUID;
  type?: TransactionType;
  categoryId?: UUID | 'none';
  spending?: 'recurring' | 'other';
  text?: string;
}

export interface Page {
  limit: number;
  offset: number;
}

export interface TransactionRepository {
  /** Newest first (date, then creation), with the total matching the filters. */
  list(filters: TransactionFilters, page: Page): Promise<{ rows: Transaction[]; total: number }>;
  get(id: UUID): Promise<Transaction | null>;
  create(input: NewTransaction): Promise<Transaction>;
  update(id: UUID, patch: TransactionPatch): Promise<Transaction>;
  remove(id: UUID): Promise<void>;
  /** MNY-11, MNY-18: per month from `from` to `to`, months with transactions only. Transfers excluded. */
  monthTotals(from: ISOMonth, to: ISOMonth): Promise<MonthTotal[]>;
  /** MNY-12: one month's totals per kind and category. */
  categoryTotals(month: ISOMonth): Promise<CategoryTotal[]>;
  /** MNY-12: one month's recurring expenses per recurring item, largest first. */
  recurringTotals(month: ISOMonth): Promise<{ recurringId: UUID; cents: Cents }[]>;
  /** An account's transactions with its balance after each, newest first. */
  forAccount(
    accountId: UUID,
    page: Page,
  ): Promise<{ rows: (Transaction & { balanceAfter: Cents })[]; total: number }>;
  /** The oldest live transaction's date. */
  firstDate(): Promise<ISODate | null>;
}

// ───────── Budgets (V1.3.1, design §2.2) ─────────

export interface BudgetRepository {
  /** Live budgets. */
  list(): Promise<Budget[]>;
  /** Every live month row, of every budget (a small table). */
  months(): Promise<BudgetMonth[]>;
  /** BUD-3, BUD-4: sets a budget from a month on; creates or revives it. `categoryId` null is the total. */
  set(categoryId: UUID | null, fromMonth: ISOMonth, amountCents: Cents, carryOver: boolean): Promise<void>;
  /** BUD-3: removes a budget from a month on (a row with no amount). */
  remove(categoryId: UUID | null, fromMonth: ISOMonth): Promise<void>;
  /** BUD-5: other spending per expense category and month, from `from` to `to`, in one GROUP BY. */
  spent(from: ISOMonth, to: ISOMonth): Promise<SpentByCategory[]>;
}

// ───────── Export & import (V1.5) ─────────

export interface TransferRepository {
  /** All data as a Life DB export file (EXP-1). `appVersion` is recorded in the file. */
  exportAll(opts: { appVersion: string }): Promise<ExportFile>;
  /**
   * Checks a parsed export against the app's data and works out what importing it would
   * do (IMP-2, IMP-6). Reads only. Throws DomainError('validation') for a file that
   * can't be imported, e.g. a record pointing to one that is nowhere.
   */
  plan(file: ExportFile, mode: ImportMode): Promise<ImportPlan>;
  /** Imports a planned file in one transaction (IMP-3, IMP-4, IMP-5). */
  apply(plan: ImportPlan): Promise<void>;
}

export interface Repositories {
  categories: CategoryRepository;
  tags: TagRepository;
  habits: HabitRepository;
  entries: HabitEntryRepository;
  journal: JournalRepository;
  goals: GoalRepository;
  events: LifeEventRepository;
  search: SearchRepository;
  settings: SettingsRepository;
  transfer: TransferRepository;
  duties: DutyRepository;
  accounts: AccountRepository;
  moneyCategories: MoneyCategoryRepository;
  recurringItems: RecurringItemRepository;
  transactions: TransactionRepository;
  budgets: BudgetRepository;
  aiChats: AiChatRepository;
  /** Reached only through `companionJournal` (NFR-52, NFR-57). */
  journalChunks: JournalChunkRepository;
}

// ───────── AI companion (V1.4.0) ─────────

export interface NewAiMessage {
  role: AiRole;
  kind?: AiMessageKind;
  content: string;
  status?: AiMessageStatus;
  options?: AiOption[];
}

/** An excerpt to save with an answer. It's skipped if its entry was cleared meanwhile. */
export type NewAiExcerpt = Omit<AiExcerpt, 'available'>;

export interface AiMessageFinish {
  content: string;
  status: AiMessageStatus;
  sources?: AiSource[];
  excerpts?: NewAiExcerpt[];
  route?: unknown;
  model?: string;
}

/** Chats with the AI companion (AI-8, design §2.3). */
export interface AiChatRepository {
  /** Live chats, most recently used first. */
  list(): Promise<AiChat[]>;
  get(id: UUID): Promise<{ chat: AiChat; messages: AiMessage[] } | null>;
  create(title: string): Promise<AiChat>;
  rename(id: UUID, title: string): Promise<void>;
  /** Appends a message (next `seq`) and marks the chat as just used. */
  addMessage(chatId: UUID, msg: NewAiMessage): Promise<AiMessage>;
  /**
   * Saves an answer's final text, status and what it was based on. Each excerpt is saved only
   * if its entry is still live and not kept from the companion (design §2.3).
   */
  finishMessage(id: UUID, patch: AiMessageFinish): Promise<void>;
  /** Removing chats blanks them: messages, sources and excerpts, and the title (design §2.3). */
  remove(id: UUID): Promise<void>;
  removeAll(): Promise<void>;
  /** Removes chats last used before `before` (AI-8). Returns how many. */
  removeOlderThan(before: Timestamp): Promise<number>;
}

// ───────── Search by meaning (V1.4.1, design §2.3) ─────────

/** A chunk's vector, as stored. Its text is cut again from the entry when needed. */
export interface StoredChunk {
  id: UUID;
  entryId: UUID;
  seq: number;
  /** Character offset and length in "title\n\nbody" (design §4.1). */
  start: number;
  length: number;
  /** Base64 of little-endian float32[dims]. */
  vector: string;
  dims: number;
}

/** A chunk to store. `vector` and `dims` are null for a chunk whose text hasn't changed: its
 * stored vector is kept, and only its offsets are updated (a title edit moves them). */
export interface NewChunk {
  seq: number;
  contentHash: string;
  start: number;
  length: number;
  vector: string | null;
  dims: number | null;
}

/**
 * The search-by-meaning index: a cache of the journal, hard-deleted and never exported
 * (SEM-2, SEM-3, SEM-4). Only indexable entries count: live, not kept from the companion.
 */
export interface JournalChunkRepository {
  /** Every chunk made by `model`, of indexable entries; with `entryIds`, only theirs. */
  forModel(model: string, entryIds?: UUID[]): Promise<StoredChunk[]>;
  /**
   * Of `entryIds`, the indexable ones (live, not kept from the companion), each with whether
   * it passes the search's date, category and tag filters. One query (design §4.2 step 3).
   */
  indexable(entryIds: UUID[], filters: SearchFilters): Promise<Map<UUID, boolean>>;
  /** The entry's chunks made by `model`: seq → content hash. */
  hashes(entryId: UUID, model: string): Promise<Map<number, string>>;
  /**
   * One transaction: the entry's chunks for `model` become `chunks` (unchanged ones kept),
   * and its state row is written, even with no chunks. `entryUpdatedAt` is the entry's
   * `updatedAt` when its text was read: if it changed since, or the entry isn't indexable any
   * more, nothing is written, so an edit made while embedding is never marked as indexed.
   */
  replace(
    entryId: UUID,
    entryUpdatedAt: Timestamp,
    model: string,
    digest: string,
    chunks: NewChunk[],
  ): Promise<void>;
  removeEntry(entryId: UUID): Promise<void>;
  removeAll(): Promise<void>;
  /**
   * Drops what other models made, and `model`'s rows made by another digest. An empty digest is
   * unknown, not another one (V1.4.2, SEM-3): with an empty `digest`, `model`'s rows all stay. Rows
   * stored with one stay and take `digest`, unless others show that the model did change.
   */
  removeOtherModels(model: string, digest: string): Promise<void>;
  /** Indexable entries with no state row for `model`, or changed since; oldest change first. */
  pending(model: string, limit: number): Promise<UUID[]>;
  /** How long the vectors made by `model` are; null when there are none. */
  dims(model: string): Promise<number | null>;
  /** Indexable entries, and how many of them are indexed and current. */
  count(model: string): Promise<{ ready: number; total: number }>;
}
