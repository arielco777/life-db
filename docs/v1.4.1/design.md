# Life DB V1.4.1 — Design

> Requirements: [`requirements.md`](./requirements.md) · Tasks: [`tasks.md`](./tasks.md)
> Builds on: [V1.4.0 design](../v1.4.0/design.md) (Rust client, platform `ai`, `companionJournal`, ask runner, privacy sweep)

## 1. Overview

```text
Settings → AI        + Search model · download · index progress · Clear search index
Search popover       + "Similar in meaning" (journal)
Ask                  companionJournal: words + meaning
        │
src/app/journalIndexer.ts    background indexer (module object, like the ask runner, in main.tsx);
                             holds no journal data: calls indexBatch() / dropIndex()
src/features/ask/companionJournal.ts   still the ONLY code given journal + search repos; owns the
                                       in-memory index, indexes batches, serves meaning search
src/domain/services/ai/
  chunks.ts      chunkEntry(title, body) → Chunk[] (pure)
  vectors.ts     encode/decode base64 float32, cosine, topK (pure)
        │
platform.ai.embed(model, inputs, signal)  ──▶  Rust: core/src/ai.rs embed() ──▶ 127.0.0.1:11434/api/embed
JournalChunkRepository · migration 0010_journal_chunks.sql (journal_chunks, journal_index_state; schema 10) · no export change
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

-- One row per indexed entry, written even when it has no chunks (empty entry) or none changed,
-- so "pending" always empties and progress reaches the total.
CREATE TABLE journal_index_state (
  entry_id      TEXT NOT NULL REFERENCES journal_entries(id),
  model         TEXT NOT NULL,
  model_digest  TEXT NOT NULL,              -- Ollama's digest of the model that made the vectors
  indexed_at    TEXT NOT NULL,
  PRIMARY KEY (entry_id, model)
);
```

