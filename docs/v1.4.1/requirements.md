# Life DB V1.4.1 — Requirements

> Builds on: [V1.4.0 requirements](../v1.4.0/requirements.md) (AI) · [V1 requirements](../v1/requirements.md) (SRCH-1..5, JRN) · [V2.0.1 requirements](../v2.0.1/requirements.md) (SRCH-6..11)
> Source: [`life-db-developer-overview.md`](../../life-db-developer-overview.md), *How the AI companion works*, *Semantic search*
> Companion docs: [`design.md`](./design.md) · [`tasks.md`](./tasks.md)

## 1. Purpose

V1.4.1 adds **search by meaning** for the journal. A small embedding model, running in Ollama on the user's computer, turns each journal entry into numbers that capture what it's about. Searching "times I felt overwhelmed" then finds entries that say "everything piled up this week", even though they share no words.

It is used in two places:

- **Search** (SRCH): journal results gain *Similar in meaning*, below the word matches;
- **Ask** (AI-16): the companion picks journal excerpts by meaning as well as by words.

It also adds a **test copy** of the app (DIST-7), so developers can try changes in the running app without touching the user's real data or the key that unlocks it.

It follows V1.4.0's privacy rules. Journal text goes to the embedding model only when **journal access** is on (AI-14), never for entries kept from the companion (AI-15), and only to Ollama on this computer (AI-18).

## 2. Scope

### 2.1 In scope

| Area | Requirements |
| --- | --- |
| Embedding model and the index | SEM-1..4 |
| Search by meaning | SEM-5, SEM-6 |
| Ask uses meaning | SEM-7 |
| Privacy and export | SEM-8, SEM-9 |
| Period answers start with Life DB's own summary | AI-19 |
| A test copy with its own data and key | DIST-7 |
| Updated earlier requirements | AI-1, AI-3, AI-9, AI-10, AI-14, AI-16, SRCH-2 (see §5) |

### 2.2 Out of scope

| Item | Status |
| --- | --- |
| Search by meaning for habits, goals, events, money | Not planned. Their names are short and word search finds them |
| A vector database or SQLite extension | Not planned. A few thousand entries are compared directly (overview, *Semantic search*) |
| Exporting the index | Not planned. It's rebuilt from the journal (SEM-9) |
| Other endpoints for embeddings | V1.4.2, with chat |
| Similar entries on a journal entry's page ("More like this") | Later |

## 3. Glossary

| Term | Meaning |
| --- | --- |
| **Embedding model** | A small model that turns text into a list of numbers (a **vector**) so texts with similar meaning get similar vectors |
| **Chunk** | A piece of an entry, up to about 1,000 characters, split at paragraphs. Long entries have several |
| **Index** | The vectors of every chunk of every entry that may be indexed (SEM-2) |
| **Similarity** | How close two vectors are, from 0 to 1 (cosine similarity) |

## 4. Functional requirements

### 4.1 Embedding model and the index

**SEM-1 Embedding model.** Settings → AI SHALL have **Search model** below *Model*, listing the embedding models Ollama has. The chat model list (AI-3) SHALL list only models that can chat, and the search model list only models that can embed. **Download a search model** offers the recommended embedding model (design §3) with its size, through the same download dialog. The first one downloaded becomes the chosen one. **No search model is chosen automatically** otherwise, even when Ollama already has one: choosing it starts reading the journal, so it waits for the user's choice (#208). Cloud models are refused as for chat (NFR-51).

**SEM-2 What's indexed.** The index SHALL hold the chunks of live journal entries (title and body), except entries kept from the companion. Entries are indexed only while **the companion is on, journal access is on, and a search model is chosen and ready**.

**SEM-3 Building and keeping it current.**
- Indexing runs in the background, starting after the app is up. It continues where it stopped on the next launch. An import clears the index and rebuilds it.
- An entry is (re)indexed **30 seconds after its text last changed**. Only chunks whose text changed are sent again.
- Choosing a different search model, or Ollama updating the chosen one under the same name, rebuilds the whole index.
- Settings → AI shows the progress: "**Search by meaning:** 1,240 of 3,000 entries ready", then "Ready" or the reason it's paused (companion off, journal access off, no search model, Ollama not running).
- Indexing never makes typing or scrolling slower (NFR-56).

**SEM-4 Clearing.** Vectors SHALL be deleted at once when:
- their entry is deleted, or marked *Keep from companion*;
- **journal access is turned off**: the whole index. Turning it on again rebuilds it;
- the user presses **Clear search index** in Settings → AI.

