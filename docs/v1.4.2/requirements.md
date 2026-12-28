# Life DB V1.4.2 — Requirements

> Builds on: [V1.4.0 requirements](../v1.4.0/requirements.md) (AI-1..18, NFR-50..54) · [V1.4.1 requirements](../v1.4.1/requirements.md) (SEM-1..9, AI-19, DIST-7)
> Source: [`life-db-developer-overview.md`](../../life-db-developer-overview.md), *How the AI companion works*, *Provider*
> Companion docs: [`design.md`](./design.md) · [`tasks.md`](./tasks.md)

## 1. Purpose

V1.4.2 lets the AI companion use **other AI programs on the user's computer**, not only Ollama: **llama.cpp's server**, or any program that offers the common *OpenAI-compatible* interface on this computer. Some users already have one of these, and some prefer them.

**Life DB stays local.** It connects only to programs on this computer (`127.0.0.1`). Online AI services are not supported: the user decided the companion stays local. Everything in V1.4.0 and V1.4.1 still applies: what's sent, journal access, *Keep from companion*, search by meaning.

It also fixes the order of the answer fields Ask sends the model (AI-27), and lets the model's dates count for ranges Life DB can't read itself (AI-28).

## 2. Scope

### 2.1 In scope

| Area | Requirements |
| --- | --- |
| Choosing the AI program | AI-20, AI-21 |
| Status and models for other programs | AI-22, AI-23 |
| Search by meaning through other programs | AI-24 |
| Access key | AI-25 |
| What "local" means with other programs | AI-26 |
| Answer fields in the written order | AI-27 |
| The model's dates for ranges | AI-28 |
| Updated earlier requirements | AI-1, AI-2, AI-3, AI-9, AI-18, SEM-1, SEM-3, NFR-51, DIST-5 (see §5) |

### 2.2 Out of scope

