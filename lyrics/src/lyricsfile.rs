//! LRCLIB's Lyricsfile: YAML with the line times of the LRC text plus, when someone timed them
//! by hand, a start time for every word (`lines[].words[].start_ms`, no word ends). Format basis:
//! the LRCLIB server source, github.com/tranxuanthang/lrclib, `core/src/lyricsfile.rs` and
//! ARCHITECTURE.md (2026-12-05). People make word timing in LRCGET 2.0's word editor and publish
//! it to LRCLIB (LRCGET 2.0.0 release notes).
//!
//! Word times here are a second opinion: `pipeline::repair_bunched` uses them only on lines our
//! aligner bunched, and only when the line passes its checks (docs/lyrics.md, "Fifth round").

use serde::Deserialize;

use crate::text::{SourceLyrics, display_words, matching_key};

#[derive(Debug, Deserialize)]
struct Document {
    #[serde(default)]
    lines: Vec<Line>,
}

#[derive(Debug, Deserialize)]
struct Line {
    #[serde(default)]
    text: String,
    start_ms: Option<i64>,
    #[serde(default)]
    words: Vec<Piece>,
}

/// One timed piece of a line: a word with its trailing space, or part of one ("uh-").
#[derive(Debug, Deserialize)]
struct Piece {
    #[serde(default)]
    text: String,
    start_ms: Option<i64>,
}

/// A word-timed line of a Lyricsfile: its text, start and each word's start, in seconds.
#[derive(Debug, Clone, PartialEq)]
pub struct WordLine {
    pub text: String,
    pub start: f64,
    pub words: Vec<(String, f64)>,
}

/// The word-timed lines of a Lyricsfile; empty when it has no word timing or does not parse.
pub fn word_lines(yaml: &str) -> Vec<WordLine> {
    let Ok(doc) = serde_saphyr::from_str::<Document>(yaml) else {
        return Vec::new();
    };
    doc.lines
        .into_iter()
        .filter_map(|l| {
            let start = l.start_ms? as f64 / 1000.0;
            let words = join_pieces(&l.words)?;
            (!words.is_empty()).then_some(WordLine {
                text: l.text,
                start,
                words,
            })
        })
        .collect()
}

/// The Lyricsfile's line times as LRC text (every timed line, word-timed or not); `None` when
/// it is not a Lyricsfile with line times.
pub fn to_lrc(yaml: &str) -> Option<String> {
    let doc = serde_saphyr::from_str::<Document>(yaml).ok()?;
    let lrc: String = doc
        .lines
        .iter()
        .filter_map(|l| {
            let t = l.start_ms? as f64 / 1000.0;
            Some(format!(
                "[{:02}:{:05.2}]{}\n",
                (t / 60.0) as u32,
                t % 60.0,
                l.text
            ))
        })
        .collect();
    (!lrc.is_empty()).then_some(lrc)
}

/// Pieces join into words where a piece ends in white space; a piece without one runs on into
/// the next ("uh-" "uh-" "uh!" is one word). A word starts when its first piece does.
fn join_pieces(pieces: &[Piece]) -> Option<Vec<(String, f64)>> {
    let mut out: Vec<(String, f64)> = Vec::new();
    let mut open = false;
    for p in pieces {
        let start = p.start_ms? as f64 / 1000.0;
        if open {
            out.last_mut()?.0.push_str(&p.text);
        } else {
            out.push((p.text.clone(), start));
        }
        open = !p.text.ends_with(char::is_whitespace);
    }
    for w in &mut out {
        w.0 = w.0.trim().to_string();
    }
    out.retain(|w| !matching_key(&w.0).is_empty());
    Some(out)
}

/// Gives each line of `lyrics` the word starts of the Lyricsfile line with the same start (within
/// 50 ms) and the same words. Returns how many lines got word starts.
pub fn attach(lyrics: &mut SourceLyrics, yaml: &str) -> usize {
    let timed = word_lines(yaml);
    let mut n = 0;
    for line in &mut lyrics.lines {
        let Some(start) = line.start else { continue };
        let Some(w) = timed
            .iter()
            .find(|w| (w.start - start).abs() <= 0.05 && same_words(&w.text, &line.text))
        else {
            continue;
        };
        if let Some(starts) = for_display(&w.words, &line.text) {
            line.words = Some(starts);
            n += 1;
        }
    }
    n
}

