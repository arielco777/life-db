//! AI programs with the common OpenAI-compatible interface: llama.cpp's server and others
//! (V1.4.2 design §3.2, §3.3). The address guard, the key and the timeouts are `AiClient`'s.

use super::*;
use std::collections::VecDeque;

/// A text the program refuses as too long is halved, but not into pieces shorter than this.
const MIN_PIECE_CHARS: usize = 100;

/// A request the program answered with an error.
struct Refused {
    status: StatusCode,
    /// The program's own words, which may hold what it was sent: never logged.
    message: String,
}

impl Refused {
    /// Whether the request itself was wrong for this program: a setting it doesn't know, say.
    fn not_understood(&self) -> bool {
        matches!(self.status.as_u16(), 400 | 415 | 422 | 501) && !self.model_missing()
    }

    fn model_missing(&self) -> bool {
        let text = self.message.to_lowercase();
        let gone = [
            "not found",
            "not exist",
            "not loaded",
            "unknown model",
            "invalid model",
        ];
        self.status == StatusCode::NOT_FOUND
            || (self.status == StatusCode::BAD_REQUEST
                && text.contains("model")
                && gone.iter().any(|g| text.contains(g)))
    }

    /// Whether a text was longer than the program can embed. llama.cpp's limit is its
    /// `--ubatch-size`; versions differ in the status they answer with.
    fn too_long(&self) -> bool {
        let text = self.message.to_lowercase();
        self.status == StatusCode::PAYLOAD_TOO_LARGE
            || ["too large", "too long", "exceed", "maximum context"]
                .iter()
                .any(|t| text.contains(t))
    }
}

/// Why a request has no answer: the program refused it, or it failed on the way.
enum Failure {
    Refused(Refused),
    Failed(AiError),
}

impl From<AiError> for Failure {
    fn from(e: AiError) -> Self {
        Self::Failed(e)
    }
}

#[derive(Deserialize)]
struct Completion {
    choices: Vec<Choice>,
}

/// One choice of a whole reply (`message`) or of a streamed chunk (`delta`).
#[derive(Deserialize)]
struct Choice {
    #[serde(alias = "delta")]
    message: Option<Said>,
    finish_reason: Option<String>,
}

#[derive(Deserialize)]
struct Said {
    /// Missing or null in the first chunk, and while a model is thinking.
    content: Option<String>,
}