| Item | Status |
| --- | --- |
| Online AI services (OpenAI, Anthropic, Google, hosted endpoints with the user's key) | **Not planned.** The companion stays local (user's decision). The roadmap is updated |
| **LM Studio as its own choice** | **Not offered** (user's decision). Its *LM Link* feature can answer a request made to this computer with a model on another linked computer, and nothing in its answers shows that. It still works through *Other program*, under the AI-26 note |
| Programs on another computer on the network | Not planned. Same reason: Life DB's requests never leave this computer |
| Downloading models through other programs | Not planned. The user loads models in their program |
| Two programs at once (e.g. chat in llama.cpp, search in Ollama) | Later, if asked for. One program serves both in V1.4.2. llama.cpp needs its router mode for both (AI-24) |

## 3. Glossary

| Term | Meaning |
| --- | --- |
| **AI program** | The program on this computer that runs the models: Ollama, llama.cpp's server, or another |
| **OpenAI-compatible** | A common way for programs to offer models (`/v1/models`, `/v1/chat/completions`, `/v1/embeddings`). llama.cpp, LM Studio and many others offer it |
| **Port** | The number that, with `127.0.0.1`, says where on this computer the program listens (Ollama 11434, llama.cpp 9931) |
| **Router mode** | llama.cpp's server running several models at once. A plain llama.cpp server runs one model |

## 4. Functional requirements

**AI-20 AI program.** Settings → AI SHALL have **AI program**, above *Model*, with:
- **Ollama** (the default; everything as in V1.4.0 and V1.4.1);
- **llama.cpp**;
- **Other program (OpenAI-compatible)**.

Each choice has a **Port**, filled in with the program's usual one and changeable (1024–65535). The address is always `127.0.0.1` and can't be changed. Changing the program or port clears the chosen chat and search models, the access key and the search index, and checks the status again.

**AI-21 Find it automatically.** **Look for AI programs** SHALL check the usual ports on this computer (11434, 9931, 8080, 1234) once, and list what answers ("llama.cpp on port 9931", "Other program on port 1234"), to choose from. It sends no access key; a program that asks for one is still listed. It runs only when pressed. Nothing is looked for in the background.

**AI-22 Status for other programs.** The status (AI-2) SHALL name the chosen program:
- **Ready:** *"llama.cpp is running with qwen2.5-7b-instruct."*;
- **Loading:** the program says it's still loading a model: *"llama.cpp is loading a model. Check again in a moment."* This isn't shown as a failure;
- **Not running:** *"Nothing is answering on port 9931. Start llama.cpp's server, then check again."*;
- **No model:** *"llama.cpp is running but offers no chat model. Load one, then check again."*;
- **Model missing:** as AI-2, naming the program;
- **Can't give structured answers:** when a model is checked, Life DB asks it for a tiny structured answer. If the program or model can't do it: *"This model or program can't give the structured answers Life DB needs. Try another model, or Ollama."*;
- **Needs a key:** the program asked for an access key (AI-25): *"llama.cpp needs an access key. Add it below."*

Ollama keeps its own statuses (version, *too old*, cloud models). Every user-facing text that says "Ollama" today (Ask's errors, the status note, the indexer's pause reasons, About) SHALL name the chosen program, except texts about downloads, which stay Ollama only.

**AI-23 Models from other programs.** The Model list SHALL show the models the program offers, without sizes when it doesn't give them. There's no download for other programs. Instead: *"Load or download models in llama.cpp."* (or *"in your AI program"*). The recommended model (V1.4.0 design §3.4) is shown as a hint ("Life DB works best with Qwen2.5 7B Instruct"). Chat and search models are told apart where the program says which is which, and otherwise by name (design §3.3).

Life DB chooses a chat model by itself only when that's safe: for llama.cpp when it offers exactly one chat model and doesn't say it's unloaded, and never for *Other program*, whose list may include models that aren't loaded. Otherwise the user chooses.

**AI-24 Search by meaning.** The search model (SEM-1) SHALL work through any AI program that offers embeddings. Its task prefixes, floor and margin come from the recommended search model when its name contains `mxbai-embed-large`. Other search models get no prefix and the default floor and margin (design §3.3). When the program can't embed, the search model list is empty with a message:
- llama.cpp: *"llama.cpp isn't offering a search model. For search by meaning alongside chat, start llama.cpp in router mode with an embedding model as well, and turn on embeddings for that model."* llama.cpp lists an embedding model even when embeddings are off for it, so the user may instead see the indexer's error, which includes llama.cpp's own words (*"Start it with `--embeddings`"*).
- Other program: *"This program isn't offering a search model. Load an embedding model in it."*

Chat keeps working without one.

**AI-25 Access key.** For a program other than Ollama, Settings → AI SHALL offer an optional **Access key**, for programs started with one (such as llama.cpp's `--api-key`). It's kept in the encrypted database as a device setting (not exported), shown as dots, and sent only to the chosen program on this computer. It's cleared when the program or port changes, so it's never sent to a different program.

**AI-26 What "local" means.** Under **Other program**, Settings → AI SHALL say: *"Life DB only connects to this computer. If the program on this port sends your questions to an online service or another computer, they leave this computer with it."* Life DB doesn't try to detect that. It's the user's program and the user's choice. For Ollama, the V1.4.0 cloud-model refusal still applies.

**AI-27 Answer fields in the written order.** The answer schema sent to the model (routing, the recheck, the structured-answer check) SHALL keep its keys in the order written in the code, for every program, Ollama included. Today they reach the model in alphabetical order, so it fills in names before it picks the question type, and dates it has to work out itself (*"Aug 5–9"*) suffer. The routing test questions are run again on Ollama after the fix (design §3.5).

**AI-28 The model's dates for ranges.** When a question has a **range word attached to a time** ("since August 5", "between March 3 and March 10"), **more than one date or month**, or **part of a month, season or year** ("the first week of June", "late June"), Life DB SHALL use the model's period instead of its own reading of the month, if the model gives a range of real dates. Otherwise (no period, *all time*, "the last 30 days", or dates that don't make sense) Life DB falls back to its own reading (the whole month, as in V1.4.1). A range word not attached to a time ("from savings to checking last month") changes nothing (design §3.6). With the keys in order (AI-27), `qwen2.5:7b` got 8 of 11 date questions right by itself, up from 0, but Life DB's reading turned four right answers into wrong ones:

| Question | The model | Life DB's reading (V1.4.1) |
| --- | --- | --- |
| since August 5 | Aug 5 – today | all of August |
| between March 3 and March 10 | Mar 3–10 | all of March |
| the first week of June | Jun 1–7 | all of June |
| in October and November | Oct 1 – Nov 30 | October only |

A time on its own (yesterday, last weekend, "August 5", a month) still wins over the model.

## 5. Changes to earlier requirements

- **AI-1:** Settings → AI gains *AI program*, *Port*, *Look for AI programs* and *Access key*.
- **AI-2 / AI-3:** the statuses and model list name the chosen program (AI-22, AI-23). Downloads are Ollama only.
- **AI-18 Privacy:** requests go only to the chosen program at `127.0.0.1` on the chosen port, under the same conditions as before.
- **SEM-1:** the search model comes from the chosen program (AI-24).
- **AI-9 Routing:** for ranges, several dates or months, and parts of a month, the model's period counts (AI-28); V1.4.1's "the whole month when its name is written out" stays only as the fallback.
- **SEM-3 Model updates:** a model replaced under the same name is noticed by its **identity**: Ollama's digest, or for llama.cpp the fixed details it reports about the model (design §3.3); details it doesn't report count as unknown, not as a change. As a safety net, a vector of a different length from the index's, while indexing or in a search, also rebuilds the index; until then Search shows word results only. A model updated without reported details may go unnoticed if its vectors keep their length (always the case for *Other program*, which reports none); *Clear search index* fixes that.
- **NFR-51 Local only:** the Rust guard allows `127.0.0.1` with any port from 1024 to 65535, and still refuses every other host (§7).
- **DIST-5 / privacy statement:** "The AI companion uses an AI program on this computer (Ollama by default). The companion only connects to that program on this computer. If you choose another program, what it does with your questions is up to it."

## 6. Open questions

None blocking. **Decided by the user** in review:

- **LM Studio isn't its own choice** (§2.2). It works through *Other program*.
- **llama.cpp:** one program for chat and search, with Settings explaining router mode (AI-24). No second port.
- **The answer field order fix is part of V1.4.2** (AI-27).
- **The model's dates for ranges are part of V1.4.2** (AI-28).

**Recommended options taken by the spec agent** (the user to confirm in review):

- **No downloads outside Ollama.** Other programs have their own model browsers.
- **Look for programs only when asked**, not in the background (AI-18's "only when the user opens the AI tab…" rule).
- **The access key is a device setting** in the encrypted database, not exported and not in the OS keyring. It protects a program on this computer, not an online account.
- **A note, not detection, for programs that forward requests** (AI-26).
- **Hosted providers are removed from the roadmap** (the user's decision to keep the companion local).

## 7. Non-functional requirements

All earlier NFRs still apply.

- **NFR-51 (changed) Local only.** Model requests SHALL be made from Rust, to `http://127.0.0.1:<port>` only, with the port from 1024 to 65535. Any other host is refused in Rust, including `localhost` spelled any other way, other loopback addresses, and names that need a lookup. No proxy, no redirects, as in V1.4.0. `tests/network.test.ts` and the Rust guard tests cover the new rule.
- **NFR-59 Same answers, any program.** The prompts, facts, routing, citations and privacy rules SHALL be the same whatever the program. Only the transport differs. The V1.4.0 and V1.4.1 tests that use the fake model run unchanged.
- **NFR-60 Testable without the programs.** The OpenAI-compatible client SHALL be tested against a mock server in Rust (list, structured answer, streaming, embeddings, errors, key, loading). A real llama.cpp is needed only for the manual check before release.
