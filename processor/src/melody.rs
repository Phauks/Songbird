//! The melody of a song for the notes lane and for scoring, made from the separated vocal stem.
//!
//! [`crate::pitch`] gives a pitch every 10 ms. This turns that into notes a singer can read
//! (whole semitones, start and end in seconds) plus the raw contour, and stores both as
//! `melody.json` in the song package beside the stems. The segmentation rules are our own design;
//! the thresholds are first guesses to tune against real songs.

use std::fs;
use std::path::{Path, PathBuf};
use std::thread;
use std::time::Instant;

use anyhow::{Context, Result, bail};
use serde::{Deserialize, Serialize};
use serde_json::{Value, json};

use crate::audio;
use crate::cores::Cores;
use crate::package::{BACKING_STEM, Package};
use crate::pitch::{self, PitchConfig, PitchTrack};

/// Names this tracker and its settings. Stored in each melody and as `ModelSet.pitch`, so a change
/// to the tracker or the note rules shows up in `staleSongs` (src/lib/core/updates/version.ts). Raise the
/// number whenever output would change.
pub const PITCH_TAG: &str = "pyin-songbird-2";

/// Smallest note kept, in seconds.
const MIN_NOTE: f64 = 0.10;
/// A pitch must sit this many semitones away from the current note...
const SWITCH_SEMITONES: f64 = 0.65;
/// ...for this many frames in a row (40 ms) before a new note starts.
const SWITCH_FRAMES: usize = 4;
/// Notes are placed this much earlier than the tracker finds them. On vocadito our note starts came
/// a median 31 ms after the hand-labelled ones (the 5-frame median and the frames a new pitch must
/// hold first), so bars start where the singer should start.
const NOTE_LEAD: f64 = 0.03;
/// Unvoiced gaps up to this long (consonants, breaths caught mid-word) do not end a note.
const BRIDGE_GAP: f64 = 0.05;
/// Notes at least this long are "long notes": held tones where steadiness and vibrato count.
const LONG_NOTE: f64 = 1.0;
/// A loudness dip to below this share of the peaks on both sides splits a note (a new syllable).
const DIP_RATIO: f32 = 0.6;
/// How far either side of a dip to look for those peaks, in seconds.
const DIP_REACH: f64 = 0.15;

#[derive(Clone, Debug, Serialize, Deserialize, PartialEq)]
pub struct Note {
    /// Seconds from the start of the stem (and of the original recording).
    pub start: f64,
    pub end: f64,
    /// Whole MIDI note number in the song's own tuning (see `Melody::tuning_cents`).
    pub midi: i32,
    pub long: bool,
}

#[derive(Clone, Debug, Serialize, Deserialize, PartialEq)]
pub struct Melody {
    pub version: u32,
    pub pitch_tag: String,
    /// Seconds between contour values; value `i` is at `i * hop_seconds`.
    pub hop_seconds: f64,
    /// How far the song's tuning sits from A = 440 Hz, in cents (-50 to 50). Notes are whole
    /// semitones in that tuning; the contour is in plain MIDI cents.
    pub tuning_cents: f64,
    pub notes: Vec<Note>,
    /// Pitch every hop as MIDI x 100 (6900 is A4), or 0 where nobody sings.
    pub contour: Vec<u16>,
    pub seconds_taken: f64,
    /// The backing vocals' notes (the `backing` stem, when the lead singer was split off), so the
    /// screens can draw a second singer's notes where two singers sing at once (thread "Always
    /// show who sings each line", 2026-12-06). None when the package has no backing stem.
    #[serde(default, skip_serializing_if = "Option::is_none")]
    pub backing_notes: Option<Vec<Note>>,
}

/// Weighted circular mean of each voiced frame's distance from the nearest semitone, in
/// semitones (-0.5 to 0.5). Songs recorded slightly sharp or flat would otherwise have notes
/// that sit between two lane rows.
pub fn tuning_offset(track: &PitchTrack) -> f64 {
    let (mut s, mut c) = (0.0f64, 0.0f64);
    for f in track.frames.iter().filter(|f| f.voiced) {
        let ang = std::f64::consts::TAU * (f.midi - f.midi.round());
        s += f.voiced_prob.max(0.05) * ang.sin();
        c += f.voiced_prob.max(0.05) * ang.cos();
    }
    if s == 0.0 && c == 0.0 {
        return 0.0;
    }
    s.atan2(c) / std::f64::consts::TAU
}

