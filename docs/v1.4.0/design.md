# Life DB V1.4.0 — Design

> Requirements: [`requirements.md`](./requirements.md) · Tasks: [`tasks.md`](./tasks.md)
> Builds on: [V1 design](../v1/design.md) (layers, settings, search) · V2.0–V2.2, V1.2.6 and V1.3.x designs (the analytics the facts reuse)

## 1. Overview

```text
/ask  AskPage        chats list · chat log · question box · status / first-use note
/settings/ai         AiSettingsPage   on/off · status · models + download · journal access · cleanup
JournalEditor        + "Keep from companion"
        │
src/features/ask/    useAsk (the pipeline below) · factText.ts (sentences via existing *Text.ts) · citations UI
        │
  1 route     platform.ai.route(prompt, schema)  ──▶ RouteResult (zod-checked; 2 tries)
  2 resolve   domain/services/ai/resolve.ts      names → records, period → dates, or a clarify question
  3 facts     domain/services/ai/facts/*.ts      plain Fact data from measure/trends/history/connections/
                                                 pace/timeline/money/budgets/netWorth (pure, NFR-50)
              features/ask/companionJournal.ts   the ONLY journal source (NFR-52)
  4 answer    platform.ai.chat(prompt, onToken, signal)  ──▶ streamed text
  5 cite      domain/services/ai/citations.ts    [n] → links; unknown [n] removed
        │
src/platform: PlatformService.ai  ──▶  Rust: src-tauri/src/ai.rs  ──▶  http://127.0.0.1:11434 (Ollama)
src/data:     AiChatRepository · journal keep_from_ai · migration 0009_ai.sql (schema 9) · export format 7
```

## 2. Data

### 2.1 Migration `0009_ai.sql`

```sql
-- AI companion (V1.4.0, design §2.1). Chats are saved locally (AI-8).

CREATE TABLE ai_chats (
  id          TEXT PRIMARY KEY,                 -- UUID v7, newId()
  title       TEXT NOT NULL CHECK (length(title) BETWEEN 1 AND 120),
  created_at  TEXT NOT NULL,
  updated_at  TEXT NOT NULL,                    -- last message; used by cleanup (AI-8)
  deleted_at  TEXT
);
CREATE INDEX ix_ai_chats_updated ON ai_chats(updated_at DESC) WHERE deleted_at IS NULL;

CREATE TABLE ai_messages (
  id          TEXT PRIMARY KEY,                 -- UUID v7
  chat_id     TEXT NOT NULL REFERENCES ai_chats(id),
  seq         INTEGER NOT NULL,                 -- order in the chat
  role        TEXT NOT NULL CHECK (role IN ('user','assistant')),
  kind        TEXT NOT NULL DEFAULT 'text' CHECK (kind IN ('text','clarify','notice','error')),
  content     TEXT NOT NULL,                    -- the question, the answer, or the message
  status      TEXT NOT NULL DEFAULT 'done' CHECK (status IN ('done','stopped','error')),
  route       TEXT,                             -- assistant: the resolved RouteResult (JSON), for follow-ups
  sources     TEXT,                             -- assistant: the facts and excerpts given (JSON), for "Based on"
  options     TEXT,                             -- clarify: the choices (JSON)
  model       TEXT,                             -- assistant: the model that wrote it
  created_at  TEXT NOT NULL,
  updated_at  TEXT NOT NULL,
  deleted_at  TEXT
);
CREATE UNIQUE INDEX ux_ai_messages_seq ON ai_messages(chat_id, seq);

ALTER TABLE journal_entries ADD COLUMN keep_from_ai INTEGER NOT NULL DEFAULT 0
  CHECK (keep_from_ai IN (0, 1));               -- AI-15
```

- `ALTER TABLE … ADD COLUMN` needs no rebuild or foreign-keys-off marker. The journal's search triggers are unaffected.
- `sources` keeps a **snapshot** of what was given (fact text, numbers, link; excerpt text, date, entry ID), so *Based on* shows what the answer really used, even after the data changes. An excerpt's text is journal text, so deleting that journal entry also clears its excerpts from saved `sources` (design §2.3). An answer never keeps private text the user has since removed.
- Migration test 8 → 9: data unchanged, the new tables, `keep_from_ai = 0` on existing entries.

