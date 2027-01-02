//! Lyric text: parsing LRC and plain lyrics into lines, and splitting lines into the words the
//! stage highlights.

/// One line of lyrics as a lyrics source gave it.
#[derive(Debug, Clone, PartialEq)]
pub struct SourceLine {
    pub text: String,
    /// Start in seconds on the source's own timeline (usually the album track), when the source
    /// was line-synced. Only a hint: our audio may be a music video with an intro.
    pub start: Option<f64>,
    /// When the next timed line (or an empty timed line) starts, if known.
    pub end: Option<f64>,
    /// The section label this line follows ("Chorus", "Verse 2: Theo"), when the source had one.
    pub section: Option<String>,
    /// Who sings the line, by name, when a source marks it (Unison, unison.rs). A line everyone
    /// sings lists every singer.
    pub singers: Option<Vec<String>>,
    /// Sung while the line before it is still being sung, by another singer with other words
    /// (Unison's line times, unison.rs). The screens show both lines at once.
    pub together: bool,
    /// When each of the line's words ([`display_words`]) starts, on the same timeline as
    /// `start`, when the source timed every word (LRCLIB's word-synced Lyricsfile). Only a
    /// second opinion: see `pipeline::repair_bunched`.
    pub words: Option<Vec<f64>>,
}

/// Lyrics as fetched, before alignment.
#[derive(Debug, Clone, PartialEq, Default)]
pub struct SourceLyrics {
    pub lines: Vec<SourceLine>,
    /// Who to credit for the lines' singers, when a source gave them (Unison asks for it).
    pub singers_from: Option<crate::unison::Credit>,
}

impl SourceLyrics {
    pub fn is_synced(&self) -> bool {
        !self.lines.is_empty() && self.lines.iter().all(|l| l.start.is_some())
    }
}

/// Parse a `[mm:ss.xx]` stamp at the start of `s`; returns seconds and the rest of the string.
fn take_stamp(s: &str) -> Option<(f64, &str)> {
    let rest = s.strip_prefix('[')?;
    let close = rest.find(']')?;
    let inner = &rest[..close];
    let (m, sec) = inner.split_once(':')?;
    let m: u32 = m.trim().parse().ok()?;
    // Some files write [mm:ss:xx]; treat the last colon as the decimal point.
    let sec = sec.replacen(':', ".", 1);
    let sec: f64 = sec.trim().parse().ok()?;
    if !(0.0..60.0).contains(&sec) {
        return None;
    }
    Some((m as f64 * 60.0 + sec, &rest[close + 1..]))
}

/// Remove enhanced-LRC word stamps such as `<00:12.34>`; we time words ourselves.
fn strip_word_stamps(s: &str) -> String {
    let mut out = String::with_capacity(s.len());
    let mut rest = s;
    while let Some(i) = rest.find('<') {
        out.push_str(&rest[..i]);
        match rest[i..].find('>') {
            Some(j) if rest[i + 1..i + j].contains(':') => rest = &rest[i + j + 1..],
            _ => {
                out.push('<');
                rest = &rest[i + 1..];
            }
        }
    }
    out.push_str(rest);
    out.split_whitespace().collect::<Vec<_>>().join(" ")
}

/// Parse LRC (the format of LRCLIB's `syncedLyrics`). ID tags (`[ar:...]`) are skipped, a line
/// with several stamps is repeated at each, and empty timed lines only end the line before.
pub fn parse_lrc(lrc: &str) -> SourceLyrics {
    let mut stamped: Vec<(f64, String)> = Vec::new();
    for raw in lrc.lines() {
        let mut rest = raw.trim();
        let mut times = Vec::new();
        while let Some((t, r)) = take_stamp(rest) {
            times.push(t);
            rest = r.trim_start();
        }
        if times.is_empty() {
            continue; // ID tag, comment or blank
        }
        let text = strip_word_stamps(rest);
        for t in times {
            stamped.push((t, text.clone()));
        }
    }
    stamped.sort_by(|a, b| a.0.total_cmp(&b.0));
    let mut lines = Vec::new();
    let mut section: Option<String> = None;
    for (i, (t, text)) in stamped.iter().enumerate() {
        if text.is_empty() {
            continue;
        }
        if let Some(label) = section_label(text) {
            section = Some(label);
            continue;
        }
        lines.push(SourceLine {
            text: text.clone(),
            start: Some(*t),
            end: stamped.get(i + 1).map(|n| n.0),
            section: section.clone(),
            singers: None,
            together: false,
            words: None,
        });
    }
    SourceLyrics {
        lines,
        singers_from: None,
    }
}

/// The label of a section line such as `[Chorus]` or `[Verse 2: Name]`, which is not sung.
fn section_label(line: &str) -> Option<String> {
    let inner = line.strip_prefix('[')?.strip_suffix(']')?.trim();
    (!inner.is_empty() && !inner.contains(['[', ']'])).then(|| inner.to_string())
}

/// Parse plain lyrics: one line per non-empty line, section labels dropped. Parenthesised text
/// stays, because backing lines such as "(oh-oh)" are sung.
pub fn parse_plain(text: &str) -> SourceLyrics {
    let mut lines = Vec::new();
    let mut section: Option<String> = None;
    for l in text.lines().map(str::trim).filter(|l| !l.is_empty()) {
        if let Some(label) = section_label(l) {
            section = Some(label);
            continue;
        }
        lines.push(SourceLine {
            text: l.split_whitespace().collect::<Vec<_>>().join(" "),
            start: None,
            end: None,
            section: section.clone(),
            singers: None,
            together: false,
            words: None,
        });
    }
    SourceLyrics {
        lines,
        singers_from: None,
    }
}

