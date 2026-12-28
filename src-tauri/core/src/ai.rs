//! The AI companion's connection to the AI program the user chose: Ollama (V1.4.0 design §3.1)
//! or another one (V1.4.2 design §3). Requests go to the loopback address only (NFR-51): the URL
//! guard refuses other hosts, redirects aren't followed, and the system's proxy settings are
//! ignored, so Life DB itself sends nothing to another computer. Ollama's cloud models are
//! refused too: they look local, but Ollama forwards what they're sent to ollama.com. Nothing
//! here logs what is sent or received (SEC-3).

use futures_util::future::{AbortHandle, Abortable};
use reqwest::{Client, RequestBuilder, Response, StatusCode, Url};
use serde::{Deserialize, Serialize};
use serde_json::{Value as Json, json};
use std::collections::{HashMap, HashSet};
use std::fmt;
use std::future::Future;
use std::sync::{Arc, Mutex, MutexGuard};
use std::time::Duration;

mod find;
mod openai;
pub use find::{FoundProgram, find_programs};

const LOOPBACK: &str = "127.0.0.1";
/// Ports below this belong to the system's own services, not to an AI program (AI-20).
const MIN_PORT: u16 = 1024;
/// Longest part of an error message from the AI program that is passed on.
const MAX_ERROR_CHARS: usize = 300;

/// The AI programs the companion can use (AI-20).
#[derive(Debug, Clone, Copy, PartialEq, Eq, Hash, Serialize, Deserialize)]
#[serde(rename_all = "snake_case")]
pub enum Program {
    Ollama,
    LlamaCpp,
    /// Any other OpenAI-compatible program.
    #[serde(rename = "openai")]
    OpenAi,
}

impl Program {
    fn name(self) -> &'static str {
        match self {
            Self::Ollama => "Ollama",
            Self::LlamaCpp => "llama.cpp",
            Self::OpenAi => "The AI program",
        }
    }
}

/// Which program a request goes to. The frontend sends it with every command.
#[derive(Clone, Deserialize)]
#[serde(rename_all = "camelCase")]
pub struct Connection {
    pub program: Program,
    pub port: u16,
    /// Empty for none (AI-25).
    pub api_key: String,
}

/// Without the key, so it can't end up in a log.
impl fmt::Debug for Connection {
    fn fmt(&self, f: &mut fmt::Formatter<'_>) -> fmt::Result {
        f.debug_struct("Connection")
            .field("program", &self.program)
            .field("port", &self.port)
            .field("has_key", &!self.api_key.is_empty())
            .finish()
    }
}

#[derive(Debug, Clone, Copy, PartialEq, Eq, Serialize)]
#[serde(rename_all = "snake_case")]
pub enum AiErrorKind {
    /// The program isn't running, or stopped in the middle of a reply.
    Unreachable,
    /// Nothing arrived in time (AI-13).
    Timeout,
    ModelMissing,
    /// The access key is missing or wrong (AI-25).
    NeedsKey,
    /// The program is still loading a model.
    Loading,
    /// The program or model can't answer in the shape of a schema (AI-22).
    NoStructured,
    /// Any other failure, including a reply that isn't what the program should send.
    Http,
    Cancelled,
}

/// Crosses the IPC boundary as `{ kind, message }`.
#[derive(Debug, Clone, PartialEq, Eq, Serialize, thiserror::Error)]
#[error("{message}")]
pub struct AiError {
    pub kind: AiErrorKind,
    pub message: String,
}

pub type AiResult<T> = std::result::Result<T, AiError>;

impl AiError {
    fn new(kind: AiErrorKind, message: impl Into<String>) -> Self {
        Self {
            kind,
            message: message.into(),
        }
    }
    fn cancelled() -> Self {
        Self::new(AiErrorKind::Cancelled, "cancelled")
    }
    fn unexpected(program: Program) -> Self {
        let name = program.name();
        Self::new(
            AiErrorKind::Http,
            format!("{name} sent an unexpected reply"),
        )
    }
    fn cut_off(program: Program) -> Self {
        let name = program.name();
        Self::new(
            AiErrorKind::Unreachable,
            format!("{name} stopped before it finished"),
        )
    }
    fn request(program: Program, e: &reqwest::Error) -> Self {
        let name = program.name();
        if e.is_timeout() {
            Self::new(
                AiErrorKind::Timeout,
                format!("{name} took too long to reply"),
            )
        } else if e.is_decode() && !e.is_body() {
            Self::unexpected(program)
        } else {
            // Refused, reset, or closed in the middle of a reply.
            Self::new(AiErrorKind::Unreachable, format!("{name} can't be reached"))
        }
    }
}

/// One message of a chat, as the frontend and Ollama both write it.
#[derive(Debug, Clone, Serialize, Deserialize)]
pub struct ChatMessage {
    pub role: String,
    pub content: String,
}

/// What a model is for. Only chat models can answer questions.
#[derive(Debug, Clone, Copy, PartialEq, Eq, Serialize)]
#[serde(rename_all = "snake_case")]
pub enum AiModelKind {
    Chat,
    Embedding,
}

#[derive(Debug, Clone, PartialEq, Eq, Serialize)]
#[serde(rename_all = "camelCase")]
pub struct AiModel {
    pub name: String,
    pub size_bytes: u64,
    pub kind: AiModelKind,
    /// Changes when the model is replaced under the same name (SEM-3). Empty while the program
    /// reports nothing to tell it by.
    pub digest: String,
    /// Whether it's in memory, when the program says so (AI-23).
    #[serde(skip_serializing_if = "Option::is_none")]
    pub loaded: Option<bool>,
}

