//! Spike: Songbird's room server in Rust, run inside the desktop app instead of the Bun sidecar.
//!
//! The shell (this file) is the same for both spikes: it serves the built pages, opens room
//! sockets, keeps the room in one task, saves it after every change and sends what the rules
//! return to every screen. The rules sit behind [`Rules`], so the two spikes differ only there:
//!
//! - `native` (Spike A): the rules ported to Rust (`src/native`).
//! - `js` (Spike B): the TypeScript rules from `src/lib/core`, bundled and run in QuickJS (`src/js.rs`).
//!
//! Only part of the room is here: the guest page, joining, live updates and the queue. Song prep,
//! the rented GPU, the relay, the library and the rest of `/api/*` are not.

use std::net::SocketAddr;
use std::path::PathBuf;
use std::sync::Arc;

use axum::Router;
use axum::extract::ws::{Message, WebSocket, WebSocketUpgrade};
use axum::extract::{ConnectInfo, Query, RawQuery, State};
use axum::response::{IntoResponse, Json, Response};
use axum::routing::get;
use futures_util::{SinkExt, StreamExt};
use serde::{Deserialize, Serialize};
use tokio::sync::{broadcast, mpsc, oneshot};
use tower_http::services::{ServeDir, ServeFile};

#[cfg(feature = "js")]
pub mod js;
#[cfg(feature = "native")]
pub mod native;

/// The protocol the built pages speak (src/lib/core/updates/version.ts).
pub const PROTOCOL_VERSION: u32 = 1;

/// Who is on a socket (`Peer` in src/lib/core/room/hub.ts).
#[derive(Clone, Debug, Serialize, Deserialize, PartialEq, ts_rs::TS)]
#[serde(rename_all = "camelCase")]
#[ts(export, export_to = "../bindings/")]
pub struct Peer {
    pub role: Role,
    #[serde(skip_serializing_if = "Option::is_none")]
    #[ts(optional)]
    pub name: Option<String>,
    #[serde(skip_serializing_if = "Option::is_none")]
    #[ts(optional)]
    pub device_id: Option<String>,
    #[serde(skip_serializing_if = "Option::is_none")]
    #[ts(optional)]
    pub on_wifi: Option<bool>,
}

#[derive(Clone, Copy, Debug, Serialize, Deserialize, PartialEq, Eq, ts_rs::TS)]
#[serde(rename_all = "lowercase")]
#[ts(export, export_to = "../bindings/")]
pub enum Role {
    Stage,
    Admin,
    Guest,
}

/// `Admission` in hub.ts: a peer, or why the socket is turned away.
#[derive(Clone, Debug, Serialize, Deserialize, PartialEq)]
#[serde(untagged)]
pub enum Admission {
    Peer { peer: Peer },
    Reject { reject: String },
}

/// What the rules give back for one socket message (`HubResult` in hub.ts), already as JSON text.
pub struct Outcome<S> {
    pub state: Option<S>,
    pub broadcast: Vec<String>,
    pub reply: Option<String>,
}

/// The room rules. Spike A and Spike B each implement this; the shell never looks inside the state.
pub trait Rules {
    type State: Clone + Serialize;
    fn new_room(&mut self) -> Self::State;
    /// A saved room, filled in where an older version left fields out; None when it is unusable.
    fn upgrade(&mut self, saved: &str) -> Option<Self::State>;
    fn code(&self, state: &Self::State) -> String;
    /// Decides who a new socket is from its query string (`admit` in hub.ts).
    fn admit(&mut self, query: &str, host_key: &str) -> Admission;
    /// One socket message (`handleSocketText` in hub.ts).
    fn handle(
        &mut self,
        state: &Self::State,
        text: &str,
        peer: &Peer,
        now: u64,
        listeners: u32,
    ) -> Outcome<Self::State>;
    /// The sample catalogue, so the guest page can find songs without the network.
    fn search(&mut self, query: &str) -> serde_json::Value;
}

/// The rules this build uses.
#[cfg(feature = "native")]
pub fn rules() -> impl Rules {
    native::NativeRules::default()
}
#[cfg(all(feature = "js", not(feature = "native")))]
pub fn rules() -> impl Rules {
    js::JsRules::new()
}

pub struct Config {
    pub port: u16,
    /// The built pages (`bun run build`).
    pub web_dir: PathBuf,
    pub data_dir: PathBuf,
    pub host_key: String,
}

