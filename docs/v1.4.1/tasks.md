# Life DB V1.4.1 — Tasks

> Requirements: [`requirements.md`](./requirements.md) · Design: [`design.md`](./design.md)
>
> Each task lists the requirement IDs it satisfies in brackets. Phases continue V1.4.0's numbering and are ordered by dependency. Each one ends with a **✅ Done when** check.

## Release plan

V1.4.1 ships as **app version 1.4.1** through the updater. It has a data migration (schema version 10, `0010_journal_chunks.sql`) and **no** export format change (the index isn't exported).

| Phases | Contents |
| --- | --- |
| 76 | Embeddings: Rust, platform, model lists, data |
| 77 | Index: chunks, vectors, indexer, privacy |
| 78 | Search and Ask by meaning; Settings |
| 79 | Release |

Two tracks, as in V1.4.0:
- **Track A:** 76.5 (test copy) first, then 76.1, 76.2 (Rust, platform, model kinds), then 78.3 (Settings).
- **Track B:** 76.3 and 77 (data, pure parts, indexer, `companionJournal`), then 78.1, 78.2 and 78.5; 77.4 (recheck) is Track A's, after 77.3.
- **The lead:** 76.4, 78.4 and 79.

---

## Phase 76 — Embeddings

- [x] 76.1 Rust `ai_embed` on `/api/embed` with `local_only`, cancel and vector checks; `AiModel.digest` from `/api/tags` (`kind` is already in 1.4.0, #195). Rust tests. [SEM-1, SEM-8, NFR-51]
- [x] 76.2 `platform.ai.embed` with groups of 16, and the fake with vectors set by tests; chat and search model lists split by kind (the `aiState` chat-only auto-choice is already in 1.4.0); `RECOMMENDED_EMBED_MODELS` with prefixes and threshold; MB sizes; search status. [SEM-1, AI-3]
- [x] 76.3 `0010_journal_chunks.sql` (chunks and index state), `ai.embed_model`, `JournalChunkRepository`, the privacy sweep deleting chunks and state. Migration and repository tests. [SEM-2, SEM-4]

- [x] 76.5 **Test copy, first:** `tauri.test.conf.json`, `npm run tauri:test`, the keyring service and updater by identifier, the debug-build guard, `isTestCopy`, the navigation band, the Updates text, *Fill with made-up data*, and the workflow note. Tests. Done first so the rest of V1.4.1 can be tried live. [DIST-7]
- [x] 76.4 Perf tests use one shared helper: the median of three timings, and one retry on a miss. Single-shot steps in `screens.perf.test.tsx` (budgets save, many linked goals) move to it. [NFR-58]

**✅ Done when:** with Ollama, the app lists chat and search models apart and embeds a batch of text; chunks are deleted when their entry is deleted or kept.

---

## Phase 77 — Index

- [x] 77.1 `chunks.ts` and `vectors.ts` (pure). Unit tests and the `topK` perf test. [SEM-2, NFR-55]
- [x] 77.2 `journalIndexer` in `main.tsx`: conditions, `setTimeout` pacing, state rows (empty and unchanged entries finish), wake 30 s after edits, model and digest change (on start and model change only), access off, import clears and rebuilds, close. Tests with fake timers. [SEM-3, SEM-4, SEM-9, NFR-56]
- [x] 77.3 `companionJournal` owns the in-memory index and grows `indexBatch`, `dropIndex` and `meaningSearch` (kept or deleted entries leave memory at once), still the only journal reader; NFR-57 privacy tests. [SEM-8, NFR-57]
- [x] 77.4 The **recheck** in `meaningSearch`: the 10 candidates least similar first, best chunk cut to 200 characters, the tested prompt and schema through `ai.route` with the chosen chat model, answer parsing, the floor and margin fallback, the 2 s limit without cancelling, a new search cancelling, *Checking…*; no recheck in Ask; NFR-57 covers `route`. Tests with the fake. [SEM-5, SEM-6, SEM-8, NFR-57]

**✅ Done when:** the made-up journal indexes in the background with progress, and no request or row exists for an entry kept from the companion.

---

## Phase 78 — Search, Ask and Settings

- [x] 78.1 Search: *Similar in meaning* (threshold, dedupe, filters, stop waiting at 2 s without cancelling, "still learning"). Component tests. [SEM-5, SEM-6, SRCH-2]
- [x] 78.2 Ask: meaning excerpts for journal questions with words only, 2 s cap, merged after word matches, ties newest first. Tests. [SEM-7, AI-16]
- [x] 78.3 Settings → AI: search model, download, progress, *Clear search index*, journal access hint. Component tests and axe. [SEM-1, SEM-3, SEM-4, AI-1, AI-14]
- [x] 78.5 `periodSummary` and the runner putting it first for period questions; the prompt says the line is shown. Tests. [AI-19]
- [ ] 78.6 More dates read from the question: "my / the / this weekend" and single dates (design §4.7). Tests. [AI-9]
- [ ] 78.4 Perf: typing and page opens during indexing, with a fake embed that has a delay (NFR-56). Report the threshold tuned with prefixes on. [NFR-55, NFR-56]

**✅ Done when:** with a real local model, "times I felt overwhelmed" finds entries that never use the word, in Search and in Ask, and turning journal access off empties the index.

---

## Phase 79 — V1.4.1 release

- [ ] 79.1 Version 1.4.1 and `RELEASE_NOTES.md` (search by meaning, needs journal access and a search model); an upgrade test from 1.4.0 (schema 9 → 10); the search model's licence checked (design §3); the manual checks in design §6 listed in the PR, done in the test copy; the merge to `main` releases it. [DIST-2, DIST-3]

**✅ Done when:** 1.4.1 is published.

---

## Requirement coverage

| Area | Requirements | Phases |
| --- | --- | --- |
| Model and index | SEM-1..4 | 76, 77, 78 |
| Search by meaning | SEM-5, SEM-6 | 78 |
| Ask uses meaning | SEM-7 | 78 |
| Privacy and export | SEM-8, SEM-9 | 76, 77 |
| Period summary line | AI-19 | 78 |
| Test copy | DIST-7 | 76 |
| Changed earlier requirements | AI-1, AI-3, AI-9, AI-14, AI-16, SRCH-2 | 76, 78 |
| Non-functional | NFR-55..58 (plus earlier NFRs) | 76, 77, 78 |
