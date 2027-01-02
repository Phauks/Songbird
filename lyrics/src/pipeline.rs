//! Time every word of a song's lyrics against its own vocal stem.
//!
//! 1. **Place lines**: estimate where each line starts on our recording (see [`Placement`]).
//! 2. **Cut** the song into spans no longer than `max_span`, only at quiet gaps in the vocal stem,
//!    and give each line to the span its estimated start falls in.
//! 3. **Align** each span with exactly its lines' words (audio.cpp's forced aligner).
//! 4. **Map** the aligner's words back to the words the stage shows, filling any it missed.
//! 5. **Refine** (optional): re-place lines from where pass one actually found them, then run
//!    steps 2 to 4 again. With line times this measures the album-to-recording shift precisely.
//!
//! The steps and constants are our own design; docs/lyrics.md has the measurements behind them.

use anyhow::Result;
use serde::Serialize;

use crate::align::{ALIGN_RATE, AlignedWord, Aligner, fill_gaps, map_to_display};
use crate::anchor;
use crate::text::{SourceLine, SourceLyrics, backing_words, display_words, matching_key};
use crate::voice;

/// How line positions are estimated before word alignment.
#[derive(Debug, Clone, Copy, PartialEq, Eq, Serialize, clap::ValueEnum)]
#[serde(rename_all = "kebab-case")]
pub enum Placement {
    /// Line times when the lyrics have them, plus a transcript when one was made; otherwise
    /// whichever of the two exists; otherwise [`Placement::Spread`].
    Auto,
    /// The database's line times, shifted by the offset found from the stem's singing activity.
    LineTimes,
    /// Transcript anchors only (line times ignored).
    Transcript,
    /// Spread lines over the singing time in proportion to their length (last resort).
    Spread,
}

#[derive(Debug, Clone)]
pub struct Options {
    /// Aligner language code (see [`crate::language`]).
    pub language: String,
    /// Longest stretch of audio given to the aligner in one call, in seconds. Short spans keep a
    /// mistake inside its own span (docs/lyrics.md, "Tenth round"); the earlier Qwen3 aligner also
    /// refused more than about 120 s.
    pub max_span: f64,
    pub placement: Placement,
    /// Run the second, refining pass.
    pub refine: bool,
    /// In the refining pass, align each line in its own window around its placed start instead
    /// of in long spans.
    pub line_windows: bool,
    /// Seconds of slack on each side of a line window. Less is better while the line times are
    /// close: a window holding part of a neighbouring line's singing makes the aligner put this
    /// line's first words on it (measured in docs/lyrics.md, "Second round").
    pub line_pad: f64,
    /// Lines on each side whose measured shift is pooled into each line's own shift (0: one
    /// shift for the whole song). Follows a recording whose timing moves away from the
    /// database's part way through, such as an added interlude (docs/lyrics.md, "Fourth round").
    pub local_lines: usize,
    /// A line's own shift is used only when it differs from the song's by at least this many
    /// seconds, so a recording that agrees with the database keeps the song's steadier shift.
    pub local_min: f64,
    /// Where word starts come from: our aligner, the source's own word starts (LRCLIB word sync),
    /// or both (see [`WordSource`]).
    pub words: WordSource,
    /// Time the words in parentheses apart from the rest, on this stem (see [`BackingFrom`]).
    pub backing_from: BackingFrom,
    /// Seconds a background phrase may run past the next line's start.
    pub backing_late: f64,
}

/// Which stem the words in parentheses are timed on.
#[derive(Debug, Clone, Copy, Default, PartialEq, Eq, Serialize, clap::ValueEnum)]
#[serde(rename_all = "kebab-case")]
pub enum BackingFrom {
    /// With the line's other words, on the lead vocal.
    #[default]
    Together,
    /// On their own, on the lead vocal.
    Lead,
    /// On their own, on the backing vocals.
    Backing,
    /// On their own, on both stems added up.
    Both,
    /// On their own, on whichever stem is louder there.
    Louder,
}

/// Where each word's start comes from, the host's "Word timing" setting (Trevor, 2026-12-07:
/// "allow user to choose what lyric aligner to use"). Every choice moves the source's times onto
/// our recording by the measured shift, so they still fit an upload that starts earlier or later
/// than the album track.
#[derive(Debug, Clone, Copy, Default, PartialEq, Eq, Serialize, clap::ValueEnum)]
#[serde(rename_all = "kebab-case")]
pub enum WordSource {
    /// Our aligner, with the source's own word starts on the lines it bunched when they pass the
    /// checks in [`repair_bunched`]. The default since a blind listening test on popular songs
    /// (docs/lyrics.md, "Sixth round": LRCLIB better on 11 of 11 decided bunched lines).
    #[default]
    SongbirdLrclib,
    /// Our aligner alone.
    Songbird,
    /// The source's word starts on every line that has them and does not bunch its own words
    /// (a badly made file), our aligner on the rest (see [`use_source_words`]). On lines ours did
    /// not bunch, the listening test found the two about even (15 lines ours, 12 LRCLIB).
    LrclibFirst,
    /// No aligner: the source's line and word times, moved by the shift found from where the
    /// stem is singing. A line without word starts is spread over its sung time (see
    /// [`source_only`]). Lyrics without line times still go through the aligner.
    LrclibOnly,
}

impl Default for Options {
    fn default() -> Self {
        Self {
            language: "en".into(),
            max_span: 30.0,
            placement: Placement::Auto,
            refine: true,
            line_windows: true,
            line_pad: 0.25,
            local_lines: 3,
            local_min: 1.0,
            words: WordSource::default(),
            backing_from: BackingFrom::default(),
            backing_late: 0.25,
        }
    }
}

/// Same shape as `TimedWord` in src/lib/core/ports.ts.
#[derive(Debug, Clone, Serialize, PartialEq)]
pub struct TimedWord {
    pub text: String,
    pub start: f64,
    pub end: f64,
}

#[derive(Debug, Clone, Serialize, PartialEq)]
pub struct TimedLine {
    /// The line as the lyrics source wrote it.
    pub text: String,
    #[serde(skip_serializing_if = "Option::is_none")]
    pub section: Option<String>,
    /// Who sings the line, by name, when the lyrics source marks it.
    #[serde(skip_serializing_if = "Option::is_none")]
    pub singers: Option<Vec<String>>,
    /// Sung while the line before it is still being sung, by another singer with other words.
    #[serde(skip_serializing_if = "std::ops::Not::not")]
    pub together: bool,
    pub words: Vec<TimedWord>,
}

/// What [`time_lyrics`] found, beyond the words.
#[derive(Debug, Clone, Serialize, Default)]
pub struct Report {
    /// How lines were placed for the first pass.
    pub placement: Option<String>,
    /// Seconds added to the database's line times (after refining, when it ran).
    pub line_offset: Option<f64>,
    /// Lines pinned by the transcript.
    pub anchored_lines: usize,
    pub lines: usize,
    /// Aligner calls, over all passes.
    pub spans: usize,
    /// Words the aligner gave no time and that were filled in between their neighbours.
    pub filled_words: usize,
    /// Lines that came with the source's own word starts (LRCLIB word sync).
    pub word_timed_lines: usize,
    /// Lines that took the source's word starts: bunched lines repaired, or with
    /// [`WordSource::LrclibFirst`] and [`WordSource::LrclibOnly`] every line that used them.
    pub repaired_lines: usize,
    /// The word timing choice the song was timed with.
    pub words_from: WordSource,
}