impl AiClient {
    fn learned(&self) -> MutexGuard<'_, Learned> {
        self.learned.lock().unwrap_or_else(|p| p.into_inner())
    }

    pub(super) async fn openai_status(&self) -> AiResult<AiStatus> {
        let limit = self.timeouts.status;
        let answer = match self.get("/v1/models")?.timeout(limit).send().await {
            Ok(r) => r,
            Err(e) if e.is_connect() => return Ok(AiStatus::default()),
            Err(e) => return Err(AiError::request(self.program, &e)),
        };
        let mut status = AiStatus {
            running: true,
            ..AiStatus::default()
        };
        match answer.status() {
            StatusCode::UNAUTHORIZED | StatusCode::FORBIDDEN => {
                status.needs_key = true;
                return Ok(status);
            }
            StatusCode::SERVICE_UNAVAILABLE => {
                status.loading = true;
                return Ok(status);
            }
            // Something runs there, but it offers no models.
            code if !code.is_success() => return Ok(status),
            _ => {}
        }
        let list: Json = self.json(answer).await?;
        let entries = list.get("data").and_then(Json::as_array);
        status.models = entries
            .into_iter()
            .flatten()
            .filter_map(|m| model(self.program, m))
            .collect();
        if self.program == Program::LlamaCpp {
            // It lists its model before the model can answer.
            let health = self.get("/health")?.timeout(limit).send().await;
            status.loading = health.is_ok_and(|r| r.status() == StatusCode::SERVICE_UNAVAILABLE);
        }
        Ok(status)
    }

    pub(super) async fn openai_route(
        &self,
        model: &str,
        messages: &[ChatMessage],
        schema: &Json,
    ) -> AiResult<String> {
        let key = (self.program, self.port, model.to_string());
        if self.learned().structured.get(&key) == Some(&false) {
            return Err(self.no_structured());
        }
        let reply = self.structured(model, messages, schema).await;
        reply.map_err(|f| self.failed(f))
    }

    /// Whether a model can answer in the shape of a schema (AI-22), asked with a tiny one. The
    /// result is kept for `route`. Always true for Ollama, without asking.
    pub async fn check(&self, model: &str) -> AiResult<bool> {
        if self.program == Program::Ollama {
            return Ok(true);
        }
        let schema = json!({
            "type": "object",
            "properties": { "ok": { "type": "boolean" } },
            "required": ["ok"],
            "additionalProperties": false,
        });
        let question = [ChatMessage {
            role: "user".into(),
            content: "Answer ok: true.".into(),
        }];
        let able = match self.structured(model, &question, &schema).await {
            Ok(text) => serde_json::from_str::<Json>(text.trim())
                .is_ok_and(|v| v.get("ok").is_some_and(Json::is_boolean)),
            Err(Failure::Refused(r)) if r.not_understood() => false,
            Err(f) => return Err(self.failed(f)),
        };
        let key = (self.program, self.port, model.to_string());
        self.learned().structured.insert(key, able);
        Ok(able)
    }

    /// One whole reply in the shape of `schema`. A program that refuses `strict` is asked again
    /// without it, and from then on at once.
    async fn structured(
        &self,
        model: &str,
        messages: &[ChatMessage],
        schema: &Json,
    ) -> Result<String, Failure> {
        let here = (self.program, self.port);
        let ask = |strict: bool| {
            let mut format = json!({ "name": "route", "schema": schema });
            if strict {
                format["strict"] = json!(true);
            }
            let body = json!({
                "model": model,
                "messages": messages,
                "stream": false,
                "temperature": 0,
                "response_format": { "type": "json_schema", "json_schema": format },
            });
            async move {
                let request = self.post("/v1/chat/completions", &body)?;
                self.answer(request.timeout(self.timeouts.route)).await
            }
        };
        let strict = !self.learned().without_strict.contains(&here);
        let reply: Completion = match ask(strict).await {
            Err(Failure::Refused(r)) if strict && r.not_understood() => {
                let reply = ask(false).await?;
                self.learned().without_strict.insert(here);
                reply
            }
            other => other?,
        };
        let said = reply.choices.into_iter().next().and_then(|c| c.message);
        let text = said.and_then(|m| m.content);
        Ok(text.ok_or_else(|| self.unexpected())?)
    }

    pub(super) async fn openai_chat(
        &self,
        model: &str,
        messages: &[ChatMessage],
        mut on_token: impl FnMut(String) -> bool,
    ) -> AiResult<()> {
        let body = json!({
            "model": model,
            "messages": messages,
            "stream": true,
            "temperature": 0.3,
        });
        let sent = self.send(self.post("/v1/chat/completions", &body)?).await?;
        let accepted = self.accepted(sent).await;
        let mut response = accepted.map_err(|r| self.failed(Failure::Refused(r)))?;
        let mut lines = Lines::default();
        let mut finished = false;
        loop {
            let chunk = response.chunk().await;
            let chunk = chunk.map_err(|e| AiError::request(self.program, &e))?;
            let ended = chunk.is_none();
            let ready = match chunk {
                Some(bytes) => lines.push(&bytes),
                None => lines.rest().into_iter().collect(),
            };
            for line in ready {
                // Anything but data is a comment or an event's name.
                let Some(data) = line.trim_ascii().strip_prefix(b"data:") else {
                    continue;
                };
                let data = data.trim_ascii();
                if data == b"[DONE]" {
                    return Ok(());
                }
                let data: Json = serde_json::from_slice(data).map_err(|_| self.unexpected())?;
                if data.get("error").is_some_and(|e| !e.is_null()) {
                    return Err(AiError::new(AiErrorKind::Http, self.shown(&message(&data))));
                }
                // A chunk that only counts tokens has no choices.
                let Ok(chunk) = serde_json::from_value::<Completion>(data) else {
                    continue;
                };
                let Some(choice) = chunk.choices.into_iter().next() else {
                    continue;
                };
                finished |= choice.finish_reason.is_some();
                let text = choice.message.and_then(|m| m.content).unwrap_or_default();
                if !text.is_empty() && !on_token(text) {
                    return Err(AiError::cancelled());
                }
            }
            if ended {
                // Some programs just stop after the last chunk.
                return if finished {
                    Ok(())
                } else {
                    Err(AiError::cut_off(self.program))
                };
            }
        }
    }

    pub(super) async fn openai_embed(
        &self,
        model: &str,
        inputs: &[String],
    ) -> AiResult<Vec<Vec<f32>>> {
        if inputs.is_empty() {
            return Ok(vec![]);
        }
        let vectors = match self.embed_together(model, inputs).await {
            Err(Failure::Refused(r)) if r.too_long() => {
                let mut vectors = vec![];
                for text in inputs {
                    vectors.push(self.embed_long(model, text).await?);
                }
                vectors
            }
            other => other.map_err(|f| self.failed(f))?,
        };
        self.usable(vectors, inputs.len())
    }

    async fn embed_together(
        &self,
        model: &str,
        inputs: &[String],
    ) -> Result<Vec<Vec<f32>>, Failure> {
        #[derive(Deserialize)]
        struct Reply {
            data: Vec<Row>,
        }
        #[derive(Deserialize)]
        struct Row {
            index: usize,
            embedding: Vec<f32>,
        }

        let body = json!({ "model": model, "input": inputs });
        let request = self.post("/v1/embeddings", &body)?;
        let reply: Reply = self.answer(request.timeout(self.timeouts.embed)).await?;
        let mut rows = reply.data;
        rows.sort_by_key(|r| r.index);
        if !rows.iter().enumerate().all(|(i, r)| r.index == i) {
            return Err(self.unexpected().into());
        }
        let vectors = rows.into_iter().map(|r| r.embedding).collect();
        Ok(self.usable(vectors, inputs.len())?)
    }

    /// One vector for one text. A text the program refuses as too long is cut in half, and its
    /// pieces' vectors are averaged by their length, so one long entry can't stop the index.
    async fn embed_long(&self, model: &str, text: &str) -> AiResult<Vec<f32>> {
        let mut pieces = VecDeque::from([text.to_string()]);
        let mut sum: Vec<f32> = vec![];
        let mut cut = false;
        while let Some(piece) = pieces.pop_front() {
            let one = std::slice::from_ref(&piece);
            match self.embed_together(model, one).await {
                Ok(mut vectors) => {
                    let vector = vectors.remove(0);
                    if !cut {
                        return Ok(vector);
                    }
                    if sum.is_empty() {
                        sum = vec![0.0; vector.len()];
                    }
                    if sum.len() != vector.len() {
                        return Err(self.unexpected());
                    }
                    let weight = piece.chars().count() as f32 / length(&vector);
                    for (s, x) in sum.iter_mut().zip(&vector) {
                        *s += x * weight;
                    }
                }
                Err(Failure::Refused(r)) if r.too_long() => {
                    let Some((a, b)) = halves(&piece) else {
                        return Err(self.failed(Failure::Refused(r)));
                    };
                    cut = true;
                    pieces.push_front(b);
                    pieces.push_front(a);
                }
                Err(f) => return Err(self.failed(f)),
            }
        }
        let all = length(&sum);
        Ok(sum.into_iter().map(|x| x / all).collect())
    }

    /// Sends a request and reads its whole JSON answer.
    async fn answer<T: for<'de> Deserialize<'de>>(
        &self,
        request: RequestBuilder,
    ) -> Result<T, Failure> {
        let sent = self.send(request).await?;
        let response = self.accepted(sent).await.map_err(Failure::Refused)?;
        let read = response.json().await;
        Ok(read.map_err(|e| AiError::request(self.program, &e))?)
    }

    async fn accepted(&self, response: Response) -> Result<Response, Refused> {
        let status = response.status();
        if status.is_success() {
            return Ok(response);
        }
        let body: Json = response.json().await.unwrap_or_default();
        Err(Refused {
            status,
            message: message(&body),
        })
    }

    fn failed(&self, failure: Failure) -> AiError {
        let refused = match failure {
            Failure::Failed(e) => return e,
            Failure::Refused(r) => r,
        };
        let loading = refused.message.to_lowercase().contains("loading");
        let kind = match refused.status {
            StatusCode::UNAUTHORIZED | StatusCode::FORBIDDEN => AiErrorKind::NeedsKey,
            StatusCode::SERVICE_UNAVAILABLE if loading => AiErrorKind::Loading,
            _ if refused.model_missing() => AiErrorKind::ModelMissing,
            _ => AiErrorKind::Http,
        };
        let text = if refused.message.is_empty() {
            let code = refused.status.as_u16();
            format!("{} replied with HTTP {code}", self.program.name())
        } else {
            self.shown(&refused.message)
        };
        AiError::new(kind, text)
    }

    /// A program's message, cut short and without the access key (AI-25).
    fn shown(&self, message: &str) -> String {
        if self.api_key.is_empty() {
            shorten(message)
        } else {
            shorten(&message.replace(&self.api_key, "…"))
        }
    }

    fn no_structured(&self) -> AiError {
        AiError::new(
            AiErrorKind::NoStructured,
            "this model or program can't give structured answers",
        )
    }
}