/// What `ai_status` tells the frontend (AI-2, AI-22).
#[derive(Debug, Clone, Default, PartialEq, Eq, Serialize)]
#[serde(rename_all = "camelCase")]
pub struct AiStatus {
    pub running: bool,
    #[serde(skip_serializing_if = "Option::is_none")]
    pub version: Option<String>,
    #[serde(skip_serializing_if = "std::ops::Not::not")]
    pub needs_key: bool,
    #[serde(skip_serializing_if = "std::ops::Not::not")]
    pub loading: bool,
    pub models: Vec<AiModel>,
}

/// Bytes of a model download so far, over all the files it consists of.
#[derive(Debug, Clone, Copy, PartialEq, Eq, Serialize)]
pub struct PullProgress {
    pub completed: u64,
    pub total: u64,
}

#[derive(Debug, Clone, Copy)]
struct Timeouts {
    /// Whole request, when looking for programs: something on this computer answers at once.
    find: Duration,
    /// Whole request.
    status: Duration,
    /// Whole request.
    route: Duration,
    /// Whole request, including loading the model.
    embed: Duration,
    /// Between two reads, so a slow but steady stream is fine.
    read: Duration,
}

const TIMEOUTS: Timeouts = Timeouts {
    find: Duration::from_secs(1),
    status: Duration::from_secs(3),
    route: Duration::from_secs(60),
    embed: Duration::from_secs(60),
    read: Duration::from_secs(120),
};

/// The HTTP client every connection shares.
#[derive(Clone)]
pub struct AiHttp {
    http: Client,
    timeouts: Timeouts,
    learned: Arc<Mutex<Learned>>,
}

/// What requests have shown about the other programs, until Life DB closes (V1.4.2 design §3.2).
#[derive(Default)]
struct Learned {
    /// Programs that refuse `strict` in a schema.
    without_strict: HashSet<(Program, u16)>,
    /// Whether a model can answer in the shape of a schema, once checked (AI-22).
    structured: HashMap<(Program, u16, String), bool>,
}

impl AiHttp {
    pub fn new() -> AiResult<Self> {
        Self::with(TIMEOUTS)
    }

    fn with(timeouts: Timeouts) -> AiResult<Self> {
        // The updater builds reqwest with TLS but without a crypto provider, and then every
        // client panics until one is installed, although this one only speaks plain HTTP.
        if rustls::crypto::CryptoProvider::get_default().is_none() {
            let _ = rustls::crypto::ring::default_provider().install_default();
        }
        let http = Client::builder()
            .no_proxy()
            .redirect(reqwest::redirect::Policy::none())
            .read_timeout(timeouts.read)
            .build()
            .map_err(|_| AiError::new(AiErrorKind::Http, "the connection can't be set up"))?;
        Ok(Self {
            http,
            timeouts,
            learned: Arc::default(),
        })
    }
}

pub struct AiClient {
    base: Url,
    program: Program,
    port: u16,
    /// Empty for none, and always for Ollama.
    api_key: String,
    http: Client,
    timeouts: Timeouts,
    learned: Arc<Mutex<Learned>>,
}

impl AiClient {
    /// A client for one AI program on this computer.
    pub fn connect(shared: &AiHttp, to: &Connection) -> AiResult<Self> {
        if to.port < MIN_PORT {
            return Err(AiError::new(
                AiErrorKind::Http,
                "the port must be from 1024 to 65535",
            ));
        }
        Self::at(&format!("http://{LOOPBACK}:{}", to.port), shared, to)
    }

    fn at(base: &str, shared: &AiHttp, to: &Connection) -> AiResult<Self> {
        let base = Url::parse(base)
            .map_err(|_| AiError::new(AiErrorKind::Http, "invalid model address"))?;
        guard(&base)?;
        Ok(Self {
            base,
            program: to.program,
            port: to.port,
            api_key: match to.program {
                Program::Ollama => String::new(),
                _ => to.api_key.trim().to_string(),
            },
            http: shared.http.clone(),
            timeouts: shared.timeouts,
            learned: shared.learned.clone(),
        })
    }

    fn unexpected(&self) -> AiError {
        AiError::unexpected(self.program)
    }

    async fn send(&self, request: RequestBuilder) -> AiResult<Response> {
        let sent = request.send().await;
        sent.map_err(|e| AiError::request(self.program, &e))
    }

    async fn json<T: for<'de> Deserialize<'de>>(&self, response: Response) -> AiResult<T> {
        let body = self.checked(response).await?.json().await;
        body.map_err(|e| AiError::request(self.program, &e))
    }

    fn url(&self, path: &str) -> AiResult<Url> {
        let url = self
            .base
            .join(path)
            .map_err(|_| AiError::new(AiErrorKind::Http, "invalid model address"))?;
        guard(&url)?;
        Ok(url)
    }

    fn get(&self, path: &str) -> AiResult<RequestBuilder> {
        Ok(self.with_key(self.http.get(self.url(path)?)))
    }

    fn post(&self, path: &str, body: &Json) -> AiResult<RequestBuilder> {
        Ok(self.with_key(self.http.post(self.url(path)?).json(body)))
    }

    fn with_key(&self, request: RequestBuilder) -> RequestBuilder {
        if self.api_key.is_empty() {
            request
        } else {
            request.bearer_auth(&self.api_key)
        }
    }

