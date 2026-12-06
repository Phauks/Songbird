//! Songbird's lyric pipeline, all on this machine except the lyrics lookup:
//!
//! - [`lrclib`] fetches the words (and line times when there are any) by song title and artist.
//!   Only that metadata is sent; audio never leaves the machine (Trevor, 2026-12-03).
//! - [`unison`] adds who sings each line, for duets and groups, when Unison marks it.
//! - [`pipeline::time_lyrics`] times every word against the song's own separated vocal stem with
//!   audio.cpp's forced aligner ([`align`]), so timings match the exact upload being played, music
//!   video intros included.

pub mod align;
pub mod anchor;
pub mod language;
pub mod lrclib;
pub mod lyricsfile;
pub mod model;
pub mod pipeline;
pub mod text;
pub mod unison;
pub mod voice;