/// The message of an error reply: `{ "error": { "message" } }`, or simpler forms of it.
fn message(body: &Json) -> String {
    let error = body.get("error").unwrap_or(body);
    let text = error.get("message").unwrap_or(error).as_str();
    text.unwrap_or_default().to_string()
}

fn length(vector: &[f32]) -> f32 {
    let sum: f32 = vector.iter().map(|x| x * x).sum();
    // Not zero, so it can be divided by; a vector of zeros stays one.
    if sum > 0.0 { sum.sqrt() } else { 1.0 }
}

/// Two halves of a text, cut at a space near the middle if there is one; None if it's too short.
fn halves(text: &str) -> Option<(String, String)> {
    let count = text.chars().count();
    if count < 2 * MIN_PIECE_CHARS {
        return None;
    }
    let at = |n: usize| text.char_indices().nth(n).map_or(text.len(), |(i, _)| i);
    let (low, middle) = (at(count * 2 / 5), at(count / 2));
    let space = text[low..middle].rfind(char::is_whitespace);
    let (a, b) = text.split_at(space.map_or(middle, |i| low + i));
    Some((a.to_string(), b.to_string()))
}

/// A model from `/v1/models`, or None if it neither writes nor embeds text.
fn model(program: Program, entry: &Json) -> Option<AiModel> {
    let name = entry.get("id")?.as_str()?.to_string();
    let makes = entry.pointer("/architecture/output_modalities");
    if let Some(makes) = makes.and_then(Json::as_array)
        && !makes.iter().any(|m| m == "text")
    {
        return None;
    }
    let meta = |field: &str| entry.get("meta")?.get(field)?.as_u64();
    Some(AiModel {
        kind: kind_by_name(&name),
        size_bytes: meta("size").unwrap_or(0),
        digest: match program {
            // Only what stays the same while the model loads and unloads (SEM-3).
            Program::LlamaCpp => ["size", "n_params", "n_embd", "n_vocab"]
                .into_iter()
                .map(|f| meta(f).map(|n| n.to_string()))
                .collect::<Option<Vec<_>>>()
                .map_or(String::new(), |d| format!("llama_cpp:{}", d.join("-"))),
            _ => format!("openai:{name}"),
        },
        loaded: match entry.pointer("/status/value").and_then(Json::as_str) {
            Some("loaded") => Some(true),
            Some("unloaded") => Some(false),
            _ => None,
        },
        name,
    })
}