### 2.2 Settings

| Key | Default | Meaning |
| --- | --- | --- |
| `ai.enabled` | `false` | *Use the AI companion* (AI-1) |
| `ai.model` | `''` | The chosen Ollama model |
| `ai.journal_access` | `false` | *Let the companion read my journal* (AI-14) |
| `ai.chats_keep_days` | `0` | Delete chats older than: 0 = never, 30, 90, 365 (AI-8) |
| `ai.intro_seen` | `false` | The first-use note was dismissed (AI-4) |

### 2.3 Repositories

```ts
interface AiChatRepository {
  list(): Promise<AiChat[]>;                                  // newest first
  get(id: UUID): Promise<{ chat: AiChat; messages: AiMessage[] } | null>;
  create(title: string): Promise<AiChat>;
  rename(id: UUID, title: string): Promise<void>;
  addMessage(chatId: UUID, msg: NewAiMessage): Promise<AiMessage>;    // seq = max + 1; touches chat.updated_at
  finishMessage(id: UUID, patch: { content; status; sources?; route?; model? }): Promise<void>;
  remove(id: UUID): Promise<void>;  removeAll(): Promise<void>;
  removeOlderThan(date: string): Promise<number>;             // by updated_at (AI-8)
}
```

- `JournalRepository` gains `setKeepFromAi(id, on)`, and its entry type gains `keepFromAi`. Deleting a journal entry also strips that entry's excerpts from `ai_messages.sources` in the same SQL transaction (§2.1).
- `SearchRepository` (SRCH) gets an option `excludeKeptFromAi`, used only by `companionJournal` (§3.6).
- **Cleanup** (AI-8): `afterInteractive` at startup, when `ai.chats_keep_days > 0`, calls `removeOlderThan(now − days)`.

### 2.4 Export (format 7)

`EXPORT_TABLES` adds `aiChats` (no refs) and `aiMessages` (ref `chatId`) after the journal tables; `journalEntries` gains `keepFromAi` (boolean). Tombstones keep IDs and refs, never titles, content, sources or options. `EXPORT_FORMAT = 7`; `upgradeFormat6To7` adds `aiChats: []`, `aiMessages: []`, `keepFromAi: false` on journal rows.

## 3. The model connection

### 3.1 Rust (`src-tauri/src/ai.rs`)

- HTTP client: `reqwest` (rustls, JSON, streaming) on Tauri's async runtime. The base URL is the constant `http://127.0.0.1:11434`. A request builder refuses any URL whose host isn't `127.0.0.1` (NFR-51), with a unit test. V1.4.2 will widen this on purpose.
- Commands:
  - `ai_status() → { running: bool, version?: string, models: { name, sizeBytes }[] }`: `GET /api/version` and `GET /api/tags`, 3 s timeout. **Minimum Ollama version: 0.5.0**, the first with JSON-schema structured outputs (`format`). Older versions give the *too old* status (AI-2).
  - `ai_pull(name, channel) / ai_cancel(requestId)`: `POST /api/pull` streaming; progress events `{ completed, total }` sent on a Tauri `Channel`.
  - `ai_route(model, messages, schema) → string`: `POST /api/chat` with `stream: false`, `format: <JSON schema>`, `options: { temperature: 0 }`, 60 s timeout.
  - `ai_chat(model, messages, channel, requestId)`: `POST /api/chat` with `stream: true`, `options: { temperature: 0.3 }`. Tokens are sent on the channel. The request fails if no token arrives for 120 s (AI-13). `ai_cancel(requestId)` aborts it.
- Errors map to `{ kind: 'unreachable' | 'timeout' | 'model_missing' | 'http' | 'cancelled', message }`.
- The capability file gets the new commands only. The webview's CSP is unchanged (NFR-51).

### 3.2 Platform service

