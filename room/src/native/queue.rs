//! Queue rules ported from src/lib/core/room/queue.ts, room.ts and protocol.ts. Each keeps the
//! TypeScript name in its doc comment so the two can be compared line by line.

use super::state::{QueueEntry, RoomState, Song};

pub const MAX_QUEUE: usize = 100;
pub const MAX_NAME_LENGTH: usize = 24;
pub const MAX_PARTNERS: usize = 3;
const CODE_LETTERS: &str = "ABCDEFGHJKMNPQRSTUVWXYZ";

/// `normalizeName`: one space between words, trimmed, at most 24 characters.
///
/// JavaScript's `slice` counts UTF-16 units and this counts Unicode characters, so a name with
/// emoji can keep one more character here. A full port has to pick one and test both sides.
pub fn normalize_name(name: &str) -> String {
    let joined = name.split_whitespace().collect::<Vec<_>>().join(" ");
    joined.chars().take(MAX_NAME_LENGTH).collect()
}

/// `sameSinger`: names compare without case or extra spaces.
pub fn same_singer(a: &str, b: &str) -> bool {
    normalize_name(a).to_lowercase() == normalize_name(b).to_lowercase()
}

/// `sungTonight`: everything sung tonight, including the song on stage now.
pub fn sung_tonight(state: &RoomState) -> Vec<&QueueEntry> {
    state
        .now_playing
        .iter()
        .chain(state.history.iter())
        .collect()
}

/// `fairInsert`: a singer's round is how many songs they have sung or have waiting; a new entry
/// goes after the last entry whose round is the same or lower.
pub fn fair_insert(
    queue: &[QueueEntry],
    mut entry: QueueEntry,
    sung: &[&QueueEntry],
) -> Vec<QueueEntry> {
    let mine = |other: &QueueEntry| same_singer(&other.singer, &entry.singer);
    let round =
        (queue.iter().filter(|e| mine(e)).count() + sung.iter().filter(|e| mine(e)).count()) as u32;
    entry.round = round;
    let mut index = queue.len();
    while index > 0 && queue[index - 1].round > round {
        index -= 1;
    }
    let mut next = queue.to_vec();
    next.insert(index, entry);
    next
}

/// `moveEntry`: the host's manual move; rounds are not touched.
pub fn move_entry(queue: &[QueueEntry], id: &str, to_index: i64) -> Vec<QueueEntry> {
    let mut next = queue.to_vec();
    let Some(from) = next.iter().position(|e| e.id == id) else {
        return next;
    };
    let entry = next.remove(from);
    let target = to_index.clamp(0, next.len() as i64) as usize;
    next.insert(target, entry);
    next
}

/// `removeEntry`: removes an entry and moves that singer's later entries up a round.
pub fn remove_entry(queue: &[QueueEntry], id: &str) -> Vec<QueueEntry> {
    let Some(removed) = queue.iter().find(|e| e.id == id) else {
        return queue.to_vec();
    };
    queue
        .iter()
        .filter(|e| e.id != id)
        .map(|e| {
            let mut e = e.clone();
            if same_singer(&e.singer, &removed.singer) && e.round > removed.round {
                e.round -= 1;
            }
            e
        })
        .collect()
}

/// `cleanPartners` (room.ts): named, not the main singer, no one twice.
pub fn clean_partners(singer: &str, partners: &[String]) -> Vec<String> {
    let names: Vec<String> = partners.iter().map(|p| normalize_name(p)).collect();
    names
        .iter()
        .enumerate()
        .filter(|(index, name)| {
            !name.is_empty()
                && !same_singer(name, singer)
                && names.iter().position(|other| same_singer(other, name)) == Some(*index)
        })
        .map(|(_, name)| name.clone())
        .collect()
}

/// `isRoomCode`
pub fn is_room_code(code: &str) -> bool {
    code.chars().count() == 4 && code.chars().all(|c| CODE_LETTERS.contains(c))
}

/// `newRoomCode`
pub fn new_room_code() -> String {
    let letters: Vec<char> = CODE_LETTERS.chars().collect();
    let mut bytes = [0u8; 4];
    let _ = getrandom::fill(&mut bytes);
    bytes
        .iter()
        .map(|b| letters[*b as usize % letters.len()])
        .collect()
}

