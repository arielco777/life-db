# Life DB V1.4.2 — Tasks

> Requirements: [`requirements.md`](./requirements.md) · Design: [`design.md`](./design.md)
>
> Each task lists the requirement IDs it satisfies in brackets. Phases continue V1.4.1's numbering and are ordered by dependency. Each one ends with a **✅ Done when** check.

## Release plan

V1.4.2 ships as **app version 1.4.2** through the updater. **No data migration** and **no export format change**: the new settings are device settings in the existing settings table.

| Phases | Contents |
| --- | --- |
| 80 | Rust: key order, guard, connection, OpenAI-compatible backend, finding programs |
| 81 | Front end: settings, statuses, models, program names, identity |
| 82 | Release |

Two tracks, as before:
- **Track A:** 80 (Rust and platform).
- **Track B:** 81.1 (settings keys, `PROGRAMS`, clearing on change) and 81.4 (program names) at once, against the fake; then 81.2, 81.3 and 81.5 once 80.3 is on `dev`.
- **The lead:** 82.

---

## Phase 80 — Rust

- [x] 80.1 Schema key order kept (`serde_json` `preserve_order`), with a Rust test and the full test suites, and the routing test questions run again on Ollama with made-up data, results in the PR. `Connection`, the port guard (1024–65535, host exactly `127.0.0.1`), the key redacted from `Debug` and errors; Ollama's backend takes the connection. Rust tests; `network.test.ts` to the new rule. [AI-27, AI-18, AI-25, NFR-51]
- [ ] 80.2 `OpenAiBackend`: models and kinds by name, identity, route with `response_format` (and without `strict` on rejection), `ai.check(model)` (the structured-answer check, never called by the indexer), SSE chat (skipped chunks, thinking, errors mid-stream) with its token count, embeddings with the one-at-a-time retry and halving a single input that's too large, kinds by `output_modalities`, error kinds `needs_key`, `loading`, `no_structured`. Mock-server tests. [AI-22, AI-23, AI-24, SEM-3, NFR-60]
- [ ] 80.3 `ai_find_programs` (four ports, no key, 401 listed); the platform service and fake pass the connection; `AiStatus.program` and the new states. Tests. [AI-21, AI-22]

- [ ] 80.4 The model's dates for ranges, several dates or months, and parts of a month: `leavesPeriodToModel` in `periodText.ts`, its use in `askRunner.ts`, the fallback to the month. Tests. [AI-28, AI-9]

**✅ Done when:** against mock servers, Life DB lists models, routes, streams and embeds through the OpenAI-compatible backend, and refuses any host but `127.0.0.1`; on Ollama, schemas reach the model in the written order.

---

## Phase 81 — Front end

- [x] 81.1 `ai.program`, `ai.port`, `ai.api_key` (device settings, not exported; export test); `PROGRAMS`; changing program or port clears models, key and index in order (indexer `clear()`); status and meaning query keys include program and port. Tests. [AI-20, AI-25]
- [ ] 81.2 `useAiStatus`/`aiState` by program: statuses and texts (loading, needs a key, checking, can't give structured answers), `ai.check` called only from here, no downloads outside Ollama, the models hint, choosing a model by itself only when safe, search models from the program with their settings. Tests. [AI-2, AI-3, AI-22, AI-23, AI-24, SEM-1]
- [ ] 81.3 Settings → AI (`AiPage.tsx`): *AI program*, *Port*, *Look for AI programs*, *Access key*, the AI-26 note, llama.cpp's router mode message; About's new statement. Component tests and axe. [AI-1, AI-20, AI-21, AI-24, AI-25, AI-26, DIST-5]
- [x] 81.4 Program names in Ask's errors, `AiStatusNote` and the indexer (`program_not_running`, `waitingOnProgram`); Ask's texts for the new error kinds. Tests. [AI-22]
- [ ] 81.5 Indexer: rebuild on an identity change for every program, and on a vector length change (a chunk while indexing, or a query: `meaningSearch` returns `stale`, Search calls `clear()`). Tests in `journalIndexer.test.ts` and `meaningSearch.test.ts`. [SEM-3]

**✅ Done when:** in the test copy with the fake, switching to llama.cpp shows its statuses and models, and every earlier AI test still passes unchanged (NFR-59).

---

## Phase 82 — V1.4.2 release

- [ ] 82.1 Version 1.4.2 and `RELEASE_NOTES.md` (other AI programs on this computer; still local only; better dates in Ask); the manual checks in design §5, in the test copy, listed in the PR; the merge to `main` releases it. [DIST-2, DIST-3]

**✅ Done when:** 1.4.2 is published.

---

## Requirement coverage

| Area | Requirements | Phases |
| --- | --- | --- |
| Choosing the program | AI-20, AI-21 | 80, 81 |
| Statuses and models | AI-22, AI-23 | 80, 81 |
| Search by meaning | AI-24 | 80, 81 |
| Access key | AI-25 | 80, 81 |
| Local note | AI-26 | 81 |
| Answer fields in order | AI-27 | 80 |
| The model's dates for ranges | AI-28 | 80 |
| Changed earlier requirements | AI-1, AI-2, AI-3, AI-9, AI-18, SEM-1, SEM-3, NFR-51, DIST-5 | 80, 81 |
| Non-functional | NFR-51, NFR-59, NFR-60 | 80, 81 |
