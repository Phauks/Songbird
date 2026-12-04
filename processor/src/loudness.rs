//! How loud a song is, measured once while it is prepared, so the stage can play every song at
//! about the same level (Trevor, 2026-12-03: "volume normalization sounds useful", and every audio
//! processing step can be switched off).
//!
//! The measurement is ITU-R BS.1770 / EBU R128 integrated loudness, loudness range and true peak,
//! from the `ebur128` crate (a Rust port of libebur128, https://docs.rs/crate/ebur128). It runs on
//! the sum of the package's stems, which is what the stage plays with every fader at full. The
//! result is stored as `loudness.json` beside the stems; the gain rule that uses it lives in
//! `src/lib/core/sound/sound.ts`.

use std::fs;
use std::path::{Path, PathBuf};
use std::time::Instant;

use anyhow::{Context, Result, anyhow, bail};
use ebur128::{EbuR128, Mode};
use serde::{Deserialize, Serialize};
use serde_json::{Value, json};

use crate::audio::{self, Pcm};
use crate::package::Package;

/// Names this measurement. Raise it whenever the numbers would change, so packages are measured again.
pub const LOUDNESS_TAG: &str = "ebur128-bs1770-1";

/// Frames handed to the meter at a time (one second at 44.1 kHz), to keep slices small.
const CHUNK: usize = 44_100;

#[derive(Clone, Debug, Serialize, Deserialize, PartialEq)]
pub struct Loudness {
    pub version: u32,
    pub loudness_tag: String,
    /// Integrated loudness in LUFS; `None` for silence (the meter reports minus infinity).
    pub integrated_lufs: Option<f64>,
    /// Highest true peak over all channels in dBTP (4x oversampled); `None` for silence.
    pub true_peak_dbtp: Option<f64>,
    /// Loudness range in LU (EBU Tech 3342).
    pub loudness_range_lu: Option<f64>,
    /// What was measured: "stems" (their sum) or "file".
    pub source: String,
    pub seconds: f64,
    pub seconds_taken: f64,
}

/// Measures a block of audio (any rate, one or more channels).
pub fn measure(pcm: &Pcm) -> Result<(Option<f64>, Option<f64>, Option<f64>)> {
    let channels = pcm.channels.len();
    if channels == 0 {
        bail!("no audio to measure");
    }
    let mut meter = EbuR128::new(
        u32::try_from(channels)?,
        pcm.rate,
        Mode::I | Mode::LRA | Mode::TRUE_PEAK,
    )
    .map_err(|e| anyhow!("loudness meter: {e:?}"))?;
    let frames = pcm.frames();
    let mut at = 0;
    while at < frames {
        let end = (at + CHUNK).min(frames);
        let block: Vec<&[f32]> = pcm.channels.iter().map(|c| &c[at..end]).collect();
        meter
            .add_frames_planar_f32(&block)
            .map_err(|e| anyhow!("loudness meter: {e:?}"))?;
        at = end;
    }
    let integrated = meter
        .loudness_global()
        .map_err(|e| anyhow!("loudness meter: {e:?}"))?;
    let range = meter
        .loudness_range()
        .map_err(|e| anyhow!("loudness meter: {e:?}"))?;
    let mut peak = 0.0f64;
    for c in 0..channels {
        let p = meter
            .true_peak(u32::try_from(c)?)
            .map_err(|e| anyhow!("loudness meter: {e:?}"))?;
        peak = peak.max(p);
    }
    let finite = |v: f64| v.is_finite().then_some(v);
    let peak_db = (peak > 0.0).then(|| 20.0 * peak.log10());
    // Silence has no loudness, so its range (which the meter reports as 0) means nothing either.
    let integrated = finite(integrated);
    let range = integrated.and(finite(range));
    Ok((integrated, peak_db, range))
}

/// Adds stems sample by sample. All must share rate, channel count and length, which separation
/// already guarantees (`package::separate` fits every stem to the input's length).
pub fn sum_stems(stems: &[Pcm]) -> Result<Pcm> {
    let Some(first) = stems.first() else {
        bail!("no stems to add up");
    };
    let mut sum = first.clone();
    for stem in &stems[1..] {
        if stem.rate != sum.rate
            || stem.channels.len() != sum.channels.len()
            || stem.frames() != sum.frames()
        {
            bail!(
                "stems differ: {} Hz x {} ch x {} frames against {} Hz x {} ch x {} frames",
                stem.rate,
                stem.channels.len(),
                stem.frames(),
                sum.rate,
                sum.channels.len(),
                sum.frames()
            );
        }
        for (out, add) in sum.channels.iter_mut().zip(&stem.channels) {
            for (o, a) in out.iter_mut().zip(add) {
                *o += a;
            }
        }
    }
    Ok(sum)
}

fn loudness_of(pcm: &Pcm, source: &str, started: Instant) -> Result<Loudness> {
    let (integrated_lufs, true_peak_dbtp, loudness_range_lu) = measure(pcm)?;
    Ok(Loudness {
        version: 1,
        loudness_tag: LOUDNESS_TAG.to_string(),
        integrated_lufs,
        true_peak_dbtp,
        loudness_range_lu,
        source: source.to_string(),
        seconds: pcm.seconds(),
        seconds_taken: started.elapsed().as_secs_f64(),
    })
}

/// Measures any audio file the processor can decode, without storing anything.
pub fn loudness_of_file(path: &Path) -> Result<Loudness> {
    let started = Instant::now();
    let pcm = audio::decode(path)?;
    loudness_of(&pcm, "file", started)
}

