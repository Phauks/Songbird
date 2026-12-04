//! Spike A: the room rules ported to Rust. See state.rs for the shape, queue.rs and hub.rs for the rules.

pub mod hub;
pub mod queue;
pub mod state;

use crate::{Admission, Outcome, Peer, Rules};
use state::RoomState;

#[derive(Default)]
pub struct NativeRules {
    counter: u64,
}

impl Rules for NativeRules {
    type State = RoomState;

    fn new_room(&mut self) -> RoomState {
        RoomState::empty(queue::new_room_code())
    }

    fn upgrade(&mut self, saved: &str) -> Option<RoomState> {
        RoomState::upgrade(serde_json::from_str(saved).ok()?)
    }

    fn code(&self, state: &RoomState) -> String {
        state.code.clone()
    }

    fn admit(&mut self, query: &str, host_key: &str) -> Admission {
        hub::admit(query, host_key)
    }

    fn handle(
        &mut self,
        state: &RoomState,
        text: &str,
        peer: &Peer,
        now: u64,
        listeners: u32,
    ) -> Outcome<RoomState> {
        self.counter += 1;
        let mut random = [0u8; 8];
        let _ = getrandom::fill(&mut random);
        let id = format!(
            "{}-{}",
            random
                .iter()
                .map(|b| format!("{b:02x}"))
                .collect::<String>(),
            self.counter
        );
        match hub::handle(state, text, peer, now as f64, || id) {
            hub::Result::State(next) => {
                let next = *next;
                #[derive(serde::Serialize)]
                #[serde(rename_all = "camelCase")]
                struct StateMessage<'a> {
                    r#type: &'static str,
                    state: &'a RoomState,
                    listeners: u32,
                    server_time: u64,
                }
                let message = StateMessage {
                    r#type: "state",
                    state: &next,
                    listeners,
                    server_time: now,
                };
                let text = serde_json::to_string(&message).unwrap_or_default();
                Outcome {
                    state: Some(next),
                    broadcast: vec![text],
                    reply: None,
                }
            }
            hub::Result::Broadcast(message) => Outcome {
                state: None,
                broadcast: vec![message.to_string()],
                reply: None,
            },
            hub::Result::Reply(message) => Outcome {
                state: None,
                broadcast: vec![],
                reply: Some(message.to_string()),
            },
        }
    }

    fn search(&mut self, query: &str) -> serde_json::Value {
        // Spike shortcut: the sample list's first three songs, filtered by a plain word match.
        let songs: serde_json::Value = serde_json::from_str(SAMPLE).expect("sample songs");
        let words: Vec<String> = query.split_whitespace().map(str::to_lowercase).collect();
        let found: Vec<serde_json::Value> = songs
            .as_array()
            .into_iter()
            .flatten()
            .filter(|song| {
                let text = format!(
                    "{} {}",
                    song["title"].as_str().unwrap_or(""),
                    song["artist"].as_str().unwrap_or("")
                )
                .to_lowercase();
                words.iter().all(|w| text.contains(w))
            })
            .cloned()
            .collect();
        serde_json::Value::Array(found)
    }
}

const SAMPLE: &str = r##"[
 {"id":"demo-01","title":"Neon Harbor","artist":"The Midnight Ferries","duration":214,"colors":["#ff4f9a","#5b2bff"]},
 {"id":"demo-02","title":"Paper Planets","artist":"Lumen Avenue","duration":198,"colors":["#ffb347","#ff4f6d"]},
 {"id":"demo-03","title":"Copper Skies","artist":"Hollow Pines","duration":241,"colors":["#3ad1c6","#2b5bff"]}
]"##;