    /// Whether the program runs, and its models. Not running is a status, not an error.
    pub async fn status(&self) -> AiResult<AiStatus> {
        if self.program != Program::Ollama {
            return self.openai_status().await;
        }
        #[derive(Deserialize)]
        struct Version {
            version: String,
        }
        #[derive(Deserialize)]
        struct Tags {
            models: Option<Vec<Tag>>,
        }
        #[derive(Deserialize)]
        struct Tag {
            name: String,
            #[serde(default)]
            size: u64,
            #[serde(default)]
            digest: String,
            /// Set when Ollama runs the model on another computer.
            remote_host: Option<String>,
            /// Left out by older versions of Ollama.
            #[serde(default)]
            capabilities: Vec<String>,
            #[serde(default)]
            details: Details,
        }
        #[derive(Deserialize, Default)]
        struct Details {
            #[serde(default)]
            family: String,
        }

        let limit = self.timeouts.status;
        let version: Version = match self.get("/api/version")?.timeout(limit).send().await {
            Ok(r) => self.json(r).await?,
            Err(e) if e.is_connect() => {
                return Ok(AiStatus::default());
            }
            Err(e) => return Err(AiError::request(self.program, &e)),
        };
        let tags = self.send(self.get("/api/tags")?.timeout(limit)).await?;
        let tags: Tags = self.json(tags).await?;
        Ok(AiStatus {
            running: true,
            version: Some(version.version),
            models: tags
                .models
                .unwrap_or_default()
                .into_iter()
                .filter(|t| !is_cloud(&t.name) && t.remote_host.as_deref().unwrap_or("").is_empty())
                .filter_map(|t| {
                    Some(AiModel {
                        kind: model_kind(&t.name, &t.details.family, &t.capabilities)?,
                        name: t.name,
                        size_bytes: t.size,
                        digest: t.digest,
                        loaded: None,
                    })
                })
                .collect(),
            ..AiStatus::default()
        })
    }

    /// Downloads a model (AI-3); Ollama only. `on_progress` returns false to stop.
    pub async fn pull(
        &self,
        model: &str,
        mut on_progress: impl FnMut(PullProgress) -> bool,
    ) -> AiResult<()> {
        #[derive(Deserialize)]
        struct Line {
            #[serde(default)]
            status: String,
            digest: Option<String>,
            total: Option<u64>,
            completed: Option<u64>,
        }

        if self.program != Program::Ollama {
            return Err(AiError::new(
                AiErrorKind::Http,
                "models can only be downloaded through Ollama",
            ));
        }
        local_only(model)?;
        let body = json!({ "model": model, "stream": true });
        // Ollama reports each file on its own; the user sees one download.
        let mut files: HashMap<String, (u64, u64)> = HashMap::new();
        self.stream("/api/pull", &body, |line: Line| {
            if line.status == "success" {
                return Step::Done;
            }
            if let (Some(digest), Some(total)) = (line.digest, line.total) {
                files.insert(digest, (line.completed.unwrap_or(0), total));
                let sum = files.values().fold((0, 0), |a, f| (a.0 + f.0, a.1 + f.1));
                let progress = PullProgress {
                    completed: sum.0,
                    total: sum.1,
                };
                if !on_progress(progress) {
                    return Step::Stop;
                }
            }
            Step::Next
        })
        .await
    }

    /// One whole reply in the shape of `schema` (AI-10). Returns the model's text as it is.
    pub async fn route(
        &self,
        model: &str,
        messages: &[ChatMessage],
        schema: &Json,
    ) -> AiResult<String> {
        if self.program != Program::Ollama {
            return self.openai_route(model, messages, schema).await;
        }
        local_only(model)?;
        let body = json!({
            "model": model,
            "messages": messages,
            "stream": false,
            "format": schema,
            "options": { "temperature": 0 },
        });
        let request = self.post("/api/chat", &body)?.timeout(self.timeouts.route);
        let reply: ChatLine = self.json(self.send(request).await?).await?;
        Ok(reply.message.ok_or_else(|| self.unexpected())?.content)
    }

    /// Streams an answer. `on_token` returns false to stop.
    pub async fn chat(
        &self,
        model: &str,
        messages: &[ChatMessage],
        mut on_token: impl FnMut(String) -> bool,
    ) -> AiResult<()> {
        if self.program != Program::Ollama {
            return self.openai_chat(model, messages, on_token).await;
        }
        local_only(model)?;
        let body = json!({
            "model": model,
            "messages": messages,
            "stream": true,
            "options": { "temperature": 0.3 },
        });
        self.stream("/api/chat", &body, |line: ChatLine| {
            let text = line.message.map(|m| m.content).unwrap_or_default();
            if !text.is_empty() && !on_token(text) {
                return Step::Stop;
            }
            if line.done { Step::Done } else { Step::Next }
        })
        .await
    }

    /// Turns each text into a vector, in the same order (SEM-1). All have the same length.
    pub async fn embed(&self, model: &str, inputs: &[String]) -> AiResult<Vec<Vec<f32>>> {
        #[derive(Deserialize)]
        struct Reply {
            embeddings: Vec<Vec<f32>>,
        }

        if self.program != Program::Ollama {
            return self.openai_embed(model, inputs).await;
        }
        local_only(model)?;
        let body = json!({ "model": model, "input": inputs });
        let request = self.post("/api/embed", &body)?.timeout(self.timeouts.embed);
        let reply: Reply = self.json(self.send(request).await?).await?;
        self.usable(reply.embeddings, inputs.len())
    }

