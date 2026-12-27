import { z } from 'zod';
import { isoDate } from '../../schemas';

/** The kinds of question Life DB computes facts for (AI-10). `none`: anything else. */
export const QUESTION_TYPES = [
  'habit',
  'what_changed',
  'connections',
  'goals',
  'money',
  'period',
  'journal',
  'none',
] as const;
export type QuestionType = (typeof QUESTION_TYPES)[number];

const names = z.array(z.string().max(200)).max(5).default([]);

/** What the model turns a question into (AI-9, design §4.1). Checked before anything uses it. */
export const routeResultSchema = z.object({
  type: z.enum(QUESTION_TYPES),
  habits: names,
  goals: names,
  /** Spending categories, for money questions. */
  categories: names,
  accounts: names,
  period: z
    .union([
      z.object({ kind: z.literal('last_days'), days: z.number().int().min(1).max(3650) }),
      z.object({ kind: z.literal('range'), from: isoDate, to: isoDate }),
      z.object({ kind: z.literal('all') }),
    ])
    .optional(),
  /** Words to search the journal for. */
  words: z.array(z.string().max(100)).max(8).default([]),
});
export type RouteResult = z.infer<typeof routeResultSchema>;
export type RoutePeriod = NonNullable<RouteResult['period']>;

/**
 * The JSON schema sent as Ollama's `format` (structured outputs, Ollama 0.5+), generated from
 * the zod schema so the two can't drift. Output form: every list is required, which keeps
 * small models' answers uniform.
 */
export const ROUTE_JSON_SCHEMA = z.toJSONSchema(routeResultSchema, { target: 'draft-7' });

export type RouteParse = { ok: true; route: RouteResult } | { ok: false; error: string };

/** The model's reply as a route, or why it isn't one (for the one retry, design §4.1). */
export function parseRoute(text: string): RouteParse {
  let raw: unknown;
  try {
    raw = JSON.parse(text.trim());
  } catch {
    return { ok: false, error: 'The reply was not valid JSON.' };
  }
  const parsed = routeResultSchema.safeParse(raw);
  if (parsed.success) return { ok: true, route: parsed.data };
  const issue = parsed.error.issues[0]!;
  const where = issue.path.length ? issue.path.join('.') : 'the reply';
  return { ok: false, error: `${where}: ${issue.message}` };
}