fn median(v: &mut [f64]) -> f64 {
    v.sort_by(f64::total_cmp);
    let n = v.len();
    if n == 0 {
        0.0
    } else if n % 2 == 1 {
        v[n / 2]
    } else {
        0.5 * (v[n / 2 - 1] + v[n / 2])
    }
}

/// Turn a pitch track into notes.
pub fn notes_from_track(track: &PitchTrack, tuning: f64) -> Vec<Note> {
    let hop = track.hop_seconds;
    let n = track.frames.len();
    // Median-smooth voiced pitch over 5 frames to drop single-frame glitches.
    let raw: Vec<Option<f64>> = track
        .frames
        .iter()
        .map(|f| f.voiced.then_some(f.midi - tuning))
        .collect();
    let smooth: Vec<Option<f64>> = (0..n)
        .map(|i| {
            raw[i]?;
            let mut w: Vec<f64> = (i.saturating_sub(2)..(i + 3).min(n))
                .filter_map(|k| raw[k])
                .collect();
            Some(median(&mut w))
        })
        .collect();

    let bridge = (BRIDGE_GAP / hop).round() as usize;
    let mut notes: Vec<(usize, usize, Vec<f64>)> = Vec::new(); // start frame, end frame (excl.), pitches
    let mut cur: Option<(usize, usize, f64, Vec<f64>)> = None; // start, last voiced, centre, pitches
    let mut pending: Vec<(usize, f64)> = Vec::new(); // frames off the current note
    let mut gap = 0usize;

    let close = |c: (usize, usize, f64, Vec<f64>), notes: &mut Vec<(usize, usize, Vec<f64>)>| {
        notes.push((c.0, c.1 + 1, c.3));
    };

    for (i, p) in smooth.iter().enumerate() {
        match (*p, cur.as_mut()) {
            (None, Some(_)) => {
                gap += 1;
                if gap > bridge {
                    close(cur.take().unwrap(), &mut notes);
                    pending.clear();
                }
            }
            (None, None) => {}
            (Some(m), None) => {
                cur = Some((i, i, m.round(), vec![m]));
                gap = 0;
            }
            (Some(m), Some(c)) => {
                gap = 0;
                if (m - c.2).abs() <= SWITCH_SEMITONES {
                    c.1 = i;
                    c.3.push(m);
                    pending.clear();
                } else {
                    pending.push((i, m));
                    // Switch once the new pitch has held, and the held frames agree on it.
                    let agree = pending.len() >= SWITCH_FRAMES && {
                        let first = pending[0].1.round();
                        pending
                            .iter()
                            .all(|&(_, q)| (q - first).abs() <= SWITCH_SEMITONES)
                    };
                    if agree {
                        let (ps, _) = pending[0];
                        let mut done = cur.take().unwrap();
                        done.1 = done.1.min(ps.saturating_sub(1)).max(done.0);
                        close(done, &mut notes);
                        let ms: Vec<f64> = pending.iter().map(|&(_, q)| q).collect();
                        cur = Some((ps, i, pending[0].1.round(), ms));
                        pending.clear();
                    } else if pending.len() >= SWITCH_FRAMES {
                        // Wandering, not a new note: keep only the latest frames, and the voice still
                        // sings this note (a slide or wide vibrato), so the bar keeps going.
                        pending.remove(0);
                        c.1 = i;
                    }
                }
            }
        }
    }
    if let Some(c) = cur.take() {
        close(c, &mut notes);
    }

    // Same-pitch syllables sung legato come out as one note; split them where loudness dips.
    let level: Vec<f32> = track.frames.iter().map(|f| f.rms).collect();
    let notes: Vec<(usize, usize, Vec<f64>)> = notes
        .into_iter()
        .flat_map(|(s, e, _)| {
            // Each piece takes the pitches of its own frames (gaps bridged inside a note have none).
            split_at_dips(&level, s, e, (MIN_NOTE / hop).round() as usize)
                .into_iter()
                .map(|(a, b)| {
                    (
                        a,
                        b,
                        smooth[a..b].iter().flatten().copied().collect::<Vec<f64>>(),
                    )
                })
                .filter(|(_, _, ps)| !ps.is_empty())
                .collect::<Vec<_>>()
        })
        .collect();

    let min_len = (MIN_NOTE / hop).round() as usize;
    let mut notes: Vec<(usize, usize, Vec<f64>)> = notes
        .into_iter()
        .filter(|(s, e, _)| e - s >= min_len)
        .collect();
    let fills = uncovered_runs(&smooth, &notes, min_len);
    notes.extend(fills);
    notes.sort_by_key(|n| n.0);

    notes
        .into_iter()
        .map(|(s, e, mut ps)| {
            let start = (s as f64 * hop - NOTE_LEAD).max(0.0);
            let end = e as f64 * hop - NOTE_LEAD;
            Note {
                start: (start * 1000.0).round() / 1000.0,
                end: (end * 1000.0).round() / 1000.0,
                midi: median(&mut ps).round() as i32,
                long: end - start >= LONG_NOTE,
            }
        })
        .collect()
}

