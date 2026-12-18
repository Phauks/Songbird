//! The worker's link to the night's room, for Songbird in the browser (plan step 4,
//! https://claude.ai/artifact/2ERg9XPKdT5xdcpAhNU27r). The room is a Cloudflare Durable Object,
//! which cannot open a connection to a machine itself. So the machine connects out instead: one WebSocket to
//! `wss://<relay>/_relay/machine/<CODE>`, proving itself with the one-off token the room gave it
//! when it was rented (`Authorization: Bearer`, read from `SONGBIRD_ROOM_TOKEN`).
//!
//! Over that socket the room sends the same requests it would have sent over HTTP, and the worker
//! answers them as HTTP requests (src/worker.rs):
//!
//! - room -> worker, text: `{"id": 7, "method": "GET", "path": "/jobs?after=3&wait=20",
//!   "headers": {"range": "bytes=0-"}, "body": "..."}` (body and headers optional);
//! - worker -> room, text: `{"id": 7, "status": 200, "headers": {"content-type": "...",
//!   "content-length": "..."}}`, then the body as binary messages, each the request id as a
//!   big-endian u32 and up to [`CHUNK`] bytes, then `{"id": 7, "end": true}`; or
//!   `{"id": 7, "error": "..."}` when the answer broke off.
//!
//! Requests are answered at once on their own threads, so a long-polled `/jobs` never holds up a
//! file. Every 30 s the worker sends the text `ping`, which the room's object answers with `pong`
//! without waking (WebSocket auto-response), so idle links stay open. A dropped link is tried
//! again with growing pauses, up to [`MAX_PAUSE`]; the worker's own clocks still end the machine.
//!
//! The message format is our own design, kept small because both ends are Songbird.

use std::collections::BTreeMap;
use std::io::{self, BufReader, Cursor, Read, Write};
use std::net::{TcpStream, ToSocketAddrs};
use std::sync::Arc;
use std::sync::mpsc::{Receiver, SyncSender, sync_channel};
use std::time::{Duration, Instant};

use anyhow::{Context, Result, anyhow, bail};
use rustls::pki_types::ServerName;
use serde::Deserialize;
use serde_json::{Value, json};
use tungstenite::client::IntoClientRequest;
use tungstenite::{Message, WebSocket};

/// Body bytes per binary message (our own choice: Durable Objects take messages up to 32 MiB,
/// https://developers.cloudflare.com/durable-objects/platform/limits/, and each one is stored as
/// one row, which may be up to 8 MB).
pub const CHUNK: usize = 1024 * 1024;
/// Messages waiting to go out; a file's reader waits when the link is this far behind.
const QUEUE: usize = 6;
/// The longest pause between tries to reach the room.
pub const MAX_PAUSE: Duration = Duration::from_secs(30);
const PING_EVERY: Duration = Duration::from_secs(30);
/// How long the socket thread waits for a message before it sends what is queued.
const POLL: Duration = Duration::from_millis(50);
/// With nothing heard from the room this long, the connection is taken for dead and made again.
/// The room answers each ping at once with "pong" (setWebSocketAutoResponse in relay/src/room.ts),
/// so three pings unanswered means a half-open connection (second app review, finding 70). Our own number.
const SILENCE_LIMIT: Duration = Duration::from_secs(90);

/// Where the room is and the token that opens it.
#[derive(Clone)]
pub struct RoomLink {
    /// `wss://host/_relay/machine/CODE` (or `ws://` for a local test).
    pub url: String,
    pub token: String,
}

/// One request from the room, read as if it came over HTTP; the answer is written to it.
pub struct TunnelStream {
    input: Cursor<Vec<u8>>,
    out: Answer,
}

impl Read for TunnelStream {
    fn read(&mut self, buf: &mut [u8]) -> io::Result<usize> {
        self.input.read(buf)
    }
}

impl Write for TunnelStream {
    fn write(&mut self, buf: &[u8]) -> io::Result<usize> {
        self.out.write(buf)
    }
    fn flush(&mut self) -> io::Result<()> {
        self.out.flush()
    }
}

/// Answers one request read from a [`TunnelStream`] (the worker's own `answer`).
pub type Handler = Arc<dyn Fn(&mut BufReader<TunnelStream>) -> Result<()> + Send + Sync>;

#[derive(Deserialize)]
struct Asked {
    id: u32,
    method: String,
    path: String,
    #[serde(default)]
    headers: BTreeMap<String, String>,
    #[serde(default)]
    body: Option<String>,
}