/// What the desktop app needs to open its windows (`SONGBIRD_READY` in src-tauri/src/lib.rs).
#[derive(Debug, Serialize)]
pub struct Ready {
    pub port: u16,
    pub key: String,
    pub code: String,
}

enum Command {
    Join {
        query: String,
        on_wifi: bool,
        reply: oneshot::Sender<Result<(Peer, Vec<String>), String>>,
    },
    Message {
        peer: Peer,
        text: String,
        reply: oneshot::Sender<Option<String>>,
    },
    Leave {
        peer: Peer,
    },
    Search {
        query: String,
        reply: oneshot::Sender<serde_json::Value>,
    },
}

#[derive(Clone)]
struct Shared {
    commands: mpsc::Sender<Command>,
    room: broadcast::Sender<Arc<str>>,
}

/// Starts the room server on the current Tokio runtime and returns once it is listening.
pub async fn start(config: Config) -> std::io::Result<Ready> {
    let (commands, receiver) = mpsc::channel(256);
    let (room, _) = broadcast::channel(256);
    let (code_tx, code_rx) = oneshot::channel();
    let host_key = config.host_key.clone();
    let data_dir = config.data_dir.clone();
    let sender = room.clone();
    // The room lives on one thread: the QuickJS engine of Spike B cannot move between threads,
    // and one owner means no locks around the state.
    std::thread::Builder::new()
        .name("songbird-room".into())
        .spawn(move || run_room(rules(), receiver, sender, host_key, data_dir, code_tx))?;
    let code = code_rx.await.map_err(std::io::Error::other)?;

    let shared = Shared { commands, room };
    let index = config.web_dir.join("index.html");
    let app = Router::new()
        .route("/api/version", get(version))
        .route("/api/socket", get(socket))
        .route("/api/search", get(search))
        .fallback_service(ServeDir::new(&config.web_dir).fallback(ServeFile::new(index)))
        .with_state(shared);
    let listener = tokio::net::TcpListener::bind(("0.0.0.0", config.port)).await?;
    let port = listener.local_addr()?.port();
    tokio::spawn(async move {
        let service = app.into_make_service_with_connect_info::<SocketAddr>();
        if let Err(error) = axum::serve(listener, service).await {
            eprintln!("The room server stopped: {error}");
        }
    });
    Ok(Ready {
        port,
        key: config.host_key,
        code,
    })
}

fn run_room<R: Rules>(
    mut rules: R,
    mut commands: mpsc::Receiver<Command>,
    room: broadcast::Sender<Arc<str>>,
    host_key: String,
    data_dir: PathBuf,
    code: oneshot::Sender<String>,
) {
    let file = data_dir.join("room.json");
    let mut state = std::fs::read_to_string(&file)
        .ok()
        .and_then(|text| rules.upgrade(&text))
        .unwrap_or_else(|| rules.new_room());
    let _ = code.send(rules.code(&state));
    let mut listeners: u32 = 0;
    let state_message = |state: &R::State, listeners: u32| {
        serde_json::json!({ "type": "state", "state": state, "listeners": listeners, "serverTime": now_ms() }).to_string()
    };
    while let Some(command) = commands.blocking_recv() {
        match command {
            Command::Join {
                query,
                on_wifi,
                reply,
            } => match rules.admit(&query, &host_key) {
                Admission::Reject { reject } => {
                    let _ = reply.send(Err(reject));
                }
                Admission::Peer { mut peer } => {
                    if peer.role == Role::Guest {
                        listeners += 1;
                        peer.on_wifi = Some(on_wifi);
                    }
                    // Everyone gets the new guest count; the new screen gets the room first.
                    let message = state_message(&state, listeners);
                    let _ = room.send(message.as_str().into());
                    let first = vec![
                        message,
                        r#"{"type":"problems","problems":[]}"#.to_string(),
                        r#"{"type":"prep","songs":[]}"#.to_string(),
                    ];
                    let _ = reply.send(Ok((peer, first)));
                }
            },
            Command::Message { peer, text, reply } => {
                let outcome = rules.handle(&state, &text, &peer, now_ms(), listeners);
                if let Some(next) = outcome.state {
                    state = next;
                    save(&file, &state);
                }
                for message in outcome.broadcast {
                    let _ = room.send(message.into());
                }
                let _ = reply.send(outcome.reply);
            }
            Command::Leave { peer } => {
                if peer.role == Role::Guest {
                    listeners = listeners.saturating_sub(1);
                }
                let _ = room.send(state_message(&state, listeners).into());
            }
            Command::Search { query, reply } => {
                let _ = reply.send(rules.search(&query));
            }
        }
    }
}

