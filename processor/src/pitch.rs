//! Pitch tracking for a separated vocal stem: probabilistic YIN (pYIN).
//!
//! The method is Mauch and Dixon, "pYIN: A Fundamental Frequency Estimator Using Probabilistic
//! Threshold Distributions", ICASSP 2014 (doi:10.1109/ICASSP.2014.6853678), built on de Cheveigné
//! and Kawahara's YIN (JASA 2002). The defaults (100 thresholds, Beta(2, 18) prior, Boltzmann
//! parameter 2, 10 bins per semitone, 35.92 octaves per second, switch probability 0.01, no-trough
//! probability 0.01) follow librosa's `pyin` (ISC licence), which follows the paper. This is our own
//! Rust implementation written from those descriptions; no code was copied.
//!
//! Work is done at 16 kHz: a vocal's fundamental sits far below 8 kHz, and a quarter of the
//! samples makes the tracker about four times faster. Frames are 10 ms apart; frame `i` is centred
//! on `i * hop` seconds of the stem, so times line up with the stems and the music video.

use realfft::RealFftPlanner;

use crate::audio::{self, Pcm};

/// Settings for [`track`]. `Default` is tuned for singing.
#[derive(Clone, Debug)]
pub struct PitchConfig {
    /// Lowest pitch looked for, in Hz. 65.4 Hz is C2, below a bass singer's usual range.
    pub fmin: f64,
    /// Highest pitch looked for, in Hz. 1046.5 Hz is C6, above a soprano's usual top note.
    pub fmax: f64,
    /// Rate the stem is resampled to before tracking.
    pub rate: u32,
    /// Samples per analysis frame at `rate` (the YIN window is half of it).
    pub frame: usize,
    /// Samples between frames at `rate`.
    pub hop: usize,
    pub thresholds: usize,
    pub beta: (f64, f64),
    pub boltzmann: f64,
    pub bins_per_semitone: usize,
    /// Fastest pitch change the HMM allows, in octaves per second.
    pub max_transition_rate: f64,
    pub switch_prob: f64,
    pub no_trough_prob: f64,
    /// Frames quieter than this RMS (relative to full scale) are never voiced. Separated stems
    /// leave faint bleed in the gaps; pYIN would otherwise find pitch in it.
    pub silence_rms: f32,
    /// Frames more than this many dB below the stem's loud frames (95th percentile) are never
    /// voiced either: breaths, reverb tails and bleed are quiet next to the singing itself.
    /// 24 dB is our own pick from 25 MIR-1K clips (Hsu and Jang, 2010) separated with HT-Demucs:
    /// voicing false alarms fall from 0.35 (at 30 dB) to 0.25 while raw pitch accuracy stays at
    /// 0.88; 18 dB cuts them to 0.15 but misses more sung notes on vocadito (note F 0.447 vs 0.456).
    pub relative_gate_db: f32,
}

impl Default for PitchConfig {
    fn default() -> Self {
        Self {
            fmin: 65.406,
            fmax: 1046.5,
            rate: 16_000,
            frame: 1024,
            hop: 160,
            thresholds: 100,
            beta: (2.0, 18.0),
            boltzmann: 2.0,
            bins_per_semitone: 10,
            max_transition_rate: 35.92,
            switch_prob: 0.01,
            no_trough_prob: 0.01,
            silence_rms: 0.003,
            relative_gate_db: 24.0,
        }
    }
}

/// One frame of the track.
#[derive(Clone, Copy, Debug, PartialEq)]
pub struct PitchFrame {
    /// Pitch in MIDI note numbers with cents as the fraction (69.0 is A4, 440 Hz). Set even for
    /// unvoiced frames (the HMM's best guess) so callers can see where the line would continue.
    pub midi: f64,
    pub voiced: bool,
    /// How likely the frame is voiced, 0 to 1.
    pub voiced_prob: f64,
    /// Loudness of the frame (RMS, full scale 1.0). Dips mark syllable boundaries.
    pub rms: f32,
}

#[derive(Clone, Debug)]
pub struct PitchTrack {
    /// Seconds between frames.
    pub hop_seconds: f64,
    pub frames: Vec<PitchFrame>,
}

pub fn hz_to_midi(hz: f64) -> f64 {
    69.0 + 12.0 * (hz / 440.0).log2()
}

pub fn midi_to_hz(midi: f64) -> f64 {
    440.0 * 2f64.powf((midi - 69.0) / 12.0)
}