/// The request as HTTP/1.1 text, for the worker's own reader. Only safe header names and values
/// are passed on.
fn as_http(asked: &Asked) -> Result<Vec<u8>> {
    let safe = |s: &str| !s.is_empty() && !s.contains(['\r', '\n']);
    if !asked.method.chars().all(|c| c.is_ascii_uppercase())
        || !asked.path.starts_with('/')
        || !safe(&asked.path)
        || asked.path.contains(' ')
    {
        bail!("bad request line");
    }
    let body = asked.body.as_deref().unwrap_or("").as_bytes();
    let mut text = format!(
        "{} {} HTTP/1.1\r\nHost: songbird-worker\r\n",
        asked.method, asked.path
    );
    for (name, value) in &asked.headers {
        let name_ok = name.chars().all(|c| c.is_ascii_alphanumeric() || c == '-');
        if name_ok && safe(name) && safe(value) && !name.eq_ignore_ascii_case("content-length") {
            text.push_str(&format!("{name}: {value}\r\n"));
        }
    }
    text.push_str(&format!("Content-Length: {}\r\n\r\n", body.len()));
    let mut bytes = text.into_bytes();
    bytes.extend_from_slice(body);
    Ok(bytes)
}

/// Turns the worker's HTTP answer into tunnel messages as it is written.
struct Answer {
    id: u32,
    tx: SyncSender<Message>,
    /// The head until it is whole, then the body not yet sent.
    buf: Vec<u8>,
    head_sent: bool,
}

impl Answer {
    fn send(&self, message: Message) -> io::Result<()> {
        self.tx
            .send(message)
            .map_err(|_| io::Error::new(io::ErrorKind::BrokenPipe, "the room link closed"))
    }

    fn send_head(&mut self) -> io::Result<()> {
        let Some(end) = self.buf.windows(4).position(|w| w == b"\r\n\r\n") else {
            return Ok(());
        };
        let head = String::from_utf8_lossy(&self.buf[..end]).to_string();
        let mut lines = head.split("\r\n");
        let status: u16 = lines
            .next()
            .and_then(|l| l.split_whitespace().nth(1))
            .and_then(|s| s.parse().ok())
            .ok_or_else(|| io::Error::other("the worker wrote no status"))?;
        let headers: BTreeMap<String, String> = lines
            .filter_map(|l| l.split_once(':'))
            .map(|(k, v)| (k.trim().to_ascii_lowercase(), v.trim().to_string()))
            .filter(|(k, _)| k != "connection")
            .collect();
        self.send(Message::text(
            json!({ "id": self.id, "status": status, "headers": headers }).to_string(),
        ))?;
        self.head_sent = true;
        self.buf.drain(..end + 4);
        Ok(())
    }

    fn send_body(&mut self, all: bool) -> io::Result<()> {
        while self.buf.len() >= CHUNK || (all && !self.buf.is_empty()) {
            let take = self.buf.len().min(CHUNK);
            let mut frame = Vec::with_capacity(4 + take);
            frame.extend_from_slice(&self.id.to_be_bytes());
            frame.extend_from_slice(&self.buf[..take]);
            self.buf.drain(..take);
            self.send(Message::binary(frame))?;
        }
        Ok(())
    }

    /// The answer is complete: send what is left and the end mark.
    fn finish(&mut self) -> io::Result<()> {
        if !self.head_sent {
            return Err(io::Error::other("the worker wrote no answer"));
        }
        self.send_body(true)?;
        self.send(Message::text(
            json!({ "id": self.id, "end": true }).to_string(),
        ))
    }
}

impl Write for Answer {
    fn write(&mut self, buf: &[u8]) -> io::Result<usize> {
        self.buf.extend_from_slice(buf);
        if !self.head_sent {
            self.send_head()?;
        }
        if self.head_sent {
            self.send_body(false)?;
        }
        Ok(buf.len())
    }
    fn flush(&mut self) -> io::Result<()> {
        Ok(())
    }
}

