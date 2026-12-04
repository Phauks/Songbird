//! Accuracy check against JamendoLyrics MultiLang (huggingface.co/datasets/jamendolyrics/jamendolyrics,
//! Durand, Stoller and Ewert, ICASSP 2023), whose songs have every word's start hand-annotated.
//! The dataset is not stored in this repo (its songs are CC licensed, some no-derivatives).
//!
//!   cargo run --release --example jamendo -- lrc LINES.csv SHIFT [JITTER] > song.lrc
//!   cargo run --release --example jamendo -- score WORDS.csv TIMED.json
//!
//! `lrc` turns the line annotation into an LRC file, moved by SHIFT seconds, to stand in for an
//! LRCLIB entry whose album track starts at a different point than our recording. `score` prints
//! word-start errors: mean and median absolute error (the dataset paper's main measure is the
//! mean) and the share of words within 0.3 s and 1 s.

use std::fs;

fn main() {
    let args: Vec<String> = std::env::args().collect();
    match args.get(1).map(String::as_str) {
        Some("lrc") => {
            let text = fs::read_to_string(&args[2]).unwrap();
            let shift: f64 = args[3].parse().unwrap();
            // Optional jitter: each line moved by up to +-JITTER s (a fixed pseudo-random pattern),
            // standing in for hand-made LRC timings, which are rarely exact.
            let jitter: f64 = args.get(4).map_or(0.0, |j| j.parse().unwrap());
            for (i, row) in text.lines().skip(1).enumerate() {
                let mut parts = row.splitn(3, ',');
                let start: f64 = parts.next().unwrap().parse().unwrap();
                let _end = parts.next();
                let words = parts.next().unwrap_or("").trim().trim_matches('"');
                let wobble = ((i * 7919 % 61) as f64 - 30.0) / 30.0 * jitter;
                let t = (start + shift + wobble).max(0.0);
                println!("[{:02}:{:05.2}]{}", (t / 60.0) as u32, t % 60.0, words);
            }
        }
        Some("score") => {
            let truth: Vec<f64> = fs::read_to_string(&args[2])
                .unwrap()
                .lines()
                .skip(1)
                .map(|r| r.split(',').next().unwrap().parse().unwrap())
                .collect();
            let doc: serde_json::Value =
                serde_json::from_str(&fs::read_to_string(&args[3]).unwrap()).unwrap();
            let ours: Vec<f64> = doc["lines"]
                .as_array()
                .unwrap()
                .iter()
                .flat_map(|l| {
                    l["words"]
                        .as_array()
                        .unwrap()
                        .iter()
                        .map(|w| w["start"].as_f64().unwrap())
                })
                .collect();
            if ours.len() != truth.len() {
                eprintln!(
                    "word count differs: ours {} truth {}",
                    ours.len(),
                    truth.len()
                );
            }
            let mut err: Vec<f64> = ours
                .iter()
                .zip(&truth)
                .map(|(a, b)| (a - b).abs())
                .collect();
            let n = err.len() as f64;
            let mean = err.iter().sum::<f64>() / n;
            err.sort_by(|a, b| a.total_cmp(b));
            let median = err[err.len() / 2];
            let within = |t: f64| 100.0 * err.iter().filter(|e| **e <= t).count() as f64 / n;
            println!(
                "{{\"words\":{},\"mean_abs_s\":{:.3},\"median_abs_s\":{:.3},\"within_0_3s_pct\":{:.1},\"within_1s_pct\":{:.1}}}",
                err.len(),
                mean,
                median,
                within(0.3),
                within(1.0)
            );
        }
        _ => eprintln!("usage: jamendo lrc LINES.csv SHIFT | jamendo score WORDS.csv TIMED.json"),
    }
}