/// One song timed with one [`WordSource`] choice.
#[derive(Debug, Clone)]
pub struct Timed {
    /// The choice asked for. `report.words_from` says what was used, which differs only for
    /// [`WordSource::LrclibOnly`] on lyrics without line times.
    pub words: WordSource,
    pub lines: Vec<TimedLine>,
    pub report: Report,
}

/// Every [`WordSource`] choice is listed here, the default first.
pub const WORD_SOURCES: [WordSource; 4] = [
    WordSource::SongbirdLrclib,
    WordSource::Songbird,
    WordSource::LrclibFirst,
    WordSource::LrclibOnly,
];

/// Time the lyrics with the choice in `opts.words`. `heard` is a transcript of the same audio
/// (see [`anchor::transcribe`]), when one was made. [`WordSource::LrclibOnly`] with line times
/// does not run the aligner.
pub fn time_lyrics(
    aligner: &Aligner,
    vocals: &[f32],
    backing: Option<&[f32]>,
    lyrics: &SourceLyrics,
    heard: Option<&[AlignedWord]>,
    opts: &Options,
) -> Result<(Vec<TimedLine>, Report)> {
    let start = Start::new(vocals, lyrics, opts);
    if opts.words == WordSource::LrclibOnly && start.use_times {
        let t = start.source_only(lyrics);
        return Ok((t.lines, t.report));
    }
    let aligned = start.align(aligner, vocals, backing, lyrics, heard, opts)?;
    let t = aligned.finish(lyrics, opts.words);
    Ok((t.lines, t.report))
}

/// Time the lyrics once with every [`WordSource`] choice, in [`WORD_SOURCES`] order, so the host
/// can change the choice for songs already prepared (Trevor, 2026-12-07: "can't we just have them
/// all generate at the same time, so they can be changed on demand?"). The aligner runs once:
/// the choices differ only in which word starts they keep afterwards, and
/// [`WordSource::LrclibOnly`] needs no aligner at all.
pub fn time_every_choice(
    aligner: &Aligner,
    vocals: &[f32],
    backing: Option<&[f32]>,
    lyrics: &SourceLyrics,
    heard: Option<&[AlignedWord]>,
    opts: &Options,
) -> Result<Vec<Timed>> {
    let start = Start::new(vocals, lyrics, opts);
    let aligned = start.align(aligner, vocals, backing, lyrics, heard, opts)?;
    Ok(WORD_SOURCES
        .iter()
        .map(|&choice| {
            if choice == WordSource::LrclibOnly && aligned.start.use_times {
                aligned.start.source_only(lyrics)
            } else {
                aligned.finish(lyrics, choice)
            }
        })
        .collect())
}

/// Lyrics in a language the aligner does not take (see [`crate::language`]): the source's line
/// times moved onto the recording, as [`WordSource::LrclibOnly`] does, with no aligner. None when
/// the lyrics have no line times, since nothing then says where a line is sung.
pub fn time_without_aligner(
    vocals: &[f32],
    lyrics: &SourceLyrics,
    opts: &Options,
) -> Option<Timed> {
    let start = Start::new(vocals, lyrics, opts);
    start.use_times.then(|| start.source_only(lyrics))
}

/// What every choice starts from: the shown words and where the stem is singing.
struct Start {
    duration: f64,
    words: Vec<Vec<String>>,
    together: Vec<bool>,
    act: Vec<bool>,
    use_times: bool,
}

/// The aligner's words for every line, before a choice keeps any source word starts.
struct Aligned {
    start: Start,
    lines: Vec<TimedLine>,
    report: Report,
    /// Where each line was placed for the last pass.
    placed: Vec<f64>,
}

impl Start {
    fn new(vocals: &[f32], lyrics: &SourceLyrics, opts: &Options) -> Self {
        Self {
            duration: vocals.len() as f64 / ALIGN_RATE as f64,
            words: lyrics
                .lines
                .iter()
                .map(|l| display_words(&l.text))
                .collect(),
            together: lyrics.lines.iter().map(|l| l.together).collect(),
            act: voice::activity(&voice::envelope_db(vocals, ALIGN_RATE)),
            use_times: lyrics.is_synced()
                && matches!(opts.placement, Placement::Auto | Placement::LineTimes),
        }
    }

    /// [`WordSource::LrclibOnly`] with line times.
    fn source_only(&self, lyrics: &SourceLyrics) -> Timed {
        let mut report = Report {
            lines: self.words.len(),
            words_from: WordSource::LrclibOnly,
            word_timed_lines: lyrics.lines.iter().filter(|l| l.words.is_some()).count(),
            ..Report::default()
        };
        let mut lines = source_only(&self.act, self.duration, lyrics, &self.words, &mut report);
        keep_source_text(&mut lines, lyrics);
        Timed {
            words: WordSource::LrclibOnly,
            lines,
            report,
        }
    }