/// Sung stretches that no note covers, at least `min_len` frames long, as notes at their middle
/// pitch. The rules above leave out a voice that slides or wavers without settling on a pitch:
/// on vocadito, 28% of the hand-labelled notes had no bar, and 95% of those were sung stretches the
/// tracker had heard. Without this the lane shows nothing where the singer sings.
fn uncovered_runs(
    smooth: &[Option<f64>],
    notes: &[(usize, usize, Vec<f64>)],
    min_len: usize,
) -> Vec<(usize, usize, Vec<f64>)> {
    let mut covered = vec![false; smooth.len()];
    for (s, e, _) in notes {
        covered[*s..(*e).min(smooth.len())].fill(true);
    }
    let mut out = Vec::new();
    let mut start: Option<usize> = None;
    for i in 0..=smooth.len() {
        let free = i < smooth.len() && smooth[i].is_some() && !covered[i];
        match (free, start) {
            (true, None) => start = Some(i),
            (false, Some(s)) => {
                if i - s >= min_len {
                    out.push((s, i, smooth[s..i].iter().flatten().copied().collect()));
                }
                start = None;
            }
            _ => {}
        }
    }
    out
}

/// Frames `s..e` cut where loudness dips: a local minimum below `DIP_RATIO` of the quieter of
/// the loudest points on each side (within `DIP_REACH` seconds). Pieces shorter than `min_len`
/// frames are not made.
fn split_at_dips(level: &[f32], s: usize, e: usize, min_len: usize) -> Vec<(usize, usize)> {
    let reach = (DIP_REACH / 0.01) as usize;
    // Smooth over 3 frames.
    let sm: Vec<f32> = (s..e)
        .map(|i| {
            let lo = i.saturating_sub(1).max(s);
            let hi = (i + 2).min(e);
            level[lo..hi].iter().sum::<f32>() / (hi - lo) as f32
        })
        .collect();
    let mut cuts = Vec::new();
    let mut last = 0usize;
    for k in 1..sm.len().saturating_sub(1) {
        if !(sm[k] < sm[k - 1] && sm[k] <= sm[k + 1]) {
            continue;
        }
        let left = sm[k.saturating_sub(reach)..k]
            .iter()
            .cloned()
            .fold(0.0, f32::max);
        let right = sm[k + 1..(k + 1 + reach).min(sm.len())]
            .iter()
            .cloned()
            .fold(0.0, f32::max);
        if sm[k] < DIP_RATIO * left.min(right) && k - last >= min_len && sm.len() - k >= min_len {
            cuts.push(k);
            last = k;
        }
    }
    let mut out = Vec::new();
    let mut a = s;
    for k in cuts {
        out.push((a, s + k));
        a = s + k;
    }
    out.push((a, e));
    out
}

pub fn melody_from_track(track: &PitchTrack, seconds_taken: f64) -> Melody {
    let tuning = tuning_offset(track);
    Melody {
        version: 1,
        pitch_tag: PITCH_TAG.to_string(),
        hop_seconds: track.hop_seconds,
        tuning_cents: (tuning * 1000.0).round() / 10.0,
        notes: notes_from_track(track, tuning),
        contour: track
            .frames
            .iter()
            .map(|f| {
                if f.voiced {
                    (f.midi * 100.0).round().clamp(1.0, 12_799.0) as u16
                } else {
                    0
                }
            })
            .collect(),
        seconds_taken,
        backing_notes: None,
    }
}

