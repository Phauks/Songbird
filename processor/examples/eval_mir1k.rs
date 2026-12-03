//! Accuracy check for the pitch tracker on karaoke singing with backing music.
//!
//! Data: MIR-1K (Hsu and Jang, 2010; http://mirlab.org/dataset/public/), karaoke clips with the
//! backing on the left channel, the voice on the right, and hand-labelled pitch in semitones
//! every 20 ms (first frame centred at 20 ms). Three ways to run it:
//!
//!   cargo run --release --example eval_mir1k -- DIR vocal         # the clean voice (best case)
//!   cargo run --release --example eval_mir1k -- DIR mix           # voice + backing, no separation (worst case)
//!   cargo run --release --example eval_mir1k -- DIR stems STEMDIR # HT-Demucs vocal stems (the real case)
//!
//! DIR holds Wavfile/<id>.wav and PitchLabel/<id>.pv. Scores as in eval_vocadito.rs.
//! A measuring tool only; it is not part of the app.

use std::fs;
use std::path::Path;

use songbird_processor::audio::{self, Pcm};
use songbird_processor::pitch;

fn main() {
    let args: Vec<String> = std::env::args().collect();
    let root = Path::new(&args[1]);
    let mode = args.get(2).map(String::as_str).unwrap_or("vocal");
    let (mut rv, mut rp, mut rc, mut vh, mut un, mut fa) =
        (0usize, 0usize, 0usize, 0usize, 0usize, 0usize);
    let mut ids: Vec<String> = fs::read_dir(root.join("PitchLabel"))
        .expect("PitchLabel folder")
        .filter_map(|e| e.ok()?.path().file_stem()?.to_str().map(String::from))
        .collect();
    ids.sort();
    let mut used = 0;
    for id in &ids {
        let pcm = match mode {
            "stems" => {
                let p = Path::new(&args[3]).join(format!("{id}.wav"));
                if !p.exists() {
                    continue;
                }
                audio::read_wav(&p).expect("stem")
            }
            _ => {
                let raw = audio::read_wav(&root.join(format!("Wavfile/{id}.wav"))).expect("clip");
                let ch = if mode == "vocal" {
                    raw.channels[1].clone()
                } else {
                    raw.channels[0]
                        .iter()
                        .zip(&raw.channels[1])
                        .map(|(a, b)| 0.5 * (a + b))
                        .collect()
                };
                Pcm {
                    rate: raw.rate,
                    channels: vec![ch],
                }
            }
        };
        used += 1;
        let track = pitch::track(&pcm, &pitch::PitchConfig::default());
        let labels =
            fs::read_to_string(root.join(format!("PitchLabel/{id}.pv"))).unwrap_or_default();
        for (k, line) in labels.lines().enumerate() {
            let Ok(semis) = line.trim().parse::<f64>() else {
                continue;
            };
            let t = 0.02 + 0.02 * k as f64;
            let Some(fr) = track.frames.get((t / track.hop_seconds).round() as usize) else {
                continue;
            };
            if semis > 0.0 {
                rv += 1;
                let c = (fr.midi - semis) * 100.0;
                if c.abs() <= 50.0 {
                    rp += 1;
                }
                if (c - 1200.0 * (c / 1200.0).round()).abs() <= 50.0 {
                    rc += 1;
                }
                if fr.voiced {
                    vh += 1;
                }
            } else {
                un += 1;
                if fr.voiced {
                    fa += 1;
                }
            }
        }
    }
    println!(
        "{mode}: {used} clips  RPA {:.3}  RCA {:.3}  voicing recall {:.3}  voicing false alarm {:.3}",
        rp as f64 / rv.max(1) as f64,
        rc as f64 / rv.max(1) as f64,
        vh as f64 / rv.max(1) as f64,
        fa as f64 / un.max(1) as f64
    );
}
