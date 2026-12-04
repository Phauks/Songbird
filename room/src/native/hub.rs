//! The socket side of the room, ported from src/lib/core/room/hub.ts and the matching parts of
//! protocol.ts and room.ts: who may join, which messages each screen may send, and what they do.
//! Ported here: joining, adding a song, removing one, moving one, cheers and clock pings.

use serde::Deserialize;
use serde_json::{Value, json};

use super::queue::{
    MAX_NAME_LENGTH, MAX_PARTNERS, MAX_QUEUE, clean_partners, fair_insert, move_entry,
    normalize_name, parse_song, remove_entry, same_singer, sung_tonight,
};
use super::state::{QueueEntry, RoomState};
use crate::{Admission, PROTOCOL_VERSION, Peer, Role};

/// The cheers guests can send (`REACTIONS` in protocol.ts).
const REACTIONS: [&str; 5] = ["applause", "fire", "love", "tambourine", "party"];

/// `admit`: protocol version, role, host key for stage and admin, a name and a device id.
pub fn admit(query: &str, host_key: &str) -> Admission {
    let reject = |why: &str| Admission::Reject { reject: why.into() };
    let params: Vec<(String, String)> = url::form_urlencoded::parse(query.as_bytes())
        .into_owned()
        .collect();
    let get = |name: &str| {
        params
            .iter()
            .find(|(k, _)| k == name)
            .map(|(_, v)| v.as_str())
    };
    if get("v") != Some(&PROTOCOL_VERSION.to_string()) {
        return reject("reload");
    }
    let role = match get("role") {
        Some("stage") => Role::Stage,
        Some("admin") => Role::Admin,
        Some("guest") => Role::Guest,
        _ => return reject("role"),
    };
    if role != Role::Guest && !is_host_key(get("key").unwrap_or(""), host_key) {
        return reject("host-key");
    }
    let name = get("name")
        .map(|n| n.chars().take(48).collect::<String>())
        .filter(|n| !n.is_empty());
    let device_id = get("device")
        .filter(|d| {
            (8..=64).contains(&d.len())
                && d.chars()
                    .all(|c| c.is_ascii_alphanumeric() || c == '_' || c == '-')
        })
        .map(str::to_string);
    Admission::Peer {
        peer: Peer {
            role,
            name,
            device_id,
            on_wifi: None,
        },
    }
}

/// `isHostKey`: compares in time that does not depend on where the keys differ.
pub fn is_host_key(given: &str, expected: &str) -> bool {
    if expected.is_empty() || given.len() != expected.len() {
        return false;
    }
    given
        .bytes()
        .zip(expected.bytes())
        .fold(0u8, |d, (a, b)| d | (a ^ b))
        == 0
}

/// The messages ported so far (`ClientMessage` in protocol.ts has 47 kinds).
#[derive(Deserialize)]
#[serde(tag = "type", rename_all = "camelCase")]
enum ClientMessage {
    Enqueue {
        song: Value,
        singer: String,
        #[serde(default)]
        partners: Option<Vec<String>>,
        #[serde(default)]
        key: Option<f64>,
    },
    #[serde(rename_all = "camelCase")]
    Remove {
        entry_id: String,
    },
    #[serde(rename_all = "camelCase")]
    Move {
        entry_id: String,
        to_index: f64,
    },
    React {
        reaction: String,
        from: String,
    },
    Ping {
        sent: f64,
    },
}

impl ClientMessage {
    fn kind(&self) -> &'static str {
        match self {
            ClientMessage::Enqueue { .. } => "enqueue",
            ClientMessage::Remove { .. } => "remove",
            ClientMessage::Move { .. } => "move",
            ClientMessage::React { .. } => "react",
            ClientMessage::Ping { .. } => "ping",
        }
    }
}

/// `ALLOWED` in protocol.ts, for the messages ported so far.
fn allowed(role: Role, kind: &str) -> bool {
    match role {
        Role::Stage => matches!(kind, "ping"),
        Role::Admin => matches!(kind, "enqueue" | "remove" | "move" | "react" | "ping"),
        Role::Guest => matches!(kind, "enqueue" | "remove" | "react" | "ping"),
    }
}

pub enum Result {
    State(Box<RoomState>),
    Broadcast(Value),
    Reply(Value),
}

/// A new room to save and send.
fn changed(state: RoomState) -> Result {
    Result::State(Box::new(state))
}

fn error(reason: &str) -> Result {
    Result::Reply(json!({ "type": "error", "reason": reason }))
}