```ts
interface AiService {
  status(): Promise<AiStatus>;
  pull(model: string, onProgress: (f: number | null) => void, signal: AbortSignal): Promise<void>;
  route(model: string, messages: AiChatMessage[], schema: object): Promise<string>;
  chat(model: string, messages: AiChatMessage[], onToken: (t: string) => void, signal: AbortSignal): Promise<void>;
}
PlatformService.ai: AiService
```

`tests/fakePlatform.ts` gets a scripted fake: `ai.route` returns queued JSON strings, and `ai.chat` streams queued answers. It records every request it receives, so tests can inspect them (NFR-52, NFR-53).

### 3.3 Status (AI-2)

`useAiStatus()` (TanStack Query, `['ai','status']`, no retry, refetched on *Check again* and when the AI tab or Ask opens; never polled):

| Result | Status |
| --- | --- |
| `unreachable` | No Ollama |
| `version < 0.5.0` | Too old |
| `models = []` | No model |
| `ai.model` not in models | Model missing (or, with `ai.model = ''`, the first model is chosen and saved) |
| otherwise | Ready |

### 3.4 Recommended models (AI-3)

A constant `RECOMMENDED_MODELS` in `src/features/ask/models.ts`. Names and sizes are checked against the Ollama library when the release is built:

| Model | Download | Note |
| --- | --- | --- |
| `qwen2.5:3b` | ~1.9 GB | Good on most laptops (8 GB of memory) |
| `llama3.2:3b` | ~2.0 GB | Good on most laptops |
| `qwen2.5:7b` | ~4.7 GB | Better answers; needs 16 GB of memory |

The first is listed first and marked *Recommended*. All must support structured outputs.

## 4. Answering (domain, `src/domain/services/ai/`)

### 4.1 Route schema (AI-9, AI-10)

```ts
const RouteResult = z.object({
  type: z.enum(['habit', 'what_changed', 'connections', 'goals', 'money', 'period', 'journal', 'none']),
  habits: z.array(z.string()).max(5).default([]),
  goals: z.array(z.string()).max(5).default([]),
  categories: z.array(z.string()).max(5).default([]),   // spending categories (money)
  accounts: z.array(z.string()).max(5).default([]),
  period: z.union([
    z.object({ kind: z.literal('last_days'), days: z.number().int().min(1).max(3650) }),
    z.object({ kind: z.literal('range'), from: isoDate, to: isoDate }),
    z.object({ kind: z.literal('all') }),
  ]).optional(),
  words: z.array(z.string()).max(8).default([]),          // journal search words
});
```

The JSON schema sent as Ollama's `format` is generated from this (`zod-to-json-schema`, or written by hand alongside it with a test that keeps them equal).

**Route prompt** (`prompt.ts`, `routeMessages`): the system message explains the types with one example each, and gives today's logical date and weekday. It lists the user's **names only**: habits, goals, spending categories, accounts, life event names, journal tags. It says to output only the JSON. Then come the last 3 exchanges (each question, and the answer cut to 300 characters, with the previous `route` JSON) and the new question. Journal text is never in the route prompt.

**Retries:** an answer that isn't valid JSON or fails `RouteResult` is retried once with the error added; after the second failure, AI-13's *"I didn't understand"*.

### 4.2 Resolve (`resolve.ts`)

- **Names:** each name is matched to live records (archived included) by: exact (case ignored) → starts-with → contains → a small edit distance (≤ 2 for names of 5+ characters). One match: use it. Several equally good: a **clarify** message with up to 5 options. None: clarify with *"I couldn't find a habit called 'jogging'. Did you mean:"* and the closest 5, or, with none close, a notice.
- **Period:** `last_days` → `today − (days − 1) … today`; `range` clamped to `… today`, with `from ≤ to`; missing → the type's default: habit 30 days, what_changed 90 days, connections all time, goals now, money the current month, period 7 days, journal all time.
- Output: `ResolvedQuestion` with record IDs and dates, or `{ clarify }`.

### 4.3 Facts (`facts/*.ts`, AI-11)

```ts
type Fact = { id: string; kind: string; data: Record<string, number | string | null>; link: string };
buildFacts(q: ResolvedQuestion, input: FactInput, today): Fact[]   // ≤ 20, most important first
```