Turning the companion off pauses indexing but keeps the index. Vectors are journal content in another form, so they're treated like journal text.

### 4.2 Search by meaning

**SEM-5 In Search.** When the index is ready, or at least partly built, a search with text SHALL also find journal entries **by meaning**:
- they're listed under **Similar in meaning**, after the journal word matches, at most 5, most similar first;
- entries already in the word matches aren't repeated;
- they're **rechecked by the chosen chat model** (design §4.2): the search model's 10 closest entries are sent to it, and only the ones it judges really about the search are shown. While the recheck runs, word matches are already shown and the section shows *"Checking…"*. If the recheck can't run (no chat model ready), fails, or hasn't answered within the 2 seconds of SEM-6, the section shows the search model's own closest entries instead, above a floor and close to the best (design §4.2). With none, the section isn't shown;
- each shows its title or date and the start of its most similar chunk (no highlighting: there's no matching word);
- the search's filters (date range, category, tag, SRCH-4) apply to them as to word matches.

While the index is still being built, the section's heading adds "(still learning your journal: 40%)".

Search by meaning finds many entries that don't share the search's words, but **not all**: small local models miss some feelings and topics (in testing, "grief" didn't find entries about a grandparent's death). The recheck can also leave out a right entry when what matters is near the end of a long one (design §4.2). The section is a help, not a promise.

**SEM-6 When it's not available.** With the companion off, journal access off, no search model or Ollama not running, Search works exactly as before, with no new section and no message. Search never waits more than **2 seconds** for meaning results (the query's vector and the recheck together): with no vector by then it shows word matches only, and with a vector but no recheck it shows the unchecked results (SEM-5).

### 4.3 Ask uses meaning

**SEM-7 Excerpts by meaning.** With the index available, for **journal questions that name what to look for** (design §4.5), the companion SHALL pick journal excerpts (AI-16) from both:
- chunks similar to what the question looks for (the words the route picks out, not the whole question; above the threshold), and
- word matches, as in V1.4.0.

They're merged without repeats, word matches first, at most 5 per answer. A meaning excerpt is its chunk, cut to about 400 characters. Other question types use word matches only, as in V1.4.0: embedding every question would load a second model and slow answers on small graphics cards. All of AI-14..16 still applies.

### 4.4 Period summary line

**AI-19 Period answers start with the facts.** For **period** questions ("What did I do last weekend?"), Life DB SHALL write the answer's first line itself, from the facts, before the model's text: the period's dates and its main figures, each cited. For example: *"Aug 8, 2026 – Aug 9, 2026: Sleep averaged 6 h [1]. Mood averaged 3 / 10 [2]."* (dates in full, in the user's date format, and those the figures cover) The model's text follows it. With no figures for the period, there's no summary line.

Small models (3B) often answered "no activity data" while holding the weekend's averages, and a prompt rule telling them to use the sources made larger models get dates wrong. A line built by Life DB is always right.

### 4.5 Test copy

**DIST-7 Test copy.** Developers SHALL be able to run a **test copy** of Life DB on the same computer as the user's real one, completely apart from it:
- **its own identity:** a different app identifier, so its data, settings, cache, logs and backups are in their own folders;
- **its own key:** a different keyring entry, so nothing done in the test copy (App lock, a lost key, a restore) can read, change or delete the real database's key;
- **every development run is a test copy:** running the app from source always uses the test identity. A development run with the real identity refuses to start and says how to run it;
- **it looks different:** the window title is "Life DB (test copy)", and a band at the top of the navigation says *"Test copy: separate data."*;
- **it doesn't update itself:** update checks are off, and Settings → Updates says *"Updates are off in the test copy."*;
- **made-up data:** Settings → About in the test copy has **Fill with made-up data**, which adds a small made-up history (habits, goals, journal, money) to an empty test copy. It's not in the real app;
- it can run while the real app is open.

The real app is unchanged. Its identifier, data folder and keyring entry stay as they are.

### 4.6 Privacy and export

**SEM-8 Privacy.** Journal text SHALL go to the embedding model only for indexing (SEM-2), and to the chat model only for the **recheck** (SEM-5): the title and best-matching part of at most 10 entries per search. Both come only from the one place allowed to read journal text for AI (NFR-52, design §4.4), and never include entries kept from the companion. The query a user types in Search is sent to the models only when the conditions of SEM-2 hold. Requests go only to Ollama on this computer.

