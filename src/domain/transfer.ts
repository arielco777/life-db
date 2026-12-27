import { z } from 'zod';
import { isoDate, isoMonth } from './schemas';
import type { Settings } from './types';

/**
 * The Life DB export file, format 7 (V1.5 design §2.1, EXP-1; duties added in V1.6, DUTY-14;
 * goal progress history in V2.2, GOAL-8; Money in V1.3.0, MNY-13; budgets in V1.3.1, BUD-13;
 * debts, recurring transfers and savings goals' accounts in V1.3.2, MNY-22; AI chats and
 * *Keep from companion* in V1.4.0, AI-17). It mirrors the tables, one
 * array per table with columns in camelCase, so it is lossless and import is plain inserts.
 * Defined once here: export output is typed by it and import parses with it.
 *
 * Deleted rows are **tombstones**: id, timestamps and their reference columns (required
 * foreign keys and natural-ID parts), never names, text, values or notes.
 */
export const EXPORT_FORMAT = 7;
export const EXPORT_APP = 'life-db';

const timestamp = z
  .string()
  .refine((s) => /^\d{4}-\d{2}-\d{2}T[\d:.]+Z$/.test(s) && !Number.isNaN(Date.parse(s)), {
    message: 'Expected an ISO-8601 UTC timestamp',
  });
const id = z.string().min(1).max(64);
const text = z.string();
const nullable = <T extends z.ZodType>(t: T) => t.nullable();
const int = z.number().int();
const num = z.number().finite();
const priority = z.enum(['low', 'medium', 'high']);
/** Whole cents, as the money tables store them (NFR-39). */
const cents = z.number().int().min(1).max(99_999_999_999);

/** One table: its SQL name, live-row columns, the columns a tombstone keeps, booleans. */
interface TableSpec<S extends z.ZodRawShape, R extends keyof S & string> {
  sql: string;
  columns: S;
  refs: readonly R[];
  booleans: readonly (keyof S & string)[];
}

const spec = <S extends z.ZodRawShape, R extends keyof S & string = never>(t: TableSpec<S, R>) => t;