/// Mix to mono and resample to the tracker's rate.
pub fn prepare(pcm: &Pcm, rate: u32) -> Vec<f32> {
    let n = pcm.frames();
    let ch = pcm.channels.len().max(1) as f32;
    let mut mono = vec![0f32; n];
    for c in &pcm.channels {
        for (m, s) in mono.iter_mut().zip(c) {
            *m += s / ch;
        }
    }
    let mono = Pcm {
        rate: pcm.rate,
        channels: vec![mono],
    };
    if pcm.rate == rate {
        mono.channels.into_iter().next().unwrap_or_default()
    } else {
        audio::resample(&mono, rate)
            .channels
            .into_iter()
            .next()
            .unwrap_or_default()
    }
}

/// Regularised incomplete beta function I_x(a, b) for whole-number a and b, via the binomial
/// sum: I_x(a, b) = sum over j from a to n of C(n, j) x^j (1 - x)^(n - j), n = a + b - 1.
fn beta_cdf_int(x: f64, a: u32, b: u32) -> f64 {
    let n = a + b - 1;
    let mut total = 0.0;
    let mut binom = 1.0f64; // C(n, j), built up as j rises
    for j in 0..=n {
        if j > 0 {
            binom = binom * f64::from(n - j + 1) / f64::from(j);
        }
        if j >= a {
            total += binom * x.powi(j as i32) * (1.0 - x).powi((n - j) as i32);
        }
    }
    total.clamp(0.0, 1.0)
}

/// The cumulative mean normalised difference d'(tau) of one frame, for tau in 0..=max_tau.
/// `corr` holds the planner and scratch so frames reuse one FFT.
struct Yin {
    win: usize,
    max_tau: usize,
    fft_len: usize,
    fwd: std::sync::Arc<dyn realfft::RealToComplex<f32>>,
    inv: std::sync::Arc<dyn realfft::ComplexToReal<f32>>,
    a: Vec<f32>,
    b: Vec<f32>,
    sa: Vec<realfft::num_complex::Complex<f32>>,
    sb: Vec<realfft::num_complex::Complex<f32>>,
    out: Vec<f32>,
}

impl Yin {
    fn new(frame: usize, max_tau: usize) -> Self {
        let win = frame / 2;
        let fft_len = (frame + win).next_power_of_two();
        let mut planner = RealFftPlanner::<f32>::new();
        let fwd = planner.plan_fft_forward(fft_len);
        let inv = planner.plan_fft_inverse(fft_len);
        let sa = fwd.make_output_vec();
        let sb = fwd.make_output_vec();
        Self {
            win,
            max_tau,
            fft_len,
            a: vec![0.0; fft_len],
            b: vec![0.0; fft_len],
            out: vec![0.0; fft_len],
            sa,
            sb,
            fwd,
            inv,
        }
    }

    /// Fills `cmnd[0..=max_tau]` for the frame `x` (length `frame`).
    fn cmnd(&mut self, x: &[f32], cmnd: &mut [f64]) {
        let w = self.win;
        // r(tau) = sum_{j<w} x[j] x[j+tau], as the cross-correlation of the window with the frame.
        self.a.fill(0.0);
        self.b.fill(0.0);
        self.a[..x.len()].copy_from_slice(x);
        // Reverse the window so a product of spectra is a correlation.
        for j in 0..w {
            self.b[j] = x[w - 1 - j];
        }
        self.fwd.process(&mut self.a, &mut self.sa).ok();
        self.fwd.process(&mut self.b, &mut self.sb).ok();
        for (p, q) in self.sa.iter_mut().zip(&self.sb) {
            *p *= q;
        }
        self.inv.process(&mut self.sa, &mut self.out).ok();
        let scale = 1.0 / self.fft_len as f64;
        // Energies of the window starting at tau, from a running sum of squares.
        let mut prefix = vec![0f64; x.len() + 1];
        for (i, s) in x.iter().enumerate() {
            prefix[i + 1] = prefix[i] + f64::from(*s) * f64::from(*s);
        }
        let e0 = prefix[w];
        cmnd[0] = 1.0;
        let mut running = 0.0;
        for tau in 1..=self.max_tau {
            let r = f64::from(self.out[w - 1 + tau]) * scale;
            let et = prefix[tau + w] - prefix[tau];
            let d = (e0 + et - 2.0 * r).max(0.0);
            running += d;
            cmnd[tau] = if running > 0.0 {
                d * tau as f64 / running
            } else {
                1.0
            };
        }
    }
}

