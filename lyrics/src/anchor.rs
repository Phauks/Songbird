//! Finding where lines are sung from a transcript of the vocal stem.
//!
//! A speech recogniser (Qwen3-ASR, run by audio.cpp) writes down what it hears, with a time for
//! each recognised word. Singing is hard to transcribe, so many words are wrong or missing, but
//! the ones it gets right are reliable landmarks. We line the transcript up with the real lyrics
//! in order, like a text diff, and every confident match pins a lyric word to a moment in our
//! recording. This is the same idea WhisperX uses to place a transcript before forced alignment
//! (Bain et al., "WhisperX", Interspeech 2023, arxiv.org/abs/2303.00747); the scoring below is our
//! own.

use std::path::Path;

use anyhow::Result;

use songbird_processor::audio::{Pcm, write_wav};
use songbird_processor::engine::run_cli;

use crate::align::{ALIGN_RATE, AlignedWord, read_words};
use crate::text::matching_key;

/// Transcribe mono 16 kHz audio with Qwen3-ASR and time each recognised word with the aligner.
pub fn transcribe(
    cli: &Path,
    asr_model: &Path,
    aligner_model: &Path,
    backend: &str,
    work_dir: &Path,
    audio: &[f32],
    language: &str,
) -> Result<Vec<AlignedWord>> {
    std::fs::create_dir_all(work_dir)?;
    let wav = work_dir.join("asr.wav");
    let json = work_dir.join("asr-words.json");
    let txt = work_dir.join("asr.txt");
    let _ = std::fs::remove_file(&json);
    write_wav(
        &wav,
        &Pcm {
            rate: ALIGN_RATE,
            channels: vec![audio.to_vec()],
        },
    )?;
    let args: Vec<String> = [
        "--task",
        "asr",
        "--family",
        "qwen3_asr",
        "--model",
        &asr_model.display().to_string(),
        "--backend",
        backend,
        "--audio",
        &wav.display().to_string(),
        "--text",
        "",
        "--language",
        language,
        "--text-out",
        &txt.display().to_string(),
        "--words-out",
        &json.display().to_string(),
        // With word times, audio.cpp's default chunking looks for a Silero VAD model that the
        // release archives do not ship (v0.9.7: "Silero VAD model path does not exist"), so ask
        // for fixed chunks (audio.cpp docs/models/qwen3_asr.md, "--audio-chunk-mode").
        "--audio-chunk-mode",
        "fixed",
        "--session-option",
        &format!("qwen3_asr.forced_aligner_path={}", aligner_model.display()),
    ]
    .iter()
    .map(|s| s.to_string())
    .collect();
    run_cli(cli, &args)?;
    read_words(&json, ALIGN_RATE, 0.0)
}

/// How alike two words are, 0 to 1: one minus the edit distance over the longer length.
fn similarity(a: &[char], b: &[char]) -> f64 {
    if a.is_empty() || b.is_empty() {
        return 0.0;
    }
    let mut prev: Vec<usize> = (0..=b.len()).collect();
    let mut cur = vec![0; b.len() + 1];
    for i in 1..=a.len() {
        cur[0] = i;
        for j in 1..=b.len() {
            cur[j] = (prev[j - 1] + usize::from(a[i - 1] != b[j - 1]))
                .min(prev[j] + 1)
                .min(cur[j - 1] + 1);
        }
        std::mem::swap(&mut prev, &mut cur);
    }
    1.0 - prev[b.len()] as f64 / a.len().max(b.len()) as f64
}

/// Words at least this alike count as the same word. Our choice: lets "thunders"/"thunder" and
/// "gonna"/"gona" match while "days"/"bed" do not.
const MATCH_AT: f64 = 0.6;

