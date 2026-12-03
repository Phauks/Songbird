//! Accuracy check for the pitch tracker and note maker on real singing.
//!
//! Data: vocadito (Bittner et al. 2021, CC BY 4.0, https://zenodo.org/records/5578807): 40 solo
//! vocal excerpts with hand-made f0 and note annotations. Download and unzip it, then:
//!
//!   cargo run --release --example eval_vocadito -- /path/to/vocadito
//!
//! Frame scores follow mir_eval's melody metrics (a pitch counts within 50 cents); note scores
//! follow mir_eval's transcription metrics (onset within 50 ms, pitch within 50 cents, one-to-one).
//! This is a measuring tool only; it is not part of the app.

use std::fs;
use std::path::Path;

use songbird_processor::{audio, melody, pitch};

fn read_csv(path: &Path) -> Vec<Vec<f64>> {
    fs::read_to_string(path)
        .unwrap_or_default()
        .lines()
        .filter_map(|l| {
            let v: Vec<f64> = l.split(',').filter_map(|x| x.trim().parse().ok()).collect();
            (!v.is_empty()).then_some(v)
        })
        .collect()
}

fn cents(a_hz: f64, b_hz: f64) -> f64 {
    1200.0 * (a_hz / b_hz).log2()
}

fn main() {
    let root = std::env::args().nth(1).expect("give the vocadito folder");
    let root = Path::new(&root);
    let (mut ref_voiced, mut rpa_hits, mut rca_hits, mut v_hits, mut unv, mut fa) =
        (0, 0, 0, 0, 0, 0);
    let (mut n_ref, mut n_est, mut n_match, mut n_match100) = (0, 0, 0, 0);
    let mut seconds_audio = 0.0;
    let mut seconds_taken = 0.0;
    println!("track  RPA    RCA    VoiceR  VoiceFA  notes ref/est  onsetF(50ms)");
    for id in 1..=40 {
        let wav = root.join(format!("Audio/vocadito_{id}.wav"));
        if !wav.exists() {
            continue;
        }
        let pcm = audio::read_wav(&wav).expect("read wav");
        seconds_audio += pcm.seconds();
        let t0 = std::time::Instant::now();
        let track = pitch::track(&pcm, &pitch::PitchConfig::default());
        let mel = melody::melody_from_track(&track, 0.0);
        seconds_taken += t0.elapsed().as_secs_f64();

        // Frame metrics: each reference frame against our nearest frame.
        let f0 = read_csv(&root.join(format!("Annotations/F0/vocadito_{id}_f0.csv")));
        let (mut rv, mut rp, mut rc, mut vh, mut un, mut f_a) = (0, 0, 0, 0, 0, 0);
        for row in &f0 {
            let (t, hz) = (row[0], row[1]);
            let i = (t / track.hop_seconds).round() as usize;
            let Some(fr) = track.frames.get(i) else {
                continue;
            };
            let est_hz = pitch::midi_to_hz(fr.midi);
            if hz > 0.0 {
                rv += 1;
                let c = cents(est_hz, hz);
                if c.abs() <= 50.0 {
                    rp += 1;
                }
                let chroma = c - 1200.0 * (c / 1200.0).round();
                if chroma.abs() <= 50.0 {
                    rc += 1;
                }
                if fr.voiced {
                    vh += 1;
                }
            } else {
                un += 1;
                if fr.voiced {
                    f_a += 1;
                }
            }
        }

        // Note metrics, greedy one-to-one by onset distance.
        let refs = read_csv(&root.join(format!("Annotations/Notes/vocadito_{id}_notesA1.csv")));
        let tuning = mel.tuning_cents / 100.0;
        let est: Vec<(f64, f64)> = mel
            .notes
            .iter()
            .map(|n| (n.start, pitch::midi_to_hz(f64::from(n.midi) + tuning)))
            .collect();
        let matches = |tol: f64| {
            let mut used = vec![false; est.len()];
            let mut m = 0;
            for r in &refs {
                let best = est
                    .iter()
                    .enumerate()
                    .filter(|(k, e)| {
                        !used[*k] && (e.0 - r[0]).abs() <= tol && cents(e.1, r[1]).abs() <= 50.0
                    })
                    .min_by(|a, b| (a.1.0 - r[0]).abs().total_cmp(&(b.1.0 - r[0]).abs()));
                if let Some((k, _)) = best {
                    used[k] = true;
                    m += 1;
                }
            }
            m
        };
        let m50 = matches(0.05);
        let m100 = matches(0.10);
        let f = 2.0 * m50 as f64 / (refs.len() + est.len()).max(1) as f64;
        println!(
            "{id:>5}  {:.3}  {:.3}  {:.3}   {:.3}    {:>3}/{:<3}        {:.3}",
            rp as f64 / rv.max(1) as f64,
            rc as f64 / rv.max(1) as f64,
            vh as f64 / rv.max(1) as f64,
            f_a as f64 / un.max(1) as f64,
            refs.len(),
            est.len(),
            f
        );
        ref_voiced += rv;
        rpa_hits += rp;
        rca_hits += rc;
        v_hits += vh;
        unv += un;
        fa += f_a;
        n_ref += refs.len();
        n_est += est.len();
        n_match += m50;
        n_match100 += m100;
    }
    let p = n_match as f64 / n_est.max(1) as f64;
    let r = n_match as f64 / n_ref.max(1) as f64;
    println!(
        "\nAll frames: RPA {:.3}  RCA {:.3}  voicing recall {:.3}  voicing false alarm {:.3}",
        rpa_hits as f64 / ref_voiced as f64,
        rca_hits as f64 / ref_voiced as f64,
        v_hits as f64 / ref_voiced as f64,
        fa as f64 / unv.max(1) as f64
    );
    println!(
        "All notes (onset 50 ms, pitch 50 cents): precision {p:.3}  recall {r:.3}  F {:.3}",
        2.0 * p * r / (p + r).max(1e-9)
    );
    let p1 = n_match100 as f64 / n_est.max(1) as f64;
    let r1 = n_match100 as f64 / n_ref.max(1) as f64;
    println!(
        "All notes (onset 100 ms): precision {p1:.3}  recall {r1:.3}  F {:.3}",
        2.0 * p1 * r1 / (p1 + r1).max(1e-9)
    );
    println!(
        "Speed: {seconds_audio:.0} s of audio in {seconds_taken:.1} s ({:.0}x real time)",
        seconds_audio / seconds_taken
    );
}