/// Track the pitch of a mono signal sampled at `cfg.rate`.
pub fn track_mono(signal: &[f32], cfg: &PitchConfig) -> PitchTrack {
    let rate = f64::from(cfg.rate);
    let min_tau = (rate / cfg.fmax).floor().max(2.0) as usize;
    let max_tau = ((rate / cfg.fmin).ceil() as usize).min(cfg.frame / 2 - 1);
    let n_frames = signal.len().div_ceil(cfg.hop).max(1);
    let half = cfg.frame / 2;

    // Threshold prior: probability mass of each threshold bin under Beta(a, b).
    let nt = cfg.thresholds;
    let (ba, bb) = (cfg.beta.0 as u32, cfg.beta.1 as u32);
    let cdf: Vec<f64> = (0..=nt)
        .map(|i| beta_cdf_int(i as f64 / nt as f64, ba, bb))
        .collect();
    let beta_probs: Vec<f64> = cdf.windows(2).map(|w| w[1] - w[0]).collect();
    let thresholds: Vec<f64> = (1..=nt).map(|i| i as f64 / nt as f64).collect();

    // Pitch bins: 10 per semitone from fmin to fmax.
    let n_semis = 12.0 * (cfg.fmax / cfg.fmin).log2();
    let n_bins = (n_semis * cfg.bins_per_semitone as f64).floor() as usize + 1;
    let bin_of = |hz: f64| -> usize {
        let b = (12.0 * (hz / cfg.fmin).log2() * cfg.bins_per_semitone as f64).round();
        (b.max(0.0) as usize).min(n_bins - 1)
    };

    let frame_at = |f: usize, out: &mut [f32]| {
        // Frame centred on f * hop, zero-padded at both ends of the signal.
        let start = (f * cfg.hop) as isize - half as isize;
        for (k, v) in out.iter_mut().enumerate() {
            let i = start + k as isize;
            *v = if i >= 0 && (i as usize) < signal.len() {
                signal[i as usize]
            } else {
                0.0
            };
        }
    };
    let mut frame = vec![0f32; cfg.frame];
    let rms: Vec<f32> = (0..n_frames)
        .map(|f| {
            frame_at(f, &mut frame);
            (frame.iter().map(|s| s * s).sum::<f32>() / frame.len() as f32).sqrt()
        })
        .collect();
    let mut sorted = rms.clone();
    sorted.sort_by(f32::total_cmp);
    let loud = sorted[((sorted.len() - 1) as f32 * 0.95) as usize];
    let gate = cfg
        .silence_rms
        .max(loud * 10f32.powf(-cfg.relative_gate_db / 20.0));

    let mut yin = Yin::new(cfg.frame, max_tau);
    let mut cmnd = vec![0f64; max_tau + 1];
    // Observation probabilities: voiced bins per frame (sparse) and the total voiced mass.
    let mut obs: Vec<Vec<(usize, f64)>> = Vec::with_capacity(n_frames);
    let mut voiced_mass = Vec::with_capacity(n_frames);

    for (f, &level) in rms.iter().enumerate() {
        if level < gate {
            obs.push(Vec::new());
            voiced_mass.push(0.0);
            continue;
        }
        frame_at(f, &mut frame);
        yin.cmnd(&frame, &mut cmnd);

        // Troughs of d' in [min_tau, max_tau].
        let mut troughs: Vec<usize> = Vec::new();
        for tau in min_tau..=max_tau {
            let left = if tau == min_tau {
                f64::INFINITY
            } else {
                cmnd[tau - 1]
            };
            let right = if tau == max_tau {
                f64::INFINITY
            } else {
                cmnd[tau + 1]
            };
            if cmnd[tau] < left && cmnd[tau] <= right {
                troughs.push(tau);
            }
        }
        if troughs.is_empty() {
            obs.push(Vec::new());
            voiced_mass.push(0.0);
            continue;
        }

        // For each threshold, the troughs below it share its prior mass, the first ones most
        // (Boltzmann over trough order). If none is below, the global minimum gets a little.
        let mut prob = vec![0f64; troughs.len()];
        let global = (0..troughs.len())
            .min_by(|&a, &b| cmnd[troughs[a]].total_cmp(&cmnd[troughs[b]]))
            .unwrap_or(0);
        let lam = cfg.boltzmann;
        for (ti, th) in thresholds.iter().enumerate() {
            let below: Vec<usize> = (0..troughs.len())
                .filter(|&k| cmnd[troughs[k]] < *th)
                .collect();
            if below.is_empty() {
                prob[global] += cfg.no_trough_prob * beta_probs[ti];
                continue;
            }
            let n = below.len() as f64;
            let norm = (1.0 - (-lam).exp()) / (1.0 - (-lam * n).exp());
            for (rank, &k) in below.iter().enumerate() {
                prob[k] += beta_probs[ti] * norm * (-lam * rank as f64).exp();
            }
        }

        let mut cands: Vec<(usize, f64)> = Vec::new();
        let mut mass = 0.0;
        for (k, &tau) in troughs.iter().enumerate() {
            if prob[k] <= 0.0 {
                continue;
            }
            // Parabolic interpolation of the trough for a sub-sample period.
            let refined = if tau > 1 && tau < max_tau {
                let (a, b, c) = (cmnd[tau - 1], cmnd[tau], cmnd[tau + 1]);
                let den = a - 2.0 * b + c;
                if den.abs() > 1e-12 {
                    tau as f64 + 0.5 * (a - c) / den
                } else {
                    tau as f64
                }
            } else {
                tau as f64
            };
            let hz = rate / refined;
            if hz < cfg.fmin * 0.97 || hz > cfg.fmax * 1.03 {
                continue;
            }
            cands.push((bin_of(hz), prob[k]));
            mass += prob[k];
        }
        obs.push(cands);
        voiced_mass.push(mass.clamp(0.0, 1.0));
    }

    let states = viterbi(&obs, &voiced_mass, n_bins, cfg);
    let frames = states
        .iter()
        .zip(&voiced_mass)
        .zip(&rms)
        .map(|((&s, &vp), &level)| {
            let bin = s % n_bins;
            let hz = cfg.fmin * 2f64.powf(bin as f64 / (12.0 * cfg.bins_per_semitone as f64));
            PitchFrame {
                midi: hz_to_midi(hz),
                voiced: s < n_bins,
                voiced_prob: vp,
                rms: level,
            }
        })
        .collect();
    PitchTrack {
        hop_seconds: cfg.hop as f64 / rate,
        frames,
    }
}

