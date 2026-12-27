# Life DB V1.4.0 — Design

> Requirements: [`requirements.md`](./requirements.md) · Tasks: [`tasks.md`](./tasks.md)
> Builds on: [V1 design](../v1/design.md) (layers, settings, search) · V2.0–V2.2, V1.2.6 and V1.3.x designs (the analytics the facts reuse)

## 1. Overview

```text
/ask  AskPage        chats list · chat log · question box · status / first-use note
/settings/ai         AiSettingsPage   on/off · status · models + download · journal access · cleanup
JournalEditor        + "Keep from companion"
        │
src/features/ask/    Ask page (reads askRunner) · factText.ts (sentences via existing *Text.ts) · citations UI
        │
  1 route     platform.ai.route(prompt, schema)  ──▶ RouteResult (zod-checked; 2 tries)
  2 resolve   domain/services/ai/resolve.ts      names → records, period → dates, or a clarify question
  3 facts     domain/services/ai/facts/*.ts      plain Fact data from measure/trends/history/connections/
                                                 pace/timeline/money/budgets/netWorth (pure, NFR-50)
              features/ask/companionJournal.ts   the ONLY journal source (NFR-52): the only code given repos.journal/search
  4 answer    platform.ai.chat(prompt, onToken, signal)  ──▶ streamed text
  5 cite      domain/services/ai/citations.ts    [n] → links; unknown [n] removed
        │
src/app:      createAskRunner (module object, outlives the page; useSyncExternalStore)
src/platform: PlatformService.ai  ──▶  Rust: core/src/ai.rs (+ thin async commands)  ──▶  http://127.0.0.1:11434
src/data:     AiChatRepository · ai_message_excerpts · journal keep_from_ai · 0009_ai.sql (schema 9) · format 7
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
  sources     TEXT,                             -- assistant: the facts given (JSON: sentence + link), for "Based on"
  options     TEXT,                             -- clarify: the choices (JSON)
  model       TEXT,                             -- assistant: the model that wrote it
  created_at  TEXT NOT NULL,
  updated_at  TEXT NOT NULL,
  deleted_at  TEXT
);
CREATE UNIQUE INDEX ux_ai_messages_seq ON ai_messages(chat_id, seq);

-- Journal excerpts an answer was given, kept apart from `sources` so a journal delete or
-- "Keep from companion" can clear them with plain SQL (design §2.3).
CREATE TABLE ai_message_excerpts (
  id          TEXT PRIMARY KEY,                 -- UUID v7
  message_id  TEXT NOT NULL REFERENCES ai_messages(id),
  entry_id    TEXT NOT NULL REFERENCES journal_entries(id),
  n           INTEGER NOT NULL,                 -- its citation number in the answer
  entry_date  TEXT NOT NULL,
  title       TEXT,
  text        TEXT NOT NULL,                    -- the excerpt as sent
  created_at  TEXT NOT NULL,
  updated_at  TEXT NOT NULL,
  deleted_at  TEXT
);
CREATE INDEX ix_ai_excerpts_message ON ai_message_excerpts(message_id) WHERE deleted_at IS NULL;
CREATE INDEX ix_ai_excerpts_entry ON ai_message_excerpts(entry_id) WHERE deleted_at IS NULL;

ALTER TABLE journal_entries ADD COLUMN keep_from_ai INTEGER NOT NULL DEFAULT 0
  CHECK (keep_from_ai IN (0, 1));               -- AI-15
```