    fn align(
        self,
        aligner: &Aligner,
        vocals: &[f32],
        backing: Option<&[f32]>,
        lyrics: &SourceLyrics,
        heard: Option<&[AlignedWord]>,
        opts: &Options,
    ) -> Result<Aligned> {
        let Start {
            duration,
            words: ref all_words,
            ref together,
            ref act,
            use_times,
        } = self;
        // Words in parentheses are left out of every pass below and timed after them.
        let apart = opts.backing_from != BackingFrom::Together;
        let in_backing: Vec<Vec<bool>> = lyrics
            .lines
            .iter()
            .map(|l| {
                let mut b = backing_words(&l.text);
                if !apart {
                    b.fill(false);
                }
                b
            })
            .collect();
        let words: &Vec<Vec<String>> = &all_words
            .iter()
            .zip(&in_backing)
            .map(|(w, b)| {
                w.iter()
                    .zip(b)
                    .filter(|(_, b)| !**b)
                    .map(|(w, _)| w.clone())
                    .collect()
            })
            .collect();
        let mut report = Report {
            lines: words.len(),
            ..Report::default()
        };
        let use_heard =
            heard.is_some() && matches!(opts.placement, Placement::Auto | Placement::Transcript);
        let anchors: Vec<Option<f64>> = match heard {
            Some(h) if use_heard => anchor::line_starts(words, h),
            _ => vec![None; words.len()],
        };
        report.anchored_lines = anchors.iter().filter(|a| a.is_some()).count();

        let est: Vec<f64> = if use_times {
            let lrc: Vec<f64> = lyrics.lines.iter().map(|l| l.start.unwrap()).collect();
            let diffs: Vec<f64> = anchors
                .iter()
                .zip(&lrc)
                .filter_map(|(a, l)| a.map(|a| a - l))
                .collect();
            let off = if diffs.len() >= 3 {
                report.placement = Some("line-times+transcript".into());
                median(diffs)
            } else {
                report.placement = Some("line-times".into());
                activity_shift(act, lyrics, words)
            };
            report.line_offset = Some(off);
            lrc.iter().map(|t| t + off).collect()
        } else if report.anchored_lines > 0 {
            report.placement = Some("transcript".into());
            interpolate(&anchors, words, act, duration)
        } else {
            report.placement = Some("spread".into());
            spread_by_activity(act, words)
        };

        let mut placed = est.clone();
        let (mut lines, mut first) = align_pass(
            aligner,
            vocals,
            act,
            duration,
            words,
            together,
            &est,
            false,
            opts,
            &mut report,
        )?;

        if opts.refine {
            let mut found: Vec<Option<f64>> = first.clone();
            let est2: Vec<f64> = if use_times {
                let lrc: Vec<f64> = lyrics.lines.iter().map(|l| l.start.unwrap()).collect();
                let measure = |found: &[Option<f64>], fallback: f64| {
                    let diffs: Vec<f64> = found
                        .iter()
                        .zip(&lrc)
                        .filter_map(|(f, l)| f.map(|f| f - l))
                        .collect();
                    if diffs.is_empty() {
                        fallback
                    } else {
                        median(diffs)
                    }
                };
                let mut prev = report.line_offset.unwrap_or(0.0);
                let mut off = measure(&found, prev);
                // When the first guess was off by a line or more (fast songs whose lines all look
                // alike to the activity match), one pass only gets part of the way back. Measure
                // again from where the words landed until the shift settles (our own rule: on the
                // JamendoLyrics Spanish pop song with 0.6 s rough line times, the first guess was
                // 8.7 s off and one pass left it 2.5 s off; docs/lyrics.md).
                let mut rounds = 0;
                while (off - prev).abs() > SETTLED && rounds < MAX_SHIFT_ROUNDS {
                    let again: Vec<f64> = lrc.iter().map(|t| t + off).collect();
                    (_, found) = align_pass(
                        aligner,
                        vocals,
                        act,
                        duration,
                        words,
                        together,
                        &again,
                        false,
                        opts,
                        &mut report,
                    )?;
                    prev = off;
                    off = measure(&found, prev);
                    rounds += 1;
                }
                report.line_offset = Some(off);
                place_locally(&lrc, &found, off, opts.local_lines, opts.local_min)
            } else {
                found
                    .iter()
                    .zip(&est)
                    .map(|(f, e)| f.unwrap_or(*e))
                    .collect()
            };
            placed = est2.clone();
            (lines, first) = align_pass(
                aligner,
                vocals,
                act,
                duration,
                words,
                together,
                &est2,
                opts.line_windows,
                opts,
                &mut report,
            )?;
            let _ = first;
        }
        if apart {
            time_backing(
                aligner,
                vocals,
                backing,
                duration,
                all_words,
                &in_backing,
                &placed,
                opts,
                &mut lines,
                &mut report,
            )?;
        }
        report.word_timed_lines = lyrics.lines.iter().filter(|l| l.words.is_some()).count();
        Ok(Aligned {
            start: self,
            lines,
            report,
            placed,
        })
    }
}

impl Aligned {
    /// The aligner's words with the word starts `choice` takes from the source.
    fn finish(&self, lyrics: &SourceLyrics, choice: WordSource) -> Timed {
        let mut lines = self.lines.clone();
        let mut report = self.report.clone();
        // Without line times there is nothing to move onto the recording, so
        // [`WordSource::LrclibOnly`] keeps the aligner's words.
        report.words_from = match choice {
            WordSource::LrclibOnly => WordSource::Songbird,
            other => other,
        };
        if self.start.use_times && report.word_timed_lines > 0 {
            let shifts: Vec<f64> = self
                .placed
                .iter()
                .zip(&lyrics.lines)
                .map(|(p, l)| p - l.start.unwrap_or(0.0))
                .collect();
            report.repaired_lines = match choice {
                WordSource::SongbirdLrclib => repair_bunched(&mut lines, &lyrics.lines, &shifts),
                WordSource::LrclibFirst => use_source_words(&mut lines, &lyrics.lines, &shifts),
                WordSource::Songbird | WordSource::LrclibOnly => 0,
            };
        }
        keep_source_text(&mut lines, lyrics);
        Timed {
            words: choice,
            lines,
            report,
        }
    }
}

/// The shown lines take the source's own text, sections, singers and `together` marks.
fn keep_source_text(lines: &mut [TimedLine], lyrics: &SourceLyrics) {
    for (line, src) in lines.iter_mut().zip(&lyrics.lines) {
        line.text = src.text.clone();
        line.section = src.section.clone();
        line.singers = src.singers.clone();
        line.together = src.together;
    }
}

/// The shift from the source's line times to our recording, from where the stem is singing.
fn activity_shift(act: &[bool], lyrics: &SourceLyrics, words: &[Vec<String>]) -> f64 {
    let lines: Vec<(f64, Option<f64>, usize)> = lyrics
        .lines
        .iter()
        .zip(words)
        .filter(|(_, w)| !w.is_empty())
        .map(|(l, w)| (l.start.unwrap_or(0.0), l.end, chars(w)))
        .collect();
    // A music video may start up to 90 s before the album track's first note (the matcher's
    // bound in src/lib/core/songs/audio-match.ts) or skip up to 10 s of it.
    voice::line_offset(act, &lines, 15.0, 95.0).0
}

/// [`WordSource::LrclibOnly`]: the source's own times with no aligner, moved by the shift found
/// from the stem's singing. A line with the source's word starts takes them; any other line's
/// words share the time from its start to the end of the singing before the next line, by
/// their length. Our own rule: the singing's end keeps a line before a long instrumental break
/// from stretching over it.
fn source_only(
    act: &[bool],
    duration: f64,
    lyrics: &SourceLyrics,
    words: &[Vec<String>],
    report: &mut Report,
) -> Vec<TimedLine> {
    let shift = activity_shift(act, lyrics, words);
    report.placement = Some("line-times".into());
    report.line_offset = Some(shift);
    let starts: Vec<f64> = lyrics
        .lines
        .iter()
        .map(|l| (l.start.unwrap_or(0.0) + shift).clamp(0.0, duration))
        .collect();
    let mut out = Vec::with_capacity(words.len());
    for (i, (src, shown)) in lyrics.lines.iter().zip(words).enumerate() {
        let start = starts[i];
        let next = starts
            .iter()
            .skip(i + 1)
            .copied()
            .find(|t| *t > start)
            .unwrap_or(duration);
        let limit = src.end.map_or(next, |e| (e + shift).clamp(start, next));
        let mut line = TimedLine {
            text: String::new(),
            section: None,
            singers: None,
            together: false,
            words: Vec::new(),
        };
        if shown.is_empty() {
            out.push(line);
            continue;
        }
        let theirs = src
            .words
            .as_ref()
            .filter(|w| w.len() == shown.len())
            .map(|w| w.iter().map(|t| t + shift).collect::<Vec<f64>>());
        let word_starts = match theirs {
            Some(moved) => {
                report.repaired_lines += 1;
                moved
            }
            None => {
                let end = sung_until(act, start, limit, shown);
                spread_words(shown, start, end)
            }
        };
        let end = sung_until(act, start, limit, shown).max(word_starts[word_starts.len() - 1]);
        line.words = shown
            .iter()
            .zip(&word_starts)
            .enumerate()
            .map(|(k, (text, s))| TimedWord {
                text: text.clone(),
                start: round_ms(*s),
                end: round_ms(word_starts.get(k + 1).copied().unwrap_or(end.max(s + 0.1))),
            })
            .collect();
        out.push(line);
    }
    out
}