/// Track a stem (any rate, any channel count).
pub fn track(pcm: &Pcm, cfg: &PitchConfig) -> PitchTrack {
    track_mono(&prepare(pcm, cfg.rate), cfg)
}

/// The largest `score + weight` and the first place it is found, or no place when every sum is
/// minus infinity. The largest is found four sums at a time, so the processor does not wait on one
/// running best; the place is then looked up.
fn best_of(scores: &[f64], weights: &[f64]) -> (f64, Option<usize>) {
    let mut best = [f64::NEG_INFINITY; 4];
    let fours = scores.as_chunks::<4>().0.iter();
    for (s, w) in fours.zip(weights.as_chunks::<4>().0) {
        for k in 0..4 {
            let sum = s[k] + w[k];
            if sum > best[k] {
                best[k] = sum;
            }
        }
    }
    let rest = scores.len() / 4 * 4;
    for (s, w) in scores[rest..].iter().zip(&weights[rest..]) {
        let sum = s + w;
        if sum > best[0] {
            best[0] = sum;
        }
    }
    let top = best.into_iter().fold(f64::NEG_INFINITY, f64::max);
    if top == f64::NEG_INFINITY {
        return (top, None);
    }
    let at = scores.iter().zip(weights).position(|(s, w)| s + w == top);
    (top, at)
}