/// Saves the room so it survives a restart: written beside it first, then moved into place.
fn save<S: Serialize>(file: &std::path::Path, state: &S) {
    let Ok(text) = serde_json::to_vec(state) else {
        return;
    };
    let temp = file.with_extension("json.tmp");
    if let Some(dir) = file.parent() {
        let _ = std::fs::create_dir_all(dir);
    }
    if std::fs::write(&temp, text)
        .and_then(|_| std::fs::rename(&temp, file))
        .is_err()
    {
        eprintln!("Saving the room failed.");
    }
}

pub fn now_ms() -> u64 {
    std::time::SystemTime::now()
        .duration_since(std::time::UNIX_EPOCH)
        .map(|d| d.as_millis() as u64)
        .unwrap_or(0)
}

async fn version() -> Json<serde_json::Value> {
    Json(
        serde_json::json!({ "mode": "desktop", "app": env!("CARGO_PKG_VERSION"), "protocol": PROTOCOL_VERSION, "install": false }),
    )
}

#[derive(Deserialize)]
struct SearchQuery {
    #[serde(default)]
    q: String,
}

async fn search(State(shared): State<Shared>, Query(query): Query<SearchQuery>) -> Response {
    let (reply, answer) = oneshot::channel();
    if shared
        .commands
        .send(Command::Search {
            query: query.q,
            reply,
        })
        .await
        .is_err()
    {
        return axum::http::StatusCode::SERVICE_UNAVAILABLE.into_response();
    }
    match answer.await {
        Ok(songs) => Json(serde_json::json!({ "songs": songs })).into_response(),
        Err(_) => axum::http::StatusCode::SERVICE_UNAVAILABLE.into_response(),
    }
}

async fn socket(
    State(shared): State<Shared>,
    ConnectInfo(address): ConnectInfo<SocketAddr>,
    RawQuery(query): RawQuery,
    upgrade: WebSocketUpgrade,
) -> Response {
    let on_wifi = !address.ip().is_loopback();
    upgrade
        .on_upgrade(move |socket| room_socket(socket, shared, query.unwrap_or_default(), on_wifi))
}

async fn room_socket(socket: WebSocket, shared: Shared, query: String, on_wifi: bool) {
    let (mut sink, mut stream) = socket.split();
    // Subscribe before joining, so no change between joining and listening is missed.
    let mut room = shared.room.subscribe();
    let (reply, answer) = oneshot::channel();
    if shared
        .commands
        .send(Command::Join {
            query,
            on_wifi,
            reply,
        })
        .await
        .is_err()
    {
        return;
    }
    let peer = match answer.await {
        Ok(Ok((peer, first))) => {
            for message in first {
                if sink.send(Message::Text(message.into())).await.is_err() {
                    return;
                }
            }
            peer
        }
        Ok(Err(reject)) => {
            let message = match reject.as_str() {
                "reload" => r#"{"type":"reload"}"#.to_string(),
                "host-key" => r#"{"type":"error","reason":"host-key"}"#.to_string(),
                _ => r#"{"type":"error","reason":"unknown-screen"}"#.to_string(),
            };
            let _ = sink.send(Message::Text(message.into())).await;
            let _ = sink
                .send(Message::Close(Some(axum::extract::ws::CloseFrame {
                    code: 4001,
                    reason: reject.into(),
                })))
                .await;
            return;
        }
        Err(_) => return,
    };
    // Room messages and replies to this screen go out through one task.
    let (own, mut own_rx) = mpsc::channel::<String>(32);
    let writer = tokio::spawn(async move {
        loop {
            let text: String = tokio::select! {
                message = room.recv() => match message {
                    Ok(text) => text.to_string(),
                    Err(broadcast::error::RecvError::Lagged(_)) => continue,
                    Err(_) => break,
                },
                message = own_rx.recv() => match message { Some(text) => text, None => break },
            };
            if sink.send(Message::Text(text.into())).await.is_err() {
                break;
            }
        }
    });
    while let Some(Ok(message)) = stream.next().await {
        let Message::Text(text) = message else {
            continue;
        };
        let (reply, answer) = oneshot::channel();
        let command = Command::Message {
            peer: peer.clone(),
            text: text.to_string(),
            reply,
        };
        if shared.commands.send(command).await.is_err() {
            break;
        }
        if let Ok(Some(reply)) = answer.await {
            let _ = own.send(reply).await;
        }
    }
    writer.abort();
    let _ = shared.commands.send(Command::Leave { peer }).await;
}
