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

- **Text, not BLOB:** `SqlDriver` binds only strings, numbers and null, so vectors are base64 text. 1,024 float32 values are about 5.5 KB of text; 6,000 chunks are about 33 MB, loaded once per session (§4.1).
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
    name: 'mxbai-embed-large:latest', download: '669 MB', note: 'English',
    documentPrefix: '', queryPrefix: 'Represent this sentence for searching relevant passages: ',
    floor: 0.47, margin: 0.07,
  }]
  ```

  1,024 dimensions, Apache 2.0 (read from the licence file Ollama downloads), English only. It reads 512 tokens per input, so ~1,000-character chunks fit. **Chosen from two live comparisons** (Track A, 60 made-up entries, 14 related and 7 unrelated searches, an 8 GB graphics card; the user's decision. Earlier spec versions recommended `nomic-embed-text`):

  | | nomic-embed-text | mxbai-embed-large | bge-m3 | qwen3-embedding:0.6b + recheck | qwen3-embedding:8b |
  | --- | --- | --- | --- | --- | --- |
  | First result right (of 14) | 7 | 11 | 8 | – | – |
  | Best related match above every unrelated search | 5 | 10 | 8 | – | – |
  | Shown right / wrong, alone | – | 22 / 20 | – | – | 17 / 7 (4.7 GB; doesn't fit beside the chat model on 8 GB) |
  | Shown right / wrong, with recheck | – | **23 / 8–11** (~0.8 s) | – | 19 / 7–9 | 21–24 / 8–14 (~6.5 s) |

  The name includes `:latest`, because Ollama lists an untagged pull that way and models are compared by exact name. Checked against the Ollama library at release.
- **Licence check (79.1):** read the licence file Ollama downloads with the recommended search model and confirm it allows personal, non-research use, as was done for the chat models in 1.4.0. If it doesn't fit, pick another small embedding model with an open licence (and its own prefixes and threshold).
- **Task prefixes:** some embedding models expect texts marked as documents or queries (mxbai: only queries, with `Represent this sentence for searching relevant passages: `). `companionJournal` adds the chosen model's prefixes before calling `embed`. Models not in the recommended list get no prefix.
- **Cutoff per model** (used when the recheck can't run): at least `floor`, and within `margin` of the search's best result, at most 5. Stored with each recommended model. Other models use floor 0.47 and margin 0.07.
- **Sizes:** `modelSize()` gains an MB form below 1 GB ("669 MB", not "0.7 GB").
- **Status** for search: Ready · No search model · Search model missing (as AI-2's rows).

## 4. Domain

### 4.1 Chunks and vectors

- `chunkEntry(title, body)`: the text is `title + "\n\n" + body`, split at blank lines into paragraphs. Paragraphs are packed into chunks of up to ~1,000 characters. A paragraph longer than that is split at sentence ends, then at 1,000 characters. Chunks don't overlap. Empty entries have no chunks.
- `contentHash(text)`: SHA-256 hex (`crypto.subtle`), so unchanged chunks are skipped (SEM-3).
- `encode(Float32Array) / decode(string)`, `cosine(a, b)`, `topK(query, vectors, k, threshold)`: plain loops over `Float32Array`s. Vectors are normalised once when decoded, so cosine is a dot product.
- **In memory:** the index for the chosen model is decoded once into one `Float32Array` (chunks × dims), with a parallel array of `{ entryId, seq, start, length }`. It's **owned by `companionJournal`** (never the indexer, so journal-derived data stays inside the one guarded module), updated as entries are re-indexed, and dropped when the index is cleared or the model changes. An entry that's deleted or kept from the companion is removed from memory at once, as well as from the table. 6,000 × 1,024 × 4 bytes ≈ 25 MB.

### 4.2 Search (`meaningSearch(query, filters)`)

1. Embed the query, with the model's query prefix. **After 2 s Search stops waiting** and shows word matches only, but the request isn't cancelled: the first search may be loading the model into Ollama, and cancelling could stop the load so every first search times out. A late vector is dropped.
2. `topK` over the in-memory index, best chunk per entry, 20 candidates, no cutoff yet.
3. Drop entries kept from the companion or deleted since (a cheap ID check against the repository, which also removes them from memory), and entries outside the search's filters (one SQL query over the candidate IDs with the filters' date, category and tag conditions). Keep the **10** closest.
4. **Recheck** (SEM-5) with the chosen chat model, if it's ready, through `platform.ai.route(model, messages, schema, signal)` (no new Rust): `/api/chat`, not streaming, `format` = the schema, temperature 0. One user message, no system message, the candidates **least similar first** (tested slightly better than best first: no unrelated search showed anything):

   ```text
   Someone searches their journal for: "{q}"

   Journal entries:

   [1] {title}

   {text}

   [2] …            (up to 10, one blank line between entries)

   Which of these entries are really about "{q}"? An entry can be about it without using the word. Leave out entries that are only loosely related. If none are, answer with an empty list. Answer with the numbers.
   ```

   Schema `{"type":"object","properties":{"entries":{"type":"array","items":{"type":"integer"}}},"required":["entries"]}`. `{text}` is the entry's best-matching chunk, cut to **200 characters** (about 640 tokens for the whole request). Measured in #221 (qwen2.5:7b, 8 GB card, ten entries padded to about 900 characters): 600 took about 3.5 s, past the 2 s limit nearly every time, and 200 about 1.5 s, with about the same results (17 right / 4 wrong at 600, 17 / 3 at 200, over 14 searches). An untitled entry uses its date as the title.

   Reading the answer: drop numbers outside 1..n and repeats; put the rest back in similarity order; at most 5. An empty list means no meaning results.

   **Known limit:** when what matters comes late in a long entry, the recheck drops most right entries at any cut, even with the whole text sent (5–6 right / 0 wrong, against 17 / 19 with no recheck). That test used artificial filler, so real journals may do better; 78.4 looks at it again. In that test it showed fewer entries, not wrong ones.
5. **Fallback** (no chat model ready, an error, a reply that doesn't fit the schema, or no answer by the 2 s limit, SEM-6): the candidates at or above the model's `floor` and within `margin` of the best, at most 5.
6. Return `{ entryId, similarity, start, length, checked: boolean }[]`. The snippet is re-cut from the entry's current text.

**Timing:** the 2 s limit covers the vector and the recheck together. At 2 s the recheck **isn't cancelled** (the chat model may be loading, about 7 s on an 8 GB card, and cancelling would repeat the load on every first search); its late answer is dropped and the fallback list shown. A **new search** (after the typing debounce) **does** cancel the previous recheck, so rechecks don't queue up.

`SearchProvider` runs it alongside word search and shows the section when it returns, with *"Checking…"* until then. Its results never delay the word results, and once shown they don't change.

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

- `companionJournal` (V1.4.0 §4.5) becomes a small module exposing `excerpts(q)`, `meaningSearch(query, filters)` and `indexBatch()`. It stays the only code given the journal, search and chunk repositories, and it checks journal access first in each. **The recheck is built inside `meaningSearch`**, so the only journal text sent to the chat model from Search comes from here, after the kept and deleted entries are dropped.
- Tests: with access off, and separately with an entry kept, a full index run plus a search plus an ask through the fake platform record **no** `embed`, `route` (recheck) or `chat` request containing that entry's words, and `journal_chunks` holds no rows for it.

### 4.5 Ask (SEM-7)

`excerpts(q)` (**no recheck** in Ask: the answer model reads the excerpts and can ignore loose ones, and it saves ~0.8 s per question): the V1.4.0 word matches, plus, **only for `journal` questions whose route has `words`**, the meaning candidates for **the route's `words`**, not the question text ("When did I write about…" is itself similar to entries about writing) (as §4.2, within the resolved period, with the same 2 s cap). Embedding a question loads a second model into Ollama, which on small graphics cards swaps the chat model out and back and costs seconds, so other question types don't do it.

They're merged by entry, ordered by the best of (similarity, or 1.0 for a word match in the title, or 0.8 in the body), ties newest first, and cut to 5. In practice embedding similarities rarely exceed 0.8 (mxbai's real matches are around 0.5–0.6), so **word matches nearly always come first and meaning fills the rest**. A meaning excerpt is its chunk, cut by `excerptAround` (with no tokens, from the chunk start). When meaning gives nothing, the order stays newest first, as in V1.4.0.

**Common words (AI-16):** for **every** question with words, also without a search model, common English words don't count as word matches unless nothing else is left (`topicWords`, `src/domain/services/ai/topicWords.ts`).

Measured in #226 (14 made-up questions, 60 made-up entries; right / wrong entries picked): words only, as in V1.4.0, 3 / 27; as first designed, 11 / 50; with the route's words and common words dropped, 22 / 21. The common words were chosen with these questions in view, so a real journal may do somewhat worse.

### 4.6 Period summary line (AI-19)

- `periodSummary(facts, ctx): { text: string; sourceNumbers: number[] } | null` in `src/features/ask/periodSummary.ts` (pure; in the feature folder because it uses the pages' own wording). It takes **no period**: the dates shown are the ones the figures cover, so they always match the sources. They're written in full in the user's date format (*"Aug 8, 2026 – Aug 9, 2026"*). Then up to 4 figures as short sentences, each with its `[n]`, in source order. It returns `null` with no figures.
- The ask runner puts it first in the answer as **its own paragraph**, before the model's streamed text, and saves it as part of the answer. The citations link like the model's. The answer prompt tells the model the line is already shown, so it can go straight to explaining (no repeating the figures). If the model's text still starts with the same line, that repeat is dropped.
- Only for `type: 'period'`. Other types are unchanged.
- Tests: the line for a weekend with sleep and mood, the line with one figure, no line with none, citation numbers matching the sources, and the runner putting it first.

### 4.7 More dates read from the question (AI-9)

`periodFromText` (V1.4.0 design §4, `periodText.ts`) also reads, against the logical today:

- **"my / the / this weekend":** asked Monday to Friday, the weekend just past (Saturday–Sunday). Asked on Saturday or Sunday, the current weekend, up to today.
- **Single dates:** "August 5", "Aug 5", "5th of August", "the 5th". A date later than today means the same day last year (or, for "the 20th", last month).
- **Not read as single dates, unchanged:** ranges and starts ("since August 5", "Aug 5–9") and several dates in one question. As before, when a month's name is written out the whole month is read ("since August 5" asked on Aug 14 gives Aug 1–14); with no phrase Life DB knows ("Aug 5–9"), the model's period counts.

As before, a period read from the question wins over the model's. Tests: each phrase on a weekday and on a weekend day, a future date moving back a year or a month, and the unchanged cases.

### 4.8 Feeling questions are journal questions (AI-10)

Built in #230, after "When did I feel overwhelmed?" was answered as a period question.

- **Route prompt:** the `journal` type also covers when the user felt, thought or experienced something, not only what they wrote.
- **Correction before resolve** (`journalRoute` in `resolve.ts`; `askRunner` calls it after `focusRoute` and before `resolve`, V1.4.0 design §4.2): if the model picks `period`, `what_changed` or `connections` but gives `words`, and the question **mentions no time**, the route becomes `journal`. It keeps the words and drops the model's period and any names. For `what_changed` and `connections`, only when the question names none of the user's habits (all of them, not only those the model listed). `none` is never corrected, so unrelated questions don't start searching the journal.
- **Mentions no time:** `periodFromText` finds nothing, **and** the question has no digit and no time word: today, tonight, yesterday, day(s), week(s), weekend(s), month(s), year(s), a weekday, a season or a month name. "May" isn't in the list, because it's also an ordinary word. The second part catches times `periodFromText` can't read, such as "Aug 5–9" or "on Monday"; the cost is that "The day I got lost" counts as mentioning a time.
- **Known limits:** some journal questions, such as "When did I last see an old friend?" or "The day I got lost", are still sorted as `period`.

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
Search model   [ mxbai-embed-large (669 MB) ▾ ]             [ Download a search model ]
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
- **Recheck:** prompt building (least similar first, 200-character cut, dates for untitled entries), answer parsing (out of range, repeats, empty), fallback on each failure and at 2 s, a late answer dropped, a new search cancelling the old recheck, no recheck without a ready chat model. Real models vary, so tests use the fake.
- **Perf:** NFR-55 `topK` over 6,000 × 1,024 under 50 ms; NFR-56 typing and page opens during indexing.
- **Manual** (needs Ollama): download `mxbai-embed-large`, index the made-up journal, try three meaning searches, and turn journal access off and check the table is empty.

## 7. Open questions

- **Floor 0.47 and margin 0.07** were tuned on the same small made-up set they were tested on. Expect weaker results on a real journal.
- **Other chat models:** only qwen2.5:7b was tested for the recheck.
- **Base64 text vectors** follow from `SqlDriver`'s parameter types. If the developers prefer adding binary parameters to the driver, that's fine: record it.