/// These programs don't say what a model is for, but search models are named for it.
fn kind_by_name(name: &str) -> AiModelKind {
    // llama.cpp names a model by its file's path: the folders say nothing.
    let name = name.rsplit(['/', '\\']).next().unwrap_or(name);
    let name = name.to_lowercase();
    let starts_a_word = |part: &str| {
        name.match_indices(part)
            .any(|(i, _)| !name[..i].ends_with(char::is_alphanumeric))
    };
    if name.contains("embed")
        || name.contains("minilm")
        || ["bge", "e5-", "gte-"].into_iter().any(starts_a_word)
    {
        AiModelKind::Embedding
    } else {
        AiModelKind::Chat
    }
}

#[cfg(test)]
mod tests {
    use super::super::tests::{FAST, Handler, block_on, question, read_whole, reply, stall, to};
    use super::*;
    use std::net::TcpListener;
    use std::sync::mpsc;
    use std::thread;

    struct Request {
        line: String,
        key: Option<String>,
        body: Json,
    }

    /// A mock program: answers one connection per handler, in order. Returns a client for it,
    /// using `key`, and the requests it received.
    fn mock(
        program: Program,
        key: &str,
        handlers: Vec<Handler>,
    ) -> (AiClient, mpsc::Receiver<Request>) {
        let listener = TcpListener::bind("127.0.0.1:0").unwrap();
        let port = listener.local_addr().unwrap().port();
        let (tx, rx) = mpsc::channel();
        thread::spawn(move || {
            for handler in handlers {
                let (mut stream, _) = listener.accept().unwrap();
                let (head, body) = read_whole(&mut stream);
                let _ = tx.send(Request {
                    line: head.lines().next().unwrap().replace(" HTTP/1.1", ""),
                    key: head
                        .lines()
                        .filter_map(|l| l.split_once(": "))
                        .find(|(k, _)| k.eq_ignore_ascii_case("authorization"))
                        .map(|(_, v)| v.to_string()),
                    body: serde_json::from_str(&body).unwrap_or_default(),
                });
                handler(&mut stream);
            }
        });
        let connection = Connection {
            api_key: key.into(),
            ..to(program, port)
        };
        let http = AiHttp::with(FAST).unwrap();
        (AiClient::connect(&http, &connection).unwrap(), rx)
    }