/// `parseSong` (protocol.ts): the room keeps its own checked copy of each queued song.
pub fn parse_song(value: &serde_json::Value) -> Option<Song> {
    let text = |field: &str, max: usize| {
        value
            .get(field)
            .and_then(|v| v.as_str())
            .filter(|s| !s.is_empty() && s.encode_utf16().count() <= max)
            .map(str::to_string)
    };
    let duration = value
        .get("duration")?
        .as_f64()
        .filter(|d| *d > 0.0 && *d < 3600.0)?;
    let colors = value.get("colors")?.as_array()?;
    let is_color = |c: &serde_json::Value| {
        c.as_str().is_some_and(|s| {
            s.len() == 7 && s.starts_with('#') && s[1..].chars().all(|ch| ch.is_ascii_hexdigit())
        })
    };
    if colors.len() != 2 || !colors.iter().all(is_color) {
        return None;
    }
    let art = text("art", 500).filter(|a| a.starts_with("https://"));
    let isrc =
        text("isrc", 12).filter(|i| i.len() == 12 && i.chars().all(|c| c.is_ascii_alphanumeric()));
    Some(Song {
        id: text("id", 128)?,
        title: text("title", 200)?,
        artist: text("artist", 200)?,
        duration,
        isrc,
        album: None,
        art,
        colors: [
            colors[0].as_str()?.to_string(),
            colors[1].as_str()?.to_string(),
        ],
    })
}

#[cfg(test)]
mod tests {
    //! Ported from src/lib/core/room/queue.test.ts, "fair rotation".
    use super::*;

    fn song() -> Song {
        Song {
            id: "demo-01".into(),
            title: "Neon Harbor".into(),
            artist: "The Midnight Ferries".into(),
            duration: 214.0,
            isrc: None,
            album: None,
            art: None,
            colors: ["#ff4f9a".into(), "#5b2bff".into()],
        }
    }

    fn entry(id: &str, singer: &str) -> QueueEntry {
        QueueEntry {
            id: id.into(),
            song: song(),
            singer: singer.into(),
            round: 0,
            added_at: 0.0,
            device_id: None,
            partners: None,
            added_by: None,
            key: None,
            rest: Default::default(),
        }
    }

    fn add(queue: Vec<QueueEntry>, singer: &str) -> Vec<QueueEntry> {
        let id = format!("e{}", queue.len() + 1);
        fair_insert(&queue, entry(&id, singer), &[])
    }

    fn singers(queue: &[QueueEntry]) -> Vec<&str> {
        queue.iter().map(|e| e.singer.as_str()).collect()
    }

    #[test]
    fn puts_a_second_song_after_everyone_else_has_one() {
        let mut queue = vec![];
        for singer in ["Ana", "Ana", "Ben", "Cy"] {
            queue = add(queue, singer);
        }
        assert_eq!(singers(&queue), ["Ana", "Ben", "Cy", "Ana"]);
    }

    #[test]
    fn treats_names_without_case_or_spacing_differences_as_one_singer() {
        let mut queue = vec![];
        for singer in ["Ana", " ana ", "Ben"] {
            queue = add(queue, singer);
        }
        assert_eq!(queue.iter().map(|e| e.round).collect::<Vec<_>>(), [0, 0, 1]);
    }

    #[test]
    fn moves_a_singer_up_when_their_earlier_song_is_removed() {
        let mut queue = add(add(vec![], "Ana"), "Ana");
        let first = queue[0].id.clone();
        queue = remove_entry(&queue, &first);
        assert_eq!(queue[0].round, 0);
        queue = fair_insert(&queue, entry("ben", "Ben"), &[]);
        assert_eq!(singers(&queue), ["Ana", "Ben"]);
    }

    #[test]
    fn counts_songs_already_sung_tonight() {
        let sung = entry("old", "Ana");
        let queue = fair_insert(&[], entry("a", "Ana"), &[&sung]);
        let queue = fair_insert(&queue, entry("b", "Ben"), &[&sung]);
        assert_eq!(singers(&queue), ["Ben", "Ana"]);
    }

    #[test]
    fn moves_an_entry_to_a_position() {
        let queue = add(add(add(vec![], "Ana"), "Ben"), "Cy");
        assert_eq!(singers(&move_entry(&queue, "e3", 0)), ["Cy", "Ana", "Ben"]);
        assert_eq!(singers(&move_entry(&queue, "e1", 99)), ["Ben", "Cy", "Ana"]);
    }

    #[test]
    fn checks_songs_like_the_typescript_parser() {
        let good = serde_json::json!({"id":"d","title":"T","artist":"A","duration":200,"colors":["#ffffff","#000000"],"art":"http://x"});
        let parsed = parse_song(&good).unwrap();
        assert_eq!(parsed.art, None);
        let bad = serde_json::json!({"id":"d","title":"T","artist":"A","duration":4000,"colors":["#ffffff","#000000"]});
        assert!(parse_song(&bad).is_none());
    }
}
