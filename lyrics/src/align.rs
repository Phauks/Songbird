//! Forced alignment with audio.cpp: hand `audiocpp_cli --task align` a stretch of the vocal stem
//! and the exact words sung in it, and read back when each word starts and ends.
//!
//! Model: Qwen3-ForcedAligner-0.6B (Apache-2.0), run by audio.cpp's `qwen3_forced_aligner` family
//! (audio.cpp docs/models/qwen3_forced_aligner.md at v0.9.7). It aligns one audio and transcript
//! pair per call, up to about 5 minutes (Qwen model card, huggingface.co/Qwen/Qwen3-ForcedAligner-0.6B).

use std::path::{Path, PathBuf};

use anyhow::{Context, Result, bail};
use serde::Deserialize;

use songbird_processor::audio::{Pcm, write_wav};
use songbird_processor::engine::run_cli;

use crate::text::{aligner_text, matching_key};

/// Sample rate we hand the aligner. Qwen3 audio models read 16 kHz; giving it that rate avoids a
/// second resample inside audio.cpp.
pub const ALIGN_RATE: u32 = 16_000;

/// One entry of audio.cpp's `--words-out` JSON (sample positions in the input file's rate).
#[derive(Debug, Deserialize)]
struct EngineWord {
    start_sample: i64,
    end_sample: i64,
    word: String,
}

/// A word the aligner returned, in seconds on the song's timeline.
#[derive(Debug, Clone, PartialEq)]
pub struct AlignedWord {
    pub text: String,
    pub start: f64,
    pub end: f64,
}

pub struct Aligner {
    pub cli: PathBuf,
    pub model: PathBuf,
    pub backend: String,
    /// Folder for the temporary WAV and JSON of each call.
    pub work_dir: PathBuf,
}

impl Aligner {
    /// Align `words` (display words of the lines sung here) to `audio[from..to]` seconds.
    /// `audio` must be mono at [`ALIGN_RATE`].
    pub fn align_span(
        &self,
        audio: &[f32],
        from: f64,
        to: f64,
        words: &[String],
        language: &str,
    ) -> Result<Vec<AlignedWord>> {
        let rate = ALIGN_RATE as f64;
        let a = ((from.max(0.0) * rate) as usize).min(audio.len());
        let b = ((to * rate).ceil() as usize).min(audio.len());
        if b <= a {
            bail!("empty span {from:.2}..{to:.2} s");
        }
        let text = aligner_text(words);
        if text.is_empty() {
            return Ok(Vec::new());
        }
        let offset = a as f64 / rate;
        // Test runs only: with SONGBIRD_ALIGN_CACHE set, identical calls (same audio, words,
        // language and model) are answered from that folder, so comparing settings on a test set
        // does not repeat the aligner's work. The app never sets it.
        let cached = std::env::var_os("SONGBIRD_ALIGN_CACHE").map(|dir| {
            use std::hash::{Hash, Hasher};
            let mut h = std::collections::hash_map::DefaultHasher::new();
            for x in &audio[a..b] {
                x.to_bits().hash(&mut h);
            }
            (&text, language, self.model.display().to_string()).hash(&mut h);
            PathBuf::from(dir).join(format!("{:016x}.json", h.finish()))
        });
        if let Some(p) = cached.as_ref().filter(|p| p.exists()) {
            return read_words(p, ALIGN_RATE, offset);
        }
        std::fs::create_dir_all(&self.work_dir)?;
        let wav = self.work_dir.join("span.wav");
        let json = self.work_dir.join("words.json");
        let _ = std::fs::remove_file(&json);
        write_wav(
            &wav,
            &Pcm {
                rate: ALIGN_RATE,
                channels: vec![audio[a..b].to_vec()],
            },
        )?;
        let args: Vec<String> = vec![
            "--task".into(),
            "align".into(),
            "--family".into(),
            "qwen3_forced_aligner".into(),
            "--model".into(),
            self.model.display().to_string(),
            "--backend".into(),
            self.backend.clone(),
            "--audio".into(),
            wav.display().to_string(),
            "--text".into(),
            text,
            "--language".into(),
            language.into(),
            "--words-out".into(),
            json.display().to_string(),
        ];
        run_cli(&self.cli, &args)?;
        if let Some(p) = &cached {
            if let Some(dir) = p.parent() {
                std::fs::create_dir_all(dir)?;
            }
            std::fs::copy(&json, p)?;
        }
        read_words(&json, ALIGN_RATE, offset)
    }
}