/// Where the singing of a line that starts at `start` stops before `limit`: the last sung frame
/// in that stretch, but never sooner than a tenth of a second a character (our choice, so a
/// quiet stem does not squeeze the line) and never past `limit`.
fn sung_until(act: &[bool], start: f64, limit: f64, shown: &[String]) -> f64 {
    let from = (start / voice::FRAME_SECONDS).max(0.0) as usize;
    let to = ((limit / voice::FRAME_SECONDS).max(0.0) as usize).min(act.len());
    let last = (from..to)
        .rev()
        .find(|&f| act[f])
        .map(|f| (f + 1) as f64 * voice::FRAME_SECONDS);
    let least = (start + chars(shown) as f64 * 0.1).min(limit);
    last.unwrap_or(limit).max(least).min(limit.max(start))
}

/// Word starts from `start` to `end`, each word given time by its length.
fn spread_words(shown: &[String], start: f64, end: f64) -> Vec<f64> {
    let weights: Vec<f64> = shown
        .iter()
        .map(|w| w.chars().count() as f64 + 1.0)
        .collect();
    let total: f64 = weights.iter().sum::<f64>().max(1.0);
    let span = (end - start).max(0.0);
    let mut acc = 0.0;
    weights
        .iter()
        .map(|w| {
            let t = start + span * acc / total;
            acc += w;
            t
        })
        .collect()
}

/// Each line's start for the line-window pass, from the database's line times `lrc`, the song's
/// shift `off` and where the span pass found each line (`found`). With `local_lines`, a line
/// takes the median shift of itself and its neighbours (at least 3 measured) instead of the
/// song's, when that differs from the song's by `local_min` or more. Our own rule: aligning
/// each line in a tight window only works when its placed start is close, so a part of the
/// recording that sits later or earlier than the rest has to be followed line by line.
fn place_locally(
    lrc: &[f64],
    found: &[Option<f64>],
    off: f64,
    local_lines: usize,
    local_min: f64,
) -> Vec<f64> {
    let shifts: Vec<Option<f64>> = found
        .iter()
        .zip(lrc)
        .map(|(f, l)| f.map(|f| f - l))
        .collect();
    (0..lrc.len())
        .map(|i| {
            let mut shift = off;
            if local_lines > 0 {
                let from = i.saturating_sub(local_lines);
                let to = (i + local_lines + 1).min(lrc.len());
                let near: Vec<f64> = shifts[from..to].iter().flatten().copied().collect();
                if near.len() >= 3 {
                    let here = median(near);
                    if (here - off).abs() >= local_min {
                        shift = here;
                    }
                }
            }
            lrc[i] + shift
        })
        .collect()
}

/// Word starts closer than this, three or more in a row, are "bunched": the aligner gave up on
/// them. On JamendoLyrics (hand-marked word starts, exact line times) bunched words were within
/// 0.3 s of the truth 56% of the time against 93% for the rest (docs/lyrics.md, "Fifth round").
const BUNCH_GAP: f64 = 0.1;
/// How far, in seconds, the source's words may sit from the aligner's unbunched words in the
/// same line and still be trusted (our choice: the 0.3 s we score against).
const AGREE: f64 = 0.3;

/// Which of these word starts sit in a bunched run (three or more, each under [`BUNCH_GAP`]
/// after the last).
fn bunched(starts: &[f64]) -> Vec<bool> {
    let mut out = vec![false; starts.len()];
    for i in 0..starts.len().saturating_sub(2) {
        if starts[i + 1] - starts[i] < BUNCH_GAP && starts[i + 2] - starts[i + 1] < BUNCH_GAP {
            out[i..i + 3].iter_mut().for_each(|b| *b = true);
        }
    }
    out
}

/// Replaces the words of each line our aligner bunched with the source's own word starts
/// (LRCLIB word sync, lyricsfile.rs) moved by the line's measured shift. Our own rule, from the
/// 2026-12-05 study (docs/lyrics.md, "Fifth round"): a source line is used only when its own
/// words are not bunched, and when at least two of the aligner's unbunched words in it, and a
/// third of them, sit within [`AGREE`] of the source's (their median difference fine-tunes the
/// shift). With fewer than two unbunched words to compare, the line's first word must agree
/// instead. Returns the lines
/// repaired.
fn repair_bunched(lines: &mut [TimedLine], source: &[SourceLine], shifts: &[f64]) -> usize {
    let mut repaired = 0;
    for ((line, src), shift) in lines.iter_mut().zip(source).zip(shifts) {
        let Some(theirs) = &src.words else { continue };
        if theirs.len() != line.words.len() || line.words.is_empty() {
            continue;
        }
        let ours: Vec<f64> = line.words.iter().map(|w| w.start).collect();
        let ours_bunched = bunched(&ours);
        if !ours_bunched.contains(&true) || bunched(theirs).contains(&true) {
            continue;
        }
        let moved: Vec<f64> = theirs.iter().map(|t| t + shift).collect();
        // The aligner's unbunched words that land near the source's: at least two, and a third
        // of them, so a line whose loose words also drifted can still be checked by the rest.
        let diffs: Vec<f64> = ours
            .iter()
            .zip(&moved)
            .zip(&ours_bunched)
            .filter(|(_, b)| !**b)
            .map(|((o, m), _)| o - m)
            .collect();
        let close: Vec<f64> = diffs.iter().copied().filter(|d| d.abs() <= AGREE).collect();
        let fine = if diffs.len() >= 2 {
            if close.len() < 2 || close.len() * 3 < diffs.len() {
                continue;
            }
            median(close)
        } else {
            if (ours[0] - moved[0]).abs() > AGREE {
                continue;
            }
            0.0
        };
        put_words(line, &moved, fine);
        repaired += 1;
    }
    repaired
}

/// [`WordSource::LrclibFirst`]: every line with the source's own word starts takes them, moved by
/// the line's measured shift, unless the source bunched its own words (a badly made file, as one
/// rap verse in the 2026-12-05 study). Where at least two of our words sit within [`AGREE`] of
/// the source's, their median difference fine-tunes the shift, as in [`repair_bunched`]. Returns
/// the lines that took the source's words.
fn use_source_words(lines: &mut [TimedLine], source: &[SourceLine], shifts: &[f64]) -> usize {
    let mut used = 0;
    for ((line, src), shift) in lines.iter_mut().zip(source).zip(shifts) {
        let Some(theirs) = &src.words else { continue };
        if theirs.len() != line.words.len()
            || line.words.is_empty()
            || bunched(theirs).contains(&true)
        {
            continue;
        }
        let moved: Vec<f64> = theirs.iter().map(|t| t + shift).collect();
        let close: Vec<f64> = line
            .words
            .iter()
            .zip(&moved)
            .map(|(w, m)| w.start - m)
            .filter(|d| d.abs() <= AGREE)
            .collect();
        let fine = if close.len() >= 2 { median(close) } else { 0.0 };
        put_words(line, &moved, fine);
        used += 1;
    }
    used
}

