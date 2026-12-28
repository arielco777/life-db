# Life DB V1.4.2 — Design

> Requirements: [`requirements.md`](./requirements.md) · Tasks: [`tasks.md`](./tasks.md)
> Builds on: [V1.4.0 design](../v1.4.0/design.md) §3 (Rust client, platform `ai`, status) · [V1.4.1 design](../v1.4.1/design.md) §3 (embeddings, model kinds)

## 1. Overview

```text
Settings → AI   + AI program · Port · Look for AI programs · Access key · local note
        │
useAiStatus / aiState     program-aware statuses (AI-22)
        │
platform.ai.*             unchanged shape; every call carries the connection { program, port, key }
        │
Rust core/src/ai.rs       Backend trait:
                            OllamaBackend   (V1.4.0/1.4.1, /api/*, NDJSON)
                            OpenAiBackend   (/v1/*, SSE)       ← new
                          guard: http://127.0.0.1:<1024..65535> only
                          schemas keep their key order (AI-27)
```

Nothing above the platform service changes how it asks: routing, facts, prompts, citations, journal privacy and the indexer call the same `ai.route`, `ai.chat`, `ai.embed` (NFR-59).

## 2. Settings

Device settings (not in `PORTABLE_SETTINGS`, so not exported), like the other `ai.*` keys:

| Key | Default | Meaning |
| --- | --- | --- |
| `ai.program` | `'ollama'` | `'ollama' \| 'llama_cpp' \| 'openai'` |
| `ai.port` | `11434` | 1024–65535 |
| `ai.api_key` | `''` | AI-25. Never logged; never in an error message |

`PROGRAMS` (`src/features/ask/programs.ts`): `{ id, name, defaultPort, kind: 'ollama' | 'openai', modelsHint }`, with ports 11434 (Ollama), 9931 (llama.cpp; 8080 was its older default) and 8080 (Other, changeable like every port).

**Changing `ai.program` or `ai.port`** (AI-20, AI-25). Settings are saved one key at a time, so the order matters:
1. clear `ai.model`, `ai.embed_model` and `ai.api_key`;
2. save the new `ai.program` and `ai.port`;
3. call the indexer's `clear()`. It stops the running loop, drops the index (through `companionJournal.dropIndex()`, which already calls `removeAll()` and empties the in-memory index) and checks again with the new settings. It rejects on failure, and Settings says so.