/// Track a vocal file and build its melody.
pub fn melody_of_file(path: &Path) -> Result<Melody> {
    let started = Instant::now();
    let track = track_file(path)?;
    Ok(melody_from_track(&track, started.elapsed().as_secs_f64()))
}

/// The pitch track of a vocal file.
fn track_file(path: &Path) -> Result<PitchTrack> {
    let pcm = if path
        .extension()
        .is_some_and(|e| e.eq_ignore_ascii_case("wav"))
    {
        audio::read_wav(path)?
    } else {
        audio::decode(path)?
    };
    Ok(pitch::track(&pcm, &PitchConfig::default()))
}

/// Make (or read from the package) `melody.json` for a stem package folder. Uses its `vocals`
/// stem, and its `backing` stem for `backing_notes` when it has one. Cached by `PITCH_TAG`, like
/// stems are cached by model tag.
pub fn melody_for_package(
    dir: &Path,
    force: bool,
    cores: &Cores,
    mut progress: impl FnMut(&str, Value),
) -> Result<(Melody, PathBuf)> {
    let out = dir.join("melody.json");
    let meta = dir.join("package.json");
    let pkg: Package = serde_json::from_str(
        &fs::read_to_string(&meta).with_context(|| format!("read {}", meta.display()))?,
    )?;
    let backing = pkg.stems.get(BACKING_STEM);
    if !force
        && out.exists()
        && let Ok(m) = serde_json::from_str::<Melody>(&fs::read_to_string(&out)?)
        && m.pitch_tag == PITCH_TAG
        && m.backing_notes.is_some() == backing.is_some()
    {
        progress("cached", json!({ "path": out }));
        return Ok((m, out));
    }
    let Some(file) = pkg.stems.get("vocals") else {
        bail!("package {} has no vocals stem", dir.display());
    };
    progress("pitch", json!({ "stem": file }));
    if let Some(file) = backing {
        progress("pitch", json!({ "stem": file }));
    }
    // The two stems are tracked at the same time: each is one thread's work, so together they
    // take as long as the slower one. With the cheaper path search (pitch.rs) the melody of a
    // 4 min 23 s song went from 7.2 s to 2.6 s (measured 2026-12-11 on a rented machine,
    // docs/rented-gpu.md, "The steps after separation").
    let (lead, backing_track) = thread::scope(|s| {
        let backing = backing.map(|file| {
            s.spawn(move || {
                let _core = cores.when_free();
                track_file(&dir.join(file))
            })
        });
        let lead = {
            let _core = cores.when_free();
            melody_of_file(&dir.join(file))
        };
        let backing = backing.map(|h| {
            h.join()
                .unwrap_or_else(|_| bail!("tracking the backing vocals stopped"))
        });
        (lead, backing)
    });
    let mut melody = lead?;
    if let Some(track) = backing_track {
        // In the lead's tuning, so both sets of notes sit on one scale.
        melody.backing_notes = Some(notes_from_track(&track?, melody.tuning_cents / 100.0));
    }
    let tmp = dir.join("melody.json.tmp");
    fs::write(&tmp, serde_json::to_vec(&melody)?)?;
    fs::rename(&tmp, &out)?;
    Ok((melody, out))
}

#[cfg(test)]
mod tests {
    use super::*;
    use crate::pitch::PitchFrame;

    fn track_of(parts: &[(Option<f64>, usize)]) -> PitchTrack {
        let mut frames = Vec::new();
        for &(m, n) in parts {
            for _ in 0..n {
                frames.push(PitchFrame {
                    midi: m.unwrap_or(60.0),
                    voiced: m.is_some(),
                    voiced_prob: if m.is_some() { 0.9 } else { 0.0 },
                    rms: if m.is_some() { 0.1 } else { 0.0 },
                });
            }
        }
        PitchTrack {
            hop_seconds: 0.01,
            frames,
        }
    }

    #[test]
    fn steady_pitches_become_notes_with_times() {
        let t = track_of(&[
            (None, 10),
            (Some(60.1), 50),
            (Some(62.0), 30),
            (None, 20),
            (Some(64.0), 120),
        ]);
        let notes = notes_from_track(&t, 0.0);
        let got: Vec<(f64, f64, i32, bool)> = notes
            .iter()
            .map(|n| (n.start, n.end, n.midi, n.long))
            .collect();
        // Each note starts NOTE_LEAD (30 ms) before the tracker hears it.
        assert_eq!(
            got,
            vec![
                (0.07, 0.57, 60, false),
                (0.57, 0.87, 62, false),
                (1.07, 2.27, 64, true)
            ]
        );
    }

