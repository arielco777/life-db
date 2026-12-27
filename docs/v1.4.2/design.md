# Life DB V1.4.2 — Design

> Requirements: [`requirements.md`](./requirements.md) · Tasks: [`tasks.md`](./tasks.md)
> Builds on: [V1.4.0 design](../v1.4.0/design.md) §3 (Rust client, platform `ai`, status) · [V1.4.1 design](../v1.4.1/design.md) §3 (embeddings, model kinds)

## 1. Overview

```text
Settings → AI   + AI program · Port · Look for AI programs · Access key · local note
        │
useAiStatus / aiState     program-aware statuses (AI-22)
        │
platform.ai.*             unchanged shape; every call carries the connection { program, port }
        │
Rust core/src/ai.rs       Backend trait:
                            OllamaBackend   (V1.4.0/1.4.1, /api/*, NDJSON)
                            OpenAiBackend   (/v1/*, SSE)       ← new
                          guard: http://127.0.0.1:<1024..65535> only
```

Nothing above the platform service changes how it asks: routing, facts, prompts, citations, journal privacy and the indexer call the same `ai.route`, `ai.chat`, `ai.embed` (NFR-59).

## 2. Settings

Device settings (not in `PORTABLE_SETTINGS`, so not exported), like the other `ai.*` keys:

| Key | Default | Meaning |
| --- | --- | --- |
| `ai.program` | `'ollama'` | `'ollama' \| 'lm_studio' \| 'llama_cpp' \| 'openai'` |
| `ai.port` | `11434` | 1024–65535 |
| `ai.api_key` | `''` | AI-25. Never logged; never in an error message |

`PROGRAMS` (`src/features/ask/programs.ts`): `{ id, name, defaultPort, kind: 'ollama' | 'openai', modelsHint }`, with ports 11434, 1234, 8080, 8080 (Other).

