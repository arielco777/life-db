# Life DB V1.4.2 — Tasks

> Requirements: [`requirements.md`](./requirements.md) · Design: [`design.md`](./design.md)
>
> Each task lists the requirement IDs it satisfies in brackets. Phases continue V1.4.1's numbering and are ordered by dependency. Each one ends with a **✅ Done when** check.

## Release plan

V1.4.2 ships as **app version 1.4.2** through the updater. **No data migration** and **no export format change**: the new settings are device settings in the existing settings table.

| Phases | Contents |
| --- | --- |
| 80 | Rust: guard, connection, OpenAI-compatible backend, finding programs |
| 81 | Front end: settings, statuses, models |
| 82 | Release |

Two tracks, as before:
- **Track A:** 80 (Rust and platform).
- **Track B:** 81.1 (settings keys, `PROGRAMS`, clearing on change) at once, against the fake; then 81.2 and 81.3 once 80.3 is on `dev`.
- **The lead:** 82.

---

## Phase 80 — Rust

- [ ] 80.1 `Connection`, the port guard (1024–65535, host exactly `127.0.0.1`), the key redacted from `Debug` and errors; Ollama's backend takes the connection. Rust tests. [AI-18, AI-25, NFR-51]
- [ ] 80.2 `OpenAiBackend`: models (with LM Studio's types), route with `response_format`, the structured-answer probe, SSE chat with its token count, embeddings, error kinds including `needs_key`. Mock-server tests. [AI-22, AI-23, AI-24, NFR-60]
- [ ] 80.3 `ai_find_programs`; the platform service and fake pass the connection; `AiStatus.program` and the new states. Tests. [AI-21, AI-22]

**✅ Done when:** against mock servers, Life DB lists models, routes, streams and embeds through the OpenAI-compatible backend, and refuses any host but `127.0.0.1`.

---

## Phase 81 — Front end

- [ ] 81.1 `ai.program`, `ai.port`, `ai.api_key` (device settings, not exported; export test); `PROGRAMS`; changing program or port clears the models and the search index. Tests. [AI-20, AI-25]
- [ ] 81.2 `useAiStatus`/`aiState` by program: statuses and texts, no downloads outside Ollama, the models hint, kinds by name, search models from the program. Tests. [AI-2, AI-3, AI-22, AI-23, AI-24, SEM-1]
- [ ] 81.3 Settings → AI: *AI program*, *Port*, *Look for AI programs*, *Access key*, the AI-26 note; About's new statement. Component tests and axe. [AI-1, AI-20, AI-21, AI-25, AI-26, DIST-5]

**✅ Done when:** in the test copy with the fake, switching to LM Studio shows its statuses and models, and every earlier AI test still passes unchanged (NFR-59).

---

## Phase 82 — V1.4.2 release

- [ ] 82.1 Version 1.4.2 and `RELEASE_NOTES.md` (other AI programs on this computer; still local only); the manual checks in design §5, in the test copy, listed in the PR; the merge to `main` releases it. [DIST-2, DIST-3]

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
| Changed earlier requirements | AI-1, AI-2, AI-3, AI-18, SEM-1, NFR-51, DIST-5 | 80, 81 |
| Non-functional | NFR-51, NFR-59, NFR-60 | 80, 81 |