    #[test]
    fn vibrato_and_short_glitches_stay_one_note() {
        // +-40 cent vibrato at 6 Hz, plus a 2-frame octave glitch and a 3-frame unvoiced gap.
        let mut parts = Vec::new();
        for i in 0..150 {
            let v = 0.4 * (std::f64::consts::TAU * 6.0 * i as f64 * 0.01).sin();
            parts.push((Some(67.0 + v), 1));
            if i == 70 {
                parts.push((Some(79.0), 2));
                parts.push((None, 3));
            }
        }
        let mut t = track_of(&parts);
        // The gap is a breathy consonant: unvoiced but not silent, so it is no syllable break.
        for f in &mut t.frames {
            f.rms = 0.1;
        }
        let notes = notes_from_track(&t, 0.0);
        assert_eq!(notes.len(), 1, "{notes:?}");
        assert_eq!(notes[0].midi, 67);
        assert!(notes[0].long);
    }

    #[test]
    fn tuning_offset_is_found_and_applied() {
        // A song 30 cents sharp: pitches at 60.3 and 62.3.
        let t = track_of(&[(Some(60.3), 60), (None, 10), (Some(62.3), 60)]);
        let tuning = tuning_offset(&t);
        assert!((tuning - 0.3).abs() < 1e-6);
        let m = melody_from_track(&t, 0.0);
        assert_eq!(m.tuning_cents, 30.0);
        assert_eq!(
            m.notes.iter().map(|n| n.midi).collect::<Vec<_>>(),
            vec![60, 62]
        );
        assert_eq!(m.contour[0], 6030);
        assert_eq!(m.contour[65], 0);
    }

    #[test]
    fn a_loudness_dip_splits_repeated_syllables_on_one_pitch() {
        // Three syllables on E4, sung legato: pitch never breaks, loudness dips between them.
        let mut t = track_of(&[(Some(64.0), 90)]);
        for (i, f) in t.frames.iter_mut().enumerate() {
            f.rms = if (28..32).contains(&i) || (58..62).contains(&i) {
                0.03
            } else {
                0.1
            };
        }
        let notes = notes_from_track(&t, 0.0);
        assert_eq!(notes.len(), 3, "{notes:?}");
        assert!(notes.iter().all(|n| n.midi == 64));
    }

    #[test]
    fn a_dip_after_a_bridged_gap_does_not_break_the_split() {
        // Regression: a note with a bridged unvoiced gap, then a loudness dip late in the note.
        // Pieces used to index the note's voiced pitches by frame and could run past their end.
        let mut t = track_of(&[(Some(62.0), 30), (None, 4), (Some(62.0), 60)]);
        for (i, f) in t.frames.iter_mut().enumerate() {
            f.rms = if (70..74).contains(&i) { 0.02 } else { 0.1 };
        }
        let notes = notes_from_track(&t, 0.0);
        assert_eq!(notes.len(), 2, "{notes:?}");
        assert!(notes.iter().all(|n| n.midi == 62));
    }

    #[test]
    fn notes_shorter_than_the_minimum_are_dropped() {
        let t = track_of(&[(Some(60.0), 8), (None, 30), (Some(65.0), 40)]);
        let notes = notes_from_track(&t, 0.0);
        assert_eq!(notes.len(), 1);
        assert_eq!(notes[0].midi, 65);
    }

    #[test]
    fn a_voice_that_slides_without_settling_still_gets_a_bar() {
        // A held 60, then a slow climb that never holds one pitch for 40 ms: before, the lane
        // showed nothing under the climb.
        let mut parts: Vec<(Option<f64>, usize)> = vec![(Some(60.0), 30)];
        for k in 0..20 {
            parts.push((Some(61.0 + f64::from(k) * 0.4), 2));
        }
        let t = track_of(&parts);
        let notes = notes_from_track(&t, 0.0);
        let covered = |at: f64| notes.iter().any(|n| n.start <= at && at < n.end);
        for k in 0..14 {
            assert!(
                covered(0.3 + f64::from(k) * 0.025),
                "no bar at {k}: {notes:?}"
            );
        }
    }