/// Pairs (lyric word index, transcript word index) of confident matches, in order.
///
/// Global sequence alignment (Needleman-Wunsch) maximising matches: a match scores its similarity
/// above [`MATCH_AT`], skipping a word on either side costs a little. Skips must be cheap because
/// the transcript misses whole lines.
pub fn match_words(lyric: &[String], heard: &[AlignedWord]) -> Vec<(usize, usize)> {
    let lk: Vec<Vec<char>> = lyric.iter().map(|w| matching_key(w)).collect();
    let hk: Vec<Vec<char>> = heard.iter().map(|w| matching_key(&w.text)).collect();
    let (n, m) = (lk.len(), hk.len());
    let skip = 0.05;
    let w = m + 1;
    let mut score = vec![0.0f64; (n + 1) * w];
    let mut step = vec![0u8; (n + 1) * w]; // 0 diag, 1 up (skip lyric), 2 left (skip heard)
    for i in 1..=n {
        score[i * w] = -(i as f64) * skip;
        step[i * w] = 1;
    }
    for j in 1..=m {
        score[j] = -(j as f64) * skip;
        step[j] = 2;
    }
    for i in 1..=n {
        for j in 1..=m {
            let sim = similarity(&lk[i - 1], &hk[j - 1]);
            let diag = score[(i - 1) * w + j - 1] + if sim >= MATCH_AT { sim } else { -1.0 };
            let up = score[(i - 1) * w + j] - skip;
            let left = score[i * w + j - 1] - skip;
            let (best, s) = if diag >= up && diag >= left {
                (diag, 0)
            } else if up >= left {
                (up, 1)
            } else {
                (left, 2)
            };
            score[i * w + j] = best;
            step[i * w + j] = s;
        }
    }
    let (mut i, mut j) = (n, m);
    let mut pairs = Vec::new();
    while i > 0 || j > 0 {
        match step[i * w + j] {
            0 if i > 0 && j > 0 => {
                if similarity(&lk[i - 1], &hk[j - 1]) >= MATCH_AT {
                    pairs.push((i - 1, j - 1));
                }
                i -= 1;
                j -= 1;
            }
            1 if i > 0 => i -= 1,
            _ if j > 0 => j -= 1,
            _ => i -= 1,
        }
    }
    pairs.reverse();
    pairs
}

/// Estimated start of each line from the matches: a line with matched words starts at its first
/// matched word's time, less about 0.07 s for each character sung before that word in the line
/// (our rough singing rate). Lines with no match get `None`.
pub fn line_starts(line_words: &[Vec<String>], heard: &[AlignedWord]) -> Vec<Option<f64>> {
    let mut flat: Vec<String> = Vec::new();
    let mut owner: Vec<(usize, usize)> = Vec::new(); // (line, chars before this word in its line)
    for (li, words) in line_words.iter().enumerate() {
        let mut before = 0;
        for w in words {
            flat.push(w.clone());
            owner.push((li, before));
            before += matching_key(w).len();
        }
    }
    let mut starts: Vec<Option<f64>> = vec![None; line_words.len()];
    for (wi, hi) in match_words(&flat, heard) {
        let (li, before) = owner[wi];
        if starts[li].is_none() {
            starts[li] = Some((heard[hi].start - before as f64 * 0.07).max(0.0));
        }
    }
    // Drop anchors that go backwards in time: a repeated chorus matched to the wrong repeat.
    let mut last = f64::MIN;
    for s in starts.iter_mut() {
        if let Some(t) = *s {
            if t < last {
                *s = None;
            } else {
                last = t;
            }
        }
    }
    starts
}

#[cfg(test)]
mod tests {
    use super::*;

    fn s(v: &[&str]) -> Vec<String> {
        v.iter().map(|x| x.to_string()).collect()
    }

    fn heard(v: &[(&str, f64)]) -> Vec<AlignedWord> {
        v.iter()
            .map(|&(t, a)| AlignedWord {
                text: t.into(),
                start: a,
                end: a + 0.3,
            })
            .collect()
    }

    #[test]
    fn similarity_basics() {
        let k = |w: &str| matching_key(w);
        assert_eq!(similarity(&k("night"), &k("night")), 1.0);
        assert!(similarity(&k("thunders"), &k("thunder")) >= MATCH_AT);
        assert!(similarity(&k("days"), &k("bed")) < MATCH_AT);
    }

    #[test]
    fn matches_through_misheard_and_missing_words() {
        let lyric = s(&[
            "through", "days", "of", "thunders", "we", "are", "going", "on",
        ]);
        let h = heard(&[
            ("her", 1.0),
            ("bed", 1.3),
            ("of", 1.6),
            ("thunders", 1.8),
            ("going", 5.0),
            ("on", 5.4),
        ]);
        let pairs = match_words(&lyric, &h);
        assert!(pairs.contains(&(2, 2)));
        assert!(pairs.contains(&(3, 3)));
        assert!(pairs.contains(&(6, 4)));
        assert!(!pairs.iter().any(|p| p.0 == 1));
    }

    #[test]
    fn line_starts_back_off_from_first_match() {
        let lines = vec![
            s(&["through", "days", "of", "thunders"]),
            s(&["la", "la"]),
            s(&["going", "on"]),
        ];
        let h = heard(&[("of", 10.0), ("thunders", 10.3), ("going", 20.0)]);
        let st = line_starts(&lines, &h);
        // "throughdays" is 11 characters before "of".
        assert!((st[0].unwrap() - (10.0 - 11.0 * 0.07)).abs() < 1e-9);
        assert_eq!(st[1], None);
        assert_eq!(st[2], Some(20.0));
    }
}
