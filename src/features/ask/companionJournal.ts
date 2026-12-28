import type { NewChunk, Repositories, SearchFilters, StoredChunk } from '../../domain/repositories';
import { AiError, type AiService } from '../../platform/PlatformService';
import type { TagDays } from '../../domain/services/ai/facts/types';
import type { ResolvedQuestion } from '../../domain/services/ai/resolve';
import { chunkEntry, contentHash, entryText } from '../../domain/services/ai/chunks';
import {
  closeEnough,
  readRecheck,
  RECHECK_CANDIDATES,
  RECHECK_JSON_SCHEMA,
  recheckMessages,
  type RecheckCandidate,
} from '../../domain/services/ai/recheck';
import { decode, encode, normalize, topK } from '../../domain/services/ai/vectors';
import { embedModelInfo } from './models';
import { onJournalChanged } from '@/app/journalChanges';
import { topicWords } from '../../domain/services/ai/topicWords';
import { formatDate } from '../../domain/services/dateFormat';
import { excerptAround, searchTokens } from '../../domain/services/searchQuery';
import type { ISODate, JournalEntry, Settings, UUID } from '../../domain/types';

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
/** How a word match ranks beside a similarity, by where the word is (SEM-7, design §4.5). */
const TITLE_MATCH = 1;
const BODY_MATCH = 0.8;

/** Whether a word of `title` starts with one of `words`, ignoring case and accents, as search does. */
function inTitle(title: string | undefined, words: readonly string[]): boolean {
  const fold = (t: string) => t.normalize('NFD').replace(/\p{M}/gu, '').toLocaleLowerCase();
  const starts = fold(title ?? '').split(/[^\p{L}\p{N}]+/u);
  return words.some((w) => starts.some((s) => s.startsWith(fold(w))));
}

/** The part of an entry's body a match covers; its first chunk also holds the title. */
function chunkInBody(entry: JournalEntry, { start, length }: MeaningMatch): string {
  const before = entryText(entry.title, '').length;
  return entry.body.slice(Math.max(0, start - before), Math.max(0, start + length - before));
}

/** The settings searching by meaning depends on. */
export type MeaningSettings = Pick<
  Settings,
  'ai.enabled' | 'ai.journal_access' | 'ai.embed_model' | 'ai.model' | 'date_format'
>;

/**
 * The journal excerpts for a question: the only place journal text is read for the companion
 * (NFR-52). Nothing when journal access is off (AI-14). Entries kept from the companion are
 * left out by the search itself and checked again here (AI-15). With words, entries in the
 * question's period matching any of them; a journal question without words, the newest
 * entries in the period; other questions without words, none. Newest first, at most 5.
 *
 * With `meaning`, a journal question with words also gets entries similar in meaning to those
 * words (SEM-7), without a recheck. Not to the whole question: "When did I write about…" is
 * itself similar to entries about writing. When there are any, title matches come first, then
 * matches in the text, then the similar ones. Failing or late, it's word matches alone.
 */