    /// The vectors, if there is one for each of `count` texts, all of the same length.
    fn usable(&self, vectors: Vec<Vec<f32>>, count: usize) -> AiResult<Vec<Vec<f32>>> {
        let dims = vectors.first().map_or(0, Vec::len);
        let usable = |v: &Vec<f32>| v.len() == dims && v.iter().all(|x| x.is_finite());
        // A vector stored for the wrong text would make search find the wrong entry.
        if vectors.len() != count || (dims == 0 && count > 0) || !vectors.iter().all(usable) {
            return Err(self.unexpected());
        }
        Ok(vectors)
    }

    /// Posts `body` and hands every line of the reply to `on_line` until it says it's done.
    async fn stream<T: for<'de> Deserialize<'de>>(
        &self,
        path: &str,
        body: &Json,
        mut on_line: impl FnMut(T) -> Step,
    ) -> AiResult<()> {
        let mut response = self
            .checked(self.send(self.post(path, body)?).await?)
            .await?;
        let mut lines = Lines::default();
        loop {
            let chunk = response.chunk().await;
            let chunk = chunk.map_err(|e| AiError::request(self.program, &e))?;
            let ended = chunk.is_none();
            let ready = match chunk {
                Some(bytes) => lines.push(&bytes),
                None => lines.rest().into_iter().collect(),
            };
            for line in ready {
                let line: Json = serde_json::from_slice(&line).map_err(|_| self.unexpected())?;
                // A failure after the reply has started comes as a line of its own.
                if let Some(message) = line.get("error").and_then(Json::as_str) {
                    return Err(AiError::new(AiErrorKind::Http, shorten(message)));
                }
                match on_line(serde_json::from_value(line).map_err(|_| self.unexpected())?) {
                    Step::Next => {}
                    Step::Done => return Ok(()),
                    Step::Stop => return Err(AiError::cancelled()),
                }
            }
            if ended {
                return Err(AiError::cut_off(self.program));
            }
        }
    }

    /// The response if it succeeded, otherwise the program's `{ "error": … }` as an error.
    async fn checked(&self, response: Response) -> AiResult<Response> {
        let status = response.status();
        if status.is_success() {
            return Ok(response);
        }
        let body: Json = response.json().await.unwrap_or_default();
        let message = body.get("error").and_then(Json::as_str).unwrap_or_default();
        let kind = if status == StatusCode::NOT_FOUND && message.contains("not found") {
            AiErrorKind::ModelMissing
        } else {
            AiErrorKind::Http
        };
        Err(AiError::new(
            kind,
            if message.is_empty() {
                format!(
                    "{} replied with HTTP {}",
                    self.program.name(),
                    status.as_u16()
                )
            } else {
                shorten(message)
            },
        ))
    }
}

/// A line of `/api/chat`, or its whole reply when not streaming.
#[derive(Deserialize)]
struct ChatLine {
    message: Option<ChatText>,
    #[serde(default)]
    done: bool,
}

#[derive(Deserialize)]
struct ChatText {
    #[serde(default)]
    content: String,
}

/// What to do after a line of a streamed reply.
enum Step {
    Next,
    Done,
    /// The receiver is gone or asked to stop.
    Stop,
}

/// Refuses every address but plain HTTP to 127.0.0.1 (NFR-51).
fn guard(url: &Url) -> AiResult<()> {
    if url.scheme() == "http" && url.host_str() == Some(LOOPBACK) {
        Ok(())
    } else {
        Err(AiError::new(
            AiErrorKind::Http,
            "the model must run on this computer",
        ))
    }
}

/// What a model is for, or `None` if it can neither chat nor embed (one that makes images, say).
/// Without capabilities, embedding models are told by their name or family.
fn model_kind(name: &str, family: &str, capabilities: &[String]) -> Option<AiModelKind> {
    let can = |what: &str| capabilities.iter().any(|c| c == what);
    if capabilities.is_empty() {
        let embeds = name.contains("embed") || family.contains("embed") || family.contains("bert");
        Some(if embeds {
            AiModelKind::Embedding
        } else {
            AiModelKind::Chat
        })
    } else if can("completion") {
        Some(AiModelKind::Chat)
    } else {
        can("embedding").then_some(AiModelKind::Embedding)
    }
}

/// Whether a model is one of Ollama's cloud models: tagged `cloud`, or a tag ending in `-cloud`.
fn is_cloud(model: &str) -> bool {
    let tag = model.rsplit_once(':').map_or("", |(_, tag)| tag);
    let tag = tag.to_ascii_lowercase();
    tag == "cloud" || tag.ends_with("-cloud")
}

/// Refuses cloud models, wherever the name came from (NFR-51).
fn local_only(model: &str) -> AiResult<()> {
    if is_cloud(model) {
        Err(AiError::new(
            AiErrorKind::Http,
            "the model must run on this computer",
        ))
    } else {
        Ok(())
    }
}

fn shorten(message: &str) -> String {
    message.chars().take(MAX_ERROR_CHARS).collect()
}

/// Splits NDJSON into lines, however the network cuts it.
#[derive(Default)]
struct Lines {
    buffer: Vec<u8>,
}

impl Lines {
    /// Adds bytes and returns the lines they complete.
    fn push(&mut self, bytes: &[u8]) -> Vec<Vec<u8>> {
        let mut ready = vec![];
        for part in bytes.split_inclusive(|b| *b == b'\n') {
            self.buffer.extend_from_slice(part);
            if part.ends_with(b"\n") {
                ready.extend(self.rest());
            }
        }
        ready
    }
    /// What is left in the buffer, if it isn't blank.
    fn rest(&mut self) -> Option<Vec<u8>> {
        let line = std::mem::take(&mut self.buffer);
        (!line.trim_ascii().is_empty()).then_some(line)
    }
}

