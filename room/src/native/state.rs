//! The room's shape, ported from src/lib/core/room/queue.ts and songs/songs.ts. `ts-rs` writes the
//! matching TypeScript types to room/bindings/ when the tests run, so screens could import them
//! instead of keeping their own copy.
//!
//! Spike shortcut: only the queue part is typed. Every other field (display, mix, party, scores
//! and so on) rides along untouched in `rest`, so the real pages still get a whole room.

use serde::{Deserialize, Serialize};
use serde_json::{Map, Value};
use ts_rs::TS;

/// A song as Songbird sees it, whatever catalogue it came from.
#[derive(Clone, Debug, Serialize, Deserialize, PartialEq, TS)]
#[serde(rename_all = "camelCase")]
#[ts(export, export_to = "../bindings/")]
pub struct Song {
    pub id: String,
    pub title: String,
    pub artist: String,
    /// Length in seconds.
    pub duration: f64,
    #[serde(skip_serializing_if = "Option::is_none")]
    #[ts(optional)]
    pub isrc: Option<String>,
    #[serde(skip_serializing_if = "Option::is_none")]
    #[ts(optional)]
    pub album: Option<String>,
    #[serde(skip_serializing_if = "Option::is_none")]
    #[ts(optional)]
    pub art: Option<String>,
    /// Two colours for the placeholder art gradient.
    pub colors: [String; 2],
}

/// One request in the queue: a song and who will sing it.
#[derive(Clone, Debug, Serialize, Deserialize, PartialEq, TS)]
#[serde(rename_all = "camelCase")]
#[ts(export, export_to = "../bindings/")]
pub struct QueueEntry {
    pub id: String,
    pub song: Song,
    pub singer: String,
    /// The singer's turn number when this entry was added; fair rotation orders by it.
    pub round: u32,
    pub added_at: f64,
    #[serde(skip_serializing_if = "Option::is_none")]
    #[ts(optional)]
    pub device_id: Option<String>,
    #[serde(skip_serializing_if = "Option::is_none")]
    #[ts(optional)]
    pub partners: Option<Vec<String>>,
    #[serde(skip_serializing_if = "Option::is_none")]
    #[ts(optional)]
    pub added_by: Option<String>,
    #[serde(skip_serializing_if = "Option::is_none")]
    #[ts(optional)]
    pub key: Option<i32>,
    /// Not ported yet: length, cast, battle, roulette, team, twist.
    #[serde(flatten)]
    #[ts(skip)]
    pub rest: Map<String, Value>,
}

#[derive(Clone, Debug, Default, Serialize, Deserialize, PartialEq, TS)]
#[ts(export, export_to = "../bindings/")]
pub struct JoinAddresses {
    pub local: Option<String>,
    pub remote: Option<String>,
    #[serde(default)]
    pub fixed: bool,
}

#[derive(Clone, Debug, Serialize, Deserialize, PartialEq, TS)]
#[serde(rename_all = "camelCase")]
#[ts(export, export_to = "../bindings/")]
pub struct RoomState {
    pub code: String,
    pub now_playing: Option<QueueEntry>,
    /// Not ported yet (playback.ts, trim.ts and key-tempo.ts hold its rules).
    pub playback: Option<Value>,
    pub queue: Vec<QueueEntry>,
    /// Songs already sung tonight, newest first.
    pub history: Vec<QueueEntry>,
    pub join: JoinAddresses,
    /// Every field not ported yet, untouched.
    #[serde(flatten)]
    #[ts(skip)]
    pub rest: Map<String, Value>,
}

/// Spike shortcut: a new room's unported settings, exported from `emptyRoom` (room/js/defaults.ts).
const DEFAULTS: &str = include_str!("../../js/room-defaults.json");

impl RoomState {
    pub fn empty(code: String) -> Self {
        let rest: Map<String, Value> = serde_json::from_str(DEFAULTS).expect("room defaults");
        RoomState {
            code,
            now_playing: None,
            playback: None,
            queue: vec![],
            history: vec![],
            join: JoinAddresses::default(),
            rest,
        }
    }

    /// Fills in what an older saved room lacks (`upgradeRoom`): here only the top-level fields.
    pub fn upgrade(saved: Value) -> Option<Self> {
        let Value::Object(mut saved) = saved else {
            return None;
        };
        let code = saved.get("code")?.as_str()?.to_string();
        if !super::queue::is_room_code(&code) {
            return None;
        }
        let fresh = serde_json::to_value(Self::empty(code)).ok()?;
        if let Value::Object(fresh) = fresh {
            for (key, value) in fresh {
                saved.entry(key).or_insert(value);
            }
        }
        serde_json::from_value(Value::Object(saved)).ok()
    }
}