    #[test]
    fn a_wav_round_trip_through_the_tracker_gives_the_tune() {
        // End to end: synthesised "sung" notes written as a 44.1 kHz stereo WAV.
        let rate = 44_100u32;
        let tune = [(57.0, 0.6), (0.0, 0.2), (60.0, 0.5), (64.0, 0.8)];
        let mut ch = Vec::new();
        let mut phase = 0f64;
        for &(m, secs) in &tune {
            let n = (secs * f64::from(rate)) as usize;
            for _ in 0..n {
                if m > 0.0 {
                    phase += std::f64::consts::TAU * pitch::midi_to_hz(m) / f64::from(rate);
                    ch.push((0.2 * phase.sin() + 0.08 * (2.0 * phase).sin()) as f32);
                } else {
                    ch.push(0.0);
                }
            }
        }
        let dir = tempfile::tempdir().unwrap();
        let path = dir.path().join("vocals.wav");
        audio::write_wav(
            &path,
            &crate::audio::Pcm {
                rate,
                channels: vec![ch.clone(), ch],
            },
        )
        .unwrap();
        let m = melody_of_file(&path).unwrap();
        let got: Vec<i32> = m.notes.iter().map(|n| n.midi).collect();
        assert_eq!(got, vec![57, 60, 64]);
        assert!((m.notes[0].start - 0.0).abs() < 0.05);
        assert!((m.notes[1].start - 0.8).abs() < 0.05, "{:?}", m.notes);
        assert!((m.notes[2].end - 2.1).abs() < 0.05, "{:?}", m.notes);
    }

    /// A sung tone at `midi` for `secs` seconds, as a 44.1 kHz stereo WAV.
    fn tone_wav(path: &Path, midi: f64, secs: f64) {
        let rate = 44_100u32;
        let ch: Vec<f32> = (0..(secs * f64::from(rate)) as usize)
            .map(|i| {
                let p =
                    std::f64::consts::TAU * pitch::midi_to_hz(midi) * i as f64 / f64::from(rate);
                (0.2 * p.sin() + 0.08 * (2.0 * p).sin()) as f32
            })
            .collect();
        audio::write_wav(
            path,
            &crate::audio::Pcm {
                rate,
                channels: vec![ch.clone(), ch],
            },
        )
        .unwrap();
    }

    #[test]
    fn a_package_with_backing_vocals_gets_their_notes_too() {
        let dir = tempfile::tempdir().unwrap();
        tone_wav(&dir.path().join("vocals.wav"), 55.0, 1.0);
        tone_wav(&dir.path().join("backing.wav"), 64.0, 1.0);
        let stems = |names: &[&str]| -> serde_json::Value {
            names
                .iter()
                .map(|n| (n.to_string(), json!(format!("{n}.wav"))))
                .collect::<serde_json::Map<_, _>>()
                .into()
        };
        let pkg = |names: &[&str]| {
            json!({ "input_sha256": "x", "model": "m", "model_tag": "m", "input_rate": 44100, "input_frames": 44100,
                "rate": 44100, "frames": 44100, "seconds": 1.0, "start_offset_seconds": 0.0, "stems": stems(names),
                "length_fix_frames": {}, "backend": "cpu", "seconds_taken": 0.0 })
        };
        fs::write(
            dir.path().join("package.json"),
            pkg(&["vocals"]).to_string(),
        )
        .unwrap();
        let (alone, _) = melody_for_package(dir.path(), false, &Cores::new(2), |_, _| {}).unwrap();
        assert_eq!(alone.backing_notes, None);
        // Once the package has a backing stem, the cached file is made again with its notes.
        fs::write(
            dir.path().join("package.json"),
            pkg(&["vocals", "backing"]).to_string(),
        )
        .unwrap();
        let (m, _) = melody_for_package(dir.path(), false, &Cores::new(2), |_, _| {}).unwrap();
        assert_eq!(m.notes.iter().map(|n| n.midi).collect::<Vec<_>>(), [55]);
        let back = m.backing_notes.unwrap();
        assert_eq!(back.iter().map(|n| n.midi).collect::<Vec<_>>(), [64]);
    }
}