/// Makes (or reads back) `loudness.json` for a stem package folder from the sum of its stems.
/// Cached by `LOUDNESS_TAG`, like the melody is cached by its pitch tag.
pub fn loudness_for_package(
    dir: &Path,
    force: bool,
    mut progress: impl FnMut(&str, Value),
) -> Result<(Loudness, PathBuf)> {
    let out = dir.join("loudness.json");
    if !force
        && out.exists()
        && let Ok(l) = serde_json::from_str::<Loudness>(&fs::read_to_string(&out)?)
        && l.loudness_tag == LOUDNESS_TAG
    {
        progress("cached", json!({ "path": out }));
        return Ok((l, out));
    }
    let started = Instant::now();
    let meta = dir.join("package.json");
    let pkg: Package = serde_json::from_str(
        &fs::read_to_string(&meta).with_context(|| format!("read {}", meta.display()))?,
    )?;
    if pkg.stems.is_empty() {
        bail!("package {} has no stems", dir.display());
    }
    progress("loudness", json!({ "stems": pkg.stems.len() }));
    let stems = pkg
        .stems
        .values()
        .map(|file| audio::read_wav(&dir.join(file)))
        .collect::<Result<Vec<_>>>()?;
    let loudness = loudness_of(&sum_stems(&stems)?, "stems", started)?;
    let tmp = dir.join("loudness.json.tmp");
    fs::write(&tmp, serde_json::to_vec(&loudness)?)?;
    fs::rename(&tmp, &out)?;
    Ok((loudness, out))
}

#[cfg(test)]
mod tests {
    use super::*;

    /// A 1 kHz sine in every channel at `amplitude`, `seconds` long.
    fn sine(rate: u32, channels: usize, amplitude: f32, seconds: f64) -> Pcm {
        let frames = (f64::from(rate) * seconds) as usize;
        let wave: Vec<f32> = (0..frames)
            .map(|i| {
                amplitude * (2.0 * std::f32::consts::PI * 1000.0 * i as f32 / rate as f32).sin()
            })
            .collect();
        Pcm {
            rate,
            channels: vec![wave; channels],
        }
    }

    #[test]
    fn full_scale_sine_in_one_channel_reads_minus_three() {
        // BS.1770: a 0 dBFS 1 kHz sine in one front channel reads -3.01 LKFS.
        let (lufs, peak, _) = measure(&sine(48_000, 1, 1.0, 5.0)).unwrap();
        assert!((lufs.unwrap() + 3.01).abs() < 0.1, "{lufs:?}");
        assert!(peak.unwrap().abs() < 0.2, "{peak:?}");
    }

    #[test]
    fn stereo_sine_at_minus_twenty_reads_minus_twenty() {
        // Two channels add 3 dB, so a stereo sine with peaks at -20 dBFS reads -20 LUFS.
        let (lufs, peak, range) = measure(&sine(44_100, 2, 0.1, 10.0)).unwrap();
        assert!((lufs.unwrap() + 20.0).abs() < 0.1, "{lufs:?}");
        assert!((peak.unwrap() + 20.0).abs() < 0.2, "{peak:?}");
        assert!(
            range.unwrap() < 0.5,
            "a steady tone has no loudness range: {range:?}"
        );
    }

    #[test]
    fn silence_has_no_loudness() {
        let pcm = Pcm {
            rate: 44_100,
            channels: vec![vec![0.0; 44_100 * 3]; 2],
        };
        assert_eq!(measure(&pcm).unwrap(), (None, None, None));
    }

    #[test]
    fn stems_add_up_and_must_match() {
        let a = sine(44_100, 2, 0.1, 1.0);
        let sum = sum_stems(&[a.clone(), a.clone()]).unwrap();
        assert!((sum.channels[0][10] - 2.0 * a.channels[0][10]).abs() < 1e-6);
        let short = sine(44_100, 2, 0.1, 0.5);
        assert!(sum_stems(&[a, short]).is_err());
    }

    #[test]
    fn package_loudness_is_stored_and_cached() {
        let dir = tempfile::tempdir().unwrap();
        // Two stems that each hold half the song: together a stereo sine peaking at -20 dBFS.
        let half = sine(44_100, 2, 0.05, 6.0);
        audio::write_wav(&dir.path().join("vocals.wav"), &half).unwrap();
        audio::write_wav(&dir.path().join("other.wav"), &half).unwrap();
        let pkg = json!({
            "input_sha256": "0".repeat(64), "model": "htdemucs", "model_tag": "t",
            "input_rate": 44_100, "input_frames": half.frames(), "rate": 44_100,
            "frames": half.frames(), "seconds": half.seconds(), "start_offset_seconds": 0.0,
            "stems": { "vocals": "vocals.wav", "other": "other.wav" },
            "length_fix_frames": {}, "backend": "cpu", "seconds_taken": 0.0,
        });
        fs::write(dir.path().join("package.json"), pkg.to_string()).unwrap();

        let mut stages = Vec::new();
        let (l, path) =
            loudness_for_package(dir.path(), false, |s, _| stages.push(s.to_string())).unwrap();
        assert_eq!(stages, ["loudness"]);
        assert_eq!(l.source, "stems");
        assert!((l.integrated_lufs.unwrap() + 20.0).abs() < 0.1, "{l:?}");
        assert!(path.exists());

        let mut again = Vec::new();
        let (cached, _) =
            loudness_for_package(dir.path(), false, |s, _| again.push(s.to_string())).unwrap();
        assert_eq!(again, ["cached"]);
        assert_eq!(cached, l);
    }
}