/// Gives a line the word starts `moved` plus `fine`; each word ends where the next starts, and the
/// last keeps its end when that is still after its new start.
fn put_words(line: &mut TimedLine, moved: &[f64], fine: f64) {
    let n = line.words.len();
    let last_end = line.words[n - 1].end;
    for (w, m) in line.words.iter_mut().zip(moved) {
        w.start = round_ms(m + fine);
    }
    for i in 0..n {
        line.words[i].end = if i + 1 < n {
            line.words[i + 1].start
        } else if last_end > line.words[i].start {
            last_end
        } else {
            round_ms(line.words[i].start + 0.3)
        };
    }
}

/// A shift that moved less than this between two measurements has settled, in seconds (our choice).
const SETTLED: f64 = 0.25;
/// Extra span passes allowed to settle the shift (each is one aligner call per 30 s of song).
const MAX_SHIFT_ROUNDS: usize = 3;

fn chars(words: &[String]) -> usize {
    words.iter().map(|w| matching_key(w).len()).sum()
}

fn median(mut v: Vec<f64>) -> f64 {
    v.sort_by(|a, b| a.total_cmp(b));
    v[v.len() / 2]
}

/// Steps 2 to 4. Returns the timed lines and each line's first word start.
#[allow(clippy::too_many_arguments)]
fn align_pass(
    aligner: &Aligner,
    vocals: &[f32],
    act: &[bool],
    duration: f64,
    words: &[Vec<String>],
    together: &[bool],
    est: &[f64],
    per_line: bool,
    opts: &Options,
    report: &mut Report,
) -> Result<(Vec<TimedLine>, Vec<Option<f64>>)> {
    let spans = if per_line {
        line_spans(est, words, together, duration, opts.line_pad)
    } else {
        cut_spans(act, duration, est, opts.max_span)
    };

    let mut flat_words: Vec<String> = Vec::new();
    let mut flat_times: Vec<Option<(f64, f64)>> = Vec::new();
    let mut line_of: Vec<usize> = Vec::new();
    for (from, to, lines) in &spans {
        let span_words: Vec<String> = lines.iter().flat_map(|&i| words[i].clone()).collect();
        if span_words.is_empty() {
            continue;
        }
        let aligned = aligner.align_span(vocals, *from, *to, &span_words, &opts.language)?;
        report.spans += 1;
        flat_times.extend(map_to_display(&span_words, &aligned));
        for &i in lines {
            line_of.extend(std::iter::repeat_n(i, words[i].len()));
        }
        flat_words.extend(span_words);
    }
    report.filled_words = flat_times.iter().filter(|t| t.is_none()).count();
    let filled = fill_gaps(&flat_words, &flat_times, (0.0, duration));

    let mut out: Vec<TimedLine> = words
        .iter()
        .map(|_| TimedLine {
            text: String::new(),
            section: None,
            singers: None,
            together: false,
            words: Vec::new(),
        })
        .collect();
    let mut first: Vec<Option<f64>> = vec![None; words.len()];
    for (k, ((w, (s, e)), li)) in flat_words.into_iter().zip(filled).zip(line_of).enumerate() {
        if first[li].is_none() && flat_times[k].is_some() {
            first[li] = Some(s);
        }
        out[li].words.push(TimedWord {
            text: w,
            start: round_ms(s),
            end: round_ms(e),
        });
    }
    Ok((out, first))
}

/// Times each phrase in parentheses in a window of its own and puts its words back in their lines.
/// A phrase after the line's own words may start once the last of them has started, one before them
/// ends where they start, and one on a line of its own gets that line's window.
#[allow(clippy::too_many_arguments)]
fn time_backing(
    aligner: &Aligner,
    lead: &[f32],
    backing: Option<&[f32]>,
    duration: f64,
    words: &[Vec<String>],
    in_backing: &[Vec<bool>],
    placed: &[f64],
    opts: &Options,
    lines: &mut [TimedLine],
    report: &mut Report,
) -> Result<()> {
    let silent = vec![0.0f32; lead.len()];
    let backing = backing.unwrap_or(&silent);
    let both: Vec<f32> = lead
        .iter()
        .zip(backing.iter().chain(std::iter::repeat(&0.0)))
        .map(|(a, b)| a + b)
        .collect();
    for i in 0..lines.len() {
        if !in_backing[i].contains(&true) {
            continue;
        }
        let main = std::mem::take(&mut lines[i].words);
        let mut merged: Vec<TimedWord> = Vec::with_capacity(words[i].len());
        let mut used = 0;
        let mut k = 0;
        while k < words[i].len() {
            if !in_backing[i][k] {
                merged.push(main[used].clone());
                used += 1;
                k += 1;
                continue;
            }
            let run_end = (k..words[i].len())
                .find(|&j| !in_backing[i][j])
                .unwrap_or(words[i].len());
            let run = &words[i][k..run_end];
            let before = merged.last().map(|w| w.start);
            let after = main.get(used).map(|w| w.start);
            let natural = 1.0 + chars(run) as f64 * 0.2;
            let from = before
                .unwrap_or(placed[i] - opts.line_pad)
                .clamp(0.0, duration);
            let next = after.map_or_else(
                || {
                    placed
                        .iter()
                        .skip(i + 1)
                        .copied()
                        .find(|t| *t > placed[i])
                        .unwrap_or(from + natural)
                        + opts.backing_late
                },
                |a| a + 0.05,
            );
            let to = next.max(from + 0.5).min(duration);
            let from = from.min(to - 0.3).max(0.0);
            let level = |s: &[f32]| {
                let r = ALIGN_RATE as f64;
                // Past the line's own words, where the stem holds only this phrase.
                let a = ((merged
                    .last()
                    .map_or(from, |w| w.end.min(to - 0.3))
                    .max(from)
                    * r) as usize)
                    .min(s.len());
                let b = ((to * r) as usize).min(s.len());
                s[a..b].iter().map(|x| x * x).sum::<f32>()
            };
            let stem: &[f32] = match opts.backing_from {
                BackingFrom::Together | BackingFrom::Lead => lead,
                BackingFrom::Backing => backing,
                BackingFrom::Both => &both,
                BackingFrom::Louder => {
                    if level(backing) >= level(lead) {
                        backing
                    } else {
                        lead
                    }
                }
            };
            let aligned = aligner.align_span(stem, from, to, run, &opts.language)?;
            report.spans += 1;
            let times = fill_gaps(run, &map_to_display(run, &aligned), (from, to));
            merged.extend(run.iter().zip(times).map(|(w, (s, e))| TimedWord {
                text: w.clone(),
                start: round_ms(s),
                end: round_ms(e),
            }));
            k = run_end;
        }
        lines[i].words = merged;
    }
    Ok(())
}