| Type | Facts (each from the named function) |
| --- | --- |
| habit | per habit: measure now vs the period before (`measure.ts`), trend (`trends.ts`), best/worst month and records in the period (`history.ts`), logged days (basis) |
| what_changed | V2.0 *What changed* rows for the period; timeline items in it (`timeline.ts`), events first |
| connections | strongest connections for the named habit, or overall (`connections.ts`, V2.1 thresholds) |
| goals | per active goal (or the named ones): pace, estimated finish, verdict (`pace.ts`), overdue milestones; account goals via `accountGoal.ts` |
| money | month totals with recurring/other, top categories (`money.ts`), budget statuses (`budgets.ts`), net worth change (`netWorth.ts`) |
| period | habit entries summarised per habit, events, duties done, transactions total, in the period |
| journal | none: excerpts only (§4.5) |

- Facts carry **data**, not sentences, so domain stays free of UI (layers point down). `src/features/ask/factText.ts` turns each into a sentence with the existing `trendText.ts`, `connectionText.ts`, `paceText.ts`, `timelineText.ts`, `budgetText.ts`, `debtText.ts` and money labels, so Ask's wording matches the pages.
- **Too little data** becomes a fact of its own (`kind: 'insufficient'`, "Only 4 days of Sleep logged in the last 30 days"), from the same minimums the pages use.
- Inputs are loaded through the existing hooks and queries (`useEntries`, goals, Money queries) for the resolved period only.

### 4.4 Answer prompt (`answerMessages`, AI-12)

System message rules:
- answer only from the numbered sources, in a few short paragraphs;
- put [n] after each sentence that uses source n;
- never add numbers that aren't in the sources;
- if the sources don't answer the question, say so;
- talk to the user as "you".

Then the sources, numbered: facts first (1…k), then excerpts (k+1…), each `[n] <sentence>` or `[n] Journal, <date>, "<title>": <excerpt>`. Then the last 3 exchanges and the question.

### 4.5 Journal (`src/features/ask/companionJournal.ts`, AI-14..16, NFR-52)

```ts
companionJournal(repos, settings, q: ResolvedQuestion): Promise<Excerpt[]>
```

- **Returns `[]` at once when `ai.journal_access` is off.** This is the only place journal text is read for the companion. Lint rule or test: no other module under `src/features/ask/` or `src/domain/services/ai/` imports the journal repository.
- With access on: `search` over the period with `words` (or, with no words, the newest entries in the period), `excludeKeptFromAi: true`, newest first, at most 5. Each excerpt is cut to ~400 characters around the first match (`searchQuery.ts` snippet), with its date, title and entry ID.
- Excerpts are added to any type's sources when access is on and the question has words. Journal-type questions use only excerpts.
- **Test (NFR-52):** with access off, and separately with an entry kept from the companion, a full ask through the fake platform records requests whose text contains none of the entry's words.

### 4.6 Citations (`citations.ts`)

`parseCitations(text, sourceCount)` finds `[n]` and `[n, m]`. Valid ones become links (UI); invalid ones are removed, along with any space left before them. It runs on the streamed text as it grows (only complete brackets) and on the final text.

### 4.7 The pipeline (`useAsk`)

