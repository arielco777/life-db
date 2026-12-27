# Life DB V1.4.1 — Design

> Requirements: [`requirements.md`](./requirements.md) · Tasks: [`tasks.md`](./tasks.md)
> Builds on: [V1.4.0 design](../v1.4.0/design.md) (Rust client, platform `ai`, `companionJournal`, ask runner, privacy sweep)

## 1. Overview

```text
Settings → AI        + Search model · download · index progress · Clear search index
Search popover       + "Similar in meaning" (journal)
Ask                  companionJournal: words + meaning
        │
src/app/journalIndexer.ts    background indexer (module object, like the ask runner)
src/features/ask/companionJournal.ts   still the ONLY code given journal + search repos; now also
                                       hands the indexer its chunks and serves meaning search
src/domain/services/ai/
  chunks.ts      chunkEntry(title, body) → Chunk[] (pure)
  vectors.ts     encode/decode base64 float32, cosine, topK (pure)
        │
platform.ai.embed(model, inputs, signal)  ──▶  Rust: core/src/ai.rs embed() ──▶ 127.0.0.1:11434/api/embed
JournalChunkRepository · migration 0010_journal_chunks.sql (schema 10) · no export change
```

## 2. Data

### 2.1 Migration `0010_journal_chunks.sql`

```sql
-- Search by meaning (V1.4.1). A cache derived from the journal: not exported, hard-deleted,
-- rebuilt when needed (SEM-3, SEM-9). The only table in the app without soft deletes.

CREATE TABLE journal_chunks (
  id            TEXT PRIMARY KEY,           -- naturalId('journal_chunk', entry_id, seq, model)
  entry_id      TEXT NOT NULL REFERENCES journal_entries(id),
  seq           INTEGER NOT NULL,           -- order within the entry
  model         TEXT NOT NULL,              -- the search model that made the vector
  content_hash  TEXT NOT NULL,              -- of the chunk's text, to skip unchanged chunks
  start         INTEGER NOT NULL,           -- character offset in "title\n\nbody", for snippets
  length        INTEGER NOT NULL,
  vector        TEXT NOT NULL,              -- base64 of little-endian float32[dims]
  dims          INTEGER NOT NULL,
  created_at    TEXT NOT NULL
);
CREATE UNIQUE INDEX ux_journal_chunks ON journal_chunks(entry_id, model, seq);
CREATE INDEX ix_journal_chunks_model ON journal_chunks(model);
```

- **Text, not BLOB:** `SqlDriver` binds only strings, numbers and null, so vectors are base64 text. 768 float32 values are about 4 KB of text; 6,000 chunks are about 24 MB, loaded once per session (§4.1).
- The chunk's text isn't stored: it's re-cut from the entry when a snippet is needed (`start`, `length`). So clearing an entry's journal text leaves no copy here.
- **Hard deletes:** this is a cache. Deleting rows is what SEM-4 requires.
- Migration test 9 → 10: data unchanged, table present and empty.

### 2.2 Settings

| Key | Default | Meaning |
| --- | --- | --- |
| `ai.embed_model` | `''` | The chosen search model (SEM-1) |

### 2.3 Repository

```ts
interface JournalChunkRepository {
  forModel(model: string): Promise<StoredChunk[]>;              // id, entryId, seq, start, length, vector, dims
  hashes(entryId: UUID, model: string): Promise<Map<number, string>>;   // seq → content_hash
  replace(entryId: UUID, model: string, chunks: NewChunk[]): Promise<void>;   // one transaction
  removeEntry(entryId: UUID): Promise<void>;
  removeAll(): Promise<void>;
  removeOtherModels(model: string): Promise<void>;
  pending(model: string, limit: number): Promise<UUID[]>;   // indexable entries with no or stale chunks
  count(model: string): Promise<{ ready: number; total: number }>;
}
```