- `ALTER TABLE … ADD COLUMN` needs no rebuild or foreign-keys-off marker. The journal's search triggers are unaffected.
- `sources` keeps a **snapshot** of the facts as sent (rendered sentence, citation number and link, not the domain objects), so *Based on* shows what the answer really used, even after the data changes. Journal excerpts are rows in `ai_message_excerpts` **only**, never in `sources`, so clearing them really removes them (agreed by both developers).
- **Clearing excerpts** (decided with the user): when a journal entry is deleted, or later marked *Keep from companion*, its excerpt rows are soft-deleted **and their `text` and `title` blanked**, in the same SQL transaction. *Based on* then shows "[4] A journal entry that's no longer available". **The answer text is left as it was** (the user's choice), unmarked.
- Migration test 8 → 9: data unchanged, the new tables, `keep_from_ai = 0` on existing entries.
- **Soft deletes keep text** elsewhere in the app (a deleted journal entry's body stays in `journal_entries`, as for every table, for tombstones). So V1.4.0 promises that deleted text is never *shown or sent* again, not that it's erased from the file. Chats are the exception: removing a chat blanks its messages (§2.3).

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
  finishMessage(id: UUID, patch: { content; status; sources?; excerpts?; route?; model? }): Promise<void>;
  remove(id: UUID): Promise<void>;  removeAll(): Promise<void>;
  removeOlderThan(date: string): Promise<number>;             // by updated_at (AI-8)
}
```

- **Removing chats blanks them:** `remove`, `removeAll` and `removeOlderThan` soft-delete the chat, its messages and their excerpt rows, and blank `content`, `sources`, `route`, `options` and excerpt `text`/`title` in the same transaction. The chat's `title`, which is the first question, is set to the fixed `'Deleted chat'` (it must pass the CHECK).

- `JournalRepository` gains `setKeepFromAi(id, on)`, and its entry type gains `keepFromAi`. **`setKeepFromAi` is the only way `keep_from_ai` is written**: journal `create`/`update` never write it. `remove` (already one `db.transaction([...])`) and `setKeepFromAi(id, true)` add one statement: clear that entry's `ai_message_excerpts` rows (§2.1).
- **No excerpts for an entry cleared mid-answer:** an answer can finish seconds after its entry was deleted or kept from the companion. `finishMessage` inserts each excerpt row only if its entry is still live and not kept: `INSERT … SELECT … WHERE EXISTS (SELECT 1 FROM journal_entries WHERE id = ? AND deleted_at IS NULL AND keep_from_ai = 0)`.
- `SearchRepository` (SRCH) gets an option `excludeKeptFromAi`, applied in the journal branch of its SQL, used only by `companionJournal` (§4.5). Browsing with no words, `types: ['journal']` and a date range already lists newest first (SRCH-9), so it also serves "the newest entries in the period".
- **Cleanup** (AI-8): `afterInteractive` at startup, when `ai.chats_keep_days > 0`, calls `removeOlderThan(now − days)`.

### 2.4 Export (format 7)

`EXPORT_TABLES` adds `aiChats` (no refs), `aiMessages` (ref `chatId`) and `aiMessageExcerpts` (refs `messageId`, `entryId`) after the journal tables; `journalEntries` gains `keepFromAi` (boolean). Tombstones keep IDs and refs, never titles, content, sources, options or excerpt text. `EXPORT_FORMAT = 7`; `upgradeFormat6To7` adds the three empty arrays and `keepFromAi: false` on journal rows.

## 3. The model connection

### 3.1 Rust (`src-tauri/core/src/ai.rs` + thin commands)

- **Where:** the HTTP client, URL guard, NDJSON parsing and error type live in `src-tauri/core/src/ai.rs`, so `npm run test:rust` (which runs `-p life_db_core`) tests them. `src-tauri/src/commands.rs` gets thin wrappers.
- **Crates:** `reqwest = { version = "0.13", default-features = false, features = ["json", "stream"] }`. It's already in `Cargo.lock` through the updater; loopback is plain HTTP, so no TLS feature. `futures-util` (`StreamExt`) and `tokio` (`time`, `sync`) are already in the tree. No new crates to download.
- **TLS provider:** `rustls` (0.23, `ring`) is a direct dependency of `life_db_core`, already in `Cargo.lock`. The updater compiles reqwest with TLS but no crypto provider, so building any client panics until one is installed; `ai.rs` installs it.
- **No proxy, no redirects:** the client ignores system proxy settings (`no_proxy()`) and doesn't follow redirects. Either could send a request off this computer despite the URL guard (NFR-51).
- **Guard:** the base URL is the constant `http://127.0.0.1:11434`. A request builder refuses any URL whose host isn't `127.0.0.1` (NFR-51), with a unit test. V1.4.2 will widen this on purpose.
- **Async:** every existing command is a sync `pub fn` with `State<AppDb>`. The AI commands are `async fn`, so they don't block. Streams use `tauri::ipc::Channel<T>` as a command parameter, the app's first use of Channel.
- **Cancelling:** managed state `AiRequests` holding `futures-util` abort handles by request ID. A request registers its ID at start and is removed when it ends, however it ends. `ai_cancel` on an unknown ID does nothing.
- **Streaming format:** Ollama streams **NDJSON**, one JSON object per line, not SSE. Lines are reassembled across chunk boundaries, with a test that splits lines mid-object.
- **Timeouts:** answers and pulls use `ClientBuilder::read_timeout(120 s)` (per read, so a slow but steady stream is fine); route uses the overall `timeout(60 s)`; status uses 3 s.
- Commands:
  - `ai_status() → { running: bool, version?: string, models: { name, sizeBytes }[] }`: `GET /api/version` and `GET /api/tags`, 3 s timeout. **Minimum Ollama version: 0.5.0**, the first with JSON-schema structured outputs (`format`). Older versions give the *too old* status (AI-2).
  - `ai_pull(name, channel, requestId) / ai_cancel(requestId)`: `POST /api/pull` streaming; progress events `{ completed, total }` sent on a Tauri `Channel`, **summed over all of the model's files**, so the bar doesn't restart for each file.
  - `ai_route(model, messages, schema) → string`: `POST /api/chat` with `stream: false`, `format: <JSON schema>`, `options: { temperature: 0 }`, 60 s timeout.
  - `ai_chat(model, messages, channel, requestId)`: `POST /api/chat` with `stream: true`, `options: { temperature: 0.3 }`. Tokens are sent on the channel. The request fails if nothing arrives for 120 s (AI-13). `ai_cancel(requestId)` aborts it. It **returns the number of tokens it sent**, and the platform's `chat()` resolves only once it has received that many: Tauri keeps channel messages in order, but the command's result can arrive before the last of them.
- **Errors** are their own serializable enum, not `life_db_core::Error`: `{ kind: 'unreachable' | 'timeout' | 'model_missing' | 'http' | 'cancelled', message }`. `model_missing` is Ollama's 404 "model … not found".
- **Version:** `/api/version` is parsed as semver, accepting pre-release suffixes (`0.5.0-rc1` counts as 0.5.0).
- **Tests:** a mock server on `std::net::TcpListener` bound to `127.0.0.1:0`. The core crate gets tokio's `rt` feature as a dev-dependency (tokio is already in the lock file).
- **Capabilities:** app commands are allowed by default (`build.rs` is a plain `tauri_build::build()` with no app manifest), so `ai_*` need no capability entries. *Open ollama.com* (AI-2) does need `https://ollama.com/*` in `opener:allow-open-url`, with a matching `BROWSER_LINKS` entry in `tests/network.test.ts`, added in phase 71. The webview's CSP is unchanged (NFR-51).
- **File homes:** `RECOMMENDED_MODELS` (`src/features/ask/models.ts`) and `useAiStatus` (`src/features/ask/`) are built in phase 71. `AiStatus` and `AiService` live in `src/platform/PlatformService.ts`; `AiChatMessage` is in `src/domain/types.ts`.

### 3.2 Platform service

```ts
interface AiService {
  status(): Promise<AiStatus>;
  pull(model: string, onProgress: (f: number | null) => void, signal: AbortSignal): Promise<void>;
  route(model: string, messages: AiChatMessage[], schema: object): Promise<string>;
  chat(model: string, messages: AiChatMessage[], onToken: (t: string) => void, signal: AbortSignal): Promise<void>;
}
PlatformService.ai: AiService
class AiError extends Error { kind: 'unreachable' | 'timeout' | 'model_missing' | 'http' | 'cancelled' }   // exported for the runner
```

`tests/fakePlatform.ts` gets a scripted fake: `ai.route` returns queued JSON strings, and `ai.chat` streams queued answers. It records every request it receives, so tests can inspect them (NFR-52, NFR-53).

### 3.3 Status (AI-2)

`useAiStatus()` (TanStack Query, `['ai','status']`, no retry, refetched on *Check again* and when the AI tab or Ask opens; never polled):

| Result | Status |
| --- | --- |
| `ai.enabled` off | **Off**: Ollama isn't contacted at all |
| check in progress | **Checking** |
| `unreachable`, or the check failed (timeout, HTTP error) | No Ollama |
| `version < 0.5.0` | Too old. A version string in an unknown format isn't treated as too old |
| `models = []` | No model |
| `ai.model` not in models | Model missing (or, with `ai.model = ''`, the first model is chosen and saved) |
| otherwise | Ready |

### 3.4 Recommended models (AI-3)

A constant `RECOMMENDED_MODELS` in `src/features/ask/models.ts`. Names and sizes are checked against the Ollama library when the release is built:

| Model | Download | Note |
| --- | --- | --- |
| `qwen2.5:7b` | ~4.7 GB | Best answers; needs 16 GB of memory |
| `ministral-3:3b` | ~3.0 GB | Lighter and faster, for 8 GB of memory; makes more mistakes; needs Ollama 0.13.1 or newer |
| `ministral-3:8b` | ~6.0 GB | Close to the best; needs 16 GB of memory and Ollama 0.13.1 or newer |

The first is listed first and marked *Recommended*. All must support structured outputs. A model with a higher Ollama minimum than the app's (0.5.0) shows it in its note; Life DB compares versions **before** downloading and shows *"Your Ollama is too old for <model>. Update it from ollama.com."* (#195).

**Chosen from a live comparison** (Track A, on d65a8ae, 9 questions × 3 runs, made-up data, on a desktop graphics card; decided by the spec agent while the user was away):

| | llama3.2:3b | qwen2.5:3b | ministral-3:3b | qwen2.5:7b | ministral-3:8b |
| --- | --- | --- | --- | --- | --- |
| Download | 2.0 GB | 1.9 GB | 3.0 GB | 4.7 GB | 6.0 GB |
| Right question type | 27/27 | 26/27 | 27/27 | 27/27 | 27/27 |
| Answers with a citation | 16/24 | 20/24 | 19/24 | 22/24 | 19/24 |
| Answers with a wrong statement | 7/24 | 7/24 | 7/24 | 2/24 | 2/24 |
| Typical time to a finished answer | 0.9 s | 0.9 s | 1.6 s | 2.4 s | 2.9 s |

- The 7–8B models made far fewer mistakes, so the larger one is recommended first. The small models make mistakes in about one answer in three, so they're offered as the lighter choice with that said.
- The small three didn't differ in mistakes. `qwen2.5:3b` was chosen first, but **its licence (Qwen Research License) allows research or evaluation only**, not keeping a personal journal. So the lighter choice is **`ministral-3:3b`** (Apache 2.0): it cited sources in 20 of 24 answers after #196's fact wording (llama3.2:3b: 15 of 24). Against it: a larger download and a newer Ollama. `llama3.2:3b` is left out (Meta's own licence terms, fewer citations).
- `ministral-3:8b` is kept as a second large option.
- **Licences (checked by Track A from the files Ollama downloads; a reading, not legal advice):** qwen2.5:7b, ministral-3:8b and ministral-3:3b are Apache 2.0. Recheck at each release that changes the list. Life DB doesn't ship models; Ollama downloads them for the user.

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
- **Focus** (`focusRoute`): each question type resolves only the record kinds it uses (habit and connections → habits; goals → goals; money → spending categories and accounts; other types → none). Of those, only names that the question, or the question it follows up, mentions are kept. A model that lists unrelated names ("Groceries" for a sleep question) no longer stops the answer.
- **Periods from the question first** (`periodFromText`, `periodText.ts`): common phrases (yesterday, this/last week, last weekend, last month, a month name with or without a year, this/last summer, "the last 3 weeks"…) are read from the question against the logical today, and win over the model's period. The route prompt also lists those periods with their dates, for the model to copy.
- **Period:** `last_days` → `today − (days − 1) … today`; `range` clamped to `… today`, with `from ≤ to`; missing → the type's default: habit 30 days, what_changed 90 days, connections all time, goals now, money the current month, period 7 days, journal all time.
- Output: `ResolvedQuestion` with record IDs and dates, or `{ clarify }`.

### 4.3 Facts (`facts/*.ts`, AI-11)

```ts
// A discriminated union carrying the domain results the text helpers already take.
// Plain data, no UI types.
type Fact =
  | { kind: 'trend'; habit: TextHabit; trend: Trend; link: string }
  | { kind: 'measure'; habit: TextHabit; measure: Measure; before: Measure | null; link: string }
  | { kind: 'record'; item: TimelineItem; link: string }                 // records reuse timeline items
  | { kind: 'timeline'; item: TimelineItem; link: string }
  | { kind: 'connection'; comparison: Comparison; link: string }
  | { kind: 'pace'; goal: PacedGoal; pace: Pace; link: string }
  | { kind: 'money_month'; totals: MonthTotal; link: string }
  | { kind: 'budget'; budget: Budget; state: BudgetMonthState; link: string }
  | { kind: 'net_worth'; change: NetWorthChange; link: string }
  | { kind: 'period_summary'; …; link: string }
  | { kind: 'insufficient'; subject: string; basis: number; needed: number; link: string };
buildFacts(q: ResolvedQuestion, input: FactInput, today): Fact[]   // ≤ 20, most important first
```

| Type | Facts (each from the named function) |
| --- | --- |
| habit | per habit: measure now vs the period before (`measure.ts`), trend (`trends.ts`), best/worst month and records in the period (`history.ts`), logged days (basis) |
| what_changed | V2.0 *What changed* rows for the period; timeline items in it (`timeline.ts`), events first. **Records (best, lowest, streaks) are left out**: small models read a month's record as a trend ("least satisfying month", "mood improved"). Events, changes and milestones stay. Records still go to habit questions. (Spec agent's call while the user was away.) |
| connections | strongest connections for the named habit, or overall (`connections.ts`, V2.1 thresholds) |
| goals | per active goal (or the named ones): pace, estimated finish, verdict (`pace.ts`), overdue milestones; account goals via `accountGoal.ts` |
| money | month totals with recurring/other, top categories (`money.ts`), budget statuses (`budgets.ts`), net worth change (`netWorth.ts`) |
| period | habit entries summarised per habit, events, duties done, transactions total, in the period |
| journal | none: excerpts only (§4.5) |

- Facts carry **domain results**, not sentences, so domain stays free of UI (layers point down). `src/features/ask/factText.ts` turns each into a sentence with the existing helpers and their real signatures: `trendHeadline` / `whatChangedSentence(habit, trend)`, `connectionSentence(comparison, names) → Part[]`, `timelineSentence(…) → Part[]`, `paceParts` / `finishText(…, formatDate)`, `leftText(state)`, `payoffText(payoff)`. `Part[]` results are flattened to plain text for the prompt. It takes a context `{ formatDate, names: ConnectionNames }`. So Ask's wording matches the pages.
- What's saved in `sources` is the rendered sentence and link as sent, not the domain objects (§2.1).
- The exact members of `Fact` follow the helpers' types; the list above is the intent, not a frozen API.
- **Too little data** becomes a fact of its own (`kind: 'insufficient'`, "Only 4 days of Sleep logged in the last 30 days"), from the same minimums the pages use.
- **Loading:** a per-question pipeline can't call hooks. Inputs are loaded with `queryClient.fetchQuery`, using the same query keys and functions as the pages (so the cache is shared), or through repositories directly, for the resolved period only.

### 4.4 Answer prompt (`answerMessages`, AI-12)

System message rules:
- answer only from the numbered sources, in a few short paragraphs;
- put [n] after each sentence that uses source n;
- never add numbers that aren't in the sources;
- if the sources don't answer the question, say so;
- talk to the user as "you";
- use dates exactly as the sources write them.

A worked citation example is included. **It has no numbers at all**: the first version's 6.4 h and 7.1 h of sleep leaked into real answers as the user's data. The route prompt has full JSON examples and says to name only what the question names; follow-ups keep their type.

Then the sources, numbered: facts first (1…k), then excerpts (k+1…), each `[n] <sentence>` or `[n] Journal, <date>, "<title>": <excerpt>`. Then the last 3 exchanges and the question.

### 4.5 Journal (`src/features/ask/companionJournal.ts`, AI-14..16, NFR-52)

```ts
companionJournal(repos: Pick<Repositories, 'journal' | 'search'>, settings, q: ResolvedQuestion): Promise<Excerpt[]>
```

- **Returns `[]` at once when `ai.journal_access` is off.** This is the only place journal text is read for the companion.
- **Enforced by types, proven by tests.** Repositories come from `useRepositories()`, all at once, so an import rule can't catch `repos.journal…`. Instead, the ask runner and every fact builder are given `Omit<Repositories, 'journal' | 'search'>`. Only `companionJournal` receives `Pick<Repositories, 'journal' | 'search'>`. The NFR-52 behaviour tests are the real guard. (Timeline items have no journal kind, so `what_changed` facts carry no journal text.)
- With access on: `search` over the period with `words`, or with no words the newest entries in the period (search's browse mode, SRCH-9), `types: ['journal']`, `excludeKeptFromAi: true`, newest first, at most 5. Each excerpt is cut by a new pure `excerptAround(body, tokens, 400)` in `src/domain/services/searchQuery.ts` (with a test), around the first match or from the start, with its date, title and entry ID.
- Excerpts are added to any type's sources when access is on and the question has words. Journal-type questions use only excerpts.
- **Test (NFR-52):** with access off, and separately with an entry kept from the companion, a full ask through the fake platform records requests whose text contains none of the entry's words.

### 4.6 Citations (`citations.ts`)

`parseCitations(text, sourceCount)` finds `[n]` and `[n, m]`. Valid ones become links (UI); invalid ones are removed, along with any space left before them. It runs on the streamed text as it grows (only complete brackets) and on the final text. Wordy citations are normalised first: "source 1", "(source 1)", "[source 1]", "in source [1]", "sources 1 and 2" become [1] and [1, 2].

**Number check** (`unsupportedNumbers(answer, sources)`, AI-12, used by tests, live checks and the UI note): numbers in the final answer (ignoring citation brackets, and dates and years that match a source's date) are compared with the numbers in the source texts, after normalising (`6.4`, `6.40`, `$1,200` = `1200`). Any that don't appear add the note under the answer. It's a hint, not a filter; the answer isn't changed. Tests: fixture answers with an invented number get the note; faithful ones don't.

### 4.7 The pipeline (`createAskRunner`, `src/app/askRunner.ts`)

Hook state dies when the page unmounts, so the pipeline is a plain module object, not a hook:

- `createAskRunner({ repos, platform, queryClient })` is created once in `App`, next to the query client, and provided through context. `repos` here is `Omit<Repositories, 'journal' | 'search'>` plus `companionJournal` bound to the journal and search repositories.
- It holds the current run: chat ID, step, partial text, `AbortController`. It exposes `ask(chatId | null, question)`, `choose(option)`, `stop()`, `subscribe` and `getSnapshot`. The Ask page reads it with `useSyncExternalStore`, which fits the React Compiler.
- It invalidates `['ai', …]` queries as it saves.
- It registers with `onAppClose` (`src/app/closeGuard.ts`, 3 s budget): closing the app mid-answer saves the partial text as `stopped` and cancels the Rust request. Turning the companion off mid-run also stops it.

Steps:

1. Save the user message (`addMessage`); create the chat first if it's new.
2. Step "Understanding your question…": `route` (2 tries) → `resolve`. A clarify result saves a `clarify` message and stops. A choice re-runs from step 3 with the chosen ID.
3. Step "Looking at your data…": `buildFacts` + `companionJournal` → sources.
4. `type: 'none'`, or no sources at all → a `notice` message (AI-10's text) and stop.
5. Step "Writing…": `chat` streaming into an in-memory assistant message, rendered live; *Stop* aborts.
6. Save with `finishMessage` (`done`, `stopped` or `error`, with `sources`, `route`, `model`).

Only one question runs at a time per app. Leaving the page doesn't cancel it: the answer keeps streaming into the runner and is saved when it finishes. Excerpts given are saved as `ai_message_excerpts` rows with `finishMessage`.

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

- Each chat has its own address, `/ask/<id>`. The chat list is a sidebar on wide windows and a *Chats* dropdown on narrow ones. Each chat's ⋯ menu offers *Rename* and *Delete*; *Delete* is disabled while that chat's answer is being written.
- The log is `role="log"` with `aria-live="polite"`. Progress steps are a status line. Citations are `<a>` with an `aria-label` ("source 1: Sleep, last 30 days").
- A clarify message shows its options as buttons; once one is chosen, they're disabled.
- An empty new chat shows example questions as buttons, built from the user's habits, goals, accounts and journal access (no Money examples with no accounts, no journal examples with access off), plus two general ones that are always there.
- *Try again* (AI-13) also shows on notices and stopped answers, and only on the chat's last message.
- The footer line shows the model and the journal access state, linked to Settings → AI.

### 5.2 Settings → AI

```text
AI companion
[x] Use the AI companion
Status   ● Ollama is running with qwen2.5:3b.                       [ Check again ]
Model    [ qwen2.5:3b  (1.9 GB) ▾ ]                    [ Download a model ]
Journal  [ ] Let the companion read my journal
             Entries marked "Keep from companion" are never read.
Chats    Delete chats older than [ Never ▾ ]           [ Delete all chats ]
Everything runs on this computer. Life DB talks only to Ollama at 127.0.0.1:11434.
```

- *Download a model* opens a dialog with `RECOMMENDED_MODELS`, progress and *Cancel* (AI-3). While a model downloads, Escape doesn't close the dialog: only *Cancel* stops it, and leaving the page stops it too.
- A downloaded model becomes the chosen one whenever no usable model is chosen: on the first download, and also when the chosen model was removed from Ollama.
- **While the companion is off**, the tab hides the status and model controls, because Ollama isn't contacted then (AI-18). Journal access and chat cleanup stay visible.
- The Ready status uses AI-2's wording, without the Ollama version.
- The tab is added to Settings' `TABS` after Security.
- **Settings → About** shows the DIST-5 statement word for word, above the existing privacy points, plus one point about the companion and the journal.

### 5.3 Journal editor

- A **Keep from companion** checkbox (a `check-row`) under the category picker. It calls `setKeepFromAi` at once, outside the draft autosave (JRN-4), so ticking it clears saved excerpts straight away. For a new entry not yet saved, it's applied right after the first save. It's saved before any pending text, so excerpts are cleared even if saving the text then fails. Its hint: "The AI companion never reads this entry."
- The journal list shows a small *Private* label on these entries.

## 6. Testing

- **Migration 8 → 9; export format 7** round trip and upgrade; tombstones without content; deleting a journal entry, or marking it *Keep from companion*, clears its excerpt rows (text blanked) and leaves the answer text; ticking the box in the editor clears existing excerpts; `finishMessage` writes no excerpt for an entry deleted or kept mid-answer; removing chats blanks their messages and sets the title to 'Deleted chat'.
- **Rust (`life_db_core`):** the URL guard refuses other hosts; status parsing and semver check (with pre-release suffixes); NDJSON split across chunks; a `TcpListener` mock server; cancel, including an unknown ID; the read timeout (with a short test value); `model_missing` from a 404.
- **`resolve.test.ts`:** each matching step, ties to clarify, archived records, periods and defaults, clamping to today.
- **`facts/*.test.ts`:** each type against the same seeded data as the pages' tests, so the numbers agree (AI-11); the 20-fact cap; insufficient data.
- **`excerptAround` test** in `searchQuery.test.ts`.
- **Ask runner:** state through `subscribe`/`getSnapshot`; the answer survives unmounting the page; `onAppClose` saves partial text as `stopped` and cancels; turning AI off stops a run.
- **`citations.test.ts`:** valid, invalid, ranges, partial brackets while streaming.
- **`prompt.test.ts`:** route prompts contain names but never journal text; answer prompts number sources in order.
- **NFR-52 tests** (§4.5).
- **Components (jsdom + axe):** status states and *Check again*; download with progress and cancel; first-use note once; asking with the fake model: steps, streamed answer, citations, *Based on*, Stop, errors and *Try again*, clarify buttons, follow-ups sending the last 3 exchanges; chat rename, delete, delete all, cleanup at startup; journal access confirmation; *Keep from companion* and the *Private* label; Ask in the Review group.
- **Perf:** NFR-50 on the dataset, facts for each type.
- **Manual before release** (needs Ollama): download a recommended model, ask one question of each type, stop an answer, quit Ollama mid-answer.

## 6a. As built (phases 72 and 74)

Recorded from the developers' reports; they take precedence over the sections above where they differ.

- **Route prompt:** tag names are **not** sent (they can reveal private topics). Habit, goal, category, account and event names still are.
- **Facts are loaded from repositories**, not `fetchQuery`.
- **Period facts** have no 10-day minimum; **tag days** follow the journal rules (access and *Keep from companion*).
- **Goals with no pace** get a fact saying why (no target date, not active…).
- **Journal search:** each search word is searched on its own and the results merged, newest first. When nothing matches, the companion uses `NO_JOURNAL_MATCH_TEXT` rather than inventing.
- **`sources` holds facts only**; excerpts live only in `ai_message_excerpts` (§2.1).
- **Import:** the privacy sweep (clearing excerpts of deleted or kept entries) also runs after an import.
- **Export:** the AI tables come last; tombstones keep `seq`.
- **Removal** of many chats is done in chunks, and the startup cleanup runs after the automatic backup.

## 7. Open questions

None blocking. Decided while writing:
- **Minimum Ollama 0.5.0** for structured outputs.
- **Temperature 0 for routing, 0.3 for answers**, so routing is repeatable and answers read naturally.
- **Deleted text is never shown or sent again**, but soft deletes keep it in the database file, as everywhere else in the app (§2.1). Chats are blanked on removal.

Decided with the user after the developer's review: when a journal entry is deleted or later kept from the companion, its excerpts are cleared from saved chats, but **old answer text is left as it was**.