/// `handleSocketText` for the ported messages.
pub fn handle(
    state: &RoomState,
    text: &str,
    peer: &Peer,
    now: f64,
    new_id: impl FnOnce() -> String,
) -> Result {
    let Ok(message) = serde_json::from_str::<ClientMessage>(text) else {
        return error("not-understood");
    };
    if !allowed(peer.role, message.kind()) {
        return error("not-allowed");
    }
    match message {
        ClientMessage::Ping { sent } => {
            Result::Reply(json!({ "type": "pong", "sent": sent, "server": now }))
        }
        ClientMessage::React { reaction, from } => {
            if !REACTIONS.contains(&reaction.as_str())
                || from.trim().is_empty()
                || from.chars().count() > MAX_NAME_LENGTH * 2
            {
                return error("not-understood");
            }
            Result::Broadcast(json!({ "type": "reaction", "reaction": reaction, "from": from }))
        }
        ClientMessage::Enqueue {
            song,
            singer,
            partners,
            key,
        } => {
            let Some(song) = parse_song(&song) else {
                return error("not-understood");
            };
            let partners = partners.unwrap_or_default();
            if partners.len() > MAX_PARTNERS
                || key.is_some_and(|k| k.fract() != 0.0 || !(-6.0..=6.0).contains(&k))
            {
                return error("not-understood");
            }
            let singer = normalize_name(&singer);
            if singer.is_empty() {
                return error("name-first");
            }
            if state.queue.len() >= MAX_QUEUE {
                return error("queue-full");
            }
            let added_by = if peer.role == Role::Admin {
                "Host".to_string()
            } else {
                Some(normalize_name(peer.name.as_deref().unwrap_or("")))
                    .filter(|n| !n.is_empty())
                    .unwrap_or_else(|| singer.clone())
            };
            let partners = clean_partners(&singer, &partners);
            let entry = QueueEntry {
                id: new_id(),
                song,
                singer,
                round: 0,
                added_at: now,
                device_id: peer.device_id.clone(),
                partners: (!partners.is_empty()).then_some(partners),
                added_by: Some(added_by),
                key: key.filter(|k| *k != 0.0).map(|k| k as i32),
                rest: Default::default(),
            };
            // Not ported: Teams' turn order (party/teams.ts teamInsert).
            let queue = fair_insert(&state.queue, entry, &sung_tonight(state));
            changed(RoomState {
                queue,
                ..state.clone()
            })
        }
        ClientMessage::Remove { entry_id } => {
            let Some(entry) = state.queue.iter().find(|e| e.id == entry_id) else {
                return error("not-in-queue");
            };
            if peer.role == Role::Guest && !owns_entry(entry, peer) {
                return error("own-songs-only");
            }
            // Not ported: dropping battle challenges for the removed song.
            changed(RoomState {
                queue: remove_entry(&state.queue, &entry_id),
                ..state.clone()
            })
        }
        ClientMessage::Move { entry_id, to_index } => changed(RoomState {
            queue: move_entry(&state.queue, &entry_id, to_index as i64),
            ..state.clone()
        }),
    }
}

/// `ownsEntry` (room.ts): the phone that queued it, or a singer of that name when no phone is known.
fn owns_entry(entry: &QueueEntry, peer: &Peer) -> bool {
    match &entry.device_id {
        Some(device) => peer.device_id.as_ref() == Some(device),
        None => peer
            .name
            .as_deref()
            .is_some_and(|name| same_singer(name, &entry.singer)),
    }
}

#[cfg(test)]
mod tests {
    //! Ported from src/lib/core/room/hub.test.ts and room.test.ts.
    use super::*;

    #[test]
    fn admits_guests_and_asks_stage_and_admin_for_the_key() {
        assert!(matches!(
            admit("v=1&role=guest&name=Ana&device=abcdefgh", "k"),
            Admission::Peer { .. }
        ));
        assert_eq!(
            admit("v=1&role=admin&key=nope", "secret"),
            Admission::Reject {
                reject: "host-key".into()
            }
        );
        assert!(matches!(
            admit("v=1&role=admin&key=secret", "secret"),
            Admission::Peer { .. }
        ));
        assert_eq!(
            admit("v=2&role=guest", "k"),
            Admission::Reject {
                reject: "reload".into()
            }
        );
        assert_eq!(
            admit("v=1&role=boss", "k"),
            Admission::Reject {
                reject: "role".into()
            }
        );
    }

    #[test]
    fn guests_cannot_move_songs_or_remove_other_peoples() {
        let room = RoomState::empty("ABCD".into());
        let guest = Peer {
            role: Role::Guest,
            name: Some("Ana".into()),
            device_id: Some("phone-ana".into()),
            on_wifi: None,
        };
        let other = Peer {
            device_id: Some("phone-ben".into()),
            name: Some("Ben".into()),
            ..guest.clone()
        };
        let song = r##"{"id":"demo-01","title":"Neon Harbor","artist":"The Midnight Ferries","duration":214,"colors":["#ff4f9a","#5b2bff"]}"##;
        let Result::State(room) = handle(
            &room,
            &format!(r#"{{"type":"enqueue","song":{song},"singer":"Ana"}}"#),
            &guest,
            1.0,
            || "e1".into(),
        ) else {
            panic!("enqueue failed")
        };
        assert_eq!(room.queue[0].added_by.as_deref(), Some("Ana"));
        let Result::Reply(reply) = handle(
            &room,
            r#"{"type":"move","entryId":"e1","toIndex":0}"#,
            &guest,
            2.0,
            || "x".into(),
        ) else {
            panic!()
        };
        assert_eq!(reply["reason"], "not-allowed");
        let Result::Reply(reply) = handle(
            &room,
            r#"{"type":"remove","entryId":"e1"}"#,
            &other,
            2.0,
            || "x".into(),
        ) else {
            panic!()
        };
        assert_eq!(reply["reason"], "own-songs-only");
        assert!(matches!(
            handle(
                &room,
                r#"{"type":"remove","entryId":"e1"}"#,
                &guest,
                2.0,
                || "x".into()
            ),
            Result::State(_)
        ));
    }
}