/// The words of a line as the stage shows them (split on spaces, punctuation kept).
pub fn display_words(line: &str) -> Vec<String> {
    line.split_whitespace()
        .filter(|w| !matching_key(w).is_empty())
        .map(str::to_owned)
        .collect()
}

/// Which of a line's words ([`display_words`]) are background vocals: the ones in parentheses, as
/// lyric style guides write them (docs/lyrics.md, "Eleventh round"). A bracket left open runs to
/// the end of the line, and a closing one on its own changes nothing.
pub fn backing_words(line: &str) -> Vec<bool> {
    let mut open = false;
    line.split_whitespace()
        .filter_map(|w| {
            let mut inside = open;
            for c in w.chars() {
                match c {
                    '(' | '（' => open = true,
                    ')' | '）' => open = false,
                    c if c.is_alphanumeric() => inside = open,
                    _ => {}
                }
            }
            (!matching_key(w).is_empty()).then_some(inside)
        })
        .collect()
}

/// Characters that matter for matching a word to the aligner's output: letters and digits,
/// lower-cased. Apostrophes, hyphens and other punctuation are dropped, so "don't" and "dont"
/// match.
pub fn matching_key(word: &str) -> Vec<char> {
    word.chars()
        .filter(|c| c.is_alphanumeric())
        .flat_map(char::to_lowercase)
        .collect()
}

/// Text to hand the aligner for a run of words: the words with edge punctuation removed, joined
/// by spaces. Inner apostrophes stay ("don't") since aligners read them as one word.
pub fn aligner_text(words: &[String]) -> String {
    words
        .iter()
        .map(|w| w.trim_matches(|c: char| !c.is_alphanumeric()))
        .filter(|w| !w.is_empty())
        .collect::<Vec<_>>()
        .join(" ")
}

#[cfg(test)]
mod tests {
    use super::*;

    #[test]
    fn lrc_lines_with_ends() {
        let l = parse_lrc("[ar:Someone]\n[00:01.50] Hello there\n[00:03.00]\n[00:04.25]Again\n");
        assert_eq!(l.lines.len(), 2);
        assert_eq!(l.lines[0].text, "Hello there");
        assert_eq!(l.lines[0].start, Some(1.5));
        assert_eq!(l.lines[0].end, Some(3.0));
        assert_eq!(l.lines[1].start, Some(4.25));
        assert_eq!(l.lines[1].end, None);
        assert!(l.is_synced());
    }

    #[test]
    fn lrc_repeated_stamps_and_word_tags() {
        let l = parse_lrc("[00:10.00][01:00.00]Chorus <00:10.50>line\n[00:20.00]Verse");
        let texts: Vec<_> = l
            .lines
            .iter()
            .map(|l| (l.start.unwrap(), l.text.as_str()))
            .collect();
        assert_eq!(
            texts,
            vec![
                (10.0, "Chorus line"),
                (20.0, "Verse"),
                (60.0, "Chorus line")
            ]
        );
    }

    #[test]
    fn lrc_colon_centiseconds() {
        let l = parse_lrc("[01:02:50]x");
        assert_eq!(l.lines[0].start, Some(62.5));
    }

    #[test]
    fn plain_keeps_section_labels_as_sections() {
        let l = parse_plain("Intro line\n[Chorus]\nOh  baby\n\n(oh-oh)\n[Verse 2: Theo]\nHi");
        let got: Vec<_> = l
            .lines
            .iter()
            .map(|l| (l.text.as_str(), l.section.as_deref()))
            .collect();
        assert_eq!(
            got,
            vec![
                ("Intro line", None),
                ("Oh baby", Some("Chorus")),
                ("(oh-oh)", Some("Chorus")),
                ("Hi", Some("Verse 2: Theo"))
            ]
        );
        assert!(!l.is_synced());
    }

    #[test]
    fn words_in_parentheses_are_backing_words() {
        let b = |line: &str| {
            let flags = backing_words(line);
            assert_eq!(flags.len(), display_words(line).len(), "{line}");
            flags
        };
        assert_eq!(b("Hold on (hold on)"), [false, false, true, true]);
        assert_eq!(b("(Ooh) Hold on"), [true, false, false]);
        assert_eq!(b("(I know, I know)"), [true; 4]);
        assert_eq!(b("Hey ( ooh ) you"), [false, true, false]);
        assert_eq!(b("Stay (oh"), [false, true]);
        assert_eq!(b("Stay) oh"), [false, false]);
        assert_eq!(b("愛してる （ずっと）"), [false, true]);
        assert_eq!(b("No brackets here"), [false; 3]);
    }

    #[test]
    fn words_and_keys() {
        assert_eq!(
            display_words("Don't stop - me now!"),
            vec!["Don't", "stop", "me", "now!"]
        );
        assert_eq!(matching_key("Don't"), vec!['d', 'o', 'n', 't']);
        assert_eq!(matching_key("Ça"), vec!['ç', 'a']);
        let w: Vec<String> = ["\"Hey,", "don't", "(stop)"]
            .iter()
            .map(|s| s.to_string())
            .collect();
        assert_eq!(aligner_text(&w), "Hey don't stop");
    }
}
