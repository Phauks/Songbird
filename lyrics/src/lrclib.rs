//! LRCLIB (https://lrclib.net), a free lyrics database with no API key. Only song metadata is
//! sent (title, artist, album, length); no audio ever leaves the machine.
//!
//! API basis: the LRCLIB server source, github.com/tranxuanthang/lrclib (ARCHITECTURE.md and
//! server/src/routes/get_lyrics_by_metadata.rs at commit ffdfed4, 2026-11-11). `/api/get` matches
//! title, artist and album, and a length within 2 seconds
//! (core/src/repositories/track_repository.rs).

use anyhow::{Context, Result};
use serde::Deserialize;

use crate::text::{SourceLyrics, parse_lrc, parse_plain};

pub const BASE_URL: &str = "https://lrclib.net";

/// LRCLIB asks clients to name themselves in the User-Agent. A generic name, with no account,
/// person or repository in it, so a request says nothing about who is singing.
pub const USER_AGENT: &str = concat!("Songbird/", env!("CARGO_PKG_VERSION"));

/// The song as the catalogue knows it. Use the catalogue's (album) length here, not a music
/// video's, because LRCLIB entries are keyed to the album track.
#[derive(Debug, Clone)]
pub struct Query {
    pub title: String,
    pub artist: String,
    pub album: Option<String>,
    /// Seconds.
    pub duration: Option<f64>,
}

#[derive(Debug, Clone, Deserialize)]
#[serde(rename_all = "camelCase")]
pub struct Record {
    pub id: i64,
    pub track_name: Option<String>,
    pub artist_name: Option<String>,
    pub album_name: Option<String>,
    pub duration: Option<f64>,
    #[serde(default)]
    pub instrumental: bool,
    pub plain_lyrics: Option<String>,
    pub synced_lyrics: Option<String>,
}

/// What LRCLIB had for a song.
#[derive(Debug, Clone)]
pub enum Found {
    /// The song has no words.
    Instrumental {
        id: i64,
    },
    Lyrics {
        id: i64,
        lyrics: SourceLyrics,
    },
}

impl Record {
    /// Prefer the line-synced text (its timings help place lines); fall back to plain text.
    pub fn into_found(self) -> Option<Found> {
        if self.instrumental {
            return Some(Found::Instrumental { id: self.id });
        }
        let synced = self
            .synced_lyrics
            .as_deref()
            .map(parse_lrc)
            .filter(|l| !l.lines.is_empty());
        let lyrics = synced.or_else(|| {
            self.plain_lyrics
                .as_deref()
                .map(parse_plain)
                .filter(|l| !l.lines.is_empty())
        })?;
        Some(Found::Lyrics {
            id: self.id,
            lyrics,
        })
    }
}

fn agent() -> ureq::Agent {
    ureq::Agent::config_builder()
        .user_agent(USER_AGENT)
        .http_status_as_error(false)
        .timeout_global(Some(std::time::Duration::from_secs(20)))
        .build()
        .into()
}

/// Look a song up: the exact `/api/get` first, then `/api/search` picking the closest length.
pub fn find(base: &str, q: &Query) -> Result<Option<Found>> {
    let agent = agent();
    let mut req = agent
        .get(format!("{base}/api/get"))
        .query("track_name", &q.title)
        .query("artist_name", &q.artist);
    if let Some(a) = &q.album {
        req = req.query("album_name", a);
    }
    if let Some(d) = q.duration {
        req = req.query("duration", format!("{}", d.round()));
    }
    let mut resp = req.call().context("LRCLIB /api/get")?;
    if resp.status() == 200 {
        let rec: Record = resp
            .body_mut()
            .read_json()
            .context("LRCLIB /api/get body")?;
        if let Some(found) = rec.into_found() {
            return Ok(Some(found));
        }
    }

    let mut resp = agent
        .get(format!("{base}/api/search"))
        .query("track_name", &q.title)
        .query("artist_name", &q.artist)
        .call()
        .context("LRCLIB /api/search")?;
    if resp.status() != 200 {
        return Ok(None);
    }
    let recs: Vec<Record> = resp
        .body_mut()
        .read_json()
        .context("LRCLIB /api/search body")?;
    Ok(pick(recs, q.duration).and_then(Record::into_found))
}

/// From search results, the synced record whose length is closest to the catalogue's, within
/// 10 seconds; otherwise the closest with any lyrics. The 10 s bound is our own choice: search
/// results include live and extended versions whose line timings would mislead.
fn pick(mut recs: Vec<Record>, duration: Option<f64>) -> Option<Record> {
    let off = |r: &Record| match (duration, r.duration) {
        (Some(d), Some(rd)) => (d - rd).abs(),
        _ => 0.0,
    };
    recs.retain(|r| r.instrumental || r.plain_lyrics.is_some() || r.synced_lyrics.is_some());
    recs.sort_by(|a, b| off(a).total_cmp(&off(b)));
    let synced_close = recs
        .iter()
        .position(|r| r.synced_lyrics.is_some() && off(r) <= 10.0);
    match synced_close {
        Some(i) => Some(recs.swap_remove(i)),
        None => recs.into_iter().next(),
    }
}

#[cfg(test)]
mod tests {
    use super::*;

    fn rec(id: i64, dur: f64, synced: bool) -> Record {
        Record {
            id,
            track_name: None,
            artist_name: None,
            album_name: None,
            duration: Some(dur),
            instrumental: false,
            plain_lyrics: Some("a\nb".into()),
            synced_lyrics: synced.then(|| "[00:01.00]a\n[00:02.00]b".into()),
        }
    }

    #[test]
    fn pick_prefers_close_synced() {
        let got = pick(
            vec![
                rec(1, 200.0, false),
                rec(2, 260.0, true),
                rec(3, 204.0, true),
            ],
            Some(201.0),
        );
        assert_eq!(got.unwrap().id, 3);
    }

    #[test]
    fn pick_falls_back_to_closest_plain() {
        let got = pick(vec![rec(1, 200.0, false), rec(2, 260.0, true)], Some(201.0));
        assert_eq!(got.unwrap().id, 1);
    }

    #[test]
    fn record_prefers_synced() {
        match rec(1, 1.0, true).into_found().unwrap() {
            Found::Lyrics { lyrics, .. } => assert!(lyrics.is_synced()),
            _ => panic!(),
        }
        let mut r = rec(2, 1.0, false);
        r.instrumental = true;
        assert!(matches!(
            r.into_found(),
            Some(Found::Instrumental { id: 2 })
        ));
    }
}
