//! Looking for AI programs on this computer (AI-21, V1.4.2 design §3.4): only when the user asks,
//! once, on the usual ports, and without an access key.

use super::*;
use futures_util::future::join_all;

const LLAMA_CPP_PORT: u16 = 9931;
/// Ollama's, llama.cpp's now and in older versions, and LM Studio's.
const PORTS: [u16; 4] = [11434, LLAMA_CPP_PORT, 8080, 1234];

#[derive(Debug, Clone, PartialEq, Eq, Serialize)]
#[serde(rename_all = "camelCase")]
pub struct FoundProgram {
    pub program: Program,
    pub port: u16,
    /// It asked for an access key.
    pub needs_key: bool,
}

/// The AI programs that answer on the usual ports.
pub async fn find_programs(http: &AiHttp) -> Vec<FoundProgram> {
    find_on(http, &PORTS).await
}

async fn find_on(http: &AiHttp, ports: &[u16]) -> Vec<FoundProgram> {
    let found = join_all(ports.iter().map(|&port| look(http, port))).await;
    found.into_iter().flatten().collect()
}

/// What answers on a port, or None if nothing does or it isn't an AI program.
async fn look(http: &AiHttp, port: u16) -> Option<FoundProgram> {
    let nobody = Connection {
        program: Program::OpenAi,
        port,
        api_key: String::new(),
    };
    let client = AiClient::connect(http, &nobody).ok()?;
    let ask = async |path: &str| {
        let request = client.get(path).ok()?.timeout(client.timeouts.find);
        let answer = request.send().await.ok()?;
        let status = answer.status();
        Some((status, answer.json::<Json>().await.unwrap_or_default()))
    };
    let found = |program, needs_key| {
        Some(FoundProgram {
            program,
            port,
            needs_key,
        })
    };

    let (status, version) = ask("/api/version").await?;
    if status.is_success() && version.get("version").is_some_and(Json::is_string) {
        return found(Program::Ollama, false);
    }
    let (status, list) = ask("/v1/models").await?;
    match status {
        // It can't be asked what it is, so its port has to tell.
        StatusCode::UNAUTHORIZED | StatusCode::FORBIDDEN if port == LLAMA_CPP_PORT => {
            found(Program::LlamaCpp, true)
        }
        StatusCode::UNAUTHORIZED | StatusCode::FORBIDDEN => found(Program::OpenAi, true),
        StatusCode::SERVICE_UNAVAILABLE => {
            // llama.cpp's own words while it starts.
            let message = list.pointer("/error/message").and_then(Json::as_str);
            (message == Some("Loading model")).then(|| found(Program::LlamaCpp, false))?
        }
        s if s.is_success() => {
            // A list of models, or else it's something else, such as a web server.
            let models = list.get("data")?.as_array()?;
            let llama = |m: &Json| m.get("owned_by").is_some_and(|o| o == "llamacpp");
            let program = if models.iter().any(llama) {
                Program::LlamaCpp
            } else {
                Program::OpenAi
            };
            found(program, false)
        }
        _ => None,
    }
}

#[cfg(test)]
mod tests {
    use super::super::tests::{FAST, block_on, read_whole};
    use super::*;
    use std::io::Write;
    use std::net::TcpListener;
    use std::sync::mpsc;
    use std::thread;

    /// A mock program that answers every request by its path, and tells what it was asked.
    fn program(
        answer: impl Fn(&str) -> (&'static str, &'static str) + Send + 'static,
    ) -> (u16, mpsc::Receiver<String>) {
        let listener = TcpListener::bind("127.0.0.1:0").unwrap();
        let port = listener.local_addr().unwrap().port();
        let (tx, rx) = mpsc::channel();
        thread::spawn(move || {
            for stream in listener.incoming() {
                let mut stream = stream.unwrap();
                let (head, _) = read_whole(&mut stream);
                let path = head.split(' ').nth(1).unwrap().to_string();
                let _ = tx.send(head);
                let (status, body) = answer(&path);
                write!(
                    stream,
                    "HTTP/1.1 {status}\r\nConnection: close\r\nContent-Length: {}\r\n\r\n{body}",
                    body.len()
                )
                .unwrap();
            }
        });
        (port, rx)
    }

    /// One that answers only `/v1/models`.
    fn models(status: &'static str, body: &'static str) -> (u16, mpsc::Receiver<String>) {
        program(move |path| match path {
            "/v1/models" => (status, body),
            _ => ("404 Not Found", "{}"),
        })
    }

    fn find(ports: &[u16]) -> Vec<FoundProgram> {
        block_on(find_on(&AiHttp::with(FAST).unwrap(), ports))
    }

    #[test]
    fn programs_are_told_apart_in_the_ports_order() {
        // Ollama has /v1/models too.
        let (ollama, _a) = program(|path| match path {
            "/api/version" => ("200 OK", r#"{"version":"0.40.17"}"#),
            _ => ("200 OK", r#"{"data":[]}"#),
        });
        let (llama, _b) = models("200 OK", r#"{"data":[{"id":"m","owned_by":"llamacpp"}]}"#);
        let (other, _c) = models(
            "200 OK",
            r#"{"data":[{"id":"m","owned_by":"organization_owner"}]}"#,
        );
        let (locked, _d) = models("401 Unauthorized", "{}");
        let (starting, _e) = models(
            "503 Service Unavailable",
            r#"{"error":{"code":503,"message":"Loading model"}}"#,
        );
        let found = |program, port, needs_key| FoundProgram {
            program,
            port,
            needs_key,
        };
        assert_eq!(
            find(&[ollama, llama, other, locked, starting]),
            [
                found(Program::Ollama, ollama, false),
                found(Program::LlamaCpp, llama, false),
                found(Program::OpenAi, other, false),
                found(Program::OpenAi, locked, true),
                found(Program::LlamaCpp, starting, false),
            ]
        );
        assert_eq!(
            serde_json::to_value(found(Program::OpenAi, 1234, true)).unwrap(),
            json!({ "program": "openai", "port": 1234, "needsKey": true })
        );
    }

    #[test]
    fn anything_else_on_a_port_is_left_out() {
        let nothing = {
            let l = TcpListener::bind("127.0.0.1:0").unwrap();
            l.local_addr().unwrap().port()
        };
        let (page, _a) = program(|_| ("200 OK", "<html>"));
        let (busy, _b) = models("503 Service Unavailable", "");
        // It accepts the connection, but never answers.
        let silent = TcpListener::bind("127.0.0.1:0").unwrap();
        let port = silent.local_addr().unwrap().port();
        assert_eq!(find(&[nothing, page, busy, port]), []);
    }

    #[test]
    fn no_key_is_sent() {
        let (port, asked) = models("401 Unauthorized", "{}");
        assert!(find(&[port])[0].needs_key);
        let heads: Vec<_> = asked.try_iter().collect();
        assert_eq!(heads.len(), 2);
        for head in heads {
            assert!(!head.to_lowercase().contains("authorization"), "{head}");
        }
    }

    #[test]
    fn only_the_usual_ports_are_asked() {
        assert_eq!(PORTS, [11434, 9931, 8080, 1234]);
    }
}
