# Life DB V1.4.0 — Tasks

> Requirements: [`requirements.md`](./requirements.md) · Design: [`design.md`](./design.md)
>
> Each task lists the requirement IDs it satisfies in brackets. Phases continue V1.3.3's numbering and are ordered by dependency. Each one ends with a **✅ Done when** check.

## Release plan

V1.4.0 ships as **app version 1.4.0** through the updater. It has a data migration (schema version 9, `0009_ai.sql`) and export format 7. It starts the Local AI Companion; semantic journal search (V1.4.1) and other endpoints (V1.4.2) follow.

| Phases | Contents |
| --- | --- |
| 70 | Data: migration, settings, repositories, export |
| 71 | Model connection: Rust, platform service, status |
| 72 | Answering: routing, resolving, facts, journal, citations |
| 73 | Settings → AI and journal privacy UI |
| 74 | Ask page |
| 75 | Release |

---

## Phase 70 — Data

- [x] 70.1 `0009_ai.sql`: `ai_chats`, `ai_messages`, `ai_message_excerpts`, `journal_entries.keep_from_ai`. Migration test 8 → 9. [AI-8, AI-15, DIST-3]
- [x] 70.2 AI settings keys and defaults. [AI-1, AI-4, AI-8, AI-14]
- [x] 70.3 `AiChatRepository` (removal blanks messages and the title; `finishMessage` skips excerpts of entries deleted or kept meanwhile); `JournalRepository.setKeepFromAi` as the only writer of `keep_from_ai`, and clearing excerpt rows on delete and on keep-from-companion; `SearchRepository` `excludeKeptFromAi`; startup cleanup. Repository tests. [AI-8, AI-15, AI-16] *(Also: every import ends with a privacy sweep, so a merged chat deletion or Keep from companion blanks this app's copies too; startup cleanup runs after the daily backup.)*
- [x] 70.4 Export format 7, `upgradeFormat6To7`, tombstones. Tests. [AI-17, EXP-1, IMP-2]

**✅ Done when:** a test database at schema 9 saves chats and messages, cleans up old ones, and keeps entries marked *Keep from companion* out of the companion's search.

---

## Phase 71 — Model connection

- [x] 71.1 `src-tauri/core/src/ai.rs`: `reqwest` (already in the lock file) with the loopback-only guard, NDJSON parsing, error enum, read timeout; async commands in `src-tauri/src` with `Channel` streams and `AiRequests` cancel state; `ai_status`, `ai_pull`, `ai_route`, `ai_chat`, `ai_cancel`. Rust tests with a `TcpListener` mock. Capability entry for opening ollama.com. [AI-2, AI-3, AI-13, AI-18, NFR-51]
- [x] 71.2 `PlatformService.ai` and `tauriPlatform` wiring; scripted fake in `tests/fakePlatform.ts` that records requests. [NFR-53]
- [x] 71.3 `useAiStatus` and the status rules, including Ollama 0.5.0 minimum and choosing the first model. `RECOMMENDED_MODELS`. Tests. `tests/network.test.ts` and its header updated for NFR-2 and NFR-51. [AI-2, AI-3, NFR-2, NFR-51]

**✅ Done when:** with Ollama running locally, the app reports its version and models, downloads a model with progress, and streams a reply; any non-loopback URL is refused.

---

## Phase 72 — Answering

- [x] 72.1 `RouteResult` (zod) and its JSON schema; route prompt with names only and the last 3 exchanges; one retry. Tests. [AI-7, AI-9, AI-10] *(The JSON schema is generated with zod 4's `z.toJSONSchema`, so it can't drift. In the route prompt each earlier exchange carries its saved route, so a follow-up keeps its subject.)*
- [x] 72.2 `resolve.ts`: name matching, clarify, periods and defaults. Tests. [AI-9]
- [x] 72.3 `facts/*.ts` for every type as a `Fact` union of domain results, loaded with `fetchQuery` or repositories, with the 20-fact cap and insufficient-data facts; `factText.ts` using the existing text helpers. Tests that agree with the pages' numbers; perf for NFR-50. [AI-10, AI-11, NFR-50] *(Loaded through repositories, which are the pages' query functions. Period questions give each habit's measure with its day count rather than the 10-day minimum, which a few days would always fail. Connections use journal tags only with journal access on and never from entries kept from the companion: `companionTagDays`, next to `companionJournal`. Timings on the NFR-1 dataset with Money: about 300 ms for all-time connections, 250 ms for what changed, under 40 ms for the rest.)*
- [x] 72.4 `companionJournal.ts` as the only code given the journal and search repositories (`Pick`/`Omit` types); `excerptAround`; the NFR-52 behaviour tests. [AI-14..16, NFR-52] *(Each search word is searched on its own, so an entry matching any of them counts. The entry is read again and checked for Keep from companion before its text is used.)*
- [x] 72.5 Answer prompt and `citations.ts`. Tests. [AI-12]

**✅ Done when:** with the fake model, a question of every type produces the right facts and a cited answer, and no journal text reaches a request unless access is on and the entry isn't kept from the companion.

---

## Phase 73 — Settings → AI and journal privacy

- [x] 73.1 Settings → AI tab: on/off, status with *Check again* and *Open ollama.com*, model list, download dialog with progress and cancel, chat cleanup and *Delete all chats*. [AI-1..3, AI-8]
- [x] 73.2 Journal access switch with its confirmation. [AI-14]
- [x] 73.3 *Keep from companion* in the journal editor, saved at once through `setKeepFromAi` (not the draft autosave), with a test that ticking it clears existing excerpts; the *Private* label in the list. [AI-15, JRN-1]
- [x] 73.4 Privacy statement text. Component tests and axe. [AI-18, DIST-5, NFR-54]

**✅ Done when:** in the running app you can turn the companion on, see Ollama's status, download and choose a model, and control journal access, including single entries.

---

## Phase 74 — Ask page

- [x] 74.1 `/ask` route and the Review group's Ask link; chat list (sidebar or dropdown), new chat with example questions, rename, delete. [AI-5, AI-8, NAV-9]
- [x] 74.2 `createAskRunner` (module object in `App`, `useSyncExternalStore`, `onAppClose`): steps, streaming, Stop, saving, clarify buttons, follow-ups, errors with *Try again*. [AI-6, AI-7, AI-9, AI-13] *(Created once per open database in `main.tsx` and kept in a cache keyed by the repositories, beside the query client. Saved answers keep facts in `sources` and journal excerpts only in `excerpts`, so clearing reaches every copy. The route prompt carries no tag names, because a tag can name what a kept entry is about. Clarify messages save their route and choices, so a button carries on without routing again. A stop before any word saves an empty *Stopped* reply. The NFR-52 tests run through the fake model.)*
- [x] 74.3 Answer rendering: citation links, *Based on*, the footer line; the first-use note. [AI-4, AI-12]
- [x] 74.4 Component tests and axe with the fake model. [NFR-53, NFR-54]

**✅ Done when:** with a real local model, you can ask about sleep, money, goals and what changed, follow up with "what about last year?", stop an answer, and check each cited number on its page.

---

## Phase 75 — V1.4.0 release

- [x] 75.1 Version 1.4.0 and `RELEASE_NOTES.md` (how to install Ollama, and that journal access is off by default); an upgrade test from 1.3.3 (schema 8 → 9); the manual checks in design §6 listed in the release PR; the merge to `main` releases it. [DIST-2, DIST-3] *(Published 2026-12-27 as v1.4.0 by the automatic release workflow on the merge of #200. The manual checks in design §6 were not run before release; an in-app test copy is planned for V1.4.1.)*

**✅ Done when:** 1.4.0 is published.

---

## Requirement coverage

| Area | Requirements | Phases |
| --- | --- | --- |
| Setup | AI-1..4 | 70, 71, 73, 74 |
| Ask page and chats | AI-5..8 | 70, 72, 74 |
| Answering | AI-9..13 | 71, 72, 74 |
| Journal access | AI-14..16 | 70, 72, 73 |
| Export, privacy | AI-17, AI-18 | 70, 71, 73 |
| Changed earlier requirements | NAV-9, JRN-1, DIST-5, EXP-1, IMP-2 | 70, 73, 74 |
| Non-functional | NFR-50..54 (plus earlier NFRs) | 71–74 |
