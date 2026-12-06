//! Unison (https://unison.betterlyrics.org), a free, crowd-sourced database of synced lyrics. Its
//! TTML marks who sings each line (`ttm:agent`, with the singer's name), which LRCLIB does not, so
//! Songbird reads only that from it: the singers of each line, laid onto the lines it already has.
//! Only song metadata is sent (title, artist, length); no audio ever leaves the machine.
//!
//! API basis: the Unison README (github.com/better-lyrics/unison, read 2026-12-05): reading needs no
//! key; `GET /lyrics?song=&artist=` gives the top-ranked lyric, `{ "success": true, "data": {...} }`,
//! with `lyrics` in TTML when `format` is "ttml". Its terms let people and open-source projects use
//! it, and ask every app that shows its data to credit Unison and the submitter, linked; this
//! module returns what that credit needs ([`Credit`]).
//!
//! Coverage, our own count from Unison's database dump of 2026-12-04: 16,889 lyrics, of which
//! 1,260 mark two or more singers; 3 of 50 well-known duets and group songs had singer labels.

use anyhow::{Context, Result};
use serde::{Deserialize, Serialize};

use crate::text::{SourceLyrics, matching_key};

pub const BASE_URL: &str = "https://unison.betterlyrics.org";

/// Who to thank for the singer labels, as Unison asks (README, "Attribution").
#[derive(Debug, Clone, PartialEq, Serialize, Deserialize)]
pub struct Credit {
    /// "Unison".
    pub name: String,
    /// The song's page on Unison.
    pub url: String,
    /// The submitter's display name.
    pub by: String,
    /// The submitter's page on Unison.
    #[serde(rename = "byUrl", default)]
    pub by_url: String,
}

/// One sung line as Unison has it: its words and who sings it.
#[derive(Debug, Clone, PartialEq)]
pub struct SungLine {
    /// The main words, without background words.
    pub text: String,
    /// All the words, background ones ("(ooh)") included.
    pub full: String,
    /// The singers' names. A group line (Unison's `type="group"` agent) lists every person.
    pub singers: Vec<String>,
    /// When the line starts and ends on Unison's own timeline (its YouTube upload), if given.
    pub start: Option<f64>,
    pub end: Option<f64>,
}

/// What Unison had: the lines with their singers, and the credit.
#[derive(Debug, Clone, PartialEq)]
pub struct Found {
    pub lines: Vec<SungLine>,
    /// Every person the lyrics name, in the order they first sing.
    pub people: Vec<String>,
    pub credit: Credit,
}

#[derive(Debug, Deserialize)]
struct Reply {
    success: bool,
    data: Option<Data>,
}

#[derive(Debug, Deserialize)]
#[serde(rename_all = "camelCase")]
struct Data {
    video_id: Option<String>,
    duration: Option<f64>,
    lyrics: Option<String>,
    format: Option<String>,
    submitter: Option<Submitter>,
}

#[derive(Debug, Deserialize)]
#[serde(rename_all = "camelCase")]
struct Submitter {
    key_id: Option<String>,
    display_name: Option<String>,
}

/// Unison's own length can differ from the catalogue's by a few seconds; past this many it is
/// probably another version (live, extended), whose lines would not match. Our own choice, the
/// same bound LRCLIB search uses (lrclib.rs).
const MAX_LENGTH_GAP: f64 = 10.0;