/// Spans cut at quiet gaps, each line given to the span its estimated start falls in.
fn cut_spans(
    act: &[bool],
    duration: f64,
    est: &[f64],
    max_span: f64,
) -> Vec<(f64, f64, Vec<usize>)> {
    let cuts = plan_cuts(act, duration, max_span);
    let mut spans: Vec<(f64, f64, Vec<usize>)> =
        cuts.windows(2).map(|w| (w[0], w[1], Vec::new())).collect();
    for (i, &t) in est.iter().enumerate() {
        let k = spans
            .iter()
            .position(|s| t < s.1)
            .unwrap_or(spans.len() - 1);
        spans[k].2.push(i);
    }
    spans
}

/// One window per line: from `pad` seconds before its estimated start to `pad` after the next
/// line's estimated start (or, for the last line, about 0.2 s a character later). Windows may
/// overlap; each call only aligns its own line, so a word cannot drift into another line. A line
/// that others are sung over (`together`) runs to the start of the first line after them, so its
/// words are not squeezed in before the line sung over it begins.
fn line_spans(
    est: &[f64],
    words: &[Vec<String>],
    together: &[bool],
    duration: f64,
    pad: f64,
) -> Vec<(f64, f64, Vec<usize>)> {
    (0..est.len())
        .map(|i| {
            let natural = est[i] + 1.0 + chars(&words[i]) as f64 * 0.2;
            let next = (i + 1..est.len())
                .find(|&k| !together.get(k).copied().unwrap_or(false) && !words[k].is_empty())
                .unwrap_or(est.len());
            let end = est.get(next).map_or(natural, |n| n.max(est[i] + 1.0));
            let mut from = (est[i] - pad).clamp(0.0, duration);
            let to = (end + pad).clamp(from, duration);
            // A line placed past the end still gets a window (the last few seconds), so no line
            // is ever dropped.
            if to - from < 1.0 {
                from = (to - 1.0 - pad).max(0.0);
            }
            (from, to, vec![i])
        })
        .collect()
}

fn round_ms(t: f64) -> f64 {
    (t * 1000.0).round() / 1000.0
}

/// Fill lines the transcript did not pin: spread them between the pinned lines around them in
/// proportion to their length, over the time the stem is singing.
fn interpolate(
    anchors: &[Option<f64>],
    words: &[Vec<String>],
    act: &[bool],
    duration: f64,
) -> Vec<f64> {
    let first_sung = act
        .iter()
        .position(|a| *a)
        .map_or(0.0, |i| i as f64 * voice::FRAME_SECONDS);
    let last_sung = act
        .iter()
        .rposition(|a| *a)
        .map_or(duration, |i| i as f64 * voice::FRAME_SECONDS);
    let n = anchors.len();
    let mut est = vec![0.0; n];
    let mut i = 0;
    let mut prev_t = first_sung;
    let mut prev_pinned = false;
    while i < n {
        if let Some(t) = anchors[i] {
            est[i] = t;
            prev_t = t;
            prev_pinned = true;
            i += 1;
            continue;
        }
        let mut j = i;
        while j < n && anchors[j].is_none() {
            j += 1;
        }
        // Run i..j sits between the previous line (pinned or the first singing) and line j.
        let next_t = if j < n {
            anchors[j].unwrap()
        } else {
            last_sung
        };
        let lead = if prev_pinned {
            chars(&words[i - 1]) as f64
        } else {
            0.0
        };
        let run: Vec<f64> = (i..j).map(|k| chars(&words[k]) as f64).collect();
        let total = lead + run.iter().sum::<f64>();
        let span = (next_t - prev_t).max(0.0);
        let mut acc = lead;
        for (k, c) in (i..j).zip(run) {
            est[k] = prev_t + span * acc / total.max(1.0);
            acc += c;
        }
        prev_pinned = false;
        i = j;
    }
    est
}

/// Without line times or a transcript: place line starts so each line gets a share of the
/// singing time equal to its share of the characters.
fn spread_by_activity(act: &[bool], words: &[Vec<String>]) -> Vec<f64> {
    let c: Vec<f64> = words.iter().map(|w| chars(w) as f64).collect();
    let total_chars: f64 = c.iter().sum::<f64>().max(1.0);
    let active: Vec<usize> = act
        .iter()
        .enumerate()
        .filter(|(_, a)| **a)
        .map(|(i, _)| i)
        .collect();
    if active.is_empty() {
        return vec![0.0; words.len()];
    }
    let mut seen = 0.0;
    c.iter()
        .map(|c| {
            let share = seen / total_chars;
            seen += c;
            let idx = ((active.len() - 1) as f64 * share) as usize;
            active[idx] as f64 * voice::FRAME_SECONDS
        })
        .collect()
}

/// Cut points from 0 to `duration`, each span at most `max_span` long where the vocals allow,
/// cutting in the middle of the longest quiet gap in the second half of the allowed span.
fn plan_cuts(act: &[bool], duration: f64, max_span: f64) -> Vec<f64> {
    let mut cuts = vec![0.0];
    if duration <= max_span {
        cuts.push(duration);
        return cuts;
    }
    let gaps = voice::quiet_gaps(act, 0.4);
    let mut start = 0.0;
    while duration - start > max_span {
        let limit = start + max_span;
        let best = gaps
            .iter()
            .filter(|g| {
                let mid = (g.0 + g.1) / 2.0;
                mid > start + max_span * 0.5 && mid < limit
            })
            .max_by(|a, b| (a.1 - a.0).total_cmp(&(b.1 - b.0)));
        let cut = match best {
            Some(g) => (g.0 + g.1) / 2.0,
            None => gaps
                .iter()
                .map(|g| (g.0 + g.1) / 2.0)
                .rfind(|&m| m > start + 1.0 && m < limit)
                .unwrap_or(limit),
        };
        cuts.push(cut);
        start = cut;
    }
    cuts.push(duration);
    cuts
}

#[cfg(test)]
mod tests {
    use super::*;

    fn w(v: &[&str]) -> Vec<String> {
        v.iter().map(|x| x.to_string()).collect()
    }

    #[test]
    fn a_line_follows_its_neighbours_shift() {
        // The second half of the recording sits 2 s later than the song's shift says.
        let lrc: Vec<f64> = (0..8).map(|i| i as f64 * 5.0).collect();
        let found: Vec<Option<f64>> = lrc
            .iter()
            .enumerate()
            .map(|(i, t)| Some(t + if i < 4 { 5.0 } else { 7.0 }))
            .collect();
        let placed = place_locally(&lrc, &found, 5.0, 1, 1.0);
        assert_eq!(placed[1], 10.0);
        assert_eq!(placed[6], 37.0);
        // With no local shifts every line keeps the song's.
        assert_eq!(place_locally(&lrc, &found, 5.0, 0, 1.0)[6], 35.0);
        // Fewer than 3 measured lines nearby keep the song's shift.
        let sparse = [Some(9.0), None, None, None];
        assert_eq!(
            place_locally(&[0.0, 5.0, 10.0, 15.0], &sparse, 5.0, 1, 1.0)[0],
            5.0
        );
    }