/// Running requests that can be cancelled, by the ID the frontend gave them.
#[derive(Default)]
pub struct AiRequests(Mutex<HashMap<String, AbortHandle>>);

impl AiRequests {
    fn running(&self) -> MutexGuard<'_, HashMap<String, AbortHandle>> {
        self.0.lock().unwrap_or_else(|p| p.into_inner())
    }

    /// Runs `request` until it ends or `cancel(id)` is called, which drops it and so closes
    /// its connection: Ollama then stops working on it.
    pub async fn run<T>(
        &self,
        id: String,
        request: impl Future<Output = AiResult<T>>,
    ) -> AiResult<T> {
        struct Registered<'a>(&'a AiRequests, String);
        impl Drop for Registered<'_> {
            fn drop(&mut self) {
                self.0.running().remove(&self.1);
            }
        }

        let (handle, registration) = AbortHandle::new_pair();
        self.running().insert(id.clone(), handle);
        let _registered = Registered(self, id);
        Abortable::new(request, registration)
            .await
            .unwrap_or_else(|_| Err(AiError::cancelled()))
    }

    /// Cancels a request. Does nothing if it has already ended.
    pub fn cancel(&self, id: &str) {
        if let Some(handle) = self.running().get(id) {
            handle.abort();
        }
    }
}

#[cfg(test)]
mod tests {
    use super::*;
    use std::io::{Read, Write};
    use std::net::{TcpListener, TcpStream};
    use std::sync::mpsc;
    use std::thread;

    pub(super) const FAST: Timeouts = Timeouts {
        find: Duration::from_millis(300),
        status: Duration::from_millis(300),
        route: Duration::from_millis(300),
        embed: Duration::from_millis(300),
        read: Duration::from_millis(300),
    };

    pub(super) fn block_on<T>(f: impl Future<Output = T>) -> T {
        tokio::runtime::Builder::new_current_thread()
            .enable_all()
            .build()
            .unwrap()
            .block_on(f)
    }

    pub(super) fn to(program: Program, port: u16) -> Connection {
        Connection {
            program,
            port,
            api_key: String::new(),
        }
    }

    /// A client for Ollama at `base`, with short timeouts.
    fn at(base: &str) -> AiResult<AiClient> {
        let ollama = to(Program::Ollama, 11434);
        AiClient::at(base, &AiHttp::with(FAST).unwrap(), &ollama)
    }

    /// Writes the reply to one connection.
    pub(super) type Handler = Box<dyn FnOnce(&mut TcpStream) + Send>;

    /// Reads one request: its head and its body.
    pub(super) fn read_whole(stream: &mut TcpStream) -> (String, String) {
        let mut data = vec![];
        let mut buf = [0u8; 4096];
        loop {
            let n = stream.read(&mut buf).unwrap();
            data.extend_from_slice(&buf[..n]);
            let text = String::from_utf8_lossy(&data).into_owned();
            if let Some((head, body)) = text.split_once("\r\n\r\n") {
                let length = head
                    .lines()
                    .filter_map(|l| l.split_once(':'))
                    .find(|(k, _)| k.eq_ignore_ascii_case("content-length"))
                    .map_or(0, |(_, v)| v.trim().parse::<usize>().unwrap());
                if body.len() >= length {
                    return (head.into(), body.into());
                }
            }
            assert!(n > 0, "the request ended early");
        }
    }

    /// Its first line and its body.
    fn read_request(stream: &mut TcpStream) -> (String, String) {
        let (head, body) = read_whole(stream);
        (head.lines().next().unwrap().into(), body)
    }

    /// A mock Ollama: answers one connection per handler, in order, then stops listening.
    /// Returns a client for it and the requests it received.
    fn mock(handlers: Vec<Handler>) -> (AiClient, mpsc::Receiver<(String, String)>) {
        let listener = TcpListener::bind("127.0.0.1:0").unwrap();
        let base = format!("http://{}", listener.local_addr().unwrap());
        let (tx, rx) = mpsc::channel();
        thread::spawn(move || {
            for handler in handlers {
                let (mut stream, _) = listener.accept().unwrap();
                let _ = tx.send(read_request(&mut stream));
                handler(&mut stream);
            }
        });
        (at(&base).unwrap(), rx)
    }

    /// Sends a response in `parts`, each in its own packet.
    pub(super) fn reply(status: &'static str, parts: Vec<&'static [u8]>) -> Handler {
        Box::new(move |s| {
            s.set_nodelay(true).unwrap();
            write!(s, "HTTP/1.1 {status}\r\nConnection: close\r\n\r\n").unwrap();
            for part in parts {
                s.write_all(part).unwrap();
                s.flush().unwrap();
                thread::sleep(Duration::from_millis(15));
            }
        })
    }

    /// Sends the start of a response, then nothing until the client hangs up.
    pub(super) fn stall(start: &'static [u8]) -> Handler {
        Box::new(move |s| {
            s.write_all(b"HTTP/1.1 200 OK\r\n\r\n").unwrap();
            s.write_all(start).unwrap();
            let _ = s.read(&mut [0u8; 1]);
        })
    }

    pub(super) fn question() -> Vec<ChatMessage> {
        vec![ChatMessage {
            role: "user".into(),
            content: "How did I sleep?".into(),
        }]
    }

