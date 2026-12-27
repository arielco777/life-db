# Life DB V1.4.2 — Requirements

> Builds on: [V1.4.0 requirements](../v1.4.0/requirements.md) (AI-1..18, NFR-50..54) · [V1.4.1 requirements](../v1.4.1/requirements.md) (SEM-1..9, AI-19, DIST-7)
> Source: [`life-db-developer-overview.md`](../../life-db-developer-overview.md), *How the AI companion works*, *Provider*
> Companion docs: [`design.md`](./design.md) · [`tasks.md`](./tasks.md)

## 1. Purpose

V1.4.2 lets the AI companion use **other AI programs on the user's computer**, not only Ollama: **LM Studio**, **llama.cpp's server**, or any program that offers the common *OpenAI-compatible* interface on this computer. Some users already have one of these, and some prefer them.

**It stays local.** Life DB connects only to programs on this computer (`127.0.0.1`). Online AI services are not supported: the user decided the companion stays local. Everything in V1.4.0 and V1.4.1 still applies: what's sent, journal access, *Keep from companion*, search by meaning.

## 2. Scope

### 2.1 In scope

| Area | Requirements |
| --- | --- |
| Choosing the AI program | AI-20, AI-21 |
| Status and models for other programs | AI-22, AI-23 |
| Search by meaning through other programs | AI-24 |
| Access key | AI-25 |
| What "local" means with other programs | AI-26 |
| Updated earlier requirements | AI-1, AI-2, AI-3, AI-18, SEM-1, NFR-51, DIST-5 (see §5) |

### 2.2 Out of scope

| Item | Status |
| --- | --- |
| Online AI services (OpenAI, Anthropic, Google, hosted endpoints with the user's key) | **Not planned.** The companion stays local (user's decision). The roadmap is updated |
| Programs on another computer on the network | Not planned. Same reason: requests never leave this computer |
| Downloading models through other programs | Not planned. The user loads models in LM Studio or llama.cpp themselves |
| Two programs at once (e.g. chat in LM Studio, search in Ollama) | Later, if asked for. One program serves both in V1.4.2 |

## 3. Glossary

| Term | Meaning |
| --- | --- |
| **AI program** | The program on this computer that runs the models: Ollama, LM Studio, llama.cpp's server, or another |
| **OpenAI-compatible** | A common way for programs to offer models (`/v1/models`, `/v1/chat/completions`, `/v1/embeddings`). LM Studio, llama.cpp and many others offer it |
| **Port** | The number that, with `127.0.0.1`, says where on this computer the program listens (Ollama 11434, LM Studio 1234, llama.cpp 8080) |

## 4. Functional requirements

**AI-20 AI program.** Settings → AI SHALL have **AI program**, above *Model*, with:
- **Ollama** (the default; everything as in V1.4.0 and V1.4.1);
- **LM Studio**;
- **llama.cpp**;
- **Other program (OpenAI-compatible)**.

Each choice has a **Port**, filled in with the program's usual one and changeable (1024–65535). The address is always `127.0.0.1` and can't be changed. Changing the program or port clears the chosen chat and search models and the search index, and checks the status again.

**AI-21 Find it automatically.** **Look for AI programs** SHALL check the usual ports on this computer (11434, 1234, 8080) once, and list what answers ("LM Studio on port 1234"), to choose from. It runs only when pressed. Nothing is looked for in the background.

**AI-22 Status for other programs.** The status (AI-2) SHALL name the chosen program:
- **Ready:** *"LM Studio is running with qwen2.5-7b-instruct."*;
- **Not running:** *"Nothing is answering on port 1234. Start LM Studio's server, then check again."*;
- **No model:** *"LM Studio is running but has no chat model loaded. Load one in LM Studio, then check again."*;
- **Model missing:** as AI-2, naming the program;
- **Can't give structured answers:** the first time a model is used, Life DB asks it for a tiny structured answer. If the program or model can't do it: *"This model or program can't give the structured answers Life DB needs. Try another model, or Ollama."*;
- **Needs a key:** the program asked for an access key (AI-25): *"LM Studio needs an access key. Add it below."*