**SEM-9 Not exported.** The index SHALL NOT be in exports. An import clears it, and it's rebuilt as in SEM-3.

## 5. Changes to earlier requirements

- **AI-1 / AI-3:** Settings → AI gains *Search model*, its download, the index progress and *Clear search index*. The chat model list shows only chat models.
- **AI-9 Routing:** Life DB reads more dates from the question itself: "my / the / this weekend" (the weekend just past, or the current one when asked on a weekend) and single dates ("August 5", "Aug 5", "5th of August", "the 5th"; a date after today means last year, or last month for "the 20th"). Ranges like "since August 5" or "Aug 5–9" and several dates in one question are unchanged: the whole month when its name is written out, otherwise the model's period (design §4.7).
- **AI-10 Question types:** a **journal** question also covers when the user felt, thought or experienced something ("When did I feel overwhelmed?"), not only what they wrote. A question the model sorts as a period, what changed or connections question but that has search words and mentions no time is answered as a journal question, unless it's a what changed or connections question that names one of the user's habits (design §4.8).
- **AI-14 Journal access:** the switch's hint adds "This also lets Life DB search your journal by meaning, with your chat model checking the results." Turning it off deletes the index (SEM-4).
- **AI-16 Excerpts:** also by meaning (SEM-7). Common English words ("the", "about", "write", "felt"…) no longer count as word matches, unless nothing else is left; this applies to every question with words, also without a search model.
- **SRCH-2 Results:** journal results may have a *Similar in meaning* section (SEM-5).

## 6. Open questions

None blocking. **Decided by the spec agent while the user was away** (the user asked for the recommended options):

- **One switch:** journal access (AI-14) also governs search by meaning. Indexing sends journal text to a model, so it needs the same consent. A separate switch would be a second privacy control to understand.
- **Turning journal access off deletes the index** (not just pauses it), because vectors are journal content in another form.
- **The index isn't exported** and is rebuilt after an import.
- **Recommended search model: `mxbai-embed-large`, with a recheck by the chat model** (the user's decision, after two live comparisons by developer 2; design §3). `nomic-embed-text`, the first choice, put unrelated searches above real matches too often. The recheck uses whichever chat model is chosen (only qwen2.5:7b was tested). Ask doesn't recheck its excerpts: the answer model reads them anyway.
- **A changed model rebuilds the index** (same name, new digest), rather than relying on the user to clear it.
- **AI-19, a period summary line written by Life DB**, ships in V1.4.1 rather than a 1.4.0 patch: 1.4.0 is about to be released, and `qwen2.5:7b`, the recommended model, already answers period questions well.
- **DIST-7, a test copy** (asked for by the user for V1.4.1): development runs always use it, so a developer can't open the real data by mistake. Made-up data is built in, so testing Ask end to end needs no real data.
- **Ask uses meaning only for journal questions** with words to look for, so other answers don't wait for a second model to load (developer 1's review).
- **Search stops waiting at 2 s but doesn't cancel** the query's embedding, so a model still loading isn't stopped.
- **Similar in meaning comes after word matches**, so the exact matches users expect stay first.

## 7. Non-functional requirements

All earlier NFRs still apply. Dataset: the NFR-1 journal (3,000 entries) with every entry indexed (about 6,000 chunks).

- **NFR-55 Meaning search speed.** Comparing a query vector with the whole index SHALL take under **50 ms**. A search with *Similar in meaning*, including embedding the query and the recheck with the chat model already loaded, should show within **2 seconds**; word matches never wait for it (SEM-6).
- **NFR-56 Indexing stays out of the way.** Indexing runs in small batches with pauses between them. A perf test SHALL show that typing in the journal editor and opening pages stay within their NFR-1 limits while indexing runs.
- **NFR-58 Steady timing tests.** Every timed step SHALL be measured three times and judged by the median, as the month switch and goal page tests already are. A step whose median misses its limit SHALL be measured once more (three times again), and fails only if that misses too. Limits aren't raised. (The Budgets save test takes 57–101 ms against 100 ms and spikes to about 300 ms on some CI runners, so it failed CI on `dev` twice.)
- **NFR-57 Journal privacy, extended.** NFR-52's tests SHALL also cover embedding: with journal access off, or an entry kept from the companion, no embedding **or recheck** request contains its text, and its vectors are gone.