/** In parent → child order: the order rows are inserted, and the file's key order. */
export const EXPORT_TABLES = {
  categories: spec({
    sql: 'categories',
    columns: {
      name: text,
      color: nullable(text),
      icon: nullable(text),
      sortOrder: int,
      isDefault: z.boolean(),
      archivedAt: nullable(timestamp),
    },
    refs: [],
    booleans: ['isDefault'],
  }),
  tags: spec({
    sql: 'tags',
    columns: { name: text, color: nullable(text) },
    refs: [],
    booleans: [],
  }),
  habits: spec({
    sql: 'habits',
    columns: {
      name: text,
      description: nullable(text),
      type: z.enum(['boolean', 'number', 'duration', 'rating']),
      unit: nullable(text),
      ratingMin: nullable(int),
      ratingMax: nullable(int),
      targetValue: nullable(num),
      targetOp: nullable(z.enum(['at_least', 'at_most'])),
      targetPeriod: nullable(z.enum(['day', 'week', 'month'])),
      frequencyType: z.enum(['daily', 'weekdays', 'times_per_week']),
      frequencyDays: nullable(int),
      frequencyCount: nullable(int),
      frequencyRest: z.boolean(),
      categoryId: nullable(id),
      priority,
      startDate: isoDate,
      endDate: nullable(isoDate),
      archivedAt: nullable(timestamp),
      sortOrder: int,
    },
    refs: [],
    booleans: ['frequencyRest'],
  }),
  habitEntries: spec({
    sql: 'habit_entries',
    columns: { habitId: id, date: isoDate, value: num, note: nullable(text) },
    refs: ['habitId', 'date'],
    booleans: [],
  }),
  duties: spec({
    sql: 'duties',
    columns: {
      weekday: z.enum(['mon', 'tue', 'wed', 'thu', 'fri', 'sat', 'sun']),
      title: z.string().min(1).max(200),
      sortOrder: int,
      countsFrom: isoDate,
    },
    refs: [],
    booleans: [],
  }),
  dutyChecks: spec({
    sql: 'duty_checks',
    columns: { dutyId: id, date: isoDate, checkedOn: isoDate },
    refs: ['dutyId', 'date'],
    booleans: [],
  }),
  goals: spec({
    sql: 'goals',
    columns: {
      title: text,
      description: nullable(text),
      categoryId: nullable(id),
      priority,
      status: z.enum(['not_started', 'active', 'paused', 'completed', 'abandoned']),
      progressMode: z.enum(['milestones', 'manual', 'numeric']),
      progressManual: nullable(num),
      progressCurrent: nullable(num),
      progressTarget: nullable(num),
      progressUnit: nullable(text),
      startDate: nullable(isoDate),
      targetDate: nullable(isoDate),
      completedAt: nullable(isoDate),
      sortOrder: int,
    },
    refs: [],
    booleans: [],
  }),
  goalMilestones: spec({
    sql: 'goal_milestones',
    columns: {
      goalId: id,
      title: text,
      targetDate: nullable(isoDate),
      completedAt: nullable(isoDate),
      sortOrder: int,
    },
    refs: ['goalId'],
    booleans: [],
  }),
  goalHabits: spec({
    sql: 'goal_habits',
    columns: { goalId: id, habitId: id },
    refs: ['goalId', 'habitId'],
    booleans: [],
  }),
  goalMonths: spec({
    sql: 'goal_months',
    columns: { goalId: id, month: isoMonth },
    refs: ['goalId', 'month'],
    booleans: [],
  }),
  goalProgress: spec({
    sql: 'goal_progress',
    columns: { goalId: id, mode: z.enum(['numeric', 'manual']), date: isoDate, value: num },
    refs: ['goalId', 'mode', 'date'],
    booleans: [],
  }),
  journalEntries: spec({
    sql: 'journal_entries',
    columns: {
      entryDate: isoDate,
      title: nullable(text),
      body: text,
      categoryId: nullable(id),
      keepFromAi: z.boolean(),
    },
    refs: [],
    booleans: ['keepFromAi'],
  }),
  lifeEvents: spec({
    sql: 'life_events',
    columns: {
      name: text,
      description: nullable(text),
      startDate: isoDate,
      endDate: nullable(isoDate),
      categoryId: nullable(id),
    },
    refs: [],
    booleans: [],
  }),
  entityTags: spec({
    sql: 'entity_tags',
    columns: {
      tagId: id,
      entityType: z.enum(['habit', 'goal', 'journal_entry', 'life_event']),
      entityId: id,
    },
    refs: ['tagId', 'entityType', 'entityId'],
    booleans: [],
  }),
  accounts: spec({
    sql: 'accounts',
    columns: {
      name: text,
      kind: z.enum(['cash', 'checking', 'savings', 'credit_card', 'loan', 'mortgage']),
      openingBalanceCents: int,
      openingDate: isoDate,
      note: nullable(text),
      sortOrder: int,
      archivedAt: nullable(timestamp),
      aprBps: nullable(int.min(0).max(9999)),
      monthlyPaymentCents: nullable(cents),
    },
    refs: [],
    booleans: [],
  }),
  moneyCategories: spec({
    sql: 'money_categories',
    columns: {
      name: text,
      kind: z.enum(['expense', 'income']),
      sortOrder: int,
      isDefault: z.boolean(),
      archivedAt: nullable(timestamp),
    },
    refs: [],
    booleans: ['isDefault'],
  }),
  recurringItems: spec({
    sql: 'recurring_items',
    columns: {
      name: text,
      type: z.enum(['expense', 'income', 'transfer']),
      amountCents: cents,
      accountId: id,
      toAccountId: nullable(id),
      categoryId: nullable(id),
      frequency: z.enum(['weekly', 'monthly', 'yearly']),
      firstDate: isoDate,
      nextDue: isoDate,
      note: nullable(text),
      stoppedAt: nullable(timestamp),
      sortOrder: int,
    },
    refs: ['accountId', 'toAccountId', 'categoryId'],
    booleans: [],
  }),
  transactions: spec({
    sql: 'transactions',
    columns: {
      type: z.enum(['expense', 'income', 'transfer']),
      amountCents: cents,
      date: isoDate,
      accountId: id,
      toAccountId: nullable(id),
      categoryId: nullable(id),
      recurringId: nullable(id),
      description: nullable(text),
      note: nullable(text),
    },
    refs: ['accountId', 'toAccountId', 'categoryId', 'recurringId'],
    booleans: [],
  }),
  goalAccounts: spec({
    sql: 'goal_accounts',
    columns: { goalId: id, accountId: id },
    refs: ['goalId', 'accountId'],
    booleans: [],
  }),
  budgets: spec({
    sql: 'budgets',
    columns: { categoryId: nullable(id) },
    refs: ['categoryId'],
    booleans: [],
  }),
  budgetMonths: spec({
    sql: 'budget_months',
    columns: { budgetId: id, fromMonth: isoMonth, amountCents: nullable(cents), carryOver: z.boolean() },
    refs: ['budgetId', 'fromMonth'],
    booleans: ['carryOver'],
  }),
  // AI companion (V1.4.0, design §2.4). Tombstones keep no titles, text, sources or options.
  aiChats: spec({
    sql: 'ai_chats',
    columns: { title: z.string().min(1).max(120) },
    refs: [],
    booleans: [],
  }),
  aiMessages: spec({
    sql: 'ai_messages',
    columns: {
      chatId: id,
      seq: int.min(1),
      role: z.enum(['user', 'assistant']),
      kind: z.enum(['text', 'clarify', 'notice', 'error']),
      content: text,
      status: z.enum(['done', 'stopped', 'error']),
      route: nullable(text),
      sources: nullable(text),
      options: nullable(text),
      model: nullable(text),
    },
    // seq too: (chat, seq) is unique, so a deleted message keeps its place.
    refs: ['chatId', 'seq'],
    booleans: [],
  }),
  aiMessageExcerpts: spec({
    sql: 'ai_message_excerpts',
    columns: {
      messageId: id,
      entryId: id,
      n: int.min(1),
      entryDate: isoDate,
      title: nullable(text),
      text,
    },
    refs: ['messageId', 'entryId'],
    booleans: [],
  }),
} as const;