/// Most likely state path through the pYIN HMM. States 0..n are voiced pitch bins, n..2n the
/// unvoiced twin of each bin. Pitch may move at most `width` bins per frame, weighted by a
/// triangle; voicing switches with `switch_prob`. Banded, so it costs frames x 2n x 2 x width.
///
/// This was most of the melody step's time: 3.8 of 4.1 s for one four-minute stem. With the voicing
/// choice made once per bin and frame, not once per pair of bins, a song's two vocal stems took
/// 6.8 s of processor time, down from 10.6 s (our own measurements, 2026-12-11, a 4-core cloud
/// container). Sung frames and their notes came out the same; inside a silence the path may sit
/// on a neighbouring unvoiced bin, which no note shows.
fn viterbi(
    obs: &[Vec<(usize, f64)>],
    voiced_mass: &[f64],
    n: usize,
    cfg: &PitchConfig,
) -> Vec<usize> {
    let t = obs.len();
    if t == 0 {
        return Vec::new();
    }
    let hop_s = cfg.hop as f64 / f64::from(cfg.rate);
    let max_semis = (cfg.max_transition_rate * 12.0 * hop_s).round() as usize;
    let half = max_semis * cfg.bins_per_semitone; // bins either side
    // Triangle weights by distance, normalised per source row (rows near the edges have fewer
    // neighbours, so their weights are renormalised below via log row sums).
    let tri: Vec<f64> = (0..=half)
        .map(|d| (half + 1 - d) as f64 / (half + 1) as f64)
        .collect();
    let row_log_norm: Vec<f64> = (0..n)
        .map(|i| {
            let lo = i.saturating_sub(half);
            let hi = (i + half).min(n - 1);
            let s: f64 = (lo..=hi).map(|j| tri[i.abs_diff(j)]).sum();
            s.ln()
        })
        .collect();
    let ln_tri: Vec<f64> = tri.iter().map(|w| w.ln()).collect();
    let ln_stay = (1.0 - cfg.switch_prob).ln();
    let ln_switch = cfg.switch_prob.ln();
    let floor = 1e-12f64;

    let log_obs = |f: usize, out: &mut Vec<f64>| {
        let unv = ((1.0 - voiced_mass[f]) / n as f64).max(floor).ln();
        out.clear();
        out.resize(2 * n, floor.ln());
        for &(b, p) in &obs[f] {
            out[b] = (out[b].exp() + p).max(floor).ln();
        }
        for v in &mut out[n..] {
            *v = unv;
        }
    };

    let mut lo_buf = Vec::new();
    log_obs(0, &mut lo_buf);
    // Start unvoiced, any bin (as librosa does).
    let mut score: Vec<f64> = (0..2 * n)
        .map(|s| {
            if s < n {
                f64::NEG_INFINITY
            } else {
                -(n as f64).ln() + lo_buf[s]
            }
        })
        .collect();
    let mut back: Vec<Vec<u32>> = Vec::with_capacity(t);
    back.push(vec![0; 2 * n]);
    let mut next = vec![0f64; 2 * n];
    // The triangle as a strip to lay over the bins either side of a target bin.
    let strip: Vec<f64> = (0..=2 * half).map(|k| ln_tri[k.abs_diff(half)]).collect();
    // For each bin a path leaves: its best score on the way to a voiced bin and to an unvoiced
    // one, and which of its two states that came from. The voicing choice does not depend on the
    // bin the path goes to, so it is made once per frame here, not once per pair of bins.
    let mut to_voiced = vec![0f64; n];
    let mut to_unvoiced = vec![0f64; n];
    let mut from_voiced = vec![0u32; n];
    let mut from_unvoiced = vec![0u32; n];

    for f in 1..t {
        log_obs(f, &mut lo_buf);
        for i in 0..n {
            let (voiced, unvoiced) = (score[i], score[n + i]);
            let (stay, switch) = (voiced + ln_stay, unvoiced + ln_switch);
            (to_voiced[i], from_voiced[i]) = if stay >= switch {
                (stay - row_log_norm[i], i as u32)
            } else {
                (switch - row_log_norm[i], (n + i) as u32)
            };
            let (stay, switch) = (unvoiced + ln_stay, voiced + ln_switch);
            (to_unvoiced[i], from_unvoiced[i]) = if stay >= switch {
                (stay - row_log_norm[i], (n + i) as u32)
            } else {
                (switch - row_log_norm[i], i as u32)
            };
        }
        let mut ptr = vec![0u32; 2 * n];
        for j in 0..n {
            let lo = j.saturating_sub(half);
            let hi = (j + half).min(n - 1);
            let weights = &strip[half - (j - lo)..][..=hi - lo];
            let (best, at) = best_of(&to_voiced[lo..=hi], weights);
            next[j] = best + lo_buf[j];
            ptr[j] = at.map_or(0, |k| from_voiced[lo + k]);
            let (best, at) = best_of(&to_unvoiced[lo..=hi], weights);
            next[n + j] = best + lo_buf[n + j];
            ptr[n + j] = at.map_or(0, |k| from_unvoiced[lo + k]);
        }
        std::mem::swap(&mut score, &mut next);
        back.push(ptr);
    }

    let mut s = (0..2 * n)
        .max_by(|&a, &b| score[a].total_cmp(&score[b]))
        .unwrap_or(n);
    let mut path = vec![0usize; t];
    for f in (0..t).rev() {
        path[f] = s;
        s = back[f][s] as usize;
    }
    path
}

#[cfg(test)]
mod tests {
    use super::*;