/// Looks the song up. None when Unison has no TTML for it, or its TTML names fewer than two
/// people (a solo song gains nothing).
pub fn find(base: &str, title: &str, artist: &str, duration: Option<f64>) -> Result<Option<Found>> {
    let agent: ureq::Agent = ureq::Agent::config_builder()
        .user_agent(crate::lrclib::USER_AGENT)
        .http_status_as_error(false)
        .timeout_global(Some(std::time::Duration::from_secs(15)))
        .build()
        .into();
    let mut resp = agent
        .get(format!("{base}/lyrics"))
        .query("song", title)
        .query("artist", artist)
        .call()
        .context("Unison /lyrics")?;
    if resp.status() != 200 {
        return Ok(None);
    }
    let reply: Reply = resp.body_mut().read_json().context("Unison /lyrics body")?;
    let Some(data) = reply.data.filter(|_| reply.success) else {
        return Ok(None);
    };
    if let (Some(want), Some(have)) = (duration, data.duration)
        && (want - have).abs() > MAX_LENGTH_GAP
    {
        return Ok(None);
    }
    if data.format.as_deref() != Some("ttml") {
        return Ok(None);
    }
    let (Some(ttml), Some(video)) = (data.lyrics, data.video_id) else {
        return Ok(None);
    };
    let (lines, people) = parse_ttml(&ttml);
    if people.len() < 2 {
        return Ok(None);
    }
    let submitter = data.submitter.unwrap_or(Submitter {
        key_id: None,
        display_name: None,
    });
    let credit = Credit {
        name: "Unison".into(),
        url: format!("{BASE_URL}/song/{video}"),
        by: submitter.display_name.unwrap_or_default(),
        by_url: submitter
            .key_id
            .map(|k| format!("{BASE_URL}/curator/{k}"))
            .unwrap_or_default(),
    };
    Ok(Some(Found {
        lines,
        people,
        credit,
    }))
}

/// The sung lines of a TTML document with who sings each, and every person in order of first
/// singing. Background words (`ttm:role="x-bg"`) are left out of a line's text.
/// A `<p>` being read: main words, all words, agent id, begin and end.
type Line = (String, String, Option<String>, Option<f64>, Option<f64>);

/// A TTML clock time ("1:02.5", "0:08.685", "12.3s", "1:00:02.000") in seconds.
fn clock(t: &str) -> Option<f64> {
    let t = t.trim().trim_end_matches('s');
    let mut secs = 0.0;
    for part in t.split(':') {
        secs = secs * 60.0 + part.parse::<f64>().ok()?;
    }
    secs.is_finite().then_some(secs)
}

pub fn parse_ttml(ttml: &str) -> (Vec<SungLine>, Vec<String>) {
    let mut agents: Vec<(String, String, bool)> = Vec::new(); // id, name, is a group
    let mut lines: Vec<Line> = Vec::new();
    let mut rest = ttml;
    // The agent being read, until its </ttm:agent>.
    let mut agent: Option<(String, bool)> = None;
    let mut in_name = false;
    let mut name = String::new();
    // The line being read, until its </p>.
    let mut line: Option<Line> = None;
    // Open spans inside the line, and how many of them are background.
    let mut spans: Vec<bool> = Vec::new();
    while let Some(lt) = rest.find('<') {
        let text = &rest[..lt];
        if in_name {
            name.push_str(text);
        } else if let Some((words, full, ..)) = line.as_mut() {
            full.push_str(text);
            if !spans.iter().any(|&bg| bg) {
                words.push_str(text);
            }
        }
        let Some(gt) = rest[lt..].find('>') else {
            break;
        };
        let tag = &rest[lt + 1..lt + gt];
        rest = &rest[lt + gt + 1..];
        let closing = tag.starts_with('/');
        let self_closing = tag.ends_with('/');
        let tag_name = tag
            .trim_start_matches('/')
            .split(|c: char| c.is_whitespace() || c == '/')
            .next()
            .unwrap_or("");
        match (tag_name, closing) {
            ("ttm:agent", false) => {
                let id = attr(tag, "xml:id").unwrap_or_default();
                let group = attr(tag, "type").is_some_and(|t| t == "group");
                if self_closing {
                    agents.push((id, String::new(), group));
                } else {
                    agent = Some((id, group));
                    name.clear();
                }
            }
            ("ttm:agent", true) => {
                if let Some((id, group)) = agent.take() {
                    agents.push((id, unescape(name.trim()), group));
                }
            }
            ("ttm:name", false) => in_name = agent.is_some() && !self_closing,
            ("ttm:name", true) => in_name = false,
            ("p", false) if !self_closing => {
                let at = |name| attr(tag, name).and_then(|t| clock(&t));
                line = Some((
                    String::new(),
                    String::new(),
                    attr(tag, "ttm:agent"),
                    at("begin"),
                    at("end"),
                ));
                spans.clear();
            }
            ("p", true) => {
                if let Some(done) = line.take() {
                    lines.push(done);
                }
            }
            ("span", false) if line.is_some() && !self_closing => {
                spans.push(attr(tag, "ttm:role").is_some_and(|r| r == "x-bg"));
            }
            ("span", true) if line.is_some() => {
                spans.pop();
            }
            _ => {}
        }
    }
    let persons: Vec<&(String, String, bool)> =
        agents.iter().filter(|a| !a.2 && !a.1.is_empty()).collect();
    let mut people: Vec<String> = Vec::new();
    let sung: Vec<SungLine> = lines
        .into_iter()
        .map(|(words, full, who, start, end)| {
            let tidy = |s: &str| unescape(s).split_whitespace().collect::<Vec<_>>().join(" ");
            let full = tidy(&full);
            let text = unescape(&words)
                .split_whitespace()
                .collect::<Vec<_>>()
                .join(" ");
            let found = who
                .as_deref()
                .and_then(|id| agents.iter().find(|a| a.0 == id));
            let singers: Vec<String> = match found {
                Some((_, _, true)) => persons.iter().map(|p| p.1.clone()).collect(),
                Some((_, name, false)) if !name.is_empty() => vec![name.clone()],
                _ => Vec::new(),
            };
            if singers.len() == 1 && !people.contains(&singers[0]) {
                people.push(singers[0].clone());
            }
            SungLine {
                text,
                full,
                singers,
                start,
                end,
            }
        })
        .filter(|l| !l.text.is_empty())
        .collect();
    // People who only ever sing in a group line come after the rest.
    for p in persons {
        if !people.contains(&p.1) {
            people.push(p.1.clone());
        }
    }
    (sung, people)
}