export type ExportTable = keyof typeof EXPORT_TABLES;
export const EXPORT_TABLE_NAMES = Object.keys(EXPORT_TABLES) as ExportTable[];

const meta = { id, createdAt: timestamp, updatedAt: timestamp };

function rowSchemas<S extends z.ZodRawShape, R extends keyof S & string>(t: TableSpec<S, R>) {
  const live = z.object({ ...meta, ...t.columns, deletedAt: z.null() });
  const refShape = Object.fromEntries(t.refs.map((r) => [r, t.columns[r]])) as Pick<S, R>;
  const tombstone = z.object({ ...meta, ...refShape, deletedAt: timestamp });
  return { live, tombstone, row: z.union([live, tombstone]) };
}

const S = {
  categories: rowSchemas(EXPORT_TABLES.categories),
  tags: rowSchemas(EXPORT_TABLES.tags),
  habits: rowSchemas(EXPORT_TABLES.habits),
  habitEntries: rowSchemas(EXPORT_TABLES.habitEntries),
  duties: rowSchemas(EXPORT_TABLES.duties),
  dutyChecks: rowSchemas(EXPORT_TABLES.dutyChecks),
  goals: rowSchemas(EXPORT_TABLES.goals),
  goalMilestones: rowSchemas(EXPORT_TABLES.goalMilestones),
  goalHabits: rowSchemas(EXPORT_TABLES.goalHabits),
  goalMonths: rowSchemas(EXPORT_TABLES.goalMonths),
  goalProgress: rowSchemas(EXPORT_TABLES.goalProgress),
  journalEntries: rowSchemas(EXPORT_TABLES.journalEntries),
  lifeEvents: rowSchemas(EXPORT_TABLES.lifeEvents),
  entityTags: rowSchemas(EXPORT_TABLES.entityTags),
  accounts: rowSchemas(EXPORT_TABLES.accounts),
  moneyCategories: rowSchemas(EXPORT_TABLES.moneyCategories),
  recurringItems: rowSchemas(EXPORT_TABLES.recurringItems),
  transactions: rowSchemas(EXPORT_TABLES.transactions),
  goalAccounts: rowSchemas(EXPORT_TABLES.goalAccounts),
  budgets: rowSchemas(EXPORT_TABLES.budgets),
  budgetMonths: rowSchemas(EXPORT_TABLES.budgetMonths),
  aiChats: rowSchemas(EXPORT_TABLES.aiChats),
  aiMessages: rowSchemas(EXPORT_TABLES.aiMessages),
  aiMessageExcerpts: rowSchemas(EXPORT_TABLES.aiMessageExcerpts),
};
export const EXPORT_ROW_SCHEMAS = S;