    #[test]
    fn only_the_loopback_address_is_allowed() {
        for url in [
            "http://example.com",
            "http://localhost:11434",
            "http://0.0.0.0:11434",
            "http://192.168.1.5:11434",
            "http://127.0.0.1.example.com",
            "http://127.0.0.1@example.com",
            "http://[::1]:11434",
            "https://127.0.0.1:11434",
            "file:///etc/passwd",
        ] {
            assert!(at(url).is_err(), "{url} was allowed");
        }
        let http = AiHttp::new().unwrap();
        let client = AiClient::connect(&http, &to(Program::Ollama, 11434)).unwrap();
        assert_eq!(
            client.url("/api/chat").unwrap().as_str(),
            "http://127.0.0.1:11434/api/chat"
        );
        assert!(client.url("//example.com/api/chat").is_err());
        assert!(client.url("http://example.com/api/chat").is_err());
    }

    #[test]
    fn a_connection_allows_only_the_ports_of_programs() {
        let http = AiHttp::new().unwrap();
        for port in [0, 80, 443, 1023] {
            let e = AiClient::connect(&http, &to(Program::Ollama, port));
            assert!(e.is_err(), "port {port} was allowed");
        }
        for port in [1024, 11434, 65535] {
            let client = AiClient::connect(&http, &to(Program::Ollama, port)).unwrap();
            assert_eq!(
                client.url("/api/tags").unwrap().as_str(),
                format!("http://127.0.0.1:{port}/api/tags")
            );
        }
        // Not a port at all.
        let text = r#"{"program":"ollama","port":65536,"apiKey":""}"#;
        assert!(serde_json::from_str::<Connection>(text).is_err());
    }