1. Save the user message (`addMessage`); create the chat first if it's new.
2. Step "Understanding your question…": `route` (2 tries) → `resolve`. A clarify result saves a `clarify` message and stops. A choice re-runs from step 3 with the chosen ID.
3. Step "Looking at your data…": `buildFacts` + `companionJournal` → sources.
4. `type: 'none'`, or no sources at all → a `notice` message (AI-10's text) and stop.
5. Step "Writing…": `chat` streaming into an in-memory assistant message, rendered live; *Stop* aborts.
6. Save with `finishMessage` (`done`, `stopped` or `error`, with `sources`, `route`, `model`).

Only one question runs at a time per app. Leaving the page doesn't cancel it: the answer is saved when it finishes.

## 5. UI

### 5.1 Ask page

```text
Ask                                                                  [ + New chat ]
┌ Chats ───────────────┐  How's my sleep been?
│ How's my sleep been? │
│ Money in November    │  Your sleep has dropped: you averaged 6.4 h a night in the
│ …                    │  last 30 days, down from 7.1 h before [1]. It started around
└──────────────────────┘  the week you began the new job [2]. Your best stretch this
                           year was in March [3].
                           ▸ Based on 3 sources
                             [1] Sleep: 6.4 h a night in the last 30 days, down from 7.1 h …  → Sleep
                             [2] Life event: New job, since Nov 3                              → event
                             [3] Best Sleep month: March 2026, 7.6 h                           → Sleep

                           ┌──────────────────────────────────────────────┐
                           │ Ask about your habits, goals, money…         │ [ Ask ]
                           └──────────────────────────────────────────────┘
                           qwen2.5:3b on this computer · Journal: off (Settings → AI)
```

- The chat list is a sidebar on wide windows and a *Chats* dropdown on narrow ones. Each chat's ⋯ menu offers *Rename* and *Delete*.
- The log is `role="log"` with `aria-live="polite"`. Progress steps are a status line. Citations are `<a>` with an `aria-label` ("source 1: Sleep, last 30 days").
- A clarify message shows its options as buttons; once one is chosen, they're disabled.
- An empty new chat shows 4 example questions as buttons, picked by type from the data the user has (no Money examples with no accounts).
- The footer line shows the model and the journal access state, linked to Settings → AI.

### 5.2 Settings → AI

```text
AI companion
[x] Use the AI companion
Status   ● Ready: Ollama 0.6.2 with qwen2.5:3b                      [ Check again ]
Model    [ qwen2.5:3b  (1.9 GB) ▾ ]                    [ Download a model ]
Journal  [ ] Let the companion read my journal
             Entries marked "Keep from companion" are never read.
Chats    Delete chats older than [ Never ▾ ]           [ Delete all chats ]
Everything runs on this computer. Life DB talks only to Ollama at 127.0.0.1:11434.
```

- *Download a model* opens a dialog with `RECOMMENDED_MODELS`, progress and *Cancel* (AI-3).
- The tab is added to Settings' `TABS` after Security.

### 5.3 Journal editor

- A **Keep from companion** checkbox (a `check-row`) under the category picker, saved with the entry (autosave, JRN-4). Its hint: "The AI companion never reads this entry."
- The journal list shows a small *Private* label on these entries.

## 6. Testing

- **Migration 8 → 9; export format 7** round trip and upgrade; tombstones without content; deleting a journal entry strips its excerpts from saved sources.
- **Rust:** the URL guard refuses other hosts; status parsing and version check; stream parsing with a local mock server; cancel; the 120 s idle timeout (with a short test value).
- **`resolve.test.ts`:** each matching step, ties to clarify, archived records, periods and defaults, clamping to today.
- **`facts/*.test.ts`:** each type against the same seeded data as the pages' tests, so the numbers agree (AI-11); the 20-fact cap; insufficient data.
- **`citations.test.ts`:** valid, invalid, ranges, partial brackets while streaming.
- **`prompt.test.ts`:** route prompts contain names but never journal text; answer prompts number sources in order.
- **NFR-52 tests** (§4.5).
- **Components (jsdom + axe):** status states and *Check again*; download with progress and cancel; first-use note once; asking with the fake model: steps, streamed answer, citations, *Based on*, Stop, errors and *Try again*, clarify buttons, follow-ups sending the last 3 exchanges; chat rename, delete, delete all, cleanup at startup; journal access confirmation; *Keep from companion* and the *Private* label; Ask in the Review group.
- **Perf:** NFR-50 on the dataset, facts for each type.
- **Manual before release** (needs Ollama): download a recommended model, ask one question of each type, stop an answer, quit Ollama mid-answer.

## 7. Open questions

None blocking. Decided while writing:
- **Minimum Ollama 0.5.0** for structured outputs.
- **Temperature 0 for routing, 0.3 for answers**, so routing is repeatable and answers read naturally.
- **Deleting a journal entry clears its excerpts from saved answers**, so no copy of deleted private text survives in chats.