    fn llama(handlers: Vec<Handler>) -> (AiClient, mpsc::Receiver<Request>) {
        mock(Program::LlamaCpp, "", handlers)
    }

    fn ok(body: &'static str) -> Handler {
        reply("200 OK", vec![body.as_bytes()])
    }

    fn error(status: &'static str, body: &'static str) -> Handler {
        reply(status, vec![body.as_bytes()])
    }

    const HEALTHY: &str = r#"{"status":"ok"}"#;
    const LOADING: &str =
        r#"{"error":{"code":503,"message":"Loading model","type":"unavailable_error"}}"#;
    const ANSWER: &str = r#"{"choices":[{"message":{"role":"assistant","content":"{\"ok\":true}"},"finish_reason":"stop"}]}"#;

    #[test]
    fn llama_cpp_lists_its_models() {
        let (client, rx) = llama(vec![
            ok(r#"{"object":"list","data":[
                {"id":"../embeddings/Qwen2.5-7B-Instruct-Q4_K_M.gguf","owned_by":"llamacpp","created":1,
                 "meta":{"vocab_type":2,"n_vocab":152064,"n_ctx_train":32768,"n_embd":3584,"n_params":7615616512,"size":4677120000}},
                {"id":"ggml-org/mxbai-embed-large-v1:F16","meta":null,"status":{"value":"unloaded"},
                 "architecture":{"output_modalities":["text"]}},
                {"id":"b","status":{"value":"loaded","args":[]}},
                {"id":"voice","architecture":{"output_modalities":["audio"]}},
                {"object":"no id"}
            ]}"#),
            ok(HEALTHY),
        ]);
        let status = block_on(client.status()).unwrap();
        assert_eq!(
            serde_json::to_value(&status).unwrap(),
            json!({ "running": true, "models": [
                { "name": "../embeddings/Qwen2.5-7B-Instruct-Q4_K_M.gguf", "sizeBytes": 4677120000u64,
                  "kind": "chat", "digest": "llama_cpp:4677120000-7615616512-3584-152064" },
                { "name": "ggml-org/mxbai-embed-large-v1:F16", "sizeBytes": 0, "kind": "embedding",
                  "digest": "", "loaded": false },
                { "name": "b", "sizeBytes": 0, "kind": "chat", "digest": "", "loaded": true },
            ]})
        );
        assert_eq!(rx.recv().unwrap().line, "GET /v1/models");
        assert_eq!(rx.recv().unwrap().line, "GET /health");
    }

    #[test]
    fn another_program_is_told_by_its_names_only() {
        let (client, rx) = mock(
            Program::OpenAi,
            "",
            vec![ok(
                r#"{"data":[{"id":"text-embedding-x","created":5,"meta":{"size":1}}]}"#,
            )],
        );
        let models = block_on(client.status()).unwrap().models;
        assert_eq!(models[0].digest, "openai:text-embedding-x");
        assert_eq!(models[0].kind, AiModelKind::Embedding);
        assert_eq!(rx.iter().count(), 1); // no /health
    }

    #[test]
    fn kinds_come_from_the_name() {
        use AiModelKind::{Chat, Embedding};
        for (name, kind) in [
            ("mxbai-embed-large-v1", Embedding),
            ("nomic-embed-text-v1.5.Q8_0.gguf", Embedding),
            ("BAAI/bge-m3", Embedding),
            ("multilingual-e5-large", Embedding),
            ("gte-small", Embedding),
            ("all-MiniLM-L6-v2", Embedding),
            ("qwen2.5-7b-instruct", Chat),
            ("embeddings/llama-3.2-3b.gguf", Chat),
            (r"C:\bge-files\gemma.gguf", Chat),
            ("large5-turbo", Chat),
        ] {
            assert_eq!(kind_by_name(name), kind, "{name}");
        }
    }

    #[test]
    fn status_tells_a_missing_key_and_loading_apart() {
        for code in ["401 Unauthorized", "403 Forbidden"] {
            let (client, _rx) = llama(vec![error(code, "")]);
            let s = block_on(client.status()).unwrap();
            assert!(s.running && s.needs_key && !s.loading);
        }
        let list = r#"{"data":[{"id":"m","meta":null}]}"#;
        for handlers in [
            vec![error("503 Service Unavailable", LOADING)],
            vec![ok(list), error("503 Service Unavailable", LOADING)],
        ] {
            let (client, _rx) = llama(handlers);
            let s = block_on(client.status()).unwrap();
            assert_eq!(serde_json::to_value(&s).unwrap()["loading"], json!(true));
            assert!(s.running && !s.needs_key);
        }
        // Something else is on that port.
        let (client, _rx) = llama(vec![error("404 Not Found", "<html>")]);
        let s = block_on(client.status()).unwrap();
        assert!(s.running && s.models.is_empty());
    }

    #[test]
    fn nothing_on_the_port_is_not_running() {
        let port = {
            let l = TcpListener::bind("127.0.0.1:0").unwrap();
            l.local_addr().unwrap().port()
        };
        let http = AiHttp::with(FAST).unwrap();
        let client = AiClient::connect(&http, &to(Program::LlamaCpp, port)).unwrap();
        assert_eq!(block_on(client.status()).unwrap(), AiStatus::default());
        let e = block_on(client.route("m", &question(), &json!({}))).unwrap_err();
        assert_eq!(e.kind, AiErrorKind::Unreachable);
        assert_eq!(e.message, "llama.cpp can't be reached");
    }

    #[test]
    fn route_sends_the_schema_and_returns_the_text_as_it_is() {
        let (client, rx) = llama(vec![ok(ANSWER)]);
        let schema: Json = serde_json::from_str(r#"{"z":1,"a":{"y":2,"b":3}}"#).unwrap();
        let text = block_on(client.route("m", &question(), &schema)).unwrap();
        assert_eq!(text, r#"{"ok":true}"#);
        let request = rx.recv().unwrap();
        assert_eq!(request.line, "POST /v1/chat/completions");
        assert_eq!(request.key, None);
        assert_eq!(
            request.body,
            json!({
                "model": "m",
                "messages": [{ "role": "user", "content": "How did I sleep?" }],
                "stream": false,
                "temperature": 0,
                "response_format": { "type": "json_schema",
                    "json_schema": { "name": "route", "schema": schema, "strict": true } },
            })
        );
        // In the written order (AI-27).
        let sent = &request.body["response_format"]["json_schema"]["schema"];
        assert_eq!(sent.to_string(), schema.to_string());
    }

    #[test]
    fn a_program_that_refuses_strict_is_asked_without_it() {
        let refusal = r#"{"error":{"message":"'strict' must be a string"}}"#;
        let (client, rx) = llama(vec![
            error("400 Bad Request", refusal),
            ok(ANSWER),
            ok(ANSWER),
        ]);
        for _ in 0..2 {
            block_on(client.route("m", &question(), &json!({}))).unwrap();
        }
        let strict: Vec<_> = rx
            .iter()
            .map(|r| {
                r.body["response_format"]["json_schema"]
                    .get("strict")
                    .cloned()
            })
            .collect();
        // Remembered: the second question is asked once.
        assert_eq!(strict, [Some(json!(true)), None, None]);
    }

    #[test]
    fn check_finds_out_whether_a_model_can_give_structured_answers() {
        let (client, _rx) = llama(vec![ok(ANSWER)]);
        assert!(block_on(client.check("m")).unwrap());

        let prose = r#"{"choices":[{"message":{"content":"ok: true"}}]}"#;
        let no = r#"{"error":{"message":"response_format is not supported"}}"#;
        for handlers in [
            vec![ok(prose)],
            vec![error("400 Bad Request", no), error("400 Bad Request", no)],
        ] {
            let (client, rx) = llama(handlers);
            assert!(!block_on(client.check("m")).unwrap());
            let asked = rx.try_iter().count();
            // Then a question is refused at once, without asking.
            let e = block_on(client.route("m", &question(), &json!({}))).unwrap_err();
            assert_eq!(e.kind, AiErrorKind::NoStructured);
            assert!(asked > 0 && rx.try_iter().count() == 0);
        }
    }

    #[test]
    fn a_check_that_fails_on_the_way_decides_nothing() {
        let (client, _rx) = llama(vec![error("503 Service Unavailable", LOADING), ok(ANSWER)]);
        let e = block_on(client.check("m")).unwrap_err();
        assert_eq!(e.kind, AiErrorKind::Loading);
        assert!(block_on(client.route("m", &question(), &json!({}))).is_ok());
    }

    #[test]
    fn chat_joins_events_cut_anywhere_and_skips_the_rest() {
        let (client, rx) = llama(vec![reply(
            "200 OK",
            vec![
                b": keep-alive\n\ndata: {\"choices\":[{\"delta\":{\"role\":\"assistant\",\"content\":null}}]}\n\ndata: {\"cho",
                b"ices\":[{\"delta\":{\"reasoning_content\":\"Hmm\"}}]}\n\ndata: {\"choices\":[{\"delta\":{\"content\":\"Caf\xc3",
                b"\xa9 \"}}]}\r\n\r\ndata:{\"choices\":[{\"delta\":{\"content\":\"time\"},\"finish_reason\":null}]}\n\n",
                b"data: {\"choices\":[],\"usage\":{\"total_tokens\":9}}\n\ndata: [DONE]\n\ndata: broken",
            ],
        )]);
        let mut tokens = vec![];
        block_on(client.chat("m", &question(), |t| {
            tokens.push(t);
            true
        }))
        .unwrap();
        assert_eq!(tokens, ["Café ", "time"]);
        let body = rx.recv().unwrap().body;
        assert_eq!(body["stream"], json!(true));
        assert_eq!(body["temperature"], json!(0.3));
    }

    #[test]
    fn chat_ends_with_done_or_a_last_chunk_and_reports_anything_else() {
        const HI: &str = "data: {\"choices\":[{\"delta\":{\"content\":\"Hi\"}}]}\n\n";
        const LAST: &str = "data: {\"choices\":[{\"delta\":{},\"finish_reason\":\"stop\"}]}\n\n";
        const BROKEN: &str = "data: {\"error\":{\"message\":\"out of memory\"}}\n\n";
        let run = |parts: Vec<&'static [u8]>| {
            let (client, _rx) = llama(vec![reply("200 OK", parts)]);
            block_on(client.chat("m", &question(), |_| true)).map_err(|e| (e.kind, e.message))
        };
        assert_eq!(run(vec![HI.as_bytes(), LAST.as_bytes()]), Ok(()));
        let (kind, message) = run(vec![HI.as_bytes(), BROKEN.as_bytes()]).unwrap_err();
        assert_eq!(
            (kind, message.as_str()),
            (AiErrorKind::Http, "out of memory")
        );
        assert_eq!(
            run(vec![HI.as_bytes()]).unwrap_err().0,
            AiErrorKind::Unreachable
        );
        assert_eq!(
            run(vec![b"data: <html>\n"]).unwrap_err().0,
            AiErrorKind::Http
        );

        let (client, _rx) = llama(vec![stall(HI.as_bytes()), stall(HI.as_bytes())]);
        let e = block_on(client.chat("m", &question(), |_| true)).unwrap_err();
        assert_eq!(e.kind, AiErrorKind::Timeout);
        let e = block_on(client.chat("m", &question(), |_| false)).unwrap_err();
        assert_eq!(e.kind, AiErrorKind::Cancelled);
    }

    #[test]
    fn embed_puts_the_vectors_in_the_texts_order() {
        let (client, rx) = llama(vec![ok(
            r#"{"data":[{"index":1,"embedding":[0,2]},{"index":0,"embedding":[1,0]}]}"#,
        )]);
        let texts = ["a".to_string(), "b".to_string()];
        assert_eq!(
            block_on(client.embed("e", &texts)).unwrap(),
            [[1.0, 0.0], [0.0, 2.0]]
        );
        let request = rx.recv().unwrap();
        assert_eq!(request.line, "POST /v1/embeddings");
        assert_eq!(request.body, json!({ "model": "e", "input": texts }));
        assert_eq!(block_on(client.embed("e", &[])).unwrap(), [[0.0; 0]; 0]);
    }

    #[test]
    fn embed_refuses_vectors_that_do_not_fit_the_texts() {
        for body in [
            r#"{"data":[{"index":0,"embedding":[1]}]}"#,
            r#"{"data":[{"index":0,"embedding":[1]},{"index":0,"embedding":[1]}]}"#,
            r#"{"data":[{"index":0,"embedding":[1]},{"index":1,"embedding":[1,2]}]}"#,
            r#"{"data":[{"index":0,"embedding":[]},{"index":1,"embedding":[]}]}"#,
        ] {
            let (client, _rx) = llama(vec![ok(body)]);
            let e = block_on(client.embed("e", &["a".into(), "b".into()])).unwrap_err();
            assert_eq!(e.kind, AiErrorKind::Http, "{body}");
        }
    }

    const TOO_LONG: &str = r#"{"error":{"code":500,"message":"input is too large to process. increase the physical batch size","type":"server_error"}}"#;

    #[test]
    fn a_text_too_long_is_halved_and_still_gives_one_vector() {
        let refuse = || error("500 Internal Server Error", TOO_LONG);
        let (client, rx) = llama(vec![
            refuse(),                                          // both together
            ok(r#"{"data":[{"index":0,"embedding":[3,4]}]}"#), // the short one
            refuse(),                                          // the long one
            ok(r#"{"data":[{"index":0,"embedding":[2,0]}]}"#), // its halves
            ok(r#"{"data":[{"index":0,"embedding":[0,5]}]}"#),
        ]);
        let long = "é".repeat(400);
        let texts = ["short".to_string(), long.clone()];
        let vectors = block_on(client.embed("e", &texts)).unwrap();
        assert_eq!(vectors.len(), 2);
        // Left as the program gave it.
        assert_eq!(vectors[0], [3.0, 4.0]);
        // Equal halves: the average direction, with length 1.
        for x in &vectors[1] {
            assert!((x - 0.5f32.sqrt()).abs() < 1e-6, "{vectors:?}");
        }
        let sent: Vec<_> = rx.iter().map(|r| r.body["input"].clone()).collect();
        assert_eq!(sent[2], json!([long]));
        let half = "é".repeat(200);
        assert_eq!((&sent[3], &sent[4]), (&json!([half]), &json!([half])));
    }

    #[test]
    fn a_short_text_refused_as_too_long_fails() {
        let refuse = || error("500 Internal Server Error", TOO_LONG);
        let (client, rx) = llama(vec![refuse(), refuse()]);
        let e = block_on(client.embed("e", &["a".repeat(150)])).unwrap_err();
        assert_eq!(e.kind, AiErrorKind::Http);
        assert!(e.message.contains("too large"));
        assert_eq!(rx.iter().count(), 2);
    }

    #[test]
    fn halves_cut_at_a_space_and_lose_nothing() {
        let text = "word ".repeat(100);
        let (a, b) = halves(&text).unwrap();
        assert!(a.ends_with("word") && b.starts_with(" word"));
        assert_eq!(format!("{a}{b}"), text);
        assert!(halves(&"é".repeat(199)).is_none());
        assert!(halves(&"é".repeat(200)).is_some());
    }

    #[test]
    fn errors_are_told_apart() {
        for (status, body, kind) in [
            ("401 Unauthorized", "", AiErrorKind::NeedsKey),
            ("403 Forbidden", "", AiErrorKind::NeedsKey),
            ("503 Service Unavailable", LOADING, AiErrorKind::Loading),
            ("503 Service Unavailable", "", AiErrorKind::Http),
            ("404 Not Found", "", AiErrorKind::ModelMissing),
            (
                "400 Bad Request",
                r#"{"error":{"message":"model 'm' not found"}}"#,
                AiErrorKind::ModelMissing,
            ),
            (
                "500 Internal Server Error",
                r#"{"error":"boom"}"#,
                AiErrorKind::Http,
            ),
        ] {
            let (client, _rx) = llama(vec![error(status, body)]);
            let e = block_on(client.route("m", &question(), &json!({}))).unwrap_err();
            assert_eq!(e.kind, kind, "{status} {body}");
            let (client, _rx) = llama(vec![error(status, body)]);
            let e = block_on(client.chat("m", &question(), |_| true)).unwrap_err();
            assert_eq!(e.kind, kind, "{status} {body}");
        }
    }

    #[test]
    fn the_key_goes_only_to_the_program_and_never_into_an_error() {
        let (client, rx) = mock(
            Program::OpenAi,
            " s3cret ",
            vec![
                error(
                    "401 Unauthorized",
                    r#"{"error":{"message":"Invalid API key s3cret"}}"#,
                ),
                reply(
                    "200 OK",
                    vec![b"data: {\"error\":{\"message\":\"bad s3cret\"}}\n"],
                ),
            ],
        );
        let e = block_on(client.route("m", &question(), &json!({}))).unwrap_err();
        assert_eq!(e.message, "Invalid API key …");
        let e = block_on(client.chat("m", &question(), |_| true)).unwrap_err();
        assert_eq!(e.message, "bad …");
        for request in rx.iter() {
            assert_eq!(request.key.as_deref(), Some("Bearer s3cret"));
        }

        // Never to Ollama, even if one is left in the settings.
        let (client, rx) = mock(
            Program::Ollama,
            "s3cret",
            vec![ok(r#"{"message":{"content":"{}"},"done":true}"#)],
        );
        block_on(client.route("m", &question(), &json!({}))).unwrap();
        assert_eq!(rx.recv().unwrap().key, None);
    }

    #[test]
    fn models_are_only_downloaded_through_ollama() {
        let (client, rx) = llama(vec![]);
        assert!(block_on(client.pull("m", |_| true)).is_err());
        assert_eq!(rx.iter().count(), 0);
    }
}