pub(crate) fn read_words(path: &Path, rate: u32, offset: f64) -> Result<Vec<AlignedWord>> {
    let text = std::fs::read_to_string(path).with_context(|| format!("read {}", path.display()))?;
    let words: Vec<EngineWord> = serde_json::from_str(&text).context("parse aligner words")?;
    Ok(words
        .into_iter()
        .map(|w| AlignedWord {
            text: w.word,
            start: offset + w.start_sample as f64 / rate as f64,
            end: offset + w.end_sample.max(w.start_sample) as f64 / rate as f64,
        })
        .collect())
}

/// Give each of our display words the times of the aligner words that spell it.
///
/// The aligner may split or join words differently from us (and does so for languages written
/// without spaces), so both sides are matched character by character on [`matching_key`], using
/// an edit-distance alignment (standard Needleman-Wunsch dynamic programming). A display word
/// takes the earliest start and latest end of the aligner words its characters matched. Words with
/// no matched characters get `None` and are filled in by [`fill_gaps`].
pub fn map_to_display(display: &[String], aligned: &[AlignedWord]) -> Vec<Option<(f64, f64)>> {
    let mut d_chars: Vec<(char, usize)> = Vec::new();
    for (i, w) in display.iter().enumerate() {
        d_chars.extend(matching_key(w).into_iter().map(|c| (c, i)));
    }
    let mut a_chars: Vec<(char, usize)> = Vec::new();
    for (i, w) in aligned.iter().enumerate() {
        a_chars.extend(matching_key(&w.text).into_iter().map(|c| (c, i)));
    }
    let pairs = char_pairs(&d_chars, &a_chars);
    let mut out: Vec<Option<(f64, f64)>> = vec![None; display.len()];
    for (di, ai) in pairs {
        let dw = d_chars[di].1;
        let aw = &aligned[a_chars[ai].1];
        out[dw] = Some(match out[dw] {
            None => (aw.start, aw.end),
            Some((s, e)) => (s.min(aw.start), e.max(aw.end)),
        });
    }
    out
}

/// Index pairs of matched characters. Identical streams (the usual case) skip the DP.
fn char_pairs(d: &[(char, usize)], a: &[(char, usize)]) -> Vec<(usize, usize)> {
    if d.len() == a.len() && d.iter().zip(a).all(|(x, y)| x.0 == y.0) {
        return (0..d.len()).map(|i| (i, i)).collect();
    }
    let (n, m) = (d.len(), a.len());
    let w = m + 1;
    let mut cost = vec![0u32; (n + 1) * w];
    for i in 0..=n {
        cost[i * w] = i as u32;
    }
    for (j, c) in cost.iter_mut().enumerate().take(m + 1) {
        *c = j as u32;
    }
    for i in 1..=n {
        for j in 1..=m {
            let sub = cost[(i - 1) * w + j - 1] + u32::from(d[i - 1].0 != a[j - 1].0);
            let del = cost[(i - 1) * w + j] + 1;
            let ins = cost[i * w + j - 1] + 1;
            cost[i * w + j] = sub.min(del).min(ins);
        }
    }
    let (mut i, mut j) = (n, m);
    let mut pairs = Vec::new();
    while i > 0 && j > 0 {
        let here = cost[i * w + j];
        let same = d[i - 1].0 == a[j - 1].0;
        if here == cost[(i - 1) * w + j - 1] + u32::from(!same) {
            if same {
                pairs.push((i - 1, j - 1));
            }
            i -= 1;
            j -= 1;
        } else if here == cost[(i - 1) * w + j] + 1 {
            i -= 1;
        } else {
            j -= 1;
        }
    }
    pairs.reverse();
    pairs
}

