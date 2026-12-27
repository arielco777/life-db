import { z } from 'zod';
import { DomainError } from './errors';
import { isISODate } from './services/clock';
import type { Habit } from './types';
import { WEEKDAYS } from './types';

export const isoDate = z.string().refine(isISODate, 'Expected a date in YYYY-MM-DD form');
const uuid = z.string().min(1);
const optText = z.string().trim().max(10_000).optional();

export const habitTargetSchema = z.object({
  value: z.number().finite().nonnegative(),
  op: z.enum(['at_least', 'at_most']),
  period: z.enum(['day', 'week', 'month']),
});

export const habitFrequencySchema = z.discriminatedUnion('type', [
  z.object({ type: z.literal('daily') }),
  z.object({
    type: z.literal('weekdays'),
    days: z.array(z.enum(WEEKDAYS as [string, ...string[]])).min(1),
    restOnOtherDays: z.boolean().optional(),
  }),
  z.object({ type: z.literal('times_per_week'), count: z.number().int().min(1).max(7) }),
]);

export const ratingScaleSchema = z
  .object({ min: z.number().int(), max: z.number().int() })
  .refine((s) => s.max > s.min, 'Rating max must be greater than min');

export const newHabitSchema = z
  .object({
    name: z.string().trim().min(1, 'Name is required').max(200),
    description: optText,
    type: z.enum(['boolean', 'number', 'duration', 'rating']),
    unit: z.string().trim().max(40).optional(),
    ratingScale: ratingScaleSchema.optional(),
    target: habitTargetSchema.optional(),
    frequency: habitFrequencySchema.optional(),
    categoryId: uuid.optional(),
    priority: z.enum(['low', 'medium', 'high']).optional(),
    startDate: isoDate.optional(),
    endDate: isoDate.optional(),
    tagIds: z.array(uuid).optional(),
  })
  .refine((h) => !h.startDate || !h.endDate || h.endDate >= h.startDate, {
    message: 'End date must not be before start date',
    path: ['endDate'],
  });

export const newCategorySchema = z.object({
  name: z.string().trim().min(1, 'Name is required').max(80),
  color: z.string().trim().max(32).optional(),
  icon: z.string().trim().max(32).optional(),
});

export const newJournalEntrySchema = z.object({
  entryDate: isoDate,
  title: z.string().trim().max(500).optional(),
  body: z.string().max(1_000_000).optional(),
  categoryId: uuid.optional(),
  tagIds: z.array(uuid).optional(),
});

export const isoMonth = z.string().regex(/^\d{4}-(0[1-9]|1[0-2])$/, 'Expected a month in YYYY-MM form');

const goalFields = {
  title: z.string().trim().min(1, 'Title is required').max(200),
  description: optText,
  categoryId: uuid.optional(),
  priority: z.enum(['low', 'medium', 'high']).optional(),
  status: z.enum(['not_started', 'active', 'paused', 'completed', 'abandoned']).optional(),
  progressMode: z.enum(['milestones', 'manual', 'numeric', 'account']).optional(),
  progressManual: z.number().finite().min(0).max(100).optional(),
  progressCurrent: z.number().finite().nonnegative().optional(),
  progressTarget: z.number().finite().positive('Target must be greater than 0').optional(),
  progressUnit: z.string().trim().max(40).optional(),
  startDate: isoDate.optional(),
  targetDate: isoDate.optional(),
  tagIds: z.array(uuid).optional(),
  habitIds: z.array(uuid).optional(),
  months: z.array(isoMonth).optional(),
  accountIds: z.array(uuid).optional(),
};

export const newGoalSchema = z
  .object(goalFields)
  .refine((g) => !g.startDate || !g.targetDate || g.targetDate >= g.startDate, {
    message: 'Target date must not be before start date',
    path: ['targetDate'],
  })
  .refine((g) => g.progressMode !== 'numeric' || g.progressTarget !== undefined, {
    message: 'A numeric goal needs a target',
    path: ['progressTarget'],
  })
  .refine((g) => g.progressMode !== 'account' || g.progressTarget !== undefined, {
    message: 'A savings goal needs a target amount',
    path: ['progressTarget'],
  })
  .refine((g) => g.progressMode !== 'account' || (g.accountIds?.length ?? 0) > 0, {
    message: 'Pick at least one account',
    path: ['accountIds'],
  });

export const newMilestoneSchema = z.object({
  title: z.string().trim().min(1, 'Title is required').max(500),
  targetDate: isoDate.optional(),
});

export const newLifeEventSchema = z
  .object({
    name: z.string().trim().min(1, 'Name is required').max(200),
    description: optText,
    startDate: isoDate,
    endDate: isoDate.optional(),
    categoryId: uuid.optional(),
    tagIds: z.array(uuid).optional(),
  })
  .refine((e) => !e.endDate || e.endDate >= e.startDate, {
    message: 'End date must not be before start date',
    path: ['endDate'],
  });

/** DUTY-1: a duty's text, trimmed. */
export const dutyTitleSchema = z
  .string()
  .trim()
  .min(1, 'A duty needs some text')
  .max(200, 'Keep a duty under 200 characters');
/** DUTY-1: at most this many duties in one weekday. */
export const MAX_DUTIES_PER_DAY = 50;

// ───────── Money (V1.3.0, design §2.2) ─────────

