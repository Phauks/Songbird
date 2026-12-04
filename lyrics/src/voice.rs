//! Where the singer is singing, from the separated vocal stem: a loudness envelope, the quiet
//! gaps between phrases (safe places to cut long songs), and the shift between a lyrics
//! database's line timings and our own recording.
//!
//! Everything here is our own signal handling (frame RMS, percentile thresholds, cross-correlation),
//! not a published method; the constants were chosen by us and checked on the JamendoLyrics songs
//! in docs/lyrics.md.

/// Envelope frame: 20 ms.
pub const FRAME_SECONDS: f64 = 0.02;

/// Per-frame loudness of mono audio, in dB.
pub fn envelope_db(audio: &[f32], rate: u32) -> Vec<f32> {
    let hop = ((rate as f64 * FRAME_SECONDS) as usize).max(1);
    audio
        .chunks(hop)
        .map(|f| {
            let ms = f.iter().map(|x| x * x).sum::<f32>() / f.len() as f32;
            10.0 * (ms + 1e-10).log10()
        })
        .collect()
}

fn percentile(v: &[f32], p: f64) -> f32 {
    if v.is_empty() {
        return 0.0;
    }
    let mut s = v.to_vec();
    s.sort_by(|a, b| a.total_cmp(b));
    s[((s.len() - 1) as f64 * p).round() as usize]
}

/// Frames where the stem holds singing rather than leftover bleed: louder than 40% of the way from
/// the quiet floor (20th percentile) to the loud level (95th percentile). Gaps shorter than 0.3 s
/// are filled so a breath does not split a phrase.
pub fn activity(env_db: &[f32]) -> Vec<bool> {
    let floor = percentile(env_db, 0.20);
    let loud = percentile(env_db, 0.95);
    let thr = floor + 0.4 * (loud - floor);
    let mut act: Vec<bool> = env_db.iter().map(|&d| d > thr).collect();
    let max_gap = (0.3 / FRAME_SECONDS) as usize;
    let mut i = 0;
    while i < act.len() {
        if act[i] {
            i += 1;
            continue;
        }
        let j = (i..act.len()).find(|&k| act[k]).unwrap_or(act.len());
        if i > 0 && j < act.len() && j - i <= max_gap {
            act[i..j].iter_mut().for_each(|a| *a = true);
        }
        i = j;
    }
    act
}

/// Quiet stretches of at least `min_len` seconds, as (start, end) seconds.
pub fn quiet_gaps(act: &[bool], min_len: f64) -> Vec<(f64, f64)> {
    let mut out = Vec::new();
    let mut i = 0;
    while i < act.len() {
        if act[i] {
            i += 1;
            continue;
        }
        let j = (i..act.len()).find(|&k| act[k]).unwrap_or(act.len());
        let (a, b) = (i as f64 * FRAME_SECONDS, j as f64 * FRAME_SECONDS);
        if b - a >= min_len {
            out.push((a, b));
        }
        i = j;
    }
    out
}

