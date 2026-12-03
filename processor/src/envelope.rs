//! Stem loudness envelopes for the stage visuals: how loud each stem is, 30 times a second,
//! measured once when a song is prepared. The stage reads `envelopes.json` and moves its
//! visualizers with it, so drawing costs almost nothing and stays in step with the song.
//!
//! Each value is the stem's RMS level in decibels, mapped so the stem's own loud parts (its 98th
//! percentile) sit near the top and anything 48 dB below that is 0. Scaling per stem is our own
//! choice: a quiet bass line still moves the picture.

use std::fs;
use std::path::{Path, PathBuf};

use anyhow::{Context, Result, bail};
use serde::{Deserialize, Serialize};

use crate::audio::{self, Pcm};
use crate::package::Package;

/// Changes when the measurement changes, so packages made before are measured again.
pub const ENVELOPE_TAG: &str = "rms-db-30fps-1";
pub const FPS: u32 = 30;
/// Range below the stem's loud level that still shows, in dB.
const RANGE_DB: f32 = 48.0;
/// Where the loud level lands on the 0 to 255 scale, leaving headroom for peaks.
const TOP: f32 = 230.0;

#[derive(Debug, Serialize, Deserialize, Clone, PartialEq)]
pub struct Envelopes {
    pub version: u32,
    pub tag: String,
    pub fps: u32,
    /// Stem name to one value (0 to 255) per frame.
    pub stems: std::collections::BTreeMap<String, Vec<u8>>,
}

/// RMS of the channels mixed to mono, one value per 1/`fps` second.
pub fn rms_frames(pcm: &Pcm, fps: u32) -> Vec<f32> {
    let hop = (pcm.rate / fps).max(1) as usize;
    let frames = pcm.frames();
    let channels = pcm.channels.len().max(1) as f32;
    (0..frames.div_ceil(hop))
        .map(|i| {
            let (start, end) = (i * hop, ((i + 1) * hop).min(frames));
            let mut sum = 0.0f64;
            for k in start..end {
                let s: f32 = pcm.channels.iter().map(|c| c[k]).sum::<f32>() / channels;
                sum += f64::from(s * s);
            }
            ((sum / (end - start).max(1) as f64).sqrt()) as f32
        })
        .collect()
}

/// Maps RMS values to 0 to 255 on a decibel scale relative to the stem's own loud parts.
pub fn to_levels(rms: &[f32]) -> Vec<u8> {
    let db: Vec<f32> = rms.iter().map(|&r| 20.0 * r.max(1e-6).log10()).collect();
    let mut sorted: Vec<f32> = db.iter().copied().filter(|&d| d > -100.0).collect();
    if sorted.is_empty() {
        return vec![0; rms.len()];
    }
    sorted.sort_by(f32::total_cmp);
    let loud = sorted[((sorted.len() - 1) as f32 * 0.98) as usize];
    // Silence stays dark even in a stem that is quiet throughout.
    let floor = (loud - RANGE_DB).max(-70.0);
    db.iter()
        .map(|&d| {
            (((d - floor) / (loud - floor).max(1.0)) * TOP)
                .clamp(0.0, 255.0)
                .round() as u8
        })
        .collect()
}

pub fn envelopes_of(stems: &[(String, Pcm)]) -> Envelopes {
    Envelopes {
        version: 1,
        tag: ENVELOPE_TAG.to_string(),
        fps: FPS,
        stems: stems
            .iter()
            .map(|(name, pcm)| (name.clone(), to_levels(&rms_frames(pcm, FPS))))
            .collect(),
    }
}

/// Make (or read from the package) `envelopes.json` for a stem package folder.
pub fn envelopes_for_package(dir: &Path, force: bool) -> Result<(Envelopes, PathBuf)> {
    let out = dir.join("envelopes.json");
    if !force
        && out.exists()
        && let Ok(e) = serde_json::from_str::<Envelopes>(&fs::read_to_string(&out)?)
        && e.tag == ENVELOPE_TAG
    {
        return Ok((e, out));
    }
    let meta = dir.join("package.json");
    let pkg: Package = serde_json::from_str(
        &fs::read_to_string(&meta).with_context(|| format!("read {}", meta.display()))?,
    )?;
    if pkg.stems.is_empty() {
        bail!("package {} has no stems", dir.display());
    }
    let mut stems = Vec::new();
    for (name, file) in &pkg.stems {
        stems.push((name.clone(), audio::read_wav(&dir.join(file))?));
    }
    let env = envelopes_of(&stems);
    let tmp = dir.join("envelopes.json.tmp");
    fs::write(&tmp, serde_json::to_vec(&env)?)?;
    fs::rename(&tmp, &out)?;
    Ok((env, out))
}

#[cfg(test)]
mod tests {
    use super::*;

    fn tone(rate: u32, parts: &[(f32, f32)]) -> Pcm {
        let mut samples = Vec::new();
        for &(seconds, amp) in parts {
            for i in 0..(seconds * rate as f32) as usize {
                samples.push(amp * (i as f32 * 440.0 * std::f32::consts::TAU / rate as f32).sin());
            }
        }
        Pcm {
            rate,
            channels: vec![samples.clone(), samples],
        }
    }

    #[test]
    fn loud_parts_read_high_and_silence_reads_zero() {
        let pcm = tone(44_100, &[(1.0, 0.0), (1.0, 0.5), (1.0, 0.05)]);
        let levels = to_levels(&rms_frames(&pcm, FPS));
        assert_eq!(levels.len(), 90);
        assert_eq!(levels[10], 0, "silence");
        assert!(levels[45] >= 220, "loud part {}", levels[45]);
        let quiet = levels[75];
        assert!(
            quiet > 100 && quiet < 200,
            "20 dB down sits in between: {quiet}"
        );
    }

    #[test]
    fn a_quiet_stem_still_moves() {
        let pcm = tone(44_100, &[(1.0, 0.0), (1.0, 0.01)]);
        let levels = to_levels(&rms_frames(&pcm, FPS));
        assert!(levels[45] >= 220);
        assert!(levels[5] < 40, "silence stays low: {}", levels[5]);
    }

    #[test]
    fn all_silent_is_all_zero() {
        let pcm = tone(44_100, &[(1.0, 0.0)]);
        assert!(to_levels(&rms_frames(&pcm, FPS)).iter().all(|&v| v == 0));
    }

    #[test]
    fn writes_and_reuses_the_package_file() {
        let dir = tempfile::tempdir().unwrap();
        let pcm = tone(44_100, &[(0.5, 0.3)]);
        audio::write_wav(&dir.path().join("bass.wav"), &pcm).unwrap();
        let pkg = serde_json::json!({
            "input_sha256": "x", "model": "m", "model_tag": "t", "input_rate": 44100, "input_frames": 22050,
            "rate": 44100, "frames": 22050, "seconds": 0.5, "start_offset_seconds": 0.0,
            "stems": { "bass": "bass.wav" }, "length_fix_frames": {}, "backend": "cpu", "seconds_taken": 0.0
        });
        fs::write(dir.path().join("package.json"), pkg.to_string()).unwrap();
        let (env, path) = envelopes_for_package(dir.path(), false).unwrap();
        assert_eq!(env.stems["bass"].len(), 15);
        assert!(path.exists());
        let (again, _) = envelopes_for_package(dir.path(), false).unwrap();
        assert_eq!(again, env);
    }
}