/**
 * Preferences that travel with the data. Device settings (automatic backups, update
 * checks, first-run state) stay on the device that set them.
 */
export const PORTABLE_SETTINGS = [
  'profile.display_name',
  'week_start',
  'day_start_hour',
  'theme',
  'date_format',
  'day.group_by_category',
] as const satisfies readonly (keyof Settings)[];
export type PortableSettings = Pick<Settings, (typeof PORTABLE_SETTINGS)[number]>;

const portableSettingsSchema = z
  .object({
    'profile.display_name': z.string().max(100),
    week_start: z.enum(['mon', 'sun']),
    day_start_hour: z.number().int().min(0).max(6),
    theme: z.enum(['light', 'dark', 'system']),
    date_format: z.string().max(40),
    'day.group_by_category': z.boolean(),
  })
  .partial();

export const exportFileSchema = z.object({
  app: z.literal(EXPORT_APP),
  format: z.literal(EXPORT_FORMAT),
  schemaVersion: z.number().int().positive(),
  appVersion: z.string(),
  exportedAt: timestamp,
  settings: portableSettingsSchema,
  categories: z.array(S.categories.row),
  tags: z.array(S.tags.row),
  habits: z.array(S.habits.row),
  habitEntries: z.array(S.habitEntries.row),
  duties: z.array(S.duties.row),
  dutyChecks: z.array(S.dutyChecks.row),
  goals: z.array(S.goals.row),
  goalMilestones: z.array(S.goalMilestones.row),
  goalHabits: z.array(S.goalHabits.row),
  goalMonths: z.array(S.goalMonths.row),
  goalProgress: z.array(S.goalProgress.row),
  journalEntries: z.array(S.journalEntries.row),
  lifeEvents: z.array(S.lifeEvents.row),
  entityTags: z.array(S.entityTags.row),
  accounts: z.array(S.accounts.row),
  moneyCategories: z.array(S.moneyCategories.row),
  recurringItems: z.array(S.recurringItems.row),
  transactions: z.array(S.transactions.row),
  goalAccounts: z.array(S.goalAccounts.row),
  budgets: z.array(S.budgets.row),
  budgetMonths: z.array(S.budgetMonths.row),
  aiChats: z.array(S.aiChats.row),
  aiMessages: z.array(S.aiMessages.row),
  aiMessageExcerpts: z.array(S.aiMessageExcerpts.row),
});

export type ExportFile = z.infer<typeof exportFileSchema>;

/**
 * Format 1 (V1.5) → 2 (V1.6): the same file with empty `duties` and `dutyChecks` (task
 * 23.2, V1.6 design §5). The first link in the chain V1.5 §2.1 planned: each later format
 * adds `upgradeFormatNToN1`, applied in turn before the file is checked.
 */
export function upgradeFormat1To2(raw: Record<string, unknown>): Record<string, unknown> {
  return { ...raw, format: 2, duties: raw.duties ?? [], dutyChecks: raw.dutyChecks ?? [] };
}

/**
 * Format 2 (V1.6) → 3 (V2.2): an empty `goalProgress`, so older files' goals use pace's
 * straight-line fallback (V2.2 design §2.4, PACE-2).
 */