/// How many seconds to add to the lyrics database's line times to land on our recording.
///
/// Builds a "should be singing" track from the line times (each line sung from its start for
/// about 0.07 s a character, at most until the next line) and slides it over the stem's activity,
/// keeping the shift with the highest correlation. Searches `-max_early..=max_late` seconds.
/// Returns the shift and a confidence: the best correlation over the second-best one at least 2 s
/// away (1.0 means no clear winner).
pub fn line_offset(
    act: &[bool],
    lines: &[(f64, Option<f64>, usize)],
    max_early: f64,
    max_late: f64,
) -> (f64, f64) {
    let n = act.len();
    if n == 0 || lines.is_empty() {
        return (0.0, 1.0);
    }
    // Expected singing, on the database's timeline, as frame ranges.
    let mut spans: Vec<(i64, i64)> = Vec::new();
    for &(start, end, chars) in lines {
        let guess = start + 0.5 + chars as f64 * 0.07;
        let stop = end.map_or(guess, |e| e.min(guess));
        spans.push((
            (start / FRAME_SECONDS) as i64,
            (stop / FRAME_SECONDS) as i64,
        ));
    }
    // Activity as +1 / -1 around its mean, so long overlaps are not rewarded for length alone.
    let mean = act.iter().filter(|a| **a).count() as f64 / n as f64;
    let mut prefix = vec![0.0f64; n + 1];
    for (i, &a) in act.iter().enumerate() {
        prefix[i + 1] = prefix[i] + if a { 1.0 - mean } else { -mean };
    }
    // Singing placed before the recording starts or after it ends is impossible, so those
    // frames count fully against a shift.
    let sum = |a: i64, b: i64| -> f64 {
        let outside = (b.min(0) - a.min(0)).max(0) + (b.max(n as i64) - a.max(n as i64)).max(0);
        let a = a.clamp(0, n as i64) as usize;
        let b = b.clamp(0, n as i64) as usize;
        let inside = if b > a { prefix[b] - prefix[a] } else { 0.0 };
        inside - outside as f64
    };
    let lo = -(max_early / FRAME_SECONDS) as i64;
    let hi = (max_late / FRAME_SECONDS) as i64;
    let mut scores = Vec::with_capacity((hi - lo + 1) as usize);
    for lag in lo..=hi {
        let s: f64 = spans.iter().map(|&(a, b)| sum(a + lag, b + lag)).sum();
        scores.push((lag, s));
    }
    let top = scores
        .iter()
        .cloned()
        .fold((0, f64::MIN), |m, x| if x.1 > m.1 { x } else { m });
    // Songs repeat, so other shifts can score almost as well. Prefer the smallest shift within 3%
    // of the best: official uploads usually line up with the album, and a video's intro is the
    // exception (our own rule, from the JamendoLyrics runs in docs/lyrics.md).
    let close = top.1 - 0.03 * top.1.abs();
    let win = (1.0 / FRAME_SECONDS) as usize;
    let is_peak = |i: usize| {
        let a = i.saturating_sub(win);
        let b = (i + win + 1).min(scores.len());
        scores[a..b].iter().all(|x| x.1 <= scores[i].1)
    };
    let best = (0..scores.len())
        .filter(|&i| scores[i].1 >= close && is_peak(i))
        .map(|i| scores[i])
        .min_by(|a, b| a.0.abs().cmp(&b.0.abs()))
        .unwrap_or(top);
    let away = (2.0 / FRAME_SECONDS) as i64;
    let second = scores
        .iter()
        .filter(|(l, _)| (l - best.0).abs() >= away)
        .map(|x| x.1)
        .fold(f64::MIN, f64::max);
    let conf = if second > 0.0 {
        best.1 / second
    } else if best.1 > 0.0 {
        10.0
    } else {
        1.0
    };
    (best.0 as f64 * FRAME_SECONDS, conf)
}

#[cfg(test)]
mod tests {
    use super::*;

    fn act_from(spans: &[(f64, f64)], len: f64) -> Vec<bool> {
        let n = (len / FRAME_SECONDS) as usize;
        (0..n)
            .map(|i| {
                let t = i as f64 * FRAME_SECONDS;
                spans.iter().any(|&(a, b)| t >= a && t < b)
            })
            .collect()
    }

    #[test]
    fn activity_fills_breaths() {
        let mut env = vec![-80.0f32; 200];
        env[50..80].iter_mut().for_each(|d| *d = -20.0);
        env[90..120].iter_mut().for_each(|d| *d = -20.0); // 0.2 s gap: filled
        env[160..190].iter_mut().for_each(|d| *d = -20.0); // 0.8 s gap: kept
        let a = activity(&env);
        assert!(a[85]);
        assert!(!a[140]);
        let gaps = quiet_gaps(&a, 0.5);
        assert_eq!(gaps, vec![(0.0, 1.0), (2.4, 3.2)]);
    }

    #[test]
    fn prefers_no_shift_when_a_repeat_scores_the_same() {
        // Identical phrases every 10 s: shifts of 0 and 10 s fit equally well inside the song,
        // but a 10 s shift pushes the last phrase past the end.
        let lines: Vec<(f64, Option<f64>, usize)> =
            (0..6).map(|k| (5.0 + 10.0 * k as f64, None, 30)).collect();
        let sung: Vec<(f64, f64)> = lines
            .iter()
            .map(|l| (l.0, l.0 + 0.5 + 30.0 * 0.07))
            .collect();
        let act = act_from(&sung, 62.0);
        let (off, _) = line_offset(&act, &lines, 15.0, 30.0);
        assert!(off.abs() < 0.05, "{off}");
    }

    #[test]
    fn finds_shift_of_an_intro() {
        // Lines at 10, 20, 31, 45 s on the album; the video adds a 13.4 s intro.
        let lines = [
            (10.0, Some(20.0), 30),
            (20.0, Some(31.0), 25),
            (31.0, Some(45.0), 40),
            (45.0, None, 20),
        ];
        let sung: Vec<(f64, f64)> = lines
            .iter()
            .map(|&(s, _, c)| (s + 13.4, s + 13.4 + 0.5 + c as f64 * 0.07))
            .collect();
        let act = act_from(&sung, 90.0);
        let (off, conf) = line_offset(&act, &lines, 30.0, 60.0);
        assert!((off - 13.4).abs() < 0.05, "{off}");
        assert!(conf > 1.0);
    }
}