fn same_words(a: &str, b: &str) -> bool {
    let keys =
        |s: &str| -> Vec<Vec<char>> { display_words(s).iter().map(|w| matching_key(w)).collect() };
    keys(a) == keys(b)
}

/// The Lyricsfile's word starts laid on the line's own words ([`display_words`]), which split
/// the same way when the texts match. `None` when they do not line up word for word, or the
/// times run backwards.
fn for_display(words: &[(String, f64)], text: &str) -> Option<Vec<f64>> {
    let shown = display_words(text);
    if shown.len() != words.len() {
        return None;
    }
    let ok = shown
        .iter()
        .zip(words)
        .all(|(s, w)| matching_key(s) == matching_key(&w.0));
    let starts: Vec<f64> = words.iter().map(|w| w.1).collect();
    (ok && starts.windows(2).all(|p| p[1] >= p[0])).then_some(starts)
}

#[cfg(test)]
mod tests {
    use super::*;
    use crate::text::parse_lrc;

    const FILE: &str = r#"version: '1.0'
metadata:
  title: Song
  artist: Someone
  duration_ms: 200000
  instrumental: false
lines:
- text: Mama, uh-uh-uh!
  start_ms: 42250
  end_ms: 48230
  words:
  - text: 'Mama, '
    start_ms: 42250
  - text: uh-
    start_ms: 44937
  - text: uh-
    start_ms: 45427
  - text: uh!
    start_ms: 45832
- text: No words timed here
  start_ms: 48230
  end_ms: 51306
- text: Don't care about the presents
  start_ms: 51380
  end_ms: 55608
  words:
  - text: 'Don''t '
    start_ms: 51380
  - text: 'care '
    start_ms: 51963
  - text: 'about '
    start_ms: 52321
  - text: 'the '
    start_ms: 52741
  - text: presents
    start_ms: 53103
"#;

    #[test]
    fn pieces_join_into_words() {
        let lines = word_lines(FILE);
        assert_eq!(lines.len(), 2);
        assert_eq!(
            lines[0].words,
            vec![("Mama,".into(), 42.25), ("uh-uh-uh!".into(), 44.937)]
        );
        assert_eq!(lines[1].words.len(), 5);
    }

    #[test]
    fn attaches_to_matching_lrc_lines() {
        let mut lyrics = parse_lrc(
            "[00:42.25]Mama, uh-uh-uh!\n[00:48.23]No words timed here\n[00:51.38]Don't care about the presents\n",
        );
        assert_eq!(attach(&mut lyrics, FILE), 2);
        assert_eq!(lyrics.lines[0].words, Some(vec![42.25, 44.937]));
        assert_eq!(lyrics.lines[1].words, None);
        assert_eq!(
            lyrics.lines[2].words,
            Some(vec![51.38, 51.963, 52.321, 52.741, 53.103])
        );
    }

    #[test]
    fn other_words_or_times_are_left_alone() {
        let mut lyrics =
            parse_lrc("[00:42.25]Papa, uh-uh-uh!\n[00:55.00]Don't care about the presents\n");
        assert_eq!(attach(&mut lyrics, FILE), 0);
    }

    #[test]
    fn line_times_become_lrc() {
        let lrc = to_lrc(FILE).unwrap();
        assert!(lrc.starts_with("[00:42.25]Mama, uh-uh-uh!\n[00:48.23]No words timed here\n"));
        let mut lyrics = parse_lrc(&lrc);
        assert_eq!(attach(&mut lyrics, FILE), 2);
        assert!(to_lrc("not: [a").is_none());
    }

    #[test]
    fn not_yaml_gives_nothing() {
        assert!(word_lines("[00:01.00]just lrc").is_empty());
        assert!(word_lines("lines: 3").is_empty());
    }
}
