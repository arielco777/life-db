# Life DB V1.4.0 — Requirements

> Builds on: [V1 requirements](../v1/requirements.md) (JRN, SET, DIST-5, NFR-2) · [V2.0](../v2.0/requirements.md) (HIST, TRND) · [V2.1](../v2.1/requirements.md) (CORR) · [V2.2](../v2.2/requirements.md) (PACE) · [V1.2.6](../v1.2.6/requirements.md) (TIME) · [V1.3.0–V1.3.2](../v1.3.0/requirements.md) (MNY, BUD, NET)
> Source: [`life-db-developer-overview.md`](../../life-db-developer-overview.md) §20, *How the AI companion works*
> Companion docs: [`design.md`](./design.md) · [`tasks.md`](./tasks.md)

## 1. Purpose

V1.4.0 starts the **Local AI Companion**, the roadmap stage planned for 1.4.x. The user can ask questions about their life in plain words ("Why haven't I been sleeping well?", "Where did my money go last month?") and get answers built on their own data.

It works the way the overview describes:

- **Local.** The model runs in [Ollama](https://ollama.com) on the user's own computer. Life DB talks to it at `127.0.0.1:11434` only. Nothing leaves the device, and there's no account or cost.
- **Life DB computes the facts; the model explains them.** Models that run on a laptop write well but get arithmetic wrong. The model first turns the question into one of a fixed set of **question types**. Life DB computes the numbers with its existing analytics (V2.0–V2.2, the timeline, Money), and the model writes the answer from those facts, citing each one.
- **Optional.** AI is off until the user sets it up. Every other feature works without it.
- **Journal text is private by default.** The companion reads journal entries only when the user turns that on in Settings, and never reads an entry the user has marked *Keep from companion*.

The rest of the stage ships later:

| Version | Planned contents |
| --- | --- |
| **V1.4.0** (this spec) | Settings → AI (Ollama, models), the Ask page with saved chats, journal access controls |
| V1.4.1 | Semantic journal search (local embeddings); Ask finds journal excerpts by meaning |
| V1.4.2 | Other endpoints (LM Studio, llama.cpp, hosted providers with the user's key, with a warning), extras |

## 2. Scope

### 2.1 In scope

| Area | Requirements |
| --- | --- |
| Setup: Settings → AI, Ollama, models | AI-1..4 |
| The Ask page and chats | AI-5..8 |
| How a question is answered | AI-9..13 |
| Journal access | AI-14..16 |
| Export, privacy | AI-17, AI-18 |
| Updated earlier requirements | NAV-9, JRN-1, DIST-5, NFR-2, EXP-1, IMP-2 (see §5) |

### 2.2 Out of scope

| Item | Status |
| --- | --- |
| Semantic journal search, embeddings | V1.4.1 |
| Endpoints other than Ollama on this computer; hosted providers | V1.4.2 |
| The model calling tools on its own | Not planned. Life DB routes questions (AI-9) because small models pick tools badly |
| The companion changing data (logging a habit, adding a transaction) | Not planned. Ask only reads |
| Unprompted insights, weekly summaries, notifications | Later |
| AI on phones, or hosted AI | With the cloud (1.5.x), as a premium feature |
| Bundling or installing Ollama itself | Not planned. Ollama is a separate install; Life DB links to it and can download models through it (AI-3) |
| Voice | Not planned |

## 3. Glossary

| Term | Meaning |
| --- | --- |
| **Ollama** | A free program that runs language models on the user's computer and answers on `127.0.0.1:11434` |
| **Model** | The language model Ollama runs, such as a 3–8 billion parameter model (2–5 GB) |
| **Chat** | A saved conversation on the Ask page: the user's questions and the companion's answers |
| **Question type** | One of the kinds of question Life DB knows how to compute facts for (AI-10) |
| **Fact** | A sentence Life DB computed from the data, with its numbers and a link to where it came from ("Sleep averaged 6.4 h a night in the last 30 days, down from 7.1 h before") |
| **Citation** | A marker in an answer, such as [1], that points to the fact or journal excerpt it used |
| **Journal access** | The Settings switch that lets the companion read journal text (AI-14) |

## 4. Functional requirements

### 4.1 Setup

**AI-1 Settings → AI.** Settings SHALL have an **AI** tab with:
- **Use the AI companion** (off by default);
- the **status** of Ollama and the chosen model (AI-2);
- **Model**: the models Ollama has, to choose from (AI-3);
- **Journal access** (AI-14);
- **Delete chats older than**: Never (default), 30 days, 90 days, 1 year (AI-8);
- **Delete all chats**, after confirming.

Turning the companion off hides nothing else: chats stay until deleted, and the Ask page shows how to turn it back on.

**AI-2 Status.** The AI tab and the Ask page SHALL show one status, checked when they open and with **Check again**:
- **Ready:** "Ollama is running with *qwen2.5:7b*.";
- **No Ollama:** *"Ollama isn't running on this computer. Install it from ollama.com, start it, then check again."* with **Open ollama.com**;
- **No model:** *"Ollama is running but has no chat models yet."* with the model download (AI-3). Models that can't chat (such as search models) don't count;
- **Model missing:** the chosen model was removed from Ollama: *"qwen2.5:7b isn't in Ollama any more. Choose another model."*
- **Ollama too old:** a version without structured answers (design §3.1): *"Your Ollama is too old for Life DB. Update it from ollama.com."*

**AI-3 Models.** The Model list SHALL show the models Ollama has, with their size. When Ollama has none, or from **Download a model**, the tab SHALL offer the recommended models (design §3.4) with their download size and a short note ("best answers, needs 16 GB of memory", "lighter and faster, makes more mistakes"), and download the chosen one through Ollama with progress and **Cancel**. The first model downloaded becomes the chosen one. The Model list and the automatic choice use **chat models only**: a model's kind comes from the `capabilities` Ollama reports, or else its name and family, and models that can neither chat nor embed are left out. A recommended model that needs a newer Ollama than the one installed is checked before downloading: *"Your Ollama is too old for ministral-3:8b. Update it from ollama.com."* **Cloud models** (names ending in `:cloud` or `-cloud`, such as `gemma4:cloud`) are left out of the list, as is any model Ollama marks with a `remote_host`, whatever its name. Life DB refuses to download or use a model by these names (NFR-51).

**AI-4 First use.** The first time the user opens Ask with the companion ready, Ask SHALL show once, above the chat:
> *"Answers are written by a model running on your computer, from numbers Life DB works out. Nothing leaves this computer. The companion can't read your journal right now. You can let it in Settings → AI, and keep single entries private."*

with **OK** and **Open settings**. It isn't shown again after either button. If journal access is already on when it shows, its last two sentences read instead: *"The companion can read your journal, except the entries you keep from it. You can change that in Settings → AI."*

### 4.2 The Ask page

**AI-5 Ask page.** The app SHALL have an **Ask** page (`/ask`), linked in the navigation's *Review* group after Timeline (NAV-9). It has a list of chats (newest first) beside or above the current chat, **New chat**, and a question box. When the companion isn't on or isn't ready, the page shows the status (AI-2) and a link to Settings → AI instead of the question box. Saved chats can still be read.

**AI-6 Asking.** The user types a question and presses `Enter` (or **Ask**; `Shift+Enter` for a new line). The answer appears as it's written, after short progress steps: "Understanding your question…", "Looking at your data…", "Writing…". **Stop** ends it early; the part written so far is kept, marked *Stopped*. Questions are up to 1,000 characters. Empty questions can't be sent. While an answer is being written, the box stays editable but can't send.

**AI-7 Follow-ups.** Questions in the same chat SHALL be understood in context: "What about last year?" after a sleep question asks about sleep last year. The last 3 questions and answers of the chat are used for this.

**AI-8 Chats.** Each chat SHALL be saved as it goes. Its title is its first question, cut to 60 characters, and can be renamed. A chat can be deleted (after confirming), except while its answer is being written; a deleted chat's questions, answers and title are blanked, not just hidden. With *Delete chats older than* set, chats whose last message is older are deleted when the app starts. Chats are kept in the encrypted database like everything else.

### 4.3 How a question is answered

**AI-9 Routing.** Each question SHALL first be turned by the model into a **question type** with its details (which habits, goals, accounts or categories, which period), as structured data checked against a schema. Life DB then matches names to the user's records and works out dates from the logical today (SET-4). When a name matches several records, or none, the companion asks: *"Which habit do you mean: Sleep or Sleep quality?"*, with each one as a button.

**AI-10 Question types.** V1.4.0 SHALL answer these:

| Type | Example | Facts from |
| --- | --- | --- |
| Habit | "How's my sleep been?" | measure, trend, records (V2.0, HIST, TRND) |
| What changed | "What changed in my life this spring?" | What changed (V2.0), timeline items (TIME) |
| Connections | "What makes my mood better?" | connections (V2.1, CORR) |
| Goals | "Am I on track with my goals?" | goal pace and verdicts (V2.2, PACE) |
| Money | "Where did my money go last month?" | month totals, categories, budgets, net worth (MNY, BUD, NET) |
| A day or period | "What did I do last weekend?" | habit entries, events, duties, transactions in that period |
| Journal | "When did I write about the move?" | journal excerpts (AI-15), only with journal access on |

A question that fits none of them gets: *"I can't answer that from your data yet. I can tell you about your habits, what changed, connections, goals, money, a day or period, or your journal."*

**AI-11 Facts.** For a question, Life DB SHALL compute the facts with the same functions the app's own pages use, so Ask and the pages always agree. Each fact is a sentence with its numbers, and a link to the page it comes from (a habit's history, a goal, the Money month…). At most 20 facts and 5 journal excerpts go to the model for one answer. When there's too little data for a question ("only 4 days of Sleep logged"), the fact says so, and the answer should too.

**AI-12 Answers cite their facts.** The answer SHALL be written from the facts and excerpts only, with citations such as [1] after the sentences that use them. In the answer:
- each citation is a link to its fact's page or its journal entry;
- under the answer, **Based on** lists every fact and excerpt that was given, folded, so the user can check the numbers;
- citations to facts that weren't given are removed;
- **no invented numbers:** examples in the prompts SHALL NOT contain anything that could pass for the user's data. They use clearly made-up subjects and values. When an answer contains a number that isn't in any of its sources, the answer shows a small note under it (it can't catch a real number used wrongly, such as the right figure given for the wrong dates): *"Some numbers here aren't in the sources. Check them in Based on."* (design §4.6). Decided by the spec agent while the user was away, after live tests showed models repeating a prompt example's sleep figures as the user's data.

**AI-13 When it goes wrong.** Each of these SHALL show a message in the chat, keep the question, and offer **Try again**:
- Ollama stopped or can't be reached: *"Couldn't reach Ollama. Is it still running?"*;
- the model couldn't turn the question into a question type after 2 tries: *"I didn't understand that question. Try asking it another way."*;
- the model is too slow: nothing for 120 s: *"The model is taking too long. A smaller model may be faster."*

*Try again* also shows on notices and stopped answers. It's offered only on the chat's last message.

### 4.4 Journal access

**AI-14 Journal access setting.** **Let the companion read my journal** SHALL be **off by default**. While it's off:
- no journal text is ever sent to the model, as excerpts or in any other way;
- Journal questions (AI-10) answer: *"I can't read your journal right now. You can let me in Settings → AI."* with **Open settings**;
- other questions are answered from numbers, events and goals only.

Turning it on asks first: *"Let the companion read your journal? It runs on this computer, and nothing leaves it. Entries marked Keep from companion are never read."* Turning it off while an answer is being written stops that answer.

**AI-15 Keep from companion.** Each journal entry SHALL have a **Keep from companion** checkbox in the editor (off by default). An entry with it checked is never sent to the model, whatever the setting, and isn't counted or mentioned in answers. The journal list marks these entries with a small *Private* label.

**AI-16 Excerpts.** With journal access on, Life DB SHALL pick journal excerpts for a question by its period and its words (journal search, SRCH), newest first, at most 5. Each is cut to about 400 characters around the matching words, and given with its date and title. Entries kept from the companion are left out before anything else. Excerpts are saved only as their own rows (design §2.1), never inside a message's facts, so clearing them really removes them.

When an entry is deleted, or marked *Keep from companion* later, its excerpts are cleared from saved chats: *Based on* shows "A journal entry that's no longer available". The answers' text is left as it was.

### 4.5 Export and privacy

**AI-17 Export.** The JSON export (EXP-1) SHALL include chats and their messages (deleted ones as tombstones), the facts and excerpts each answer was based on, and each journal entry's *Keep from companion*. This is export **format 7**. AI settings, such as the chosen model, are settings and export like other settings.

**AI-18 Privacy.** Life DB SHALL send requests only to Ollama on this computer (`127.0.0.1`, port 11434) in V1.4.0, only while the companion is on, and only when the user opens the AI tab, opens Ask, asks a question or downloads a model. Turning the companion off stops an answer that's being written. The privacy statement says so (DIST-5, §5).

## 5. Changes to earlier requirements

- **NAV-9 Navigation groups:** *Review* becomes **Analytics, Timeline, Ask**.
- **JRN-1 Journal entry:** an entry also has *Keep from companion* (AI-15).
- **DIST-5 Privacy statement:** "All data stays on this computer. The app makes no requests except the optional update check and, when you turn on the AI companion, requests to Ollama running on this computer. Nothing is sent anywhere else."
- **NFR-2 Offline:** "The only network request the app makes is the optional update check" becomes "…the optional update check and, when the AI companion is on, requests from Rust to Ollama on this computer (loopback only)".
- **EXP-1 / IMP-2:** export format 7 (AI-17); the app reads formats 1 to 7.

## 6. Open questions

None blocking. Decided with the user: old answers keep their text when a journal entry they used is deleted or kept from the companion (only the excerpts are cleared); split (Ask in 1.4.0, semantic search in 1.4.1, other endpoints in 1.4.2); Life DB routes questions; chats saved with optional cleanup; journal access off by default with a per-entry opt-out and a first-use note.

Decided while writing, open to review:
- Ask is in the *Review* group, and visible even when AI is off, so the feature can be found.
- Follow-ups use the last 3 exchanges (AI-7), so small models' context stays small.
- The recommended models list (design §3.4) is a constant in the code, updated with releases.

## 7. Non-functional requirements

All earlier NFRs still apply.

- **NFR-50 Facts are fast.** Routing aside, Life DB SHALL compute a question's facts in under **500 ms** on the NFR-1 dataset with Money (NFR-38). The time to the first word of an answer depends on the user's computer and isn't a requirement; the progress steps (AI-6) show where it is.
- **NFR-51 Local only.** Model requests SHALL be made from Rust, never the webview, to the loopback address only. Any other host is refused in Rust. The webview's CSP stays local-only, and `tests/network.test.ts` checks both. Newer Ollama versions offer **cloud models** that forward prompts to ollama.com even though the request goes to `127.0.0.1`. Life DB SHALL leave them out of the model list and refuse to download or use them, so "local only" holds whatever the model.
- **NFR-52 Journal privacy is enforced in one place.** Journal text SHALL reach the model only through one function, which applies journal access and *Keep from companion*. Tests prove that with access off, or with an entry kept from the companion, its text never appears in any request.
- **NFR-53 Testable without a model.** Routing, name matching, facts, prompts and citations SHALL be tested with a fake model in the platform service. A real Ollama is only needed for the manual check before release.
- **NFR-54 Accessible Ask.** The chat is a log (`role="log"`) whose new answers are announced politely; the answer being written is marked busy (`aria-busy`), so it's announced once, when it's finished. Progress steps are announced. Citations are links with text names ("source 1: Sleep, last 30 days"). The page passes axe.