Ollama keeps its own statuses (version, *too old*, cloud models).

**AI-23 Models from other programs.** The Model list SHALL show the models the program offers, without sizes when it doesn't give them. There's no download for other programs. Instead: *"Load or download models in LM Studio."* The recommended models (V1.4.0 design §3.4) are shown as a hint ("Life DB works best with Qwen2.5 7B Instruct or Ministral 3 8B"). Chat and search models are told apart where the program says which is which, and otherwise by name (design §3.3).

**AI-24 Search by meaning.** The search model (SEM-1) SHALL work through any AI program that offers embeddings. Its task prefixes and threshold come from the recommended search model when its name matches (e.g. LM Studio's `text-embedding-nomic-embed-text-v1.5`). When the program can't embed, the search model list is empty with *"LM Studio isn't offering a search model. Load an embedding model in LM Studio."*

**AI-25 Access key.** For a program other than Ollama, Settings → AI SHALL offer an optional **Access key**, for programs started with one (such as llama.cpp's `--api-key`). It's kept in the encrypted database as a device setting (not exported), shown as dots, and sent only to the chosen program on this computer.

**AI-26 What "local" means.** Under **Other program**, Settings → AI SHALL say: *"Life DB only connects to this computer. If the program on this port sends your questions to an online service, they leave this computer with it."* Life DB doesn't try to detect that. It's the user's program and the user's choice. For Ollama, the V1.4.0 cloud-model refusal still applies.

## 5. Changes to earlier requirements

- **AI-1:** Settings → AI gains *AI program*, *Port*, *Look for AI programs* and *Access key*.
- **AI-2 / AI-3:** the statuses and model list name the chosen program (AI-22, AI-23). Downloads are Ollama only.
- **AI-18 Privacy:** requests go only to the chosen program at `127.0.0.1` on the chosen port, under the same conditions as before.
- **SEM-1:** the search model comes from the chosen program (AI-24).
- **NFR-51 Local only:** the Rust guard allows `127.0.0.1` with any port from 1024 to 65535, and still refuses every other host (§7).
- **DIST-5 / privacy statement:** "The AI companion runs on this computer through a program you choose (Ollama by default). Life DB never connects to it anywhere else."

## 6. Open questions

None blocking. **Recommended options taken by the spec agent** (the user to confirm in review):

- **One program for both chat and search.** Simpler settings. Two at once can come later.
- **No downloads outside Ollama.** Other programs have their own model browsers.
- **Look for programs only when asked**, not in the background (AI-18's "only when the user opens the AI tab…" rule).
- **The access key is a device setting** in the encrypted database, not exported and not in the OS keyring. It protects a program on this computer, not an online account.
- **A note, not detection, for programs that forward requests** (AI-26).
- **Hosted providers are removed from the roadmap** (the user's decision to keep the companion local).

## 7. Non-functional requirements

All earlier NFRs still apply.

- **NFR-51 (changed) Local only.** Model requests SHALL be made from Rust, to `http://127.0.0.1:<port>` only, with the port from 1024 to 65535. Any other host is refused in Rust, including `localhost` spelled any other way, other loopback addresses, and names that need a lookup. No proxy, no redirects, as in V1.4.0. `tests/network.test.ts` and the Rust guard tests cover the new rule.
- **NFR-59 Same answers, any program.** The prompts, facts, routing, citations and privacy rules SHALL be the same whatever the program. Only the transport differs. The V1.4.0 and V1.4.1 tests that use the fake model run unchanged.
- **NFR-60 Testable without the programs.** The OpenAI-compatible client SHALL be tested against a mock server in Rust (list, structured answer, streaming, embeddings, errors, key). Real LM Studio or llama.cpp is needed only for the manual check before release.