    #[test]
    fn small_differences_keep_the_song_shift() {
        // Lines found up to 0.6 s off their shifted time (rough line times, or aligner noise).
        let lrc: Vec<f64> = (0..8).map(|i| i as f64 * 5.0).collect();
        let found: Vec<Option<f64>> = lrc
            .iter()
            .enumerate()
            .map(|(i, t)| Some(t + 5.0 + if i % 2 == 0 { 0.6 } else { -0.4 }))
            .collect();
        let placed = place_locally(&lrc, &found, 5.0, 3, 1.0);
        assert!(
            placed
                .iter()
                .zip(&lrc)
                .all(|(p, l)| (p - l - 5.0).abs() < 1e-9)
        );
    }

    fn timed(starts: &[f64]) -> TimedLine {
        TimedLine {
            text: String::new(),
            section: None,
            singers: None,
            together: false,
            words: starts
                .iter()
                .enumerate()
                .map(|(i, s)| TimedWord {
                    text: format!("w{i}"),
                    start: *s,
                    end: starts.get(i + 1).copied().unwrap_or(s + 0.5),
                })
                .collect(),
        }
    }

    fn source(words: &[f64]) -> SourceLine {
        SourceLine {
            text: String::new(),
            start: Some(words[0]),
            end: None,
            section: None,
            singers: None,
            together: false,
            words: Some(words.to_vec()),
        }
    }

    #[test]
    fn bunched_runs_need_three_words() {
        assert_eq!(
            bunched(&[1.0, 1.05, 2.0, 2.05, 2.1]),
            vec![false, false, true, true, true]
        );
        assert_eq!(bunched(&[1.0, 1.05]), vec![false, false]);
    }

    #[test]
    fn repairs_a_bunched_line_with_the_source_words() {
        // Ours: two good words, then four bunched at the end. Theirs: on the album timeline,
        // 10 s earlier than the recording, every word spread out.
        let mut lines = vec![timed(&[20.0, 20.5, 23.0, 23.08, 23.16, 23.24])];
        let src = vec![source(&[10.05, 10.55, 11.2, 11.8, 12.4, 13.0])];
        assert_eq!(repair_bunched(&mut lines, &src, &[10.0]), 1);
        let got: Vec<f64> = lines[0].words.iter().map(|w| w.start).collect();
        // Fine-tuned by the median of the two good words (-0.05 s).
        assert_eq!(got, vec![20.0, 20.5, 21.15, 21.75, 22.35, 22.95]);
        assert_eq!(lines[0].words[2].end, 21.75);
        assert_eq!(lines[0].words[5].end, 23.74);
    }

    #[test]
    fn repairs_when_some_loose_words_drifted_too() {
        // Ours: three good words, two drifted late, then three bunched (a sung line the aligner
        // squeezed into its last second).
        let mut lines = vec![timed(&[15.7, 16.3, 16.8, 20.9, 21.1, 21.8, 21.88, 21.96])];
        let src = vec![source(&[16.1, 16.4, 16.6, 17.0, 17.2, 18.7, 20.0, 20.4])];
        assert_eq!(repair_bunched(&mut lines, &src, &[0.0]), 1);
        // Moved by the closer of the two agreeing words' differences (0.2 s, the upper median).
        assert_eq!(lines[0].words[5].start, 18.9);
    }

    #[test]
    fn keeps_our_words_when_the_source_disagrees_or_is_bunched() {
        let ours = [20.0, 20.5, 23.0, 23.08, 23.16, 23.24];
        // The source's line sits 1 s away from our good words.
        let mut lines = vec![timed(&ours)];
        let src = vec![source(&[11.0, 11.5, 12.0, 12.5, 13.0, 13.5])];
        assert_eq!(repair_bunched(&mut lines, &src, &[10.0]), 0);
        // The source bunches its own words.
        let src = vec![source(&[10.0, 10.5, 11.0, 11.02, 11.04, 13.0])];
        assert_eq!(repair_bunched(&mut lines, &src, &[10.0]), 0);
        // Nothing bunched on our side: nothing to repair.
        let mut lines = vec![timed(&[20.0, 20.5, 21.0, 21.5, 22.0, 22.5])];
        let src = vec![source(&[10.0, 10.6, 11.0, 11.4, 12.0, 12.7])];
        assert_eq!(repair_bunched(&mut lines, &src, &[10.0]), 0);
        assert_eq!(lines[0].words[1].start, 20.5);
    }

    #[test]
    fn lrclib_first_takes_every_line_the_source_timed_well() {
        // Ours not bunched at all, but the source has word starts: they win, fine-tuned by the
        // two words within 0.3 s (-0.1 and 0.1 s; the upper median, 0.1 s).
        let mut lines = vec![
            timed(&[20.0, 20.5, 21.0, 21.5]),
            timed(&[30.0, 30.5, 31.0, 31.5]),
            timed(&[40.0, 40.5, 41.0]),
        ];
        let src = vec![
            source(&[10.1, 10.4, 11.4, 11.9]),
            // Bunched in the source: ours stays.
            source(&[20.0, 20.02, 20.04, 22.0]),
            SourceLine {
                words: None,
                ..source(&[30.0])
            },
        ];
        assert_eq!(use_source_words(&mut lines, &src, &[10.0, 10.0, 10.0]), 1);
        let got: Vec<f64> = lines[0].words.iter().map(|w| w.start).collect();
        assert_eq!(got, vec![20.2, 20.5, 21.5, 22.0]);
        assert_eq!(lines[1].words[1].start, 30.5);
        assert_eq!(lines[2].words[2].start, 41.0);
    }

    #[test]
    fn lrclib_only_moves_the_source_times_without_the_aligner() {
        // 60 s of recording; singing from 12 s to 13.3 s and from 32 s to 33.1 s.
        let frames = (60.0 / voice::FRAME_SECONDS) as usize;
        let act: Vec<bool> = (0..frames)
            .map(|i| {
                let t = i as f64 * voice::FRAME_SECONDS;
                (12.0..13.3).contains(&t) || (32.0..33.1).contains(&t)
            })
            .collect();
        let lyrics = SourceLyrics {
            lines: vec![
                SourceLine {
                    text: "one two three".into(),
                    words: Some(vec![2.0, 3.0, 5.0]),
                    ..source(&[2.0])
                },
                SourceLine {
                    text: "four five".into(),
                    words: None,
                    ..source(&[22.0])
                },
            ],
            singers_from: None,
        };
        let shown = vec![w(&["one", "two", "three"]), w(&["four", "five"])];
        let mut report = Report::default();
        let lines = source_only(&act, 60.0, &lyrics, &shown, &mut report);
        let shift = report.line_offset.unwrap();
        assert!((shift - 10.0).abs() < 0.3, "shift {shift}");
        assert_eq!(report.repaired_lines, 1);
        // Line one: the source's word starts, moved.
        let first: Vec<f64> = lines[0].words.iter().map(|w| w.start - shift).collect();
        assert!(
            first
                .iter()
                .zip([2.0, 3.0, 5.0])
                .all(|(a, b)| (a - b).abs() < 0.002)
        );
        // Line two: spread over its singing (32 s to 33.1 s), by length.
        let two = &lines[1].words;
        assert!((two[0].start - (22.0 + shift)).abs() < 0.002);
        assert!(two[1].start > two[0].start && two[1].start < 33.1);
        assert!(two[1].end <= 33.15, "end {}", two[1].end);
    }

