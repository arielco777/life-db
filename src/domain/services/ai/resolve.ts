import { addDays, startOfMonth } from '../dates';
import type { AiOption, ISODate, UUID } from '../../types';
import type { QuestionType, RoutePeriod, RouteResult } from './route';

/** A record the model may name: live, archived included (design §4.2). */
export interface NamedRecord {
  id: UUID;
  name: string;
  archived?: boolean;
}

export interface ResolveRecords {
  habits: readonly NamedRecord[];
  goals: readonly NamedRecord[];
  categories: readonly NamedRecord[];
  accounts: readonly NamedRecord[];
}

export type RecordKind = keyof ResolveRecords;

/** `from: null` is all time: each fact starts from its own first data. */
export interface ResolvedPeriod {
  from: ISODate | null;
  to: ISODate;
}

export interface ResolvedQuestion {
  type: QuestionType;
  habitIds: UUID[];
  goalIds: UUID[];
  categoryIds: UUID[];
  accountIds: UUID[];
  period: ResolvedPeriod;
  /** Journal search words, trimmed and without repeats. */
  words: string[];
}

/** Which record a name meant, or no match worth asking about (AI-9). */
export interface Clarify {
  kind: RecordKind;
  /** The name as the model gave it. */
  name: string;
  text: string;
  /** Empty: nothing close, so a notice rather than a question. */
  options: AiOption[];
}

export type Resolved = { ok: true; question: ResolvedQuestion } | { ok: false; clarify: Clarify };

const WORDS: Record<RecordKind, string> = {
  habits: 'habit',
  goals: 'goal',
  categories: 'spending category',
  accounts: 'account',
};

/** Most clarify options shown (design §4.2). */
export const MAX_OPTIONS = 5;

/** Levenshtein distance, for names a letter or two off ("Seep" for "Sleep"). */
export function editDistance(a: string, b: string): number {
  let prev = Array.from({ length: b.length + 1 }, (_, j) => j);
  for (let i = 1; i <= a.length; i++) {
    const row = [i];
    for (let j = 1; j <= b.length; j++)
      row[j] = Math.min(prev[j]! + 1, row[j - 1]! + 1, prev[j - 1]! + (a[i - 1] === b[j - 1] ? 0 : 1));
    prev = row;
  }
  return prev[b.length]!;
}

const norm = (s: string) => s.trim().toLocaleLowerCase().replace(/\s+/g, ' ');

/**
 * How well a record's name matches the given name, best first: 0 exact (case ignored),
 * 1 starts with it, 2 one contains the other, 3 at most 2 edits off (names of 5+ characters).
 * Null: no match.
 */
function tier(given: string, name: string): number | null {
  if (!given || !name) return null;
  if (name === given) return 0;
  if (name.startsWith(given)) return 1;
  if (name.includes(given) || given.includes(name)) return 2;
  if (given.length >= 5 && editDistance(given, name) <= 2) return 3;
  return null;
}

/** Names this far off or closer are offered as "Did you mean" when nothing matches. */
const CLOSE_EDITS = 3;

const option = (r: NamedRecord): AiOption => ({
  id: r.id,
  label: r.archived ? `${r.name} (archived)` : r.name,
});

const orList = (labels: string[]) =>
  labels.length === 1 ? labels[0]! : `${labels.slice(0, -1).join(', ')} or ${labels.at(-1)}`;

/** Matches one name; a list of IDs (one), or what to ask. */
function match(kind: RecordKind, given: string, records: readonly NamedRecord[]): UUID | Clarify {
  const g = norm(given);
  let best: number | null = null;
  let found: NamedRecord[] = [];
  for (const r of records) {
    const t = tier(g, norm(r.name));
    if (t === null) continue;
    if (best === null || t < best) {
      best = t;
      found = [r];
    } else if (t === best) found.push(r);
  }
  const word = WORDS[kind];
  if (found.length === 1) return found[0]!.id;
  if (found.length > 1) {
    const options = found.slice(0, MAX_OPTIONS).map(option);
    return {
      kind,
      name: given,
      text: `Which ${word} do you mean: ${orList(options.map((o) => o.label))}?`,
      options,
    };
  }
  const close = records
    .map((r) => ({ r, d: editDistance(g, norm(r.name)) }))
    .filter((x) => x.d <= CLOSE_EDITS)
    .sort((a, b) => a.d - b.d || a.r.name.localeCompare(b.r.name))
    .slice(0, MAX_OPTIONS)
    .map((x) => option(x.r));
  return {
    kind,
    name: given,
    text: close.length
      ? `I couldn’t find a ${word} called “${given}”. Did you mean:`
      : `I couldn’t find a ${word} called “${given}”.`,
    options: close,
  };
}

/** The period a type uses when the question gives none (design §4.2). */
function defaultPeriod(type: QuestionType, today: ISODate): ResolvedPeriod {
  switch (type) {
    case 'habit':
      return { from: addDays(today, -29), to: today };
    case 'what_changed':
      return { from: addDays(today, -89), to: today };
    case 'money':
      return { from: startOfMonth(today), to: today };
    case 'period':
      return { from: addDays(today, -6), to: today };
    case 'goals': // "now": where each goal stands today
      return { from: today, to: today };
    case 'connections':
    case 'journal':
    case 'none':
      return { from: null, to: today };
  }
}

/** Dates from the logical today (SET-4): nothing after today, `from` never after `to`. */
export function resolvePeriod(
  period: RoutePeriod | undefined,
  type: QuestionType,
  today: ISODate,
): ResolvedPeriod {
  if (!period) return defaultPeriod(type, today);
  switch (period.kind) {
    case 'all':
      return { from: null, to: today };
    case 'last_days':
      return { from: addDays(today, -(period.days - 1)), to: today };
    case 'range': {
      const [a, b] = period.from <= period.to ? [period.from, period.to] : [period.to, period.from];
      const to = b > today ? today : b;
      return { from: a > to ? to : a, to };
    }
  }
}

/**
 * Turns a checked route into records and dates (design §4.2). Names are matched in order:
 * habits, goals, categories, accounts. The first name that matches several records or none
 * stops here with a question; `chosen` holds earlier answers to those questions, by kind and
 * the name as given.
 */
export function resolve(
  route: RouteResult,
  records: ResolveRecords,
  today: ISODate,
  chosen: Partial<Record<RecordKind, Record<string, UUID>>> = {},
): Resolved {
  const ids: Record<RecordKind, UUID[]> = { habits: [], goals: [], categories: [], accounts: [] };
  for (const kind of ['habits', 'goals', 'categories', 'accounts'] as const) {
    for (const name of route[kind]) {
      if (!name.trim()) continue;
      const picked = chosen[kind]?.[name] ?? match(kind, name, records[kind]);
      if (typeof picked !== 'string') return { ok: false, clarify: picked };
      if (!ids[kind].includes(picked)) ids[kind].push(picked);
    }
  }
  const words: string[] = [];
  for (const w of route.words) {
    const t = w.trim();
    if (t && !words.some((x) => norm(x) === norm(t))) words.push(t);
  }
  return {
    ok: true,
    question: {
      type: route.type,
      habitIds: ids.habits,
      goalIds: ids.goals,
      categoryIds: ids.categories,
      accountIds: ids.accounts,
      period: resolvePeriod(route.period, route.type, today),
      words,
    },
  };
}
