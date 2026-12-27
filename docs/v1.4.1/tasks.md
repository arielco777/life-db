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

Phases 76 and 77's pure parts (`chunks.ts`, `vectors.ts`) can run in parallel, as in V1.4.0's two tracks.

---

## Phase 76 — Embeddings

- [ ] 76.1 Rust `ai_embed` on `/api/embed` with `local_only`, cancel and vector checks; `AiModel.kind` and `digest` from `/api/tags` capabilities, with the name fallback. Rust tests. [SEM-1, SEM-8, NFR-51]
- [ ] 76.2 `platform.ai.embed` with groups of 16, and the fake with vectors set by tests; chat and search model lists split by kind; `aiState` auto-choice takes chat models only; `RECOMMENDED_EMBED_MODELS` with prefixes and threshold; MB sizes; search status. [SEM-1, AI-3]
- [ ] 76.3 `0010_journal_chunks.sql` (chunks and index state), `ai.embed_model`, `JournalChunkRepository`, the privacy sweep deleting chunks and state. Migration and repository tests. [SEM-2, SEM-4]

**✅ Done when:** with Ollama, the app lists chat and search models apart and embeds a batch of text; chunks are deleted when their entry is deleted or kept.

---

## Phase 77 — Index

- [ ] 77.1 `chunks.ts` and `vectors.ts` (pure). Unit tests and the `topK` perf test. [SEM-2, NFR-55]
- [ ] 77.2 `journalIndexer`: conditions, batches with idle waits, hashes, state rows (empty and unchanged entries finish), 30 s re-queue, model change and digest change, access off, import, close. Tests with fake timers. [SEM-3, SEM-4, NFR-56]
- [ ] 77.3 `companionJournal` grows `indexBatch` and `meaningSearch`, still the only journal reader; NFR-57 privacy tests. [SEM-8, NFR-57]

**✅ Done when:** the made-up journal indexes in the background with progress, and no request or row exists for an entry kept from the companion.

---

## Phase 78 — Search, Ask and Settings

- [ ] 78.1 Search: *Similar in meaning* (threshold, dedupe, filters, stop waiting at 2 s without cancelling, "still learning"). Component tests. [SEM-5, SEM-6, SRCH-2]
- [ ] 78.2 Ask: excerpts merged from meaning and words. Tests. [SEM-7, AI-16]
- [ ] 78.3 Settings → AI: search model, download, progress, *Clear search index*, journal access hint. Component tests and axe. [SEM-1, SEM-3, SEM-4, AI-1, AI-14]
- [ ] 78.4 Perf: typing and page opens during indexing (NFR-56). Report the threshold tuned with prefixes on. [NFR-55, NFR-56]

**✅ Done when:** with a real local model, "times I felt overwhelmed" finds entries that never use the word, in Search and in Ask, and turning journal access off empties the index.

---

## Phase 79 — V1.4.1 release

- [ ] 79.1 Version 1.4.1 and `RELEASE_NOTES.md` (search by meaning, needs journal access and a search model); an upgrade test from 1.4.0 (schema 9 → 10); the manual checks in design §6 listed in the PR; the merge to `main` releases it. [DIST-2, DIST-3]

**✅ Done when:** 1.4.1 is published.

---

## Requirement coverage

| Area | Requirements | Phases |
| --- | --- | --- |
| Model and index | SEM-1..4 | 76, 77, 78 |
| Search by meaning | SEM-5, SEM-6 | 78 |
| Ask uses meaning | SEM-7 | 78 |
| Privacy and export | SEM-8, SEM-9 | 76, 77 |
| Changed earlier requirements | AI-1, AI-3, AI-14, AI-16, SRCH-2 | 76, 78 |
| Non-functional | NFR-55..57 (plus earlier NFRs) | 77, 78 |