/// Answer one request on its own thread.
fn answer_one(text: &str, tx: &SyncSender<Message>, handler: &Handler) {
    let asked: Asked = match serde_json::from_str(text) {
        Ok(asked) => asked,
        Err(_) => return, // Not a request (a stray message); nothing to answer.
    };
    let (id, tx) = (asked.id, tx.clone());
    let handler = handler.clone();
    std::thread::spawn(move || {
        let fail = |tx: &SyncSender<Message>, why: String| {
            let _ = tx.send(Message::text(json!({ "id": id, "error": why }).to_string()));
        };
        let input = match as_http(&asked) {
            Ok(input) => input,
            Err(e) => return fail(&tx, format!("{e:#}")),
        };
        let stream = TunnelStream {
            input: Cursor::new(input),
            out: Answer {
                id,
                tx: tx.clone(),
                buf: Vec::new(),
                head_sent: false,
            },
        };
        let mut reader = BufReader::new(stream);
        let result = handler(&mut reader).and_then(|()| Ok(reader.get_mut().out.finish()?));
        if let Err(e) = result {
            fail(&tx, format!("{e:#}"));
        }
    });
}

/// A plain or TLS connection to the room.
enum Conn {
    Plain(TcpStream),
    Tls(Box<rustls::StreamOwned<rustls::ClientConnection, TcpStream>>),
}

impl Conn {
    fn tcp(&self) -> &TcpStream {
        match self {
            Conn::Plain(s) => s,
            Conn::Tls(s) => s.get_ref(),
        }
    }
}

impl Read for Conn {
    fn read(&mut self, buf: &mut [u8]) -> io::Result<usize> {
        match self {
            Conn::Plain(s) => s.read(buf),
            Conn::Tls(s) => s.read(buf),
        }
    }
}

impl Write for Conn {
    fn write(&mut self, buf: &[u8]) -> io::Result<usize> {
        match self {
            Conn::Plain(s) => s.write(buf),
            Conn::Tls(s) => s.write(buf),
        }
    }
    fn flush(&mut self) -> io::Result<()> {
        match self {
            Conn::Plain(s) => s.flush(),
            Conn::Tls(s) => s.flush(),
        }
    }
}

/// Scheme, host and port of a `ws://` or `wss://` address.
fn place(url: &str) -> Result<(bool, String, u16)> {
    let (tls, rest) = if let Some(rest) = url.strip_prefix("wss://") {
        (true, rest)
    } else if let Some(rest) = url.strip_prefix("ws://") {
        (false, rest)
    } else {
        bail!("the room address must start with wss:// or ws://");
    };
    let authority = rest.split('/').next().unwrap_or("");
    let (host, port) = match authority.rsplit_once(':') {
        Some((h, p)) if !h.ends_with(']') || authority.starts_with('[') => {
            (h, p.parse().context("bad port in the room address")?)
        }
        _ => (authority, if tls { 443 } else { 80 }),
    };
    let host = host.trim_start_matches('[').trim_end_matches(']');
    if host.is_empty() {
        bail!("the room address has no host");
    }
    Ok((tls, host.to_string(), port))
}

fn tls_config() -> Arc<rustls::ClientConfig> {
    let roots = rustls::RootCertStore {
        roots: webpki_roots::TLS_SERVER_ROOTS.to_vec(),
    };
    let config = rustls::ClientConfig::builder_with_provider(Arc::new(
        rustls::crypto::aws_lc_rs::default_provider(),
    ))
    .with_safe_default_protocol_versions()
    .expect("AWS-LC supports the default TLS versions")
    .with_root_certificates(roots)
    .with_no_client_auth();
    Arc::new(config)
}

fn connect(link: &RoomLink) -> Result<WebSocket<Conn>> {
    let (tls, host, port) = place(&link.url)?;
    let addr = (host.as_str(), port)
        .to_socket_addrs()?
        .next()
        .ok_or_else(|| anyhow!("no address for {host}"))?;
    let tcp = TcpStream::connect_timeout(&addr, Duration::from_secs(15))?;
    tcp.set_read_timeout(Some(Duration::from_secs(30)))?;
    tcp.set_write_timeout(Some(Duration::from_secs(60)))?;
    tcp.set_nodelay(true)?;
    let conn = if tls {
        let name = ServerName::try_from(host.clone())?;
        let client = rustls::ClientConnection::new(tls_config(), name)?;
        Conn::Tls(Box::new(rustls::StreamOwned::new(client, tcp)))
    } else {
        Conn::Plain(tcp)
    };
    let mut request = link.url.as_str().into_client_request()?;
    request.headers_mut().insert(
        "authorization",
        format!("Bearer {}", link.token)
            .parse()
            .context("the room token is not header text")?,
    );
    let (ws, response) = tungstenite::client(request, conn).map_err(|e| match e {
        tungstenite::HandshakeError::Failure(e) => anyhow!("{e}"),
        tungstenite::HandshakeError::Interrupted(_) => anyhow!("the room did not answer"),
    })?;
    if response.status().as_u16() != 101 {
        bail!("the room answered {}", response.status());
    }
    // From here the socket thread wakes often to send what the request threads queued.
    ws.get_ref().tcp().set_read_timeout(Some(POLL))?;
    Ok(ws)
}