/// An attribute's value in a start tag, `name="value"` or `name='value'`.
fn attr(tag: &str, name: &str) -> Option<String> {
    let mut at = 0;
    while let Some(i) = tag[at..].find(name) {
        let start = at + i;
        at = start + name.len();
        let before_ok = start == 0 || tag.as_bytes()[start - 1].is_ascii_whitespace();
        let rest = tag[at..].trim_start();
        if !before_ok || !rest.starts_with('=') {
            continue;
        }
        let rest = rest[1..].trim_start();
        let quote = rest.chars().next()?;
        if quote != '"' && quote != '\'' {
            return None;
        }
        let end = rest[1..].find(quote)?;
        return Some(unescape(&rest[1..1 + end]));
    }
    None
}

/// The five XML entities and numeric references.
fn unescape(s: &str) -> String {
    if !s.contains('&') {
        return s.to_string();
    }
    let mut out = String::with_capacity(s.len());
    let mut rest = s;
    while let Some(i) = rest.find('&') {
        out.push_str(&rest[..i]);
        rest = &rest[i..];
        let Some(end) = rest.find(';').filter(|&e| e <= 10) else {
            out.push('&');
            rest = &rest[1..];
            continue;
        };
        let entity = &rest[1..end];
        let ch = match entity {
            "amp" => Some('&'),
            "lt" => Some('<'),
            "gt" => Some('>'),
            "quot" => Some('"'),
            "apos" => Some('\''),
            _ => entity
                .strip_prefix("#x")
                .and_then(|h| u32::from_str_radix(h, 16).ok())
                .or_else(|| entity.strip_prefix('#').and_then(|d| d.parse().ok()))
                .and_then(char::from_u32),
        };
        match ch {
            Some(c) => {
                out.push(c);
                rest = &rest[end + 1..];
            }
            None => {
                out.push('&');
                rest = &rest[1..];
            }
        }
    }
    out.push_str(rest);
    out
}

/// A line's words as one key for matching: letters and digits only, lower-cased.
fn line_key(text: &str) -> String {
    text.split_whitespace().flat_map(matching_key).collect()
}