export function upgradeFormat2To3(raw: Record<string, unknown>): Record<string, unknown> {
  return { ...raw, format: 3, goalProgress: raw.goalProgress ?? [] };
}
/**
 * Format 3 (V2.2) → 4 (V1.3.0): empty Money tables. An older file brings no spending
 * categories, so the app's seeded ones (the same fixed IDs on every install) stay (design §2.4).
 */
export function upgradeFormat3To4(raw: Record<string, unknown>): Record<string, unknown> {
  return {
    ...raw,
    format: 4,
    accounts: raw.accounts ?? [],
    moneyCategories: raw.moneyCategories ?? [],
    recurringItems: raw.recurringItems ?? [],
    transactions: raw.transactions ?? [],
  };
}

/** Format 4 (V1.3.0) → 5 (V1.3.1): no budgets (design §2.3). */
export function upgradeFormat4To5(raw: Record<string, unknown>): Record<string, unknown> {
  return { ...raw, format: 5, budgets: raw.budgets ?? [], budgetMonths: raw.budgetMonths ?? [] };
}

/**
 * Format 5 (V1.3.1) → 6 (V1.3.2): no savings goal accounts, no debt rates or payments, and
 * no recurring transfers (design §2.3).
 */
export function upgradeFormat5To6(raw: Record<string, unknown>): Record<string, unknown> {
  const rows = (key: string) => (Array.isArray(raw[key]) ? (raw[key] as Record<string, unknown>[]) : []);
  return {
    ...raw,
    format: 6,
    accounts: rows('accounts').map((a) =>
      a.deletedAt
        ? a
        : { ...a, aprBps: a.aprBps ?? null, monthlyPaymentCents: a.monthlyPaymentCents ?? null },
    ),
    recurringItems: rows('recurringItems').map((r) => ({ ...r, toAccountId: r.toAccountId ?? null })),
    goalAccounts: raw.goalAccounts ?? [],
  };
}

/**
 * Format 6 (V1.3.2) → 7 (V1.4.0): no AI chats, and no journal entry kept from the
 * companion (design §2.4).
 */
export function upgradeFormat6To7(raw: Record<string, unknown>): Record<string, unknown> {
  const rows = (key: string) => (Array.isArray(raw[key]) ? (raw[key] as Record<string, unknown>[]) : []);
  return {
    ...raw,
    format: 7,
    journalEntries: rows('journalEntries').map((j) =>
      j.deletedAt ? j : { ...j, keepFromAi: j.keepFromAi ?? false },
    ),
    aiChats: raw.aiChats ?? [],
    aiMessages: raw.aiMessages ?? [],
    aiMessageExcerpts: raw.aiMessageExcerpts ?? [],
  };
}

export type ExportRow<T extends ExportTable> = ExportFile[T][number];

/** `frequency_rest` → `frequencyRest`. */
export const camelCase = (s: string) => s.replace(/_([a-z])/g, (_, c: string) => c.toUpperCase());
/** `frequencyRest` → `frequency_rest`. */
export const snakeCase = (s: string) => s.replace(/[A-Z]/g, (c) => `_${c.toLowerCase()}`);

/** The export columns of a table, in file order: id, the table's columns, timestamps. */
export function exportColumns(table: ExportTable): string[] {
  return ['id', ...Object.keys(EXPORT_TABLES[table].columns), 'createdAt', 'updatedAt', 'deletedAt'];
}

/**
 * A database row (snake_case, 0/1 booleans) as an export row. A deleted row keeps only
 * its id, timestamps and reference columns.
 */
export function toExportRow<T extends ExportTable>(table: T, row: Record<string, unknown>): ExportRow<T> {
  const t = EXPORT_TABLES[table];
  const deleted = row.deleted_at !== null && row.deleted_at !== undefined;
  const keep = deleted
    ? ['id', ...(t.refs as readonly string[]), 'createdAt', 'updatedAt', 'deletedAt']
    : exportColumns(table);
  const out: Record<string, unknown> = {};
  for (const key of keep) {
    const v = row[snakeCase(key)];
    out[key] = (t.booleans as readonly string[]).includes(key) ? v === 1 || v === true : (v ?? null);
  }
  return out as ExportRow<T>;
}