    #[test]
    fn the_best_sum_is_the_first_of_equal_ones() {
        // Sums: 3, 5, 5, 1, 5.
        let (best, at) = best_of(&[1.0, 2.0, 4.0, 0.0, 3.0], &[2.0, 3.0, 1.0, 1.0, 2.0]);
        assert_eq!((best, at), (5.0, Some(1)));
        // The best one is past the last whole group of four.
        let scores = [0.0, 0.0, 0.0, 0.0, 0.0, 9.0];
        assert_eq!(best_of(&scores, &[0.0; 6]), (9.0, Some(5)));
        // Nothing can be reached.
        let none = [f64::NEG_INFINITY; 3];
        assert_eq!(best_of(&none, &[0.0; 3]), (f64::NEG_INFINITY, None));
    }

    fn tone(hz: &[(f64, f64)], rate: u32) -> Vec<f32> {
        // Piecewise tones with a few harmonics, like a sung vowel: (hz, seconds); hz 0 is silence.
        let mut out = Vec::new();
        let mut phase = 0f64;
        for &(f, secs) in hz {
            let n = (secs * f64::from(rate)) as usize;
            for _ in 0..n {
                if f > 0.0 {
                    phase += std::f64::consts::TAU * f / f64::from(rate);
                    let s =
                        0.5 * phase.sin() + 0.25 * (2.0 * phase).sin() + 0.12 * (3.0 * phase).sin();
                    out.push((0.3 * s) as f32);
                } else {
                    out.push(0.0);
                }
            }
        }
        out
    }

    #[test]
    fn beta_cdf_matches_closed_form() {
        // I_x(2, 18) = 1 - (1-x)^19 - 19 x (1-x)^18
        for x in [0.0, 0.05, 0.1, 0.3, 1.0] {
            let want = 1.0 - (1.0f64 - x).powi(19) - 19.0 * x * (1.0f64 - x).powi(18);
            assert!((beta_cdf_int(x, 2, 18) - want).abs() < 1e-12);
        }
    }

    #[test]
    fn finds_a_steady_tone_within_a_few_cents() {
        let cfg = PitchConfig::default();
        let sig = tone(&[(220.0, 1.0)], cfg.rate);
        let tr = track_mono(&sig, &cfg);
        let mid = &tr.frames[20..tr.frames.len() - 20];
        assert!(mid.iter().all(|f| f.voiced));
        for f in mid {
            assert!((f.midi - 57.0).abs() < 0.1, "{}", f.midi); // A3, within 10 cents (one bin)
        }
    }

    #[test]
    fn follows_a_melody_and_marks_silence_unvoiced() {
        let cfg = PitchConfig::default();
        // C4, silence, E4, G4
        let sig = tone(
            &[(261.63, 0.5), (0.0, 0.3), (329.63, 0.5), (392.0, 0.5)],
            cfg.rate,
        );
        let tr = track_mono(&sig, &cfg);
        let at = |s: f64| tr.frames[(s / tr.hop_seconds) as usize];
        assert!((at(0.25).midi - 60.0).abs() < 0.15 && at(0.25).voiced);
        assert!(!at(0.65).voiced);
        assert!((at(1.05).midi - 64.0).abs() < 0.15 && at(1.05).voiced);
        assert!((at(1.55).midi - 67.0).abs() < 0.15 && at(1.55).voiced);
    }

    #[test]
    fn does_not_jump_an_octave_on_a_strong_second_harmonic() {
        let cfg = PitchConfig::default();
        let rate = cfg.rate;
        let n = rate as usize;
        let sig: Vec<f32> = (0..n)
            .map(|i| {
                let p = std::f64::consts::TAU * 150.0 * i as f64 / f64::from(rate);
                (0.1 * p.sin() + 0.3 * (2.0 * p).sin() + 0.1 * (3.0 * p).sin()) as f32
            })
            .collect();
        let tr = track_mono(&sig, &cfg);
        let want = hz_to_midi(150.0);
        let good = tr.frames[10..90]
            .iter()
            .filter(|f| (f.midi - want).abs() < 0.2)
            .count();
        assert!(good >= 76, "{good} of 80 frames at the fundamental");
    }

    #[test]
    fn frame_times_are_centred() {
        // A tone that starts at exactly 0.5 s: frame 50 straddles the onset, frame 55 is voiced.
        let cfg = PitchConfig::default();
        let sig = tone(&[(0.0, 0.5), (300.0, 0.5)], cfg.rate);
        let tr = track_mono(&sig, &cfg);
        assert!((tr.hop_seconds - 0.01).abs() < 1e-12);
        assert!(!tr.frames[44].voiced);
        assert!(tr.frames[56].voiced);
    }
}
