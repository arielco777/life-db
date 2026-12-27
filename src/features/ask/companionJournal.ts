import type { NewChunk, Repositories } from '../../domain/repositories';
import type { AiService } from '../../platform/PlatformService';
import type { TagDays } from '../../domain/services/ai/facts/types';
import type { ResolvedQuestion } from '../../domain/services/ai/resolve';
import { chunkEntry, contentHash } from '../../domain/services/ai/chunks';
import { encode } from '../../domain/services/ai/vectors';
import { excerptAround, searchTokens } from '../../domain/services/searchQuery';
import type { ISODate, Settings, UUID } from '../../domain/types';

/**
 * The only repositories that can read journal text. Everything else in the companion is
 * given `CompanionRepositories`, which leaves them out (NFR-52, design §4.5).
 */
export type JournalRepositories = Pick<Repositories, 'journal' | 'search' | 'journalChunks'>;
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
  repos: Pick<JournalRepositories, 'journal' | 'search'>,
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

// ───────── Search by meaning's index (V1.4.1 design §4.3, §4.4) ─────────

/** The search model the index is built with, as the indexer found it ready. */
export interface IndexModel {
  model: string;
  /** Ollama's digest: vectors from another digest aren't comparable (SEM-3). */
  digest: string;
  /** Put before each chunk's text (design §3). */
  documentPrefix: string;
}

/**
 * Indexes up to `limit` pending entries (SEM-2, SEM-3): each is cut into chunks, only the
 * chunks whose text changed are sent to the search model, in one request per entry, and the
 * result is stored with the entry's state row. Nothing with journal access off (SEM-8).
 * Returns how many entries it looked at; 0 means none were pending.
 */
export async function indexBatch(
  repos: Pick<JournalRepositories, 'journal' | 'journalChunks'>,
  ai: Pick<AiService, 'embed'>,
  settings: Pick<Settings, 'ai.journal_access'>,
  { model, digest, documentPrefix }: IndexModel,
  { limit, signal }: { limit: number; signal: AbortSignal },
): Promise<number> {
  if (!settings['ai.journal_access']) return 0;
  const ids = await repos.journalChunks.pending(model, limit);
  for (const id of ids) {
    if (signal.aborted) break;
    const entry = await repos.journal.get(id);
    // Deleted or kept since it was listed: the sweep already removed its rows.
    if (!entry || entry.keepFromAi) continue;
    const chunks = await Promise.all(
      chunkEntry(entry.title, entry.body).map(async (c) => ({ ...c, hash: await contentHash(c.text) })),
    );
    const known = await repos.journalChunks.hashes(id, model);
    const changed = chunks.filter((c) => known.get(c.seq) !== c.hash);
    const vectors = changed.length
      ? await ai.embed(
          model,
          changed.map((c) => documentPrefix + c.text),
          signal,
        )
      : [];
    const vectorOf = new Map(changed.map((c, i) => [c.seq, vectors[i]!]));
    const stored: NewChunk[] = chunks.map((c) => {
      const v = vectorOf.get(c.seq);
      return {
        seq: c.seq,
        contentHash: c.hash,
        start: c.start,
        length: c.length,
        vector: v ? encode(v) : null,
        dims: v ? v.length : null,
      };
    });
    // Written only if the entry is unchanged since it was read, and still may be indexed.
    await repos.journalChunks.replace(id, entry.updatedAt, model, digest, stored);
  }
  return ids.length;
}

/** Before indexing with a model: drops what other models, or another digest, made (SEM-3). */
export async function prepareIndex(
  repos: Pick<JournalRepositories, 'journalChunks'>,
  { model, digest }: Pick<IndexModel, 'model' | 'digest'>,
): Promise<void> {
  await repos.journalChunks.removeOtherModels(model, digest);
}

/** The whole index, gone at once: journal access off, or Clear search index (SEM-4). */
export async function dropIndex(repos: Pick<JournalRepositories, 'journalChunks'>): Promise<void> {
  await repos.journalChunks.removeAll();
}

/** Entries ready and in all, for the progress line (SEM-3). */
export function indexCount(
  repos: Pick<JournalRepositories, 'journalChunks'>,
  model: string,
): Promise<{ ready: number; total: number }> {
  return repos.journalChunks.count(model);
}
