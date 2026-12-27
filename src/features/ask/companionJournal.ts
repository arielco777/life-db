import type { Repositories } from '../../domain/repositories';
import type { TagDays } from '../../domain/services/ai/facts/types';
import type { ResolvedQuestion } from '../../domain/services/ai/resolve';
import { excerptAround, searchTokens } from '../../domain/services/searchQuery';
import type { ISODate, Settings, UUID } from '../../domain/types';

/**
 * The only repositories that can read journal text. Everything else in the companion is
 * given `CompanionRepositories`, which leaves them out (NFR-52, design §4.5).
 */
export type JournalRepositories = Pick<Repositories, 'journal' | 'search'>;
export type { CompanionRepositories } from '../../domain/services/ai/facts/types';

/** A journal excerpt given to the model, before it's numbered (AI-16). */
export interface CompanionExcerpt {
  entryId: UUID;
  entryDate: ISODate;
  title?: string;
  text: string;
}

/** At most this many excerpts go with one question (AI-11, AI-16). */
export const MAX_EXCERPTS = 5;
/** Each excerpt is cut to about this many characters (AI-16). */
export const EXCERPT_CHARS = 400;
/** Matches looked at per word, before picking the newest. */
const CANDIDATES = 50;

/**
 * The journal excerpts for a question: the only place journal text is read for the companion
 * (NFR-52). Nothing when journal access is off (AI-14). Entries kept from the companion are
 * left out by the search itself and checked again here (AI-15). With words, entries in the
 * question's period matching any of them; a journal question without words, the newest
 * entries in the period; other questions without words, none. Newest first, at most 5.
 */
export async function companionJournal(
  repos: JournalRepositories,
  settings: Pick<Settings, 'ai.journal_access'>,
  q: Pick<ResolvedQuestion, 'type' | 'period' | 'words'>,
): Promise<CompanionExcerpt[]> {
  if (!settings['ai.journal_access']) return [];
  const words = q.words.flatMap((w) => searchTokens(w));
  if (!words.length && q.type !== 'journal') return [];

  const filters = {
    types: ['journal_entry' as const],
    ...(q.period.from ? { from: q.period.from } : {}),
    to: q.period.to,
    excludeKeptFromAi: true,
  };
  // One search per word, so an entry matching any of them counts (search needs all words).
  const queries = words.length ? [...new Set(words.map((w) => w.toLocaleLowerCase()))] : [''];
  const found = new Map<UUID, ISODate>();
  for (const query of queries) {
    const { hits } = await repos.search.search(query, filters, CANDIDATES);
    for (const h of hits) if (h.type === 'journal_entry' && h.date) found.set(h.id, h.date);
  }
  const newest = [...found].sort(([a, da], [b, db]) => (da === db ? (a < b ? 1 : -1) : da < db ? 1 : -1));

  const excerpts: CompanionExcerpt[] = [];
  for (const [id] of newest) {
    if (excerpts.length === MAX_EXCERPTS) break;
    const entry = await repos.journal.get(id);
    if (!entry || entry.keepFromAi) continue;
    excerpts.push({
      entryId: entry.id,
      entryDate: entry.entryDate,
      ...(entry.title ? { title: entry.title } : {}),
      text: excerptAround(entry.body, words, EXCERPT_CHARS),
    });
  }
  return excerpts;
}

/**
 * Journal tag days for connections' tag factors (facts' `ctx.tagDays`). Tags say what the user
 * wrote about, so they follow the journal's rules: none with journal access off (AI-14), and
 * entries kept from the companion are never counted (AI-15).
 */
export function companionTagDays(
  repos: Pick<JournalRepositories, 'journal'>,
  settings: Pick<Settings, 'ai.journal_access'>,
): TagDays {
  return async (range) =>
    settings['ai.journal_access'] ? repos.journal.tagDays(range, { excludeKeptFromAi: true }) : [];
}