/// Make every word timed and in order: untimed words share the gap between their timed
/// neighbours in proportion to their length, and a start earlier than the word before is pulled
/// up to it. `bounds` is the span the words must stay inside.
pub fn fill_gaps(
    display: &[String],
    times: &[Option<(f64, f64)>],
    bounds: (f64, f64),
) -> Vec<(f64, f64)> {
    let n = display.len();
    let mut out: Vec<(f64, f64)> = Vec::with_capacity(n);
    let mut last_end = bounds.0;
    let mut i = 0;
    while i < n {
        if let Some((s, e)) = times[i] {
            let s = s.max(out.last().map_or(bounds.0, |p| p.0));
            let e = e.max(s);
            out.push((s, e));
            last_end = e;
            i += 1;
            continue;
        }
        // A run of untimed words i..j, between last_end and the next timed start.
        let mut j = i;
        while j < n && times[j].is_none() {
            j += 1;
        }
        let next_start = if j < n { times[j].unwrap().0 } else { bounds.1 };
        let span_end = next_start.max(last_end);
        let weights: Vec<f64> = (i..j)
            .map(|k| matching_key(&display[k]).len().max(1) as f64)
            .collect();
        let total: f64 = weights.iter().sum();
        let mut t = last_end;
        for w in weights {
            let len = (span_end - last_end) * w / total;
            out.push((t, t + len));
            t += len;
        }
        last_end = t;
        i = j;
    }
    out
}

#[cfg(test)]
mod tests {
    use super::*;

    fn s(v: &[&str]) -> Vec<String> {
        v.iter().map(|x| x.to_string()).collect()
    }

    fn aw(t: &str, a: f64, b: f64) -> AlignedWord {
        AlignedWord {
            text: t.into(),
            start: a,
            end: b,
        }
    }

    #[test]
    fn maps_identical_words() {
        let d = s(&["Don't", "stop!"]);
        let a = vec![aw("don't", 1.0, 1.4), aw("stop", 1.4, 2.0)];
        assert_eq!(
            map_to_display(&d, &a),
            vec![Some((1.0, 1.4)), Some((1.4, 2.0))]
        );
    }

    #[test]
    fn maps_split_and_joined_words() {
        // Aligner split "goodbye" and joined "a lot" (as it does for unspaced scripts).
        let d = s(&["goodbye", "a", "lot"]);
        let a = vec![
            aw("good", 1.0, 1.2),
            aw("bye", 1.2, 1.5),
            aw("alot", 2.0, 2.5),
        ];
        assert_eq!(
            map_to_display(&d, &a),
            vec![Some((1.0, 1.5)), Some((2.0, 2.5)), Some((2.0, 2.5))]
        );
    }

    #[test]
    fn missing_word_is_none_then_filled() {
        let d = s(&["one", "two", "three"]);
        let a = vec![aw("one", 1.0, 1.5), aw("three", 3.0, 3.5)];
        let m = map_to_display(&d, &a);
        assert_eq!(m[1], None);
        let f = fill_gaps(&d, &m, (0.0, 10.0));
        assert_eq!(f[0], (1.0, 1.5));
        assert_eq!(f[1], (1.5, 3.0));
        assert_eq!(f[2], (3.0, 3.5));
    }

    #[test]
    fn fill_keeps_order() {
        let d = s(&["a", "b"]);
        let f = fill_gaps(&d, &[Some((2.0, 2.5)), Some((1.0, 1.2))], (0.0, 5.0));
        assert!(f[1].0 >= f[0].0);
    }

    #[test]
    fn reads_engine_json() {
        let dir = tempfile::tempdir().unwrap();
        let p = dir.path().join("w.json");
        std::fs::write(
            &p,
            r#"[{"start_sample":16000,"end_sample":24000,"word":"hi","confidence":0}]"#,
        )
        .unwrap();
        let w = read_words(&p, 16_000, 10.0).unwrap();
        assert_eq!(w, vec![aw("hi", 11.0, 11.5)]);
    }
}