    #[test]
    fn a_connection_comes_as_the_frontend_writes_it_and_hides_its_key() {
        for (name, program) in [
            ("ollama", Program::Ollama),
            ("llama_cpp", Program::LlamaCpp),
            ("openai", Program::OpenAi),
        ] {
            let text = format!(r#"{{"program":"{name}","port":9931,"apiKey":"s3cret"}}"#);
            let c: Connection = serde_json::from_str(&text).unwrap();
            assert_eq!((c.program, c.port), (program, 9931));
            assert_eq!(c.api_key, "s3cret");
            let shown = format!("{c:?} {c:#?}");
            assert!(!shown.contains("s3cret"), "{shown}");
        }
    }

    #[test]
    fn a_redirect_is_not_followed() {
        let (client, _rx) = mock(vec![Box::new(|s| {
            s.write_all(
                b"HTTP/1.1 307 T\r\nLocation: http://example.com/\r\nContent-Length: 0\r\n\r\n",
            )
            .unwrap();
        })]);
        let e = block_on(client.chat("m", &question(), |_| true)).unwrap_err();
        assert_eq!(e.kind, AiErrorKind::Http);
        assert_eq!(e.message, "Ollama replied with HTTP 307");
    }

    #[test]
    fn status_lists_version_and_models() {
        let (client, rx) = mock(vec![
            reply("200 OK", vec![br#"{"version":"0.5.4"}"#]),
            reply(
                "200 OK",
                vec![br#"{"models":[{"name":"qwen2.5:3b","size":1929912432,"digest":"x"}]}"#],
            ),
        ]);
        let status = block_on(client.status()).unwrap();
        assert_eq!(
            serde_json::to_value(&status).unwrap(),
            json!({
                "running": true,
                "version": "0.5.4",
                "models": [{ "name": "qwen2.5:3b", "sizeBytes": 1929912432u64, "kind": "chat", "digest": "x" }],
            })
        );
        assert_eq!(rx.recv().unwrap().0, "GET /api/version HTTP/1.1");
        assert_eq!(rx.recv().unwrap().0, "GET /api/tags HTTP/1.1");
    }

    #[test]
    fn chat_and_embedding_models_are_told_apart() {
        let (client, _rx) = mock(vec![
            reply("200 OK", vec![br#"{"version":"0.40.17"}"#]),
            reply(
                "200 OK",
                vec![
                    br#"{"models":[
                        {"name":"a:1","capabilities":["embedding"],"details":{"family":"llama"}},
                        {"name":"b:1","capabilities":["completion","tools"],"details":{"family":"qwen2"}},
                        {"name":"c:1","capabilities":["image"]},
                        {"name":"nomic-embed-text:latest"},
                        {"name":"all-minilm:latest","details":{"family":"bert"}},
                        {"name":"qwen2.5:3b","details":{"family":"qwen2"}}
                    ]}"#,
                ],
            ),
        ]);
        let models: Vec<_> = block_on(client.status())
            .unwrap()
            .models
            .into_iter()
            .map(|m| (m.name, m.kind))
            .collect();
        use AiModelKind::{Chat, Embedding};
        assert_eq!(
            models,
            [
                ("a:1".to_string(), Embedding),
                ("b:1".to_string(), Chat),
                ("nomic-embed-text:latest".to_string(), Embedding),
                ("all-minilm:latest".to_string(), Embedding),
                ("qwen2.5:3b".to_string(), Chat),
            ]
        );
    }

    #[test]
    fn cloud_models_are_neither_listed_nor_used() {
        let (client, rx) = mock(vec![
            reply("200 OK", vec![br#"{"version":"0.40.17"}"#]),
            reply(
                "200 OK",
                vec![
                    br#"{"models":[
                        {"name":"gemma4:cloud","size":1},
                        {"name":"gpt-oss:120b-cloud","size":1},
                        {"name":"alias:latest","size":1,"remote_model":"x","remote_host":"https://ollama.com:443"},
                        {"name":"cloudy:3b","size":2,"remote_host":""}
                    ]}"#,
                ],
            ),
        ]);
        let names: Vec<_> = block_on(client.status())
            .unwrap()
            .models
            .into_iter()
            .map(|m| m.name)
            .collect();
        assert_eq!(names, ["cloudy:3b"]);
        assert_eq!(rx.iter().count(), 2);

        for m in ["gemma4:cloud", "gpt-oss:120b-cloud", "x/y:CLOUD"] {
            assert!(block_on(client.pull(m, |_| true)).is_err());
            assert!(block_on(client.route(m, &question(), &json!({}))).is_err());
            let e = block_on(client.embed(m, &["text".into()])).unwrap_err();
            assert_eq!(e.message, "the model must run on this computer");
            let e = block_on(client.chat(m, &question(), |_| true)).unwrap_err();
            // Refused here, not by a server that's gone.
            assert_eq!(e.message, "the model must run on this computer");
        }
    }

    #[test]
    fn status_without_ollama_is_not_running() {
        // A port nobody listens on.
        let port = {
            let l = TcpListener::bind("127.0.0.1:0").unwrap();
            l.local_addr().unwrap().port()
        };
        let client = at(&format!("http://127.0.0.1:{port}")).unwrap();
        let status = block_on(client.status()).unwrap();
        assert_eq!(
            serde_json::to_value(&status).unwrap(),
            json!({ "running": false, "models": [] })
        );
        let e = block_on(client.route("m", &question(), &json!({}))).unwrap_err();
        assert_eq!(e.kind, AiErrorKind::Unreachable);
    }

    #[test]
    fn chat_joins_lines_cut_anywhere() {
        // Cut inside an object, inside "é" (two bytes), and with two lines in one packet.
        let (client, rx) = mock(vec![reply(
            "200 OK",
            vec![
                b"{\"message\":{\"role\":\"assis",
                b"tant\",\"content\":\"Caf\xc3",
                b"\xa9 \"},\"done\":false}\n{\"message\":{\"content\":\"time\"},\"done\":false}\n",
                b"{\"message\":{\"content\":\"\"},\"done\":true}",
            ],
        )]);
        let mut tokens = vec![];
        block_on(client.chat("m", &question(), |t| {
            tokens.push(t);
            true
        }))
        .unwrap();
        assert_eq!(tokens, ["Café ", "time"]);

        let (line, body) = rx.recv().unwrap();
        assert_eq!(line, "POST /api/chat HTTP/1.1");
        assert_eq!(
            serde_json::from_str::<Json>(&body).unwrap(),
            json!({
                "model": "m",
                "messages": [{ "role": "user", "content": "How did I sleep?" }],
                "stream": true,
                "options": { "temperature": 0.3 },
            })
        );
    }

    #[test]
    fn chat_reports_an_error_or_an_end_in_the_middle() {
        let start = br#"{"message":{"content":"Hi"},"done":false}
"#;
        let (client, _rx) = mock(vec![
            reply("200 OK", vec![start, br#"{"error":"out of memory"}"#]),
            reply("200 OK", vec![start]),
            reply("200 OK", vec![b"<html>"]),
        ]);
        let run = || block_on(client.chat("m", &question(), |_| true)).unwrap_err();
        let e = run();
        assert_eq!(
            (e.kind, e.message.as_str()),
            (AiErrorKind::Http, "out of memory")
        );
        assert_eq!(run().kind, AiErrorKind::Unreachable);
        assert_eq!(run().kind, AiErrorKind::Http);
    }

    #[test]
    fn a_silent_model_times_out() {
        let (client, _rx) = mock(vec![stall(b"{\"message\":"), stall(b"")]);
        let e = block_on(client.chat("m", &question(), |_| true)).unwrap_err();
        assert_eq!(e.kind, AiErrorKind::Timeout);
        let e = block_on(client.route("m", &question(), &json!({}))).unwrap_err();
        assert_eq!(e.kind, AiErrorKind::Timeout);
    }

    #[test]
    fn route_sends_the_schema_and_returns_the_text_as_it_is() {
        let (client, rx) = mock(vec![reply(
            "200 OK",
            vec![
                br#"{"message":{"role":"assistant","content":"{\"type\":\"none\"}"},"done":true}"#,
            ],
        )]);
        let schema = json!({ "type": "object", "properties": { "type": { "enum": ["none"] } } });
        let text = block_on(client.route("m", &question(), &schema)).unwrap();
        assert_eq!(text, r#"{"type":"none"}"#);
        let body: Json = serde_json::from_str(&rx.recv().unwrap().1).unwrap();
        assert_eq!(body["format"], schema);
        assert_eq!(body["stream"], json!(false));
        assert_eq!(body["options"], json!({ "temperature": 0 }));
    }

    #[test]
    fn route_keeps_the_order_of_the_schemas_keys() {
        let (client, rx) = mock(vec![reply(
            "200 OK",
            vec![br#"{"message":{"content":"{}"},"done":true}"#],
        )]);
        // As the frontend sends it: parsed from JSON text, like a command's argument.
        let text = r#"{"type":"object","properties":{"type":{"enum":["none"]},"habits":{"type":"array","items":{"type":"string"}},"accounts":{"type":"array"}},"required":["type","habits","accounts"]}"#;
        let schema: Json = serde_json::from_str(text).unwrap();
        block_on(client.route("m", &question(), &schema)).unwrap();
        // The text, not parsed JSON: equality there ignores the order.
        let body = rx.recv().unwrap().1;
        assert!(body.contains(&format!("\"format\":{text}")), "{body}");
    }

    #[test]
    fn embed_returns_a_vector_for_each_text() {
        let (client, rx) = mock(vec![reply(
            "200 OK",
            vec![br#"{"model":"e","embeddings":[[0.5,-1],[0.25,2]],"total_duration":1}"#],
        )]);
        let texts = ["Slept badly".to_string(), "Caf\u{e9}".to_string()];
        assert_eq!(
            block_on(client.embed("e", &texts)).unwrap(),
            [[0.5, -1.0], [0.25, 2.0]]
        );
        let (line, body) = rx.recv().unwrap();
        assert_eq!(line, "POST /api/embed HTTP/1.1");
        assert_eq!(
            serde_json::from_str::<Json>(&body).unwrap(),
            json!({ "model": "e", "input": texts })
        );
    }

    #[test]
    fn embed_refuses_vectors_that_do_not_fit_the_texts() {
        let replies: [&[u8]; 6] = [
            br#"{"embeddings":[[1,2]]}"#,
            br#"{"embeddings":[[1,2],[1,2],[1,2]]}"#,
            br#"{"embeddings":[[1,2],[1]]}"#,
            br#"{"embeddings":[[],[]]}"#,
            br#"{"embeddings":[[1,2],[1,1e99]]}"#,
            br#"{"message":"hi"}"#,
        ];
        let count = replies.len();
        let (client, _rx) = mock(
            replies
                .into_iter()
                .map(|r| reply("200 OK", vec![r]))
                .collect(),
        );
        for i in 0..count {
            let e = block_on(client.embed("e", &["a".into(), "b".into()])).unwrap_err();
            assert_eq!(e.kind, AiErrorKind::Http, "reply {i}");
        }
    }

    #[test]
    fn embed_times_out_and_tells_a_missing_model() {
        let (client, _rx) = mock(vec![
            stall(b""),
            reply(
                "404 Not Found",
                vec![br#"{"error":"model \"e\" not found, try pulling it first"}"#],
            ),
        ]);
        let run = || block_on(client.embed("e", &["a".into()])).unwrap_err();
        assert_eq!(run().kind, AiErrorKind::Timeout);
        assert_eq!(run().kind, AiErrorKind::ModelMissing);
    }

    #[test]
    fn a_missing_model_is_told_apart_from_other_errors() {
        let (client, _rx) = mock(vec![
            reply(
                "404 Not Found",
                vec![br#"{"error":"model \"m\" not found, try pulling it first"}"#],
            ),
            reply("500 Internal Server Error", vec![br#"{"error":"boom"}"#]),
            reply("404 Not Found", vec![b"404 page"]),
        ]);
        let run = || block_on(client.route("m", &question(), &json!({}))).unwrap_err();
        assert_eq!(run().kind, AiErrorKind::ModelMissing);
        assert_eq!(
            serde_json::to_value(run()).unwrap(),
            json!({ "kind": "http", "message": "boom" })
        );
        assert_eq!(run().message, "Ollama replied with HTTP 404");
    }

    #[test]
    fn pull_adds_up_the_files_of_a_model() {
        let (client, rx) = mock(vec![reply(
            "200 OK",
            vec![
                b"{\"status\":\"pulling manifest\"}\n",
                b"{\"status\":\"pulling a\",\"digest\":\"a\",\"total\":100}\n",
                b"{\"status\":\"pulling a\",\"digest\":\"a\",\"total\":100,\"completed\":100}\n",
                b"{\"status\":\"pulling b\",\"digest\":\"b\",\"total\":10,\"completed\":5}\n",
                b"{\"status\":\"success\"}\n",
            ],
        )]);
        let mut seen = vec![];
        block_on(client.pull("qwen2.5:3b", |p| {
            seen.push((p.completed, p.total));
            true
        }))
        .unwrap();
        assert_eq!(seen, [(0, 100), (100, 100), (105, 110)]);
        let (line, body) = rx.recv().unwrap();
        assert_eq!(line, "POST /api/pull HTTP/1.1");
        assert_eq!(
            serde_json::from_str::<Json>(&body).unwrap(),
            json!({ "model": "qwen2.5:3b", "stream": true })
        );
    }

    #[test]
    fn cancelling_ends_the_request_and_forgets_it() {
        let (hung_up, closed) = mpsc::channel();
        let (client, _rx) = mock(vec![Box::new(move |s| {
            s.write_all(b"HTTP/1.1 200 OK\r\n\r\n{\"message\":{\"content\":\"Hi\"}}\n")
                .unwrap();
            hung_up
                .send(matches!(s.read(&mut [0u8; 1]), Ok(0) | Err(_)))
                .unwrap();
        })]);
        let requests = AiRequests::default();
        requests.cancel("unknown");
        let messages = question();
        let mut tokens = 0;
        let chat = client.chat("m", &messages, |_| {
            tokens += 1;
            requests.cancel("a");
            true
        });
        let e = block_on(requests.run("a".into(), chat)).unwrap_err();
        assert_eq!((e.kind, tokens), (AiErrorKind::Cancelled, 1));
        assert!(requests.running().is_empty());
        // The connection is closed, so Ollama stops writing.
        drop(client);
        assert!(closed.recv_timeout(Duration::from_secs(5)).unwrap());

        // A request that ends by itself is forgotten too.
        assert_eq!(block_on(requests.run("b".into(), async { Ok(1) })), Ok(1));
        assert!(requests.running().is_empty());
    }

    #[test]
    fn a_receiver_that_is_gone_stops_the_answer() {
        let (client, _rx) = mock(vec![stall(b"{\"message\":{\"content\":\"Hi\"}}\n")]);
        let e = block_on(client.chat("m", &question(), |_| false)).unwrap_err();
        assert_eq!(e.kind, AiErrorKind::Cancelled);
    }
}