/// One connection, until it drops. Answers requests and sends what they write.
fn session(mut ws: WebSocket<Conn>, handler: &Handler) -> Result<()> {
    let (tx, rx): (SyncSender<Message>, Receiver<Message>) = sync_channel(QUEUE);
    let mut pinged = Instant::now();
    let mut heard = Instant::now();
    loop {
        match ws.read() {
            Ok(Message::Text(text)) if text.as_str() != "pong" => {
                heard = Instant::now();
                answer_one(text.as_str(), &tx, handler)
            }
            Ok(Message::Close(_)) => return Ok(()),
            Ok(_) => heard = Instant::now(),
            Err(tungstenite::Error::Io(e))
                if matches!(
                    e.kind(),
                    io::ErrorKind::WouldBlock | io::ErrorKind::TimedOut
                ) => {}
            Err(tungstenite::Error::ConnectionClosed) => return Ok(()),
            Err(e) => return Err(e.into()),
        }
        while let Ok(message) = rx.try_recv() {
            ws.send(message)?;
        }
        if silent_too_long(heard.elapsed()) {
            bail!(
                "nothing heard from the room for {} s",
                SILENCE_LIMIT.as_secs()
            );
        }
        if pinged.elapsed() >= PING_EVERY {
            ws.send(Message::text("ping"))?;
            pinged = Instant::now();
        }
        ws.flush().or_else(|e| match e {
            tungstenite::Error::Io(e)
                if matches!(
                    e.kind(),
                    io::ErrorKind::WouldBlock | io::ErrorKind::TimedOut
                ) =>
            {
                Ok(())
            }
            e => Err(e),
        })?;
    }
}

/// Whether a connection silent this long is dead (SILENCE_LIMIT).
fn silent_too_long(silence: Duration) -> bool {
    silence >= SILENCE_LIMIT
}

/// The pause before the next try, after `failures` tries in a row failed.
pub fn pause_after(failures: u32) -> Duration {
    Duration::from_secs(1u64 << failures.min(5)).min(MAX_PAUSE)
}

/// Keeps the link to the room up for as long as the worker runs. Never returns.
pub fn run(link: RoomLink, handler: Handler, emit: Arc<dyn Fn(Value) + Send + Sync>) -> ! {
    let mut failures = 0u32;
    loop {
        match connect(&link) {
            Ok(ws) => {
                failures = 0;
                emit(json!({ "event": "progress", "stage": "room-connected" }));
                let ended = session(ws, &handler);
                emit(json!({ "event": "progress", "stage": "room-lost",
                    "message": ended.err().map(|e| format!("{e:#}")) }));
            }
            Err(e) => {
                emit(json!({ "event": "progress", "stage": "room-unreachable",
                    "message": format!("{e:#}") }));
            }
        }
        std::thread::sleep(pause_after(failures));
        failures = failures.saturating_add(1);
    }
}

#[cfg(test)]
mod tests {
    use super::*;
    use std::io::BufRead;
    use std::net::TcpListener;

    #[test]
    fn room_addresses_are_read_with_their_ports() {
        assert_eq!(
            place("wss://songbird.example/_relay/machine/ABCDEF").unwrap(),
            (true, "songbird.example".into(), 443)
        );
        assert_eq!(
            place("ws://127.0.0.1:8787/_relay/machine/ABCDEF").unwrap(),
            (false, "127.0.0.1".into(), 8787)
        );
        assert!(place("https://songbird.example/").is_err());
    }

    #[test]
    fn a_connection_silent_past_three_pings_is_dead() {
        assert!(!silent_too_long(PING_EVERY * 2));
        assert!(silent_too_long(PING_EVERY * 3));
    }

    #[test]
    fn pauses_grow_to_a_limit() {
        assert_eq!(pause_after(0), Duration::from_secs(1));
        assert_eq!(pause_after(2), Duration::from_secs(4));
        assert_eq!(pause_after(40), MAX_PAUSE);
    }