Changing `ai.program` or `ai.port` clears `ai.model` and `ai.embed_model` and calls the indexer's `dropIndex()` and the chunk repository's `removeAll()` (models from different programs aren't comparable).

## 3. Rust

### 3.1 Guard and connection

- `struct Connection { program: Program, port: u16, api_key: Option<String> }`, passed from TS on every `ai_*` command (no Rust-side settings read).
- `base_url(conn)` = `http://127.0.0.1:{port}`. Refused unless `1024 ≤ port ≤ 65535`. The request builder's host check stays: host must be exactly `127.0.0.1` (NFR-51). No `localhost`, no `::1`, no DNS.
- The key is sent as `Authorization: Bearer <key>` to OpenAI-compatible programs only, and only when set. It's redacted from `Debug` and never put in `AiError.message`.

### 3.2 `OpenAiBackend`

| Life DB call | Request | Notes |
| --- | --- | --- |
| `status` | `GET /v1/models` (3 s) | `running` = any HTTP answer; 401/403 → `needs_key`. LM Studio: also `GET /api/v0/models` when it answers, for `type: 'llm' \| 'embeddings'` and load state |
| `route` | `POST /v1/chat/completions`, `stream: false`, `temperature: 0`, `response_format: { type: 'json_schema', json_schema: { name: 'route', schema, strict: true } }` (60 s) | The answer's `choices[0].message.content` |
| `chat` | same, `stream: true`, `temperature: 0.3` | **SSE**: `data: {…}` lines, `delta.content` tokens, ends at `data: [DONE]`. Lines reassembled across chunks (test splits mid-line). 120 s read timeout. Returns its token count, as Ollama's does |
| `embed` | `POST /v1/embeddings` `{ model, input: [...] }` (60 s) | `data[i].embedding`, ordered by `index` |
| `pull` | – | Not offered (AI-23) |

**Errors** map to the existing `AiError.kind`: connection refused → `unreachable`; timeouts → `timeout`; 404, or a 400 whose message names the model → `model_missing`; 401/403 → new kind **`needs_key`**; anything else → `http` with the program's message (key removed).

**Structured-answer probe (AI-22):** the first `route` for a `(program, port, model)` is preceded by a one-off probe: a schema `{ ok: boolean }` with the prompt "Answer ok: true." If the answer isn't valid JSON for the schema, or the program rejects `response_format`, the status becomes *can't give structured answers*. The result is cached in memory for the session.

### 3.3 Model kinds for other programs

- LM Studio: `/api/v0/models` `type` (`llm` → chat, `embeddings` → embedding), when it answers.
- Otherwise by name: contains `embed`, `bge`, `e5-`, `gte-` or `minilm` → embedding; anything else → chat.
- Recommended search model match (AI-24): a model name containing `nomic-embed-text` uses its prefixes and threshold.

### 3.4 Look for AI programs (AI-21)

`ai_find_programs() → { program, port }[]`: for ports 11434, 1234 and 8080, in parallel with a 1 s timeout each: `GET /api/version` (→ Ollama), else `GET /api/v0/models` (→ LM Studio), else `GET /v1/models` (→ llama.cpp on 8080 when its `owned_by` is `llamacpp`, otherwise *Other*). Only those three ports, only `127.0.0.1`.

## 4. Front end

- `AiService` gains `connection` on every call (or a `setConnection` called when settings change; the developer's choice, recorded in the sync). `AiStatus` gains `program`, and `state` gains `needs_key` and `no_structured`.
- `useAiStatus`/`aiState`: statuses and texts by program (AI-22). Ollama keeps *too old* and cloud-model checks. Downloads (`pull`) and `RECOMMENDED_MODELS` downloads only for Ollama; for others, the hint line (AI-23).
- **Settings → AI** (`AiSettings.tsx`):

```text
AI program   ( ) Ollama   (•) LM Studio   ( ) llama.cpp   ( ) Other program (OpenAI-compatible)
Port         [ 1234 ]   on this computer (127.0.0.1)          [ Look for AI programs ]
Access key   [ •••••• ]  Optional. Only if you started the program with one.
Status       ● LM Studio is running with qwen2.5-7b-instruct.    [ Check again ]
Model        [ qwen2.5-7b-instruct ▾ ]   Load or download models in LM Studio.
             Life DB works best with Qwen2.5 7B Instruct or Ministral 3 8B.
Search model [ text-embedding-nomic-embed-text-v1.5 ▾ ]
```

- *Other program* shows the AI-26 note under the choice.
- *Look for AI programs* lists what it found as buttons ("Use LM Studio on port 1234"); with nothing found: *"No AI program is answering on the usual ports. Start one, or enter its port."*
- Access key: `<input type="password" autocomplete="off">`, saved on blur.
- Settings → About: the DIST-5 statement's new wording (requirements §5).

## 5. Testing

- **Rust:** the guard (ports out of range, hosts other than `127.0.0.1`); the OpenAI backend against the mock server: models, LM Studio types, route with `response_format`, the probe (passing, invalid JSON, rejected), SSE streaming split mid-line and `[DONE]`, embeddings ordering, each error kind including `needs_key`, the key sent only when set and never in errors; `ai_find_programs` with mock servers on the three ports.
- **TS:** statuses and texts per program; no downloads for other programs; changing program or port clears models and the index; access key saved and not exported (export test); kinds by name.
- **Unchanged:** every V1.4.0/V1.4.1 fake-model test (NFR-59); `network.test.ts` with the new guard rule.
- **Manual (release, in the test copy, DIST-7):** with LM Studio and with llama.cpp's server, each with a chat and an embedding model: status, Ask with citations, search by meaning, a wrong key, and stopping the program mid-answer. Installing these programs needs the user's OK in the developer's session.

## 6. Open questions

- **LM Studio's context length:** LM Studio may load a model with a small context. Life DB's prompts are a few thousand tokens. The developer checks this during the manual test; if answers are cut, the status adds a hint to raise the context length in LM Studio.
- **`strict: true`** may be rejected by some programs. If so, the probe retries once without it and the result is recorded.
