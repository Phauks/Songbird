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
use crate::text::{SourceLyrics, display_words, matching_key};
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
    /// Aligner language label (see [`crate::language`]).
    pub language: String,
    /// Longest stretch of audio given to the aligner in one call, in seconds. audio.cpp's Qwen3
    /// audio encoder refuses more than about 120 s (1500 positions; measured in docs/lyrics.md).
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
}

impl Default for Options {
    fn default() -> Self {
        Self {
            language: "English".into(),
            max_span: 30.0,
            placement: Placement::Auto,
            refine: true,
            line_windows: true,
            line_pad: 0.25,
            local_lines: 3,
            local_min: 1.0,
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
}

/// Time the lyrics. `heard` is a transcript of the same audio (see [`anchor::transcribe`]),
/// when one was made.
pub fn time_lyrics(
    aligner: &Aligner,
    vocals: &[f32],
    lyrics: &SourceLyrics,
    heard: Option<&[AlignedWord]>,
    opts: &Options,
) -> Result<(Vec<TimedLine>, Report)> {
    let duration = vocals.len() as f64 / ALIGN_RATE as f64;
    let words: Vec<Vec<String>> = lyrics
        .lines
        .iter()
        .map(|l| display_words(&l.text))
        .collect();
    let together: Vec<bool> = lyrics.lines.iter().map(|l| l.together).collect();
    let act = voice::activity(&voice::envelope_db(vocals, ALIGN_RATE));
    let mut report = Report {
        lines: words.len(),
        ..Report::default()
    };

    let use_times =
        lyrics.is_synced() && matches!(opts.placement, Placement::Auto | Placement::LineTimes);
    let use_heard =
        heard.is_some() && matches!(opts.placement, Placement::Auto | Placement::Transcript);
    let anchors: Vec<Option<f64>> = match heard {
        Some(h) if use_heard => anchor::line_starts(&words, h),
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
            let lines: Vec<(f64, Option<f64>, usize)> = lyrics
                .lines
                .iter()
                .zip(&words)
                .map(|(l, w)| (l.start.unwrap(), l.end, chars(w)))
                .collect();
            // A music video may start up to 90 s before the album track's first note (the
            // matcher's bound in src/lib/core/songs/audio-match.ts) or skip up to 10 s of it.
            voice::line_offset(&act, &lines, 15.0, 95.0).0
        };
        report.line_offset = Some(off);
        lrc.iter().map(|t| t + off).collect()
    } else if report.anchored_lines > 0 {
        report.placement = Some("transcript".into());
        interpolate(&anchors, &words, &act, duration)
    } else {
        report.placement = Some("spread".into());
        spread_by_activity(&act, &words)
    };

    let (mut lines, mut first) = align_pass(
        aligner,
        vocals,
        &act,
        duration,
        &words,
        &together,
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
                    &act,
                    duration,
                    &words,
                    &together,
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
        (lines, first) = align_pass(
            aligner,
            vocals,
            &act,
            duration,
            &words,
            &together,
            &est2,
            opts.line_windows,
            opts,
            &mut report,
        )?;
        let _ = first;
    }
    for (line, src) in lines.iter_mut().zip(&lyrics.lines) {
        line.text = src.text.clone();
        line.section = src.section.clone();
        line.singers = src.singers.clone();
        line.together = src.together;
    }
    Ok((lines, std::mem::take(&mut report)))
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
                .find(|&k| !together.get(k).copied().unwrap_or(false))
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