    #[test]
    fn requests_cannot_add_lines_of_their_own() {
        let asked = |path: &str, name: &str, value: &str| Asked {
            id: 1,
            method: "GET".into(),
            path: path.into(),
            headers: [(name.to_string(), value.to_string())].into(),
            body: None,
        };
        assert!(as_http(&asked("/jobs\r\nX: y", "range", "bytes=0-")).is_err());
        let text =
            String::from_utf8(as_http(&asked("/jobs", "range", "bytes=0-\r\nX-Evil: 1")).unwrap())
                .unwrap();
        assert!(!text.contains("X-Evil"));
        let text =
            String::from_utf8(as_http(&asked("/jobs", "range", "bytes=5-")).unwrap()).unwrap();
        assert!(text.starts_with("GET /jobs HTTP/1.1\r\n"));
        assert!(text.contains("range: bytes=5-\r\n"));
    }

    /// A stand-in room: accepts the worker's socket, checks its token, asks for a small answer
    /// and a file of 2.5 chunks, and collects what comes back.
    #[test]
    fn requests_from_the_room_are_answered_over_the_socket() {
        let listener = TcpListener::bind("127.0.0.1:0").unwrap();
        let port = listener.local_addr().unwrap().port();
        let big: Vec<u8> = (0..(CHUNK * 5 / 2)).map(|i| (i % 251) as u8).collect();
        let expected = big.clone();
        let room = std::thread::spawn(move || {
            let (tcp, _) = listener.accept().unwrap();
            let mut token = String::new();
            let mut ws = tungstenite::accept_hdr(
                tcp,
                |req: &tungstenite::handshake::server::Request,
                 res: tungstenite::handshake::server::Response| {
                    token = req.headers()["authorization"].to_str().unwrap().to_string();
                    Ok(res)
                },
            )
            .unwrap();
            ws.send(Message::text(
                json!({ "id": 1, "method": "POST", "path": "/echo", "body": "hello" }).to_string(),
            ))
            .unwrap();
            ws.send(Message::text(
                json!({ "id": 2, "method": "GET", "path": "/big" }).to_string(),
            ))
            .unwrap();
            let mut heads = BTreeMap::new();
            let mut bodies: BTreeMap<u32, Vec<u8>> = BTreeMap::new();
            let mut ended = 0;
            while ended < 2 {
                match ws.read().unwrap() {
                    Message::Text(t) => {
                        let v: Value = serde_json::from_str(t.as_str()).unwrap();
                        let id = v["id"].as_u64().unwrap() as u32;
                        if v["end"] == json!(true) {
                            ended += 1;
                        } else {
                            heads.insert(id, v);
                        }
                    }
                    Message::Binary(b) => {
                        let id = u32::from_be_bytes(b[..4].try_into().unwrap());
                        bodies.entry(id).or_default().extend_from_slice(&b[4..]);
                    }
                    _ => {}
                }
            }
            (token, heads, bodies)
        });
        let handler: Handler = Arc::new(move |reader| {
            let mut first = String::new();
            reader.read_line(&mut first)?;
            let mut length = 0usize;
            loop {
                let mut line = String::new();
                reader.read_line(&mut line)?;
                if line.trim().is_empty() {
                    break;
                }
                if let Some(v) = line.to_ascii_lowercase().strip_prefix("content-length:") {
                    length = v.trim().parse()?;
                }
            }
            let mut body = vec![0; length];
            reader.read_exact(&mut body)?;
            let w = reader.get_mut();
            if first.starts_with("POST /echo") {
                write!(
                    w,
                    "HTTP/1.1 200 OK\r\nContent-Type: text/plain\r\nContent-Length: {}\r\nConnection: close\r\n\r\n",
                    body.len()
                )?;
                w.write_all(&body)?;
            } else {
                write!(
                    w,
                    "HTTP/1.1 200 OK\r\nContent-Length: {}\r\n\r\n",
                    big.len()
                )?;
                for part in big.chunks(4096) {
                    w.write_all(part)?;
                }
            }
            Ok(())
        });
        let link = RoomLink {
            url: format!("ws://127.0.0.1:{port}/_relay/machine/ABCDEF"),
            token: "secret-token".into(),
        };
        let ws = connect(&link).unwrap();
        std::thread::spawn(move || session(ws, &handler));
        let (token, heads, bodies) = room.join().unwrap();
        assert_eq!(token, "Bearer secret-token");
        assert_eq!(heads[&1]["status"], json!(200));
        assert_eq!(heads[&1]["headers"]["content-type"], json!("text/plain"));
        assert!(heads[&1]["headers"].get("connection").is_none());
        assert_eq!(bodies[&1], b"hello");
        assert_eq!(bodies[&2].len(), expected.len());
        assert!(bodies[&2] == expected);
    }
}