const MAX_CENTS = 99_999_999_999;
const AMOUNT_MESSAGE = 'Enter an amount between $0.01 and $999,999,999.99.';
/** A positive amount in whole cents (MNY-6, NFR-39). */
export const amountCents = z
  .number()
  .int(AMOUNT_MESSAGE)
  .min(1, AMOUNT_MESSAGE)
  .max(MAX_CENTS, AMOUNT_MESSAGE);
const moneyNote = z.string().trim().max(1_000, 'Keep a note under 1,000 characters').optional();

export const newAccountSchema = z
  .object({
    name: z.string().trim().min(1, 'Name is required').max(80, 'Keep the name under 80 characters'),
    kind: z.enum(['cash', 'checking', 'savings', 'credit_card', 'loan', 'mortgage']),
    openingBalanceCents: z.number().int().min(-MAX_CENTS).max(MAX_CENTS),
    openingDate: isoDate,
    note: moneyNote,
    /** DEBT-2: 0 to 99.99%, in basis points. */
    aprBps: z
      .number()
      .int()
      .min(0, 'Enter an APR from 0 to 99.99%')
      .max(9999, 'Enter an APR from 0 to 99.99%')
      .optional(),
    monthlyPaymentCents: amountCents.optional(),
  })
  .refine(
    (a) =>
      ['credit_card', 'loan', 'mortgage'].includes(a.kind) ||
      (a.aprBps === undefined && a.monthlyPaymentCents === undefined),
    { message: 'Only debts have an APR or a monthly payment', path: ['aprBps'] },
  );

export const newMoneyCategorySchema = z.object({
  name: z.string().trim().min(1, 'Name is required').max(60, 'Keep the name under 60 characters'),
  kind: z.enum(['expense', 'income']),
});

export const newRecurringItemSchema = z
  .object({
    name: z.string().trim().min(1, 'Name is required').max(80, 'Keep the name under 80 characters'),
    type: z.enum(['expense', 'income', 'transfer']),
    amountCents,
    accountId: uuid,
    toAccountId: uuid.optional(),
    categoryId: uuid.optional(),
    frequency: z.enum(['weekly', 'monthly', 'yearly']),
    firstDate: isoDate,
    nextDue: isoDate.optional(),
    note: moneyNote,
  })
  .refine((r) => (r.type === 'transfer') === (r.toAccountId !== undefined), {
    message: 'A transfer needs a to account, and only a transfer has one',
    path: ['toAccountId'],
  })
  .refine((r) => r.toAccountId === undefined || r.toAccountId !== r.accountId, {
    message: 'Pick two different accounts',
    path: ['toAccountId'],
  })
  .refine((r) => r.type !== 'transfer' || r.categoryId === undefined, {
    message: 'Transfers have no category',
    path: ['categoryId'],
  });

export const newTransactionSchema = z
  .object({
    type: z.enum(['expense', 'income', 'transfer']),
    amountCents,
    date: isoDate,
    accountId: uuid,
    toAccountId: uuid.optional(),
    categoryId: uuid.optional(),
    recurringId: uuid.optional(),
    description: z.string().trim().max(200, 'Keep the description under 200 characters').optional(),
    note: moneyNote,
  })
  .refine((t) => (t.type === 'transfer') === (t.toAccountId !== undefined), {
    message: 'A transfer needs a to account, and only a transfer has one',
    path: ['toAccountId'],
  })
  .refine((t) => t.toAccountId === undefined || t.toAccountId !== t.accountId, {
    message: 'Pick two different accounts',
    path: ['toAccountId'],
  })
  .refine((t) => t.type !== 'transfer' || t.categoryId === undefined, {
    message: 'Transfers have no category',
    path: ['categoryId'],
  });

// ───────── Budgets (V1.3.1) ─────────

export const setBudgetSchema = z.object({
  categoryId: uuid.nullable(),
  fromMonth: isoMonth,
  amountCents,
  carryOver: z.boolean(),
});

/** Parses with a zod schema and converts failures into a DomainError('validation'). */
export function parseOrThrow<S extends z.ZodType>(schema: S, input: unknown): z.output<S> {
  const r = schema.safeParse(input);
  if (!r.success) {
    const msg = r.error.issues
      .map((i) => (i.path.length ? `${i.path.join('.')}: ${i.message}` : i.message))
      .join('; ');
    throw new DomainError('validation', msg);
  }
  return r.data;
}

/** ENT-4: validates an entry value against the habit's type. */
export function validateEntryValue(habit: Pick<Habit, 'type' | 'ratingScale'>, value: number): void {
  if (!Number.isFinite(value)) throw new DomainError('validation', 'Value must be a number');
  switch (habit.type) {
    case 'boolean':
      if (value !== 0 && value !== 1) throw new DomainError('validation', 'Boolean value must be 0 or 1');
      return;
    case 'number':
      if (value < 0) throw new DomainError('validation', 'Value must be ≥ 0');
      return;
    case 'duration':
      if (value < 0 || !Number.isInteger(value))
        throw new DomainError('validation', 'Duration must be a whole number of minutes ≥ 0');
      return;
    case 'rating': {
      const { min, max } = habit.ratingScale ?? { min: 1, max: 10 };
      if (!Number.isInteger(value) || value < min || value > max)
        throw new DomainError('validation', `Rating must be a whole number from ${min} to ${max}`);
      return;
    }
  }
}

/** TAG-3: trimmed, lowercase, inner whitespace collapsed. */
export const normalizeTagName = (name: string): string => name.trim().toLowerCase().replace(/\s+/g, ' ');