/// How alike two line keys are, 0 to 1: shared characters over the longer, from the longest
/// common subsequence. Our own measure; lines from two sources differ in small ways ("gonna" and
/// "going to", a dropped "oh").
fn likeness(a: &str, b: &str) -> f64 {
    let a: Vec<char> = a.chars().collect();
    let b: Vec<char> = b.chars().collect();
    if a.is_empty() || b.is_empty() {
        return 0.0;
    }
    let mut prev = vec![0usize; b.len() + 1];
    for x in &a {
        let mut cur = vec![0usize; b.len() + 1];
        for (j, y) in b.iter().enumerate() {
            cur[j + 1] = if x == y {
                prev[j] + 1
            } else {
                prev[j + 1].max(cur[j])
            };
        }
        prev = cur;
    }
    prev[b.len()] as f64 / a.len().max(b.len()) as f64
}

/// Lines this alike or more are taken as the same line (our own threshold).
const SAME_LINE: f64 = 0.7;

/// A line without its bracketed words, which some sources write inline ("It's electrifying
/// (electrifying)") and Unison keeps as background words.
fn without_brackets(text: &str) -> String {
    let mut out = String::with_capacity(text.len());
    let mut depth = 0usize;
    for c in text.chars() {
        match c {
            '(' | '[' => depth += 1,
            ')' | ']' => depth = depth.saturating_sub(1),
            _ if depth == 0 => out.push(c),
            _ => {}
        }
    }
    out
}

/// Lays Unison's singers onto `lyrics`, in order: each line takes the singers of the Unison line it
/// matches, found by an order-keeping alignment of the two lists (the best total likeness, lines
/// below [`SAME_LINE`] never paired). Lines are compared with and without background words, so
/// echoes written in brackets do not stop a match. An unmatched line between two lines with the
/// same singers takes theirs (our own rule: a line inside one singer's run is almost always
/// theirs). Returns how many lines were given singers.
pub fn attach(lyrics: &mut SourceLyrics, found: &Found) -> usize {
    let ours: Vec<(String, String)> = lyrics
        .lines
        .iter()
        .map(|l| (line_key(&l.text), line_key(&without_brackets(&l.text))))
        .collect();
    let theirs: Vec<(String, String)> = found
        .lines
        .iter()
        .map(|l| (line_key(&l.text), line_key(&l.full)))
        .collect();
    let (n, m) = (ours.len(), theirs.len());
    let mut like = vec![vec![0.0f64; m]; n];
    for (i, (all, bare)) in ours.iter().enumerate() {
        for (j, (main, full)) in theirs.iter().enumerate() {
            like[i][j] = likeness(all, full)
                .max(likeness(bare, main))
                .max(likeness(all, main));
        }
    }
    // score[i][j]: best total for ours[i..] and theirs[j..].
    let mut score = vec![vec![0.0f64; m + 1]; n + 1];
    for i in (0..n).rev() {
        for j in (0..m).rev() {
            let pair = if like[i][j] >= SAME_LINE {
                like[i][j] + score[i + 1][j + 1]
            } else {
                f64::MIN
            };
            score[i][j] = pair.max(score[i + 1][j]).max(score[i][j + 1]);
        }
    }
    let (mut i, mut j) = (0, 0);
    let mut theirs_of: Vec<Option<usize>> = vec![None; n];
    while i < n && j < m {
        if like[i][j] >= SAME_LINE
            && (score[i][j] - (like[i][j] + score[i + 1][j + 1])).abs() < 1e-9
        {
            if !found.lines[j].singers.is_empty() {
                lyrics.lines[i].singers = Some(found.lines[j].singers.clone());
            }
            theirs_of[i] = Some(j);
            i += 1;
            j += 1;
        } else if score[i + 1][j] >= score[i][j + 1] {
            i += 1;
        } else {
            j += 1;
        }
    }
    // Fill a gap inside one singer's run.
    let known: Vec<usize> = (0..n)
        .filter(|&k| lyrics.lines[k].singers.is_some())
        .collect();
    for pair in known.windows(2) {
        let (a, b) = (pair[0], pair[1]);
        if b > a + 1 && lyrics.lines[a].singers == lyrics.lines[b].singers {
            let who = lyrics.lines[a].singers.clone();
            for line in &mut lyrics.lines[a + 1..b] {
                line.singers = who.clone();
            }
        }
    }
    for k in 1..n {
        if let (Some(a), Some(b)) = (theirs_of[k - 1], theirs_of[k]) {
            lyrics.lines[k].together = sung_over(&found.lines[a], &found.lines[b]);
        }
    }
    lyrics.lines.iter().filter(|l| l.singers.is_some()).count()
}

