import { z } from 'zod';
import { excerptAround } from '../searchQuery';
import type { AiChatMessage } from '../../types';

/**
 * The recheck in search by meaning (V1.4.1 design §4.2, SEM-5): the chat model says which of the
 * search model's closest entries are really about the search. Pure: the prompt, reading the
 * reply, and what to show when there is no usable reply.
 */

/** How many of the closest entries are sent (SEM-8). */
export const RECHECK_CANDIDATES = 10;
/**
 * Each entry's best chunk is cut to at most this many characters. Measured with qwen2.5:7b on an
 * 8 GB graphics card and ten long entries: 600 took about 3.5 s, over the 2 s limit (SEM-6), and
 * 200 about 1.5 s, with about the same entries kept.
 */
export const RECHECK_CHARS = 200;
/** At most this many entries are shown (SEM-5). */
export const MAX_SIMILAR = 5;

export interface RecheckCandidate {
  /** The entry's title, or its date when it has none. */
  title: string;
  /** Its best-matching chunk. The first chunk may start with the title. */
  text: string;
}

const replySchema = z.object({ entries: z.array(z.number().int()) });

/** Sent as Ollama's `format`. Written out: it's the schema the prompt was tested with. */
export const RECHECK_JSON_SCHEMA = {
  type: 'object',
  properties: { entries: { type: 'array', items: { type: 'integer' } } },
  required: ['entries'],
} as const;

const oneLine = (text: string) => text.replace(/\s+/g, ' ').trim();

/** One entry as the model sees it. Kept on two lines, so its text can't look like another entry. */
function entryBlock({ title, text }: RecheckCandidate, n: number): string {
  const heading = oneLine(title);
  // An entry's first chunk holds its title too: say it once.
  const start = text.trimStart();
  const rest = start.slice(title.trim().length);
  const repeated = title.trim() !== '' && start.startsWith(title.trim()) && /^\s*(\n|$)/.test(rest);
  // One less, for the "…" where it's cut.
  const body = excerptAround(repeated ? rest : text, [], RECHECK_CHARS - 1);
  return [`[${n}] ${heading}`, body].filter(Boolean).join('\n\n');
}

/**
 * The request for the chat model. `candidates` are most similar first; the model gets the first
 * `RECHECK_CANDIDATES` of them least similar first, which tested best.
 */
export function recheckMessages(query: string, candidates: readonly RecheckCandidate[]): AiChatMessage[] {
  const q = oneLine(query);
  const entries = candidates
    .slice(0, RECHECK_CANDIDATES)
    .reverse()
    .map((c, i) => entryBlock(c, i + 1));
  const content = [
    `Someone searches their journal for: "${q}"`,
    'Journal entries:',
    ...entries,
    `Which of these entries are really about "${q}"? An entry can be about it without using the word. Leave out entries that are only loosely related. If none are, answer with an empty list. Answer with the numbers.`,
  ].join('\n\n');
  return [{ role: 'user', content }];
}

/**
 * The candidates the model's reply keeps, most similar first, at most `MAX_SIMILAR`. Numbers
 * that name no entry, and repeats, are ignored. Null when the reply isn't usable: that's not
 * the same as an empty list, which means none are about the search.
 */
export function readRecheck<T>(reply: string, candidates: readonly T[]): T[] | null {
  let raw: unknown;
  try {
    raw = JSON.parse(reply.trim());
  } catch {
    return null;
  }
  const parsed = replySchema.safeParse(raw);
  if (!parsed.success) return null;
  const sent = candidates.slice(0, RECHECK_CANDIDATES);
  const kept = new Set(parsed.data.entries);
  // Number n was sent as the nth least similar (see `recheckMessages`).
  return sent.filter((_, i) => kept.has(sent.length - i)).slice(0, MAX_SIMILAR);
}

/**
 * What to show without a recheck (SEM-6): the candidates at or above the search model's `floor`
 * and within `margin` of the best, at most `MAX_SIMILAR`. `candidates` are most similar first.
 */
export function closeEnough<T extends { similarity: number }>(
  candidates: readonly T[],
  { floor, margin }: { floor: number; margin: number },
): T[] {
  const best = candidates[0]?.similarity ?? 0;
  const least = Math.max(floor, best - margin);
  return candidates.filter((c) => c.similarity >= least).slice(0, MAX_SIMILAR);
}