export async function companionJournal(
  repos: JournalRepositories,
  settings: MeaningSettings,
  q: Pick<ResolvedQuestion, 'type' | 'period' | 'words'>,
  meaning?: { ai: Pick<AiService, 'embed' | 'route'>; signal: AbortSignal },
): Promise<CompanionExcerpt[]> {
  if (!settings['ai.journal_access']) return [];
  const words = topicWords(q.words.flatMap((w) => searchTokens(w)));
  if (!words.length && q.type !== 'journal') return [];

  const filters = {
    types: ['journal_entry' as const],
    ...(q.period.from ? { from: q.period.from } : {}),
    to: q.period.to,
    excludeKeptFromAi: true,
  };
  // Started first: it runs while the words are searched.
  const similar =
    meaning && words.length && q.type === 'journal'
      ? meaningSearch(repos, meaning.ai, settings, q.words.join(' '), filters, meaning.signal)
          .then((r) => r.matches)
          .catch(() => [])
      : [];
  // One search per word, so an entry matching any of them counts (search needs all words).
  const queries = words.length ? [...new Set(words.map((w) => w.toLocaleLowerCase()))] : [''];
  const found = new Map<UUID, { date: ISODate; rank: number }>();
  for (const query of queries) {
    const { hits } = await repos.search.search(query, filters, CANDIDATES);
    for (const h of hits)
      if (h.type === 'journal_entry' && h.date)
        found.set(h.id, { date: h.date, rank: inTitle(h.title, words) ? TITLE_MATCH : BODY_MATCH });
  }
  const byWord = new Set(found.keys());
  const matches = new Map((await similar).map((m) => [m.entryId, m]));

  // Similar entries' dates come from the entries themselves: at most 5 more to read.
  const entries = new Map<UUID, JournalEntry | null>();
  for (const m of matches.values()) {
    const entry = await repos.journal.get(m.entryId);
    entries.set(m.entryId, entry);
    if (!entry) continue;
    const rank = Math.max(found.get(m.entryId)?.rank ?? 0, m.similarity);
    found.set(m.entryId, { date: entry.entryDate, rank });
  }
  const ranked = [...found].sort(
    ([a, x], [b, y]) =>
      // Without similar entries, newest first, as before search by meaning.
      (matches.size ? y.rank - x.rank : 0) ||
      (x.date === y.date ? (a < b ? 1 : -1) : x.date < y.date ? 1 : -1),
  );

  const excerpts: CompanionExcerpt[] = [];
  for (const [id] of ranked) {
    if (excerpts.length === MAX_EXCERPTS) break;
    const entry = entries.has(id) ? entries.get(id) : await repos.journal.get(id);
    if (!entry || entry.keepFromAi) continue;
    excerpts.push({
      entryId: entry.id,
      entryDate: entry.entryDate,
      ...(entry.title ? { title: entry.title } : {}),
      text: byWord.has(id)
        ? excerptAround(entry.body, words, EXCERPT_CHARS)
        : excerptAround(chunkInBody(entry, matches.get(id)!), [], EXCERPT_CHARS),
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
  /** Vectors from another digest aren't comparable (SEM-3); '' while the program reports none. */
  digest: string;
  /** Put before each chunk's text (design §3). */
  documentPrefix: string;
}

/**
 * Indexes up to `limit` pending entries (SEM-2, SEM-3): each is cut into chunks, only the
 * chunks whose text changed are sent to the search model, in one request per entry, and the
 * result is stored with the entry's state row. Nothing with journal access off (SEM-8).
 * Returns how many entries it looked at; 0 means none were pending.
 *
 * A vector of another length than the stored ones means that the model was replaced, even if its
 * digest doesn't say so: then the whole index is dropped, and every entry is pending again.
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
  let dims = ids.length ? await repos.journalChunks.dims(model) : null;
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
    if (vectors[0]) {
      if (signal.aborted) break;
      if (dims !== null && vectors[0].length !== dims) {
        await dropIndex(repos);
        break;
      }
      dims = vectors[0].length;
    }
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
    // What's stored now, rather than what was meant to be: `replace` may have written nothing.
    const memory = memoryOf(repos);
    if (memory.model === model) memory.setEntry(id, await repos.journalChunks.forModel(model, [id]));
  }
  return ids.length;
}

/** Before indexing with a model: drops what other models, or another digest, made (SEM-3). */
export async function prepareIndex(
  repos: Pick<JournalRepositories, 'journalChunks'>,
  { model, digest }: Pick<IndexModel, 'model' | 'digest'>,
): Promise<void> {
  await repos.journalChunks.removeOtherModels(model, digest);
  memoryOf(repos).clear();
}

/** The whole index, gone at once: journal access off, or Clear search index (SEM-4). */
export async function dropIndex(repos: Pick<JournalRepositories, 'journalChunks'>): Promise<void> {
  // Memory first: even if deleting the rows fails, nothing is left to search.
  memoryOf(repos).clear();
  await repos.journalChunks.removeAll();
}

/** Entries ready and in all, for the progress line (SEM-3). */
export function indexCount(
  repos: Pick<JournalRepositories, 'journalChunks'>,
  model: string,
): Promise<{ ready: number; total: number }> {
  return repos.journalChunks.count(model);
}

// ───────── The index in memory, and searching it (V1.4.1 design §4.2, §4.4) ─────────

interface MemoryChunk {
  entryId: UUID;
  start: number;
  length: number;
  vector: Float32Array;
}

/**
 * The index's vectors for one open database, normalised, loaded on the first search. Holds no
 * journal text: only entry IDs, offsets and vectors. Any journal change (a save, a delete, an
 * entry kept from the companion) drops it at once, so a kept or deleted entry's vectors don't
 * stay in memory; the next search loads it again from what the repository still allows.
 */
class IndexMemory {
  /** The model the loaded vectors were made by; null when nothing is loaded. */
  model: string | null = null;
  private entries = new Map<UUID, MemoryChunk[]>();
  private packed: { dims: number; index: Float32Array; rows: MemoryChunk[]; groups: Int32Array } | null =
    null;

  clear() {
    this.model = null;
    this.entries.clear();
    this.packed = null;
  }

  load(model: string, chunks: StoredChunk[]) {
    this.clear();
    this.model = model;
    const byEntry = new Map<UUID, StoredChunk[]>();
    for (const c of chunks) byEntry.set(c.entryId, [...(byEntry.get(c.entryId) ?? []), c]);
    for (const [id, list] of byEntry) this.setEntry(id, list);
  }

  setEntry(id: UUID, chunks: StoredChunk[]) {
    if (chunks.length)
      this.entries.set(
        id,
        chunks.map((c) => ({
          entryId: id,
          start: c.start,
          length: c.length,
          vector: normalize(decode(c.vector)),
        })),
      );
    else this.entries.delete(id);
    this.packed = null;
  }

  forget(id: UUID) {
    if (this.entries.delete(id)) this.packed = null;
  }

  get size() {
    return this.entries.size;
  }

  /** The vectors in one array, for `topK`; rebuilt only after a change. */
  pack() {
    if (this.packed) return this.packed;
    const rows = [...this.entries.values()].flat();
    const dims = rows[0]?.vector.length ?? 0;
    const usable = rows.filter((r) => r.vector.length === dims);
    const index = new Float32Array(usable.length * dims);
    const groups = new Int32Array(usable.length);
    const groupOf = new Map<UUID, number>();
    usable.forEach((r, i) => {
      index.set(r.vector, i * dims);
      if (!groupOf.has(r.entryId)) groupOf.set(r.entryId, groupOf.size);
      groups[i] = groupOf.get(r.entryId)!;
    });
    return (this.packed = { dims, index, rows: usable, groups });
  }
}

const memories = new WeakMap<object, IndexMemory>();
/** One memory per open database (its chunk repository). */
function memoryOf(repos: Pick<JournalRepositories, 'journalChunks'>): IndexMemory {
  let memory = memories.get(repos.journalChunks);
  if (!memory) {
    const created = (memory = new IndexMemory());
    memories.set(repos.journalChunks, created);
    onJournalChanged(() => created.clear());
  }
  return memory;
}

/** An entry found by meaning (design §4.2 step 6). */
export interface MeaningMatch {
  entryId: UUID;
  similarity: number;
  /** The best-matching chunk, in "title\n\nbody" as it was indexed. */
  start: number;
  length: number;
  /** The chat model checked it (SEM-5); false for the similarity fallback (SEM-6). */
  checked: boolean;
}

export interface MeaningResult {
  matches: MeaningMatch[];
  /**
   * The query's vector isn't as long as the index's, so another model made the index (V1.4.2,
   * SEM-3): it can't be searched, and has to be built again.
   */
  stale: boolean;
}

/** Candidates looked at before the filters, and kept after them (design §4.2 steps 2–3). */
const MEANING_CANDIDATES = 20;

/** Search waits at most this long for the query's vector and the recheck together (SEM-6). */
export const MEANING_LIMIT_MS = 2000;

const LATE = Symbol('late');

/**
 * `kept`: what the chat model keeps of `candidates` (SEM-5), or null when there's no usable
 * answer in time. Each entry is read here, just before it's sent, so one kept from the
 * companion or deleted a moment ago isn't sent (SEM-8), and isn't in `readable` either.
 */
async function recheck(
  repos: Pick<JournalRepositories, 'journal' | 'journalChunks'>,
  ai: Pick<AiService, 'route'>,
  settings: Pick<Settings, 'ai.model' | 'date_format'>,
  query: string,
  candidates: Candidate[],
  inTime: <T>(work: Promise<T>) => Promise<T | typeof LATE>,
  signal: AbortSignal,
): Promise<{ kept: Candidate[] | null; readable: Candidate[] }> {
  const entries = await Promise.all(candidates.map((c) => repos.journal.get(c.chunk.entryId)));
  const texts: RecheckCandidate[] = [];
  const readable: Candidate[] = [];
  candidates.forEach((c, i) => {
    const entry = entries[i];
    if (!entry || entry.keepFromAi) return memoryOf(repos).forget(c.chunk.entryId);
    const { start, length } = c.chunk;
    readable.push(c);
    texts.push({
      title: entry.title?.trim() || formatDate(entry.entryDate, settings.date_format),
      text: entryText(entry.title, entry.body).slice(start, start + length),
    });
  });
  if (!readable.length || signal.aborted) return { kept: null, readable };
  try {
    const reply = await inTime(
      ai.route(settings['ai.model'], recheckMessages(query, texts), RECHECK_JSON_SCHEMA, signal),
    );
    return { kept: reply === LATE ? null : readRecheck(reply, readable), readable };
  } catch {
    // The model is gone, busy or broken: the caller shows the closest instead.
    return { kept: null, readable };
  }
}

interface Candidate {
  chunk: MemoryChunk;
  similarity: number;
}

/**
 * Journal entries similar in meaning to `query` (SEM-5, SEM-6, design §4.2). Nothing with the
 * companion off, journal access off, no search model chosen, or nothing indexed: then nothing
 * is sent to the model. Entries kept from the companion or deleted since they were indexed are
 * dropped before anything else (and forgotten), then those outside `filters`.
 *
 * With `recheck` (Search, not Ask), the chosen chat model then says which are really about the
 * query. Without a usable answer, the closest are returned, with `checked` false.
 *
 * With `stale` in the result, nothing can be found until the index is built again.
 *
 * It resolves within about `limitMs`: with nothing if there's no vector by then. A late request
 * isn't cancelled, because it may be loading its model for the next search; its answer is
 * dropped. Aborting `signal` (a new search) cancels it and rejects.
 */
export async function meaningSearch(
  repos: Pick<JournalRepositories, 'journal' | 'journalChunks'>,
  ai: Pick<AiService, 'embed' | 'route'>,
  settings: MeaningSettings,
  query: string,
  filters: SearchFilters,
  signal: AbortSignal,
  { recheck: wanted = false, limitMs = MEANING_LIMIT_MS }: { recheck?: boolean; limitMs?: number } = {},
): Promise<MeaningResult> {
  let timer: ReturnType<typeof setTimeout> | undefined;
  const limit = new Promise<typeof LATE>((resolve) => (timer = setTimeout(() => resolve(LATE), limitMs)));
  try {
    return await findSimilar(repos, ai, settings, query, filters, signal, wanted, (work) =>
      Promise.race([work, limit]),
    );
  } finally {
    clearTimeout(timer);
  }
}

async function findSimilar(
  repos: Pick<JournalRepositories, 'journal' | 'journalChunks'>,
  ai: Pick<AiService, 'embed' | 'route'>,
  settings: MeaningSettings,
  query: string,
  filters: SearchFilters,
  signal: AbortSignal,
  wanted: boolean,
  inTime: <T>(work: Promise<T>) => Promise<T | typeof LATE>,
): Promise<MeaningResult> {
  const nothing: MeaningResult = { matches: [], stale: false };
  const model = settings['ai.embed_model'];
  if (!settings['ai.enabled'] || !settings['ai.journal_access'] || !model || !query.trim()) return nothing;
  if (filters.types?.length && !filters.types.includes('journal_entry')) return nothing;

  const memory = memoryOf(repos);
  if (memory.model !== model) memory.load(model, await repos.journalChunks.forModel(model));
  if (!memory.size) return nothing;

  const info = embedModelInfo(model);
  const vectors = await inTime(ai.embed(model, [info.queryPrefix + query.trim()], signal));
  if (vectors === LATE) return nothing;
  const [vector] = vectors;
  const { dims, index, rows, groups } = memory.pack();
  // No vectors: the index was cleared while waiting.
  if (!vector || !dims) return nothing;
  if (vector.length !== dims) return { matches: [], stale: true };
  const found = topK(normalize(Float32Array.from(vector)), index, dims, MEANING_CANDIDATES, { groups }).map(
    (m) => ({ chunk: rows[m.row]!, similarity: m.similarity }),
  );

  // Step 3: one check against the repository. Gone means kept or deleted: forget it now.
  const allowed = await repos.journalChunks.indexable(
    found.map((f) => f.chunk.entryId),
    filters,
  );
  for (const f of found) if (!allowed.has(f.chunk.entryId)) memory.forget(f.chunk.entryId);
  // The candidates, most similar first: what the recheck is given.
  const candidates = found.filter((f) => allowed.get(f.chunk.entryId)).slice(0, RECHECK_CANDIDATES);
  if (!candidates.length) return nothing;

  const { kept, readable } =
    wanted && settings['ai.model']
      ? await recheck(repos, ai, settings, query, candidates, inTime, signal)
      : { kept: null, readable: candidates };
  if (signal.aborted) throw new AiError('cancelled');
  // SEM-6: without a recheck, the closest at or above the model's floor and near the best.
  const matches = (kept ?? closeEnough(readable, info)).map((c) => ({
    entryId: c.chunk.entryId,
    similarity: c.similarity,
    start: c.chunk.start,
    length: c.chunk.length,
    checked: kept !== null,
  }));
  return { matches, stale: false };
}