/// Whether line `b` is sung over line `a`: different singers, other words, and at least
/// [`OVERLAP_SECONDS`] and [`OVERLAP_SHARE`] of the shorter line at the same time on Unison's
/// timeline. A line shared with a group, or an echo of the same words, does not count.
fn sung_over(a: &SungLine, b: &SungLine) -> bool {
    let (Some(a0), Some(a1), Some(b0), Some(b1)) = (a.start, a.end, b.start, b.end) else {
        return false;
    };
    let apart = !a.singers.is_empty()
        && !b.singers.is_empty()
        && a.singers.iter().all(|x| !b.singers.contains(x));
    let both = a1.min(b1) - a0.max(b0);
    let shorter = (a1 - a0).min(b1 - b0);
    apart
        && both >= OVERLAP_SECONDS
        && shorter > 0.0
        && both >= OVERLAP_SHARE * shorter
        && likeness(&line_key(&a.text), &line_key(&b.text)) < SAME_LINE
}

/// The least time two lines must share to count as sung together (our own choice, as in the
/// overlap count of 2026-12-05, /mnt/project-files/singer-labels/RESULTS.md).
const OVERLAP_SECONDS: f64 = 0.3;
/// ... and the least share of the shorter line (our own choice).
const OVERLAP_SHARE: f64 = 0.25;

#[cfg(test)]
mod tests {
    use super::*;
    use crate::text::SourceLine;

    const TTML: &str = r#"<tt xmlns="http://www.w3.org/ns/ttml" xmlns:ttm="http://www.w3.org/ns/ttml#metadata"><head><metadata>
      <ttm:agent xml:id="v1" type="person"><ttm:name>John Travolta</ttm:name></ttm:agent>
      <ttm:agent xml:id="v2" type="person"><ttm:name>Olivia Newton-John</ttm:name></ttm:agent>
      <ttm:agent xml:id="v1000" type="group"><ttm:name>John Travolta &amp; Olivia Newton-John</ttm:name></ttm:agent>
    </metadata></head><body><div>
      <p begin="0:08.685" end="0:12.350" ttm:agent="v1"><span begin="0:08.685" end="0:08.843">I</span> <span>got</span> <span>chills,</span></p>
      <p begin="0:13.179" end="0:17.002" ttm:agent="v2"><span>You</span> <span>better</span> <span>shape</span> <span>up</span><span ttm:role="x-bg"><span>(ooh)</span></span></p>
      <p begin="0:20" end="0:22" ttm:agent="v1000"><span>You're</span> <span>the</span> <span>one</span> <span>that</span> <span>I</span> <span>want</span></p>
    </div></body></tt>"#;

    #[test]
    fn reads_singers_per_line() {
        let (lines, people) = parse_ttml(TTML);
        assert_eq!(people, vec!["John Travolta", "Olivia Newton-John"]);
        assert_eq!(lines.len(), 3);
        assert_eq!(lines[0].text, "I got chills,");
        assert_eq!(lines[0].singers, vec!["John Travolta"]);
        // Background words are not part of the line.
        assert_eq!(lines[1].text, "You better shape up");
        assert_eq!(lines[1].singers, vec!["Olivia Newton-John"]);
        // A group line lists everyone.
        assert_eq!(
            lines[2].singers,
            vec!["John Travolta", "Olivia Newton-John"]
        );
    }