The status query key (`aiKeys.status`, today `['ai','status']`) and Search's meaning query key include program and port, so an old program's status or results never show after a switch. The indexer already reacts to any status answer while it waits on the program (#218).

## 3. Rust

### 3.1 Guard and connection

- `struct Connection { program: Program, port: u16, api_key: Option<String> }`, passed from TS on every `ai_*` command (no Rust-side settings read).
- `base_url(conn)` = `http://127.0.0.1:{port}`. Refused unless `1024 ≤ port ≤ 65535`. The request builder's host check stays: host must be exactly `127.0.0.1` (NFR-51). No `localhost`, no `::1`, no DNS.
- The key is sent as `Authorization: Bearer <key>` to OpenAI-compatible programs only, and only when set. It's redacted from `Debug` and never put in `AiError.message`.
- Model kinds (chat or embedding) stay worked out in Rust (V1.4.1), for every program.

### 3.2 `OpenAiBackend`

| Life DB call | Request | Notes |
| --- | --- | --- |
| `status` | `GET /v1/models` (3 s); llama.cpp also `GET /health` | `running` = any HTTP answer; 401/403 → `needs_key`; **503** (llama.cpp's "Loading model") → `loading`; any other error status → running with no models |
| `route` | `POST /v1/chat/completions`, `stream: false`, `temperature: 0`, `response_format: { type: 'json_schema', json_schema: { name: 'route', schema, strict: true } }` (60 s) | The answer's `choices[0].message.content`. If the program rejects `strict`, retry once without it (some write it as the string `"true"`) and remember that for the session |
| `chat` | same, `stream: true`, `temperature: 0.3` | **SSE** (below). 120 s read timeout. Returns its token count (from the `ai_chat` command, as Ollama's does) |
| `embed` | `POST /v1/embeddings` `{ model, input: [...] }` (60 s) | `data[i].embedding`, ordered by `index`. Groups of 16 (V1.4.1); if the program rejects a group as too large (llama.cpp limits a batch by its `--ubatch-size`), that group is retried **one input at a time**; a single input still refused as too large is **cut in half** and each half tried again, down to 100 characters (a piece of up to 1,000 characters can pass llama.cpp's default 512 tokens in some languages). The pieces' vectors are averaged, weighted by length, and scaled to length 1, so each input still gives one vector. If a piece of about 100 characters is still refused, the call fails with `http` (a badly configured program, not a long text). So one long text never stalls the index |
| `pull` | – | Not offered (AI-23) |

**SSE:** `data: {…}` lines, reassembled across chunks (the test splits mid-line), ending at `data: [DONE]`. A stream that ends after a chunk with a `finish_reason` but no `[DONE]` also counts as finished. A chunk without `delta.content` (the first one with only a role, a usage chunk, a model's thinking such as `reasoning_content`) is skipped; thinking is never shown or saved. An `error` object mid-stream ends the answer with an `http` error carrying the program's message (key removed). A thinking model may send no content for a while: Ask keeps its waiting indicator until the first content token, within the 120 s timeout.

**Errors** map to `AiError.kind`: connection refused → `unreachable`; timeouts → `timeout`; 404, or a 400 whose message says the model isn't found, loaded or valid → `model_missing` (naming the model isn't enough); 401/403 → new **`needs_key`**; a 503 whose message says it's loading → new **`loading`** (any other 503 → `http`); a model that can't give a structured answer → new **`no_structured`**; anything else → `http` with the program's message (key removed). Ask's error texts map the new kinds; in Search, any error already falls back to the unchecked list (V1.4.1).

**Structured-answer check (AI-22):** a separate call, **`ai.check(model)`** (60 s limit), not part of `route`, so it never delays a search's 2 s recheck, and not part of `ai.status()`, which the indexer also calls at app start and on its retries (a check there would make the program load the chat model in the background). Only `useAiStatus` (Settings and Ask) calls it, never the indexer: on Settings' *Check again*, when a model is chosen, and the first time Settings or Ask shows the status in a session for a `(program, port, model)`. The status shows *checking* until it answers. The call sends a schema `{ ok: boolean }` with the prompt "Answer ok: true." The result is cached in memory for the session. If it fails (invalid JSON for the schema, or `response_format` rejected even without `strict`), the status is *can't give structured answers* and `route` returns `no_structured` without asking. While the result is unknown, `route` just tries, and a schema failure falls back as today.

### 3.3 Model kinds, identity and search settings

- **llama.cpp:** `/v1/models` (with `owned_by: "llamacpp"` and `meta`). Kinds by name (below), as llama.cpp doesn't label them. Where `architecture.output_modalities` is given and lacks `text` (speech or decision models), the model is left out of both lists; an embedding model may also say `text`, so the name rule still decides between chat and search.
- **Other program:** `/v1/models`. Kinds by name: contains `embed`, `bge`, `e5-`, `gte-` or `minilm` → embedding; anything else → chat.
- **Choosing by itself (AI-23):** llama.cpp with exactly one chat model, whose `status.value` (in router mode, where the list covers every cached model) isn't `unloaded` → that one. *Other program* → never; the user chooses.
- **Identity (SEM-3):** `AiModel.digest` becomes an **identity** string: Ollama's digest; for llama.cpp the plain values (not a hash) of the program and only **fixed** fields of `meta` (`size`, `n_params`, `n_embd`, `n_vocab`), without the model id, which the index already stores as the model's name; for *Other program* the program and model id only. llama.cpp's `meta` can be null (while loading, or for a model the router hasn't loaded), so missing details mean **unknown**, not changed: the index is rebuilt only when both the stored and the new identity have their details and they differ, as in V1.4.1. Rows stored with an unknown identity take the known one later; if other rows show that the model changed, they're deleted too.
- **Length safety net (SEM-3):** if a chunk vector's length differs from the index's stored `dims`, the indexer drops the whole index (`dropIndex`) and rebuilds; `prepareIndex` wouldn't do, as it deletes nothing when the identity is the same. A swapped model with nothing pending sends no chunk embeds, so often only a **query** vector shows it, in Search or Ask: then `meaningSearch` returns no meaning results and `{ stale: true }` (today it silently returns nothing). Search's hook calls the indexer's `clear()`, which rebuilds, and then fails that query on purpose, so its empty result isn't kept in the cache; the similar entries come back with the next search. Until then Search shows word results only. Ask just answers from the word matches.
- **llama.cpp and embeddings (AI-24):** tried with llama.cpp 1.2.0. In router mode, an embedding model is listed but refused (*"This server does not support embeddings. Start it with `--embeddings`"*) unless embeddings are on for that model. `--embeddings` on the whole server limits it to embeddings, so for chat and search in one server it's set per model in the `--models-preset` file:

  ```ini
  [mxbai-embed-large-v1]
  model = /path/to/mxbai-embed-large-v1.gguf
  embeddings = true
  ```

- **Search settings (AI-24):** a search model whose name contains `mxbai-embed-large` uses the recommended model's query prefix, floor (0.47) and margin (0.07) (V1.4.1 design §3). Any other: no prefix, floor 0.47, margin 0.07.

### 3.4 Look for AI programs (AI-21)

`ai_find_programs() → { program, port, needsKey }[]`: for ports 11434, 9931, 8080 and 1234, in parallel, with a 1 s limit **per request** (so a port can take up to 2 s), sending **no key**: `GET /api/version` (→ Ollama), else `GET /v1/models` (→ llama.cpp when its models have `owned_by: "llamacpp"`, on any of these ports; otherwise *Other program*). A 401/403 still counts as found, with `needsKey`, but can't be identified: it's listed as llama.cpp on port 9931 and *Other program* elsewhere. A 503 with "Loading model" is listed as llama.cpp. Anything that gives no list of models is left out. Only these four ports, only `127.0.0.1`.

### 3.5 Schema key order (AI-27)

The route, recheck and check schemas are parsed by `serde_json`, which isn't built with `preserve_order`, so their keys reach the model in alphabetical order. Turn on `serde_json`'s **`preserve_order`** feature, for Ollama and the OpenAI backend alike (raw JSON wouldn't help: the schema already arrives in `ai_route` as a `serde_json` value). The feature applies to all JSON in the app's Rust code, database rows included, so the full Rust and TS test suites are the check, plus a Rust test that a schema's key order survives. Then run the developers' routing test questions (including the V1.4.1 date and feeling questions) on Ollama with `qwen2.5:7b`, with made-up data, and record the result in the PR. The developers' earlier test: "What did I do last weekend?" got the period *all* in alphabetical order and Dec 26–27 in the written order; question types were right 16 of 22 times either way.

### 3.6 The model's dates for ranges (AI-28)

A range word alone isn't enough: "Did I wake up **early** last week?", "Did I stay up **till** late yesterday?", "What did I move **from** savings **to** checking last month?" and "the difference **between** my mood and my energy this month" must keep Life DB's exact reading. And the model isn't always better: for "last month" it answered "last 30 days". So the word must be **attached to a time**.

A **time** is a date, a month, season or weekday name, a year, or today, yesterday, or this / last week, month, year or weekend. Inside `leavesPeriodToModel` only, "May" and "March" count only after in, during, of, since, for or a range word ("between March and May"), before a year, or as part of a date, or right after "and" or "or" and another month ("April and May"), so not as verbs; `periodFromText` itself is unchanged.

`leavesPeriodToModel(text)` in `periodText.ts` is true for:
1. `since`, `until`, `till`, `before` or `after`, then a time ("since August 5", "after June"), with an optional "the" or "on" between. "Since I moved in August" stays as today.
2. `between` + time + `and` + time; (`from`) time + `to` / `through` / `until` / `till` + time, also without `from` ("November 3 to 9", "June to August"); or a dash between dates ("Aug 5–9").
3. Two or more different dates or month names.
4. A part, then a month, season or year: "first / second / third / fourth / last week of", "first / second half of", "start / beginning / middle / end of", or "early / mid / late" directly before it ("late June", "mid-August").

**Which of the model's answers count** (`askRunner.ts`): only a `range` with real dates, in order, not starting after today. For `last_days`, `all`, no period or a bad range, `periodFromText`'s reading is used as before (the whole month).

Tests: each of the four questions in AI-28 with a good model range; each with the model giving `all`, `last_days`, no period or a bad range (falls back); the five sentences above keeping Life DB's reading; "may" and "march" as verbs not counting as months; a time on its own still winning. The date questions are run again on Ollama, with new ones added, and recorded in the PR.

## 4. Front end

- `AiService` gains **`setConnection`**, called when the settings change (chosen by the developers over passing the connection on every call). `AiService` gains `check(model)` (§3.2). `AiStatus` doesn't get `program` (the caller knows it from the settings); it gains optional flags `needsKey` and `loading` (#238). The status shown in Settings and Ask also covers *checking* and *can't give structured answers* (§3.2).
- `useAiStatus`/`aiState`: statuses and texts by program (AI-22). Ollama keeps *too old* and cloud-model checks. Downloads (`pull`) and `RECOMMENDED_MODELS` downloads only for Ollama; for others, the hint line (AI-23).
- **Program names in texts (AI-22):** "Ollama" in user-facing text becomes the chosen program's name in `askRunner`'s errors, `AiStatusNote`, the indexer's pause reasons and About. The pause reason `ollama_not_running` is renamed `program_not_running` (and `waitingOnOllama` in `journalIndexer.ts` to `waitingOnProgram`); Settings shows *"Paused: llama.cpp isn't running"*. `DownloadModelDialog` stays Ollama only. Rust error messages name the program too.
- **Settings → AI** (`AiPage.tsx`):

```text
AI program   ( ) Ollama   (•) llama.cpp   ( ) Other program (OpenAI-compatible)
Port         [ 9931 ]   on this computer (127.0.0.1)          [ Look for AI programs ]
Access key   [ •••••• ]  Optional. Only if you started the program with one.
Status       ● llama.cpp is running with qwen2.5-7b-instruct.    [ Check again ]
Model        [ qwen2.5-7b-instruct ▾ ]   Load or download models in llama.cpp.
             Life DB works best with Qwen2.5 7B Instruct.
Search model [ mxbai-embed-large-v1 ▾ ]
```

- *Other program* shows the AI-26 note under the choice.
- *Look for AI programs* lists what it found as buttons ("Use llama.cpp on port 9931"; "Use Other program on port 1234 (needs a key)"); with nothing found: *"No AI program is answering on the usual ports. Start one, or enter its port."*
- Access key: `<input type="password" autocomplete="off">`, saved on blur.
- Settings → About: the DIST-5 statement's new wording (requirements §5).

## 5. Testing

- **Rust:** the guard (ports out of range, hosts other than `127.0.0.1`); schema key order kept; the OpenAI backend against the mock server: models, route with `response_format` and the retry without `strict`, the check (passing, invalid JSON, rejected), SSE split mid-line, chunks without content, thinking skipped, an error mid-stream and `[DONE]`, embeddings ordering, a group retried one at a time and a single input too large cut in half and still returning one vector, a 100-character piece refused failing with `http`, each error kind including `needs_key`, `loading` and `no_structured`, the key sent only when set and never in errors; `ai_find_programs` with mock servers on the four ports, no key sent, a 401 still listed.
- **TS:** statuses and texts per program; no downloads for other programs; changing program or port clears models, key and index in order, and the status and meaning query keys change; access key saved and not exported (export test); choosing a model by itself only when safe; program names in Ask's errors and the indexer's pause reasons.
- **`tests/journalIndexer.test.ts`:** a model with an empty identity; an identity whose details go missing (unknown) not rebuilding; a chunk vector length change rebuilding the index; a query vector of a new length returning `stale`, Search calling `clear()`, and a rebuild. **`meaningSearch.test.ts`:** a query key change by program.
- **Unchanged:** every V1.4.0/V1.4.1 fake-model test (NFR-59). `network.test.ts` pins the literal `http://127.0.0.1:11434` today; it changes to the new guard rule.
- **Manual (release, in the test copy, DIST-7):** with llama.cpp's server, plain and in router mode with a chat and an embedding model: status (including while loading), Ask with citations, search by meaning, a wrong key, and stopping the program mid-answer. Installing it needs the user's OK in the developer's session.

## 6. Open questions

- **Context length:** a program may load a model with a small context. Life DB's prompts are a few thousand tokens. The developer checks this during the manual test; if answers are cut, the status adds a hint to raise the context length in the program.