- `pending` and `count` take only **indexable** entries: live, `keep_from_ai = 0`. "Stale" means the entry's `updated_at` is after its newest chunk's `created_at`.
- **The privacy sweep** (V1.4.0: journal delete, `setKeepFromAi(true)`, import) also deletes the entry's chunks, in the same transaction. Turning journal access off calls `removeAll()`.
- The repository is reachable only through `companionJournal`'s `Pick<Repositories, 'journal' | 'search' | 'journalChunks'>` (NFR-52, NFR-57).

## 3. The embedding model

- **Rust:** `embed(model, inputs: string[], request_id) → { vectors: f32[][] }` in `core/src/ai.rs`, a non-streaming `POST /api/embed` through the same `post(path, body)` helper, with the `local_only` cloud-model refusal (#191) and a request ID for `ai_cancel`. Batches up to 16 inputs. 60 s timeout.
- **Platform:** `ai.embed(model, inputs, signal): Promise<number[][]>`; the fake returns deterministic vectors (e.g. a hash of the words into 64 dims), so tests can check similar-vs-different.
- **Telling models apart (SEM-1):** `status()` asks `/api/show` for each model's `capabilities` (`"completion"`, `"embedding"`) and caches it by model digest. Chat pickers list `completion`; search pickers list `embedding`. If an Ollama version doesn't report capabilities, a model whose family or name contains `embed` (e.g. `nomic-bert`, `nomic-embed-text`) counts as embedding, everything else as chat.
- **Recommended:** `RECOMMENDED_EMBED_MODELS = [{ name: 'nomic-embed-text', download: '~270 MB', note: 'Small and fast' }]`, checked against the Ollama library at release.
- **Status** for search: Ready · No search model · Search model missing (as AI-2's rows).

## 4. Domain

### 4.1 Chunks and vectors

- `chunkEntry(title, body)`: the text is `title + "\n\n" + body`, split at blank lines into paragraphs. Paragraphs are packed into chunks of up to ~1,000 characters. A paragraph longer than that is split at sentence ends, then at 1,000 characters. Chunks don't overlap. Empty entries have no chunks.
- `contentHash(text)`: SHA-256 hex (`crypto.subtle`), so unchanged chunks are skipped (SEM-3).
- `encode(Float32Array) / decode(string)`, `cosine(a, b)`, `topK(query, vectors, k, threshold)`: plain loops over `Float32Array`s. Vectors are normalised once when decoded, so cosine is a dot product.
- **In memory:** the index for the chosen model is decoded once into one `Float32Array` (chunks × dims), with a parallel array of `{ entryId, seq, start, length }`. It's held by the indexer, updated as entries are re-indexed, and dropped when the index is cleared or the model changes. 6,000 × 768 × 4 bytes ≈ 18 MB.

### 4.2 Search (`meaningSearch(query, filters)`)

1. Embed the query (2 s limit, SEM-6).
2. `topK` over the in-memory index with **threshold 0.55** (a constant, tuned on the made-up journal at build time; reported in the PR), best chunk per entry, and 20 candidates.
3. Drop entries kept from the companion or deleted since (a cheap ID check against the repository), and entries outside the search's filters (one SQL query over the candidate IDs with the filters' date, category and tag conditions).
4. Return at most 5 `{ entryId, similarity, start, length }`. The snippet is re-cut from the entry's current text.

`SearchProvider` runs it alongside word search and shows the section when it returns. Its results never delay the word results.

### 4.3 Indexer (`src/app/journalIndexer.ts`)

A module object created in `App`, like the ask runner, with `subscribe`/`getSnapshot` for progress:

- **Runs when** `ai.enabled && ai.journal_access && ai.embed_model` is ready (status check). Otherwise it pauses and reports why.
- **Loop:** `pending(model, 8)` → for each entry, `chunkEntry` → compare hashes → embed the changed chunks in one batch → `replace`. Then wait 250 ms (NFR-56). Before each batch it waits for idle time (`requestIdleCallback`, with a 2 s fallback). It stops at once when paused, or when the app closes (`onAppClose`).
- **Entry edits:** the journal's save path notifies the indexer, which re-queues the entry 30 s after its last change (SEM-3).
- **Model change:** `removeOtherModels(newModel)` → full rebuild.
- **Journal access off:** `removeAll()` and drop the in-memory index, at once (SEM-4).
- **Import:** after an import completes, the indexer restarts (pending finds everything).

### 4.4 Privacy (SEM-8, NFR-57)

- `companionJournal` (V1.4.0 §4.5) becomes a small module exposing `excerpts(q)`, `meaningSearch(query, filters)` and `indexBatch()`. It stays the only code given the journal, search and chunk repositories, and it checks journal access first in each.
- Tests: with access off, and separately with an entry kept, a full index run plus a search plus an ask through the fake platform record **no** `embed` or `chat` request containing that entry's words, and `journal_chunks` holds no rows for it.

### 4.5 Ask (SEM-7)

`excerpts(q)`: the meaning candidates for the question text (as §4.2, within the resolved period) plus the V1.4.0 word matches. They're merged by entry, ordered by the best of (similarity, or 1.0 for a word match in the title, or 0.8 in the body), and cut to 5. A meaning excerpt is its chunk, cut by `excerptAround` (with no tokens, from the chunk start).

## 5. UI

### 5.1 Settings → AI

```text
Model          [ qwen2.5:3b (1.9 GB) ▾ ]                   [ Download a model ]
Search model   [ nomic-embed-text (274 MB) ▾ ]             [ Download a search model ]
               Search by meaning: 1,240 of 3,000 entries ready
               (or: Ready · Paused: journal access is off · Paused: Ollama isn't running)
Journal        [x] Let the companion read my journal
                   Entries marked "Keep from companion" are never read.
                   This also lets Life DB search your journal by meaning.
               [ Clear search index ]
```

- Progress is a `<progress>` with its text, updated through the indexer's snapshot. *Clear search index* asks first.

### 5.2 Search popover

```text
Journal
  Rough week at work            Nov 12   …everything piled up and I couldn't…
Similar in meaning
  Sunday                        Oct 3    I kept thinking there was too much to do…
  Before the move               Aug 20   Lists on lists. I don't know where to start…
```

- The heading is a real heading; results are links like the others. No `<mark>`: snippets show the start of the matching chunk.

## 6. Testing

- **Migration 9 → 10.**
- **Rust:** `embed` request and parsing, batching, `local_only` refusal, cancel; the capabilities lookup and the name fallback.
- **`chunks.test.ts`:** paragraphs, long paragraphs, sentence splits, empty entries, offsets that re-cut the right text.
- **`vectors.test.ts`:** encode/decode round trip, normalisation, cosine, `topK` with the threshold and one best chunk per entry.
- **Repository:** `pending` (new, stale, kept, deleted), `replace` atomic, `count`, the privacy sweep deleting chunks, `removeAll`.
- **Indexer:** pauses and resumes on each condition, skips unchanged chunks, re-queues after edits (with fake timers), rebuilds on model change, clears on access off, stops on close.
- **NFR-57** privacy tests (§4.4).
- **Components:** Settings rows and progress, model pickers filtered by capability, *Clear search index*; the Search section (shown, hidden, deduplicated, filtered, "still learning"); Ask excerpts merged.
- **Perf:** NFR-55 `topK` over 6,000 × 768 under 50 ms; NFR-56 typing and page opens during indexing.
- **Manual** (needs Ollama): download `nomic-embed-text`, index the made-up journal, try three meaning searches, and turn journal access off and check the table is empty.

## 7. Open questions

- **Threshold 0.55** is a starting point. The developer reports the value that works on the made-up journal, and the spec is updated.
- **Base64 text vectors** follow from `SqlDriver`'s parameter types. If the developers prefer adding binary parameters to the driver, that's fine: record it.