- **Text, not BLOB:** `SqlDriver` binds only strings, numbers and null, so vectors are base64 text. 768 float32 values are about 4 KB of text; 6,000 chunks are about 24 MB, loaded once per session (§4.1).
- The chunk's text isn't stored: it's re-cut from the entry when a snippet is needed (`start`, `length`). So clearing an entry's journal text leaves no copy here.
- **Hard deletes:** this is a cache. Deleting rows is what SEM-4 requires. Both tables are always cleared together.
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
  replace(entryId: UUID, model: string, digest: string, chunks: NewChunk[]): Promise<void>;
      // one transaction: chunks replaced (unchanged ones kept) and the state row written, even with no chunks
  removeEntry(entryId: UUID): Promise<void>;
  removeAll(): Promise<void>;
  removeOtherModels(model: string): Promise<void>;
  pending(model: string, limit: number): Promise<UUID[]>;   // indexable entries with no or stale chunks
  count(model: string): Promise<{ ready: number; total: number }>;
}
```

- `pending` and `count` take only **indexable** entries: live, `keep_from_ai = 0`. Pending means no state row for the model, or the entry's `updated_at` is after the row's `indexed_at`. Ready means a state row that isn't stale.
- **The privacy sweep** (V1.4.0: journal delete, `setKeepFromAi(true)`, import) also deletes the entry's chunks **and state row**, in the same transaction. Turning journal access off calls `removeAll()`.
- The repository is reachable only through `companionJournal`'s `Pick<Repositories, 'journal' | 'search' | 'journalChunks'>` (NFR-52, NFR-57).

## 3. The embedding model

- **Rust:** `ai_embed(model, inputs: string[], request_id) → { vectors: f32[][] }` in `core/src/ai.rs`, a non-streaming `POST /api/embed` through the same `post(path, body)` helper, with the `local_only` cloud-model refusal (#191) and a request ID for `ai_cancel`. 60 s timeout. Rust checks that there's one vector per input and that all have the same length.
- **Platform:** `ai.embed(model, inputs, signal): Promise<number[][]>`. **`tauriPlatform` splits** the inputs into groups of 16 and sends one `ai_embed` per group, each with its own request ID. The vectors reach JS as `number[][]` and are encoded to base64 there. The fake lets tests **set vectors for given texts** (as `aiRoutes` and `aiAnswers` do), so a test can make two texts with no shared words similar.
- **Telling models apart (SEM-1):** `/api/tags`, which `status()` already calls, returns each model's `capabilities` and `digest`. `AiModel.kind: 'chat' | 'embedding'` is already worked out from them in 1.4.0 (#195) (`embedding` in capabilities → embedding). If an Ollama version leaves capabilities out, a model whose family or name contains `embed` (e.g. `nomic-bert`, `nomic-embed-text`) counts as embedding, everything else as chat. `AiModel` also carries `digest`. Chat pickers list `chat` models; search pickers list `embedding` ones. **`aiState`'s automatic chat model choice** (no model chosen → the first) takes the first *chat* model, never an embedding one.
- **Recommended:**
  ```ts
  RECOMMENDED_EMBED_MODELS = [{
    name: 'nomic-embed-text:latest', download: '274 MB', note: 'Small and fast',
    documentPrefix: 'search_document: ', queryPrefix: 'search_query: ', threshold: 0.55,
  }]
  ```
  The name includes `:latest`, because Ollama lists an untagged pull that way and models are compared by exact name. Checked against the Ollama library at release.
- **Licence check (79.1):** read the licence file Ollama downloads with the recommended search model and confirm it allows personal, non-research use, as was done for the chat models in 1.4.0. If it doesn't fit, pick another small embedding model with an open licence (and its own prefixes and threshold).
- **Task prefixes:** some embedding models expect texts marked as documents or queries (nomic: `search_document: ` and `search_query: `). `companionJournal` adds the chosen model's prefixes before calling `embed`. Models not in the recommended list get no prefix.
- **Threshold per model:** the similarity threshold is stored with each recommended model and tuned with prefixes on (78.4). Other models use 0.55.
- **Sizes:** `modelSize()` gains an MB form below 1 GB ("274 MB", not "0.3 GB").
- **Status** for search: Ready · No search model · Search model missing (as AI-2's rows).

## 4. Domain

### 4.1 Chunks and vectors

- `chunkEntry(title, body)`: the text is `title + "\n\n" + body`, split at blank lines into paragraphs. Paragraphs are packed into chunks of up to ~1,000 characters. A paragraph longer than that is split at sentence ends, then at 1,000 characters. Chunks don't overlap. Empty entries have no chunks.
- `contentHash(text)`: SHA-256 hex (`crypto.subtle`), so unchanged chunks are skipped (SEM-3).
- `encode(Float32Array) / decode(string)`, `cosine(a, b)`, `topK(query, vectors, k, threshold)`: plain loops over `Float32Array`s. Vectors are normalised once when decoded, so cosine is a dot product.
- **In memory:** the index for the chosen model is decoded once into one `Float32Array` (chunks × dims), with a parallel array of `{ entryId, seq, start, length }`. It's **owned by `companionJournal`** (never the indexer, so journal-derived data stays inside the one guarded module), updated as entries are re-indexed, and dropped when the index is cleared or the model changes. An entry that's deleted or kept from the companion is removed from memory at once, as well as from the table. 6,000 × 768 × 4 bytes ≈ 18 MB.

### 4.2 Search (`meaningSearch(query, filters)`)

1. Embed the query, with the model's query prefix. **After 2 s Search stops waiting** and shows word matches only, but the request isn't cancelled: the first search may be loading the model into Ollama, and cancelling could stop the load so every first search times out. A late vector is dropped.
2. `topK` over the in-memory index with the model's **threshold** (§3), best chunk per entry, and 20 candidates.
3. Drop entries kept from the companion or deleted since (a cheap ID check against the repository, which also removes them from memory), and entries outside the search's filters (one SQL query over the candidate IDs with the filters' date, category and tag conditions).
4. Return at most 5 `{ entryId, similarity, start, length }`. The snippet is re-cut from the entry's current text.

`SearchProvider` runs it alongside word search and shows the section when it returns. Its results never delay the word results.

### 4.3 Indexer (`src/app/journalIndexer.ts`)

A module object created like the ask runner, in `main.tsx` (one per `Repositories`, inside `QueryClientProvider`), with `subscribe`/`getSnapshot` for progress. It holds no journal data. It calls `companionJournal`'s `indexBatch()` and `dropIndex()`:

- **Runs when** `ai.enabled && ai.journal_access && ai.embed_model` is ready (status check). Otherwise it pauses and reports why.
- **Loop:** `indexBatch()` takes `pending(model, 8)` → for each entry, `chunkEntry` → compare hashes → embed the changed chunks in one batch → `replace`. Then the indexer waits 250 ms (NFR-56). Pacing is `setTimeout`; `requestIdleCallback` is used where present (only Windows' WebView2 has it, not WebKit on Linux and macOS). It stops at once when paused, or when the app closes (`onAppClose`).
- **Entry edits:** an edited entry is already pending (`updated_at > indexed_at`). The journal's save path only **wakes** the indexer, 30 s after the last change (SEM-3).
- **Model change:** `removeOtherModels(newModel)` → full rebuild.
- **Same name, new model:** when the indexer starts and when the model changes (not on every status poll), if the chosen model's `digest` differs from the digest in the index's state rows, vectors aren't comparable any more, so the indexer clears the index for that model and rebuilds it. While Ollama isn't running, the index is left alone.
- **Journal access off:** `removeAll()` and drop the in-memory index, at once (SEM-4).
- **Import clears the index:** an imported entry can come back with different text and an *older* `updated_at` than the index's `indexed_at`, so it would never look pending. The import transaction calls `removeAll()` (alongside the V1.4.0 privacy sweep), and the indexer then rebuilds everything.

### 4.4 Privacy (SEM-8, NFR-57)

- `companionJournal` (V1.4.0 §4.5) becomes a small module exposing `excerpts(q)`, `meaningSearch(query, filters)` and `indexBatch()`. It stays the only code given the journal, search and chunk repositories, and it checks journal access first in each.
- Tests: with access off, and separately with an entry kept, a full index run plus a search plus an ask through the fake platform record **no** `embed` or `chat` request containing that entry's words, and `journal_chunks` holds no rows for it.

### 4.5 Ask (SEM-7)

`excerpts(q)`: the V1.4.0 word matches, plus, **only for `journal` questions whose route has `words`**, the meaning candidates for the question text (as §4.2, within the resolved period, with the same 2 s cap). Embedding a question loads a second model into Ollama, which on small graphics cards swaps the chat model out and back and costs seconds, so other question types don't do it.

They're merged by entry, ordered by the best of (similarity, or 1.0 for a word match in the title, or 0.8 in the body), ties newest first, and cut to 5. In practice nomic's similarities rarely exceed 0.8, so **word matches nearly always come first and meaning fills the rest**. A meaning excerpt is its chunk, cut by `excerptAround` (with no tokens, from the chunk start).

### 4.6 Period summary line (AI-19)

- `periodSummary(facts, period): { text: string; sourceNumbers: number[] } | null` in `src/domain/services/ai/periodSummary.ts` (pure). It uses the period facts' figures in their source order: the dates (with the existing date-range helper), then up to 4 figures as short sentences, each with its `[n]`. It returns `null` with no figures.
- The ask runner puts it first in the answer as **its own paragraph**, before the model's streamed text, and saves it as part of the answer. The citations link like the model's. The answer prompt tells the model the line is already shown, so it can go straight to explaining (no repeating the figures).
- Only for `type: 'period'`. Other types are unchanged.
- Tests: the line for a weekend with sleep and mood, the line with one figure, no line with none, citation numbers matching the sources, and the runner putting it first.

## 4b. Test copy (DIST-7)

Everything the app stores is under Tauri's `app_data_dir()` / `app_log_dir()` / the webview's data folder, which all follow the **identifier**. The device key is in the OS keyring under service `life-db`, account `device-key` (`src-tauri/src/lib.rs`). So the test copy needs a different identifier and a different keyring service; nothing else moves.

| | Real app | Test copy |
| --- | --- | --- |
| Identifier | `com.lifedb.app` | `com.lifedb.app.dev` |
| Product name / window title | Life DB | Life DB Test / "Life DB (test copy)" |
| Keyring service | `life-db` | `life-db-test` |
| Updater | on | not registered; UI says off |
| Made-up data | – | Settings → About |

- **Config:** `src-tauri/tauri.test.conf.json`, merged over `tauri.conf.json` with Tauri's `--config` (identifier, product name, window title, `createUpdaterArtifacts: false`).
- **Scripts:** `npm run tauri:test` → `tauri dev --config src-tauri/tauri.test.conf.json`; `npm run tauri:test:build` → `tauri build --debug --no-bundle --config …` for a test build without the dev server.
- **Rust:** `fn is_test_copy(app) -> bool { app.config().identifier.ends_with(".dev") }`. The keyring service comes from it (`KEYRING_SERVICE` / `KEYRING_SERVICE_TEST`). The updater plugin is registered only when it's false. **Guard:** in a debug build (`cfg!(debug_assertions)`), if it's false, the app shows a one-line error window ("Development runs must use the test copy: npm run tauri:test") and opens nothing: no database, no keyring. Release builds don't check (CI builds them from the real config).
- **Platform:** `platform.isTestCopy(): Promise<boolean>` (a new `app_is_test_copy` command); the fake returns false unless a test sets it. The band in the navigation and the Settings → Updates text read it.
- **Made-up data:** `src/dev/sampleData.ts` builds a small history (about a year: 6 habits, 3 goals, 60 journal entries, two accounts with a few months of money) through the **repositories**, not SQL, so it follows today's rules. It's loaded with a dynamic `import()` only when `isTestCopy()` is true, and *Fill with made-up data* is enabled only while the database is empty. It never runs in the real app: the button isn't rendered there, and the function refuses unless `isTestCopy()`.
- **Docs:** `docs/WORKFLOW.md` (or the developer notes) says to use `npm run tauri:test` for every live run, and that the real app's data and keyring are never touched in development.
- **Tests:** Rust: the keyring service and updater by identifier, and the debug guard. Config: the test config's identifier ends with `.dev`, and the real one doesn't (a test reads both files). UI: the band and the Updates text with the fake set to a test copy; *Fill with made-up data* only there and only when empty. `network.test.ts` is unchanged (the test copy has the same CSP).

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
- **Perf retry (NFR-58):** one shared helper in the perf tests' setup, used by every timing assertion: time the step three times and take the median; on a miss, do that once more; both medians are printed. Steps in `tests/screens.perf.test.tsx` timed only once today (e.g. the budgets Overview after a save: 649 ms against 600 once, 27–47 ms in 12 other runs; the expanded day with many linked goals: 473 ms against 300) move to it. No change to limits.
- **Perf:** NFR-55 `topK` over 6,000 × 768 under 50 ms; NFR-56 typing and page opens during indexing.
- **Manual** (needs Ollama): download `nomic-embed-text`, index the made-up journal, try three meaning searches, and turn journal access off and check the table is empty.

## 7. Open questions

- **Threshold 0.55** is a starting point. The developer reports the value that works on the made-up journal, with prefixes on, and the spec is updated.
- **Base64 text vectors** follow from `SqlDriver`'s parameter types. If the developers prefer adding binary parameters to the driver, that's fine: record it.