    #[test]
    fn every_choice_comes_from_one_aligner_run() {
        // The aligner bunched line one; line two it timed well, and the source has word
        // starts for both, 10 s earlier than the recording.
        let words = vec![w(&["a", "b", "c", "d", "e", "f"]), w(&["g", "h", "i", "j"])];
        let lyrics = SourceLyrics {
            lines: vec![
                SourceLine {
                    text: "a b c d e f".into(),
                    ..source(&[10.05, 10.55, 11.2, 11.8, 12.4, 13.0])
                },
                SourceLine {
                    text: "g h i j".into(),
                    ..source(&[20.1, 20.4, 21.4, 21.9])
                },
            ],
            singers_from: None,
        };
        let aligned = Aligned {
            start: Start {
                duration: 60.0,
                together: vec![false; 2],
                act: vec![false; (60.0 / voice::FRAME_SECONDS) as usize],
                words,
                use_times: true,
            },
            lines: vec![
                timed(&[20.0, 20.5, 23.0, 23.08, 23.16, 23.24]),
                timed(&[30.0, 30.5, 31.0, 31.5]),
            ],
            report: Report {
                lines: 2,
                word_timed_lines: 2,
                ..Report::default()
            },
            placed: vec![20.05, 30.1],
        };
        let starts = |choice| {
            let t = aligned.finish(&lyrics, choice);
            assert_eq!(t.words, choice);
            assert_eq!(t.lines[0].text, "a b c d e f");
            let line = |i: usize| {
                t.lines[i]
                    .words
                    .iter()
                    .map(|w| w.start)
                    .collect::<Vec<f64>>()
            };
            (line(0), line(1), t.report)
        };
        let (one, two, report) = starts(WordSource::Songbird);
        assert_eq!((one[3], two[1], report.repaired_lines), (23.08, 30.5, 0));
        // The default repairs only the bunched line.
        let (one, two, report) = starts(WordSource::SongbirdLrclib);
        assert_eq!((one[3], two[1], report.repaired_lines), (21.75, 30.5, 1));
        // LRCLIB first takes the source's words on both.
        let (_, two, report) = starts(WordSource::LrclibFirst);
        assert_eq!((two[1], report.repaired_lines), (30.5, 2));
        assert_eq!(two[2], 31.5);
        // Without the aligner, LRCLIB only is made apart from it (source_only); asked of the
        // aligner's words it keeps them, named as ours.
        let (_, _, report) = starts(WordSource::LrclibOnly);
        assert_eq!(report.words_from, WordSource::Songbird);
    }

    #[test]
    fn lyrics_the_aligner_cannot_time_keep_their_line_times() {
        // Two seconds of singing from 10 s and from 20 s, at the aligner's rate.
        let rate = ALIGN_RATE as usize;
        let mut vocals = vec![0.0f32; 30 * rate];
        for from in [10, 20] {
            for (i, x) in vocals[from * rate..(from + 2) * rate]
                .iter_mut()
                .enumerate()
            {
                *x = if i % 80 < 40 { 0.3 } else { -0.3 };
            }
        }
        let synced = crate::text::parse_lrc("[00:10.00]раз два\n[00:20.00]три");
        let t = time_without_aligner(&vocals, &synced, &Options::default()).unwrap();
        assert_eq!(t.report.words_from, WordSource::LrclibOnly);
        assert_eq!(t.lines.len(), 2);
        assert_eq!(t.lines[0].words.len(), 2);
        assert!(t.lines[0].words[0].start < t.lines[1].words[0].start);
        // Without line times nothing says where a line is sung.
        let plain = crate::text::parse_plain("раз два\nтри");
        assert!(time_without_aligner(&vocals, &plain, &Options::default()).is_none());
    }

    #[test]
    fn spread_words_shares_time_by_length() {
        assert_eq!(
            spread_words(&w(&["a", "bbb"]), 10.0, 16.0),
            vec![10.0, 12.0]
        );
    }

    #[test]
    fn short_song_is_one_span() {
        assert_eq!(plan_cuts(&[true; 100], 2.0, 280.0), vec![0.0, 2.0]);
    }

    #[test]
    fn long_song_cuts_in_gaps() {
        // 400 s with a quiet second every 50 s.
        let n = (400.0 / voice::FRAME_SECONDS) as usize;
        let act: Vec<bool> = (0..n)
            .map(|i| (i as f64 * voice::FRAME_SECONDS % 50.0) > 1.0)
            .collect();
        let cuts = plan_cuts(&act, 400.0, 120.0);
        assert_eq!(cuts.first(), Some(&0.0));
        assert_eq!(cuts.last(), Some(&400.0));
        for p in cuts.windows(2) {
            assert!(p[1] - p[0] <= 120.0 + 1e-9);
        }
        for c in &cuts[1..cuts.len() - 1] {
            assert!((c % 50.0) < 1.0, "cut {c} not in a gap");
        }
    }

    #[test]
    fn spread_follows_singing() {
        let act: Vec<bool> = (0..1000).map(|i| i >= 500).collect();
        let est = spread_by_activity(&act, &[w(&["aaaa"]), w(&["bbbb"])]);
        assert!((est[0] - 10.0).abs() < 0.05);
        assert!((est[1] - 15.0).abs() < 0.05);
    }

    #[test]
    fn line_past_the_end_keeps_a_window() {
        let spans = line_spans(&[10.0, 99.5], &[w(&["a"]), w(&["b"])], &[], 100.0, 1.0);
        assert_eq!(spans.len(), 2);
        assert!(spans[1].1 - spans[1].0 >= 1.0);
    }

    #[test]
    fn a_line_sung_over_keeps_its_window_to_the_line_after() {
        let lines = [w(&["a"]), w(&["b"]), w(&["c"])];
        let spans = line_spans(
            &[10.0, 12.0, 20.0],
            &lines,
            &[false, true, false],
            100.0,
            1.0,
        );
        // Line 0 runs past line 1's start, to line 2's.
        assert_eq!(spans[0].1, 21.0);
        assert_eq!(spans[1].1, 21.0);
        let alone = line_spans(&[10.0, 12.0, 20.0], &lines, &[], 100.0, 1.0);
        assert_eq!(alone[0].1, 13.0);
    }

    #[test]
    fn interpolates_between_pins() {
        let act = vec![true; 5000]; // 100 s of singing
        let lines = [w(&["aaaa"]), w(&["bbbb"]), w(&["cccc"]), w(&["dddd"])];
        let est = interpolate(&[Some(10.0), None, None, Some(22.0)], &lines, &act, 100.0);
        assert_eq!(est[0], 10.0);
        assert!((est[1] - 14.0).abs() < 1e-9);
        assert!((est[2] - 18.0).abs() < 1e-9);
        assert_eq!(est[3], 22.0);
    }
}