    #[test]
    fn entities_and_attributes() {
        assert_eq!(
            unescape("Tom &amp; Jerry &#39;s &#x41;"),
            "Tom & Jerry 's A"
        );
        assert_eq!(
            attr(r#"p begin="1" ttm:agent='v2'"#, "ttm:agent").as_deref(),
            Some("v2")
        );
        assert_eq!(attr(r#"p xttm:agent="no""#, "ttm:agent"), None);
    }

    fn line(text: &str) -> SourceLine {
        SourceLine {
            text: text.into(),
            start: None,
            end: None,
            section: None,
            singers: None,
            together: false,
            words: None,
        }
    }

    #[test]
    fn attaches_by_matching_lines_in_order() {
        let (lines, people) = parse_ttml(TTML);
        let found = Found {
            lines,
            people,
            credit: Credit {
                name: "Unison".into(),
                url: String::new(),
                by: String::new(),
                by_url: String::new(),
            },
        };
        // Our lines: an extra line Unison lacks, one written a little differently, and the chorus.
        let mut ours = SourceLyrics {
            singers_from: None,
            lines: vec![
                line("Intro words nobody has"),
                line("I got chills"),
                line("You better shape up"),
                line("You're the one that I want"),
            ],
        };
        assert_eq!(attach(&mut ours, &found), 3);
        assert_eq!(ours.lines[0].singers, None);
        assert_eq!(
            ours.lines[1].singers.as_deref(),
            Some(&["John Travolta".to_string()][..])
        );
        assert_eq!(
            ours.lines[2].singers.as_deref(),
            Some(&["Olivia Newton-John".to_string()][..])
        );
        assert_eq!(ours.lines[3].singers.as_ref().map(Vec::len), Some(2));
    }

    #[test]
    fn marks_a_line_sung_over_another_singers_line() {
        // From "You're the One That I Want": John Travolta's line runs on while Olivia
        // Newton-John starts hers; then an echo of the same words, which does not count.
        let ttml = r#"<tt><head><metadata>
          <ttm:agent xml:id="v1" type="person"><ttm:name>John Travolta</ttm:name></ttm:agent>
          <ttm:agent xml:id="v2" type="person"><ttm:name>Olivia Newton-John</ttm:name></ttm:agent>
        </metadata></head><body><div>
          <p begin="1:31.0" end="1:35.0" ttm:agent="v1">I better shape up</p>
          <p begin="1:32.9" end="1:36.1" ttm:agent="v2">Who can keep me satisfied</p>
          <p begin="1:40.0" end="1:42.0" ttm:agent="v1">You need a man</p>
          <p begin="1:41.0" end="1:43.0" ttm:agent="v2">You need a man</p>
          <p begin="1:44.0" end="1:46.0" ttm:agent="v1">Are you sure</p>
        </div></body></tt>"#;
        let (lines, people) = parse_ttml(ttml);
        assert_eq!(lines[0].start, Some(91.0));
        assert_eq!(lines[1].end, Some(96.1));
        let found = Found {
            lines,
            people,
            credit: Credit {
                name: "Unison".into(),
                url: String::new(),
                by: String::new(),
                by_url: String::new(),
            },
        };
        let mut ours = SourceLyrics {
            singers_from: None,
            lines: vec![
                line("I better shape up"),
                line("Who can keep me satisfied"),
                line("You need a man"),
                line("You need a man"),
                line("Are you sure"),
            ],
        };
        attach(&mut ours, &found);
        let together: Vec<bool> = ours.lines.iter().map(|l| l.together).collect();
        assert_eq!(together, [false, true, false, false, false]);
        assert_eq!(clock("12.5s"), Some(12.5));
        assert_eq!(clock("1:00:02.000"), Some(3602.0));
        assert_eq!(clock("x"), None);
    }

    #[test]
    fn likeness_is_symmetric_and_bounded() {
        assert_eq!(likeness("abc", "abc"), 1.0);
        assert_eq!(likeness("", "abc"), 0.0);
        assert!((likeness("abcd", "abd") - 0.75).abs() < 1e-9);
    }
}
