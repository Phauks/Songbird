//! The effects a wired mic goes through on its way to the speakers, all small enough to own and
//! test: a low cut and a presence lift (RBJ biquads, https://www.w3.org/TR/audio-eq-cookbook/), a
//! light compressor, an echo, the public-domain Freeverb reverb
//! (https://ccrma.stanford.edu/~jos/pasp/Freeverb.html), a howl guard and a peak limiter.
//!
//! Nothing here allocates after construction, so it is safe to run on the audio thread. Every
//! step can be switched off (Trevor, 2026-12-03: "all our processing of audio should be able to
//! be configured or enabled and disabled").

use serde::{Deserialize, Serialize};
use std::f32::consts::PI;

pub fn db_to_gain(db: f32) -> f32 {
    10f32.powf(db / 20.0)
}

pub fn gain_to_db(gain: f32) -> f32 {
    if gain <= 1e-9 {
        -180.0
    } else {
        20.0 * gain.log10()
    }
}

// ----------------------------------------------------------------------------------------------
// Settings, as the room's sound settings send them (src/lib/core/sound/sound.ts, `monitorPlan`).

#[derive(Clone, Copy, Debug, Default, PartialEq, Eq, Serialize, Deserialize)]
#[serde(rename_all = "lowercase")]
pub enum EchoSpeed {
    Quick,
    #[default]
    Medium,
    Slow,
}

impl EchoSpeed {
    /// Time between repeats. Our own choice of three spaced settings.
    pub fn seconds(self) -> f32 {
        match self {
            EchoSpeed::Quick => 0.12,
            EchoSpeed::Medium => 0.25,
            EchoSpeed::Slow => 0.40,
        }
    }
}

#[derive(Clone, Copy, Debug, Default, PartialEq, Eq, Serialize, Deserialize)]
#[serde(rename_all = "lowercase")]
pub enum Space {
    #[default]
    Room,
    Hall,
    Stadium,
}

impl Space {
    /// Freeverb room size and damping (both 0 to 1) for each space. Our own tuning.
    fn room_and_damp(self) -> (f32, f32) {
        match self {
            Space::Room => (0.55, 0.5),
            Space::Hall => (0.78, 0.35),
            Space::Stadium => (0.9, 0.25),
        }
    }
}

#[derive(Clone, Copy, Debug, Default, PartialEq, Eq, Serialize, Deserialize)]
#[serde(rename_all = "lowercase")]
pub enum Compression {
    Off,
    #[default]
    Light,
    Strong,
}

#[derive(Clone, Debug, PartialEq, Serialize, Deserialize)]
#[serde(rename_all = "camelCase", default)]
pub struct MicFx {
    /// 0 to 100, like the mixer's mic faders.
    pub volume: f32,
    /// Reverb amount, 0 to 100.
    pub reverb: f32,
    pub space: Space,
    /// Echo amount, 0 to 100.
    pub echo: f32,
    pub echo_speed: EchoSpeed,
    pub compressor: Compression,
    /// High-pass at about 100 Hz: handling rumble and the low end that howls first.
    pub low_cut: bool,
    /// A gentle lift around 4 kHz so words cut through the music.
    pub presence: bool,
}

impl Default for MicFx {
    fn default() -> Self {
        MicFx {
            volume: 70.0,
            reverb: 20.0,
            space: Space::Room,
            echo: 0.0,
            echo_speed: EchoSpeed::Medium,
            compressor: Compression::Light,
            low_cut: true,
            presence: false,
        }
    }
}

/// The mic fader as a gain: 0 is silent, 70 is unity, 100 is about +6 dB. Our own curve, so the
/// default (70) passes the mic through unchanged and there is room above it.
pub fn volume_gain(volume: f32) -> f32 {
    let v = volume.clamp(0.0, 100.0);
    if v <= 0.0 {
        return 0.0;
    }
    if v <= 70.0 {
        // -40 dB at the bottom of the travel up to 0 dB at 70.
        db_to_gain(-40.0 * (1.0 - v / 70.0))
    } else {
        db_to_gain(6.0 * (v - 70.0) / 30.0)
    }
}

// ----------------------------------------------------------------------------------------------
// Filters

#[derive(Clone, Debug, Default)]
pub struct Biquad {
    b0: f32,
    b1: f32,
    b2: f32,
    a1: f32,
    a2: f32,
    z1: f32,
    z2: f32,
}

impl Biquad {
    fn from_raw(b0: f32, b1: f32, b2: f32, a0: f32, a1: f32, a2: f32) -> Self {
        Biquad {
            b0: b0 / a0,
            b1: b1 / a0,
            b2: b2 / a0,
            a1: a1 / a0,
            a2: a2 / a0,
            z1: 0.0,
            z2: 0.0,
        }
    }

    /// RBJ cookbook high-pass.
    pub fn highpass(rate: f32, freq: f32, q: f32) -> Self {
        let w0 = 2.0 * PI * freq / rate;
        let (sin, cos) = w0.sin_cos();
        let alpha = sin / (2.0 * q);
        Self::from_raw(
            (1.0 + cos) / 2.0,
            -(1.0 + cos),
            (1.0 + cos) / 2.0,
            1.0 + alpha,
            -2.0 * cos,
            1.0 - alpha,
        )
    }

    /// RBJ cookbook low-pass.
    pub fn lowpass(rate: f32, freq: f32, q: f32) -> Self {
        let w0 = 2.0 * PI * freq / rate;
        let (sin, cos) = w0.sin_cos();
        let alpha = sin / (2.0 * q);
        Self::from_raw(
            (1.0 - cos) / 2.0,
            1.0 - cos,
            (1.0 - cos) / 2.0,
            1.0 + alpha,
            -2.0 * cos,
            1.0 - alpha,
        )
    }

    /// RBJ cookbook peaking EQ.
    pub fn peaking(rate: f32, freq: f32, q: f32, gain_db: f32) -> Self {
        let a = 10f32.powf(gain_db / 40.0);
        let w0 = 2.0 * PI * freq / rate;
        let (sin, cos) = w0.sin_cos();
        let alpha = sin / (2.0 * q);
        Self::from_raw(
            1.0 + alpha * a,
            -2.0 * cos,
            1.0 - alpha * a,
            1.0 + alpha / a,
            -2.0 * cos,
            1.0 - alpha / a,
        )
    }

    /// RBJ cookbook band-pass (constant 0 dB peak gain).
    pub fn bandpass(rate: f32, freq: f32, q: f32) -> Self {
        let w0 = 2.0 * PI * freq / rate;
        let (sin, cos) = w0.sin_cos();
        let alpha = sin / (2.0 * q);
        Self::from_raw(alpha, 0.0, -alpha, 1.0 + alpha, -2.0 * cos, 1.0 - alpha)
    }

    /// Transposed direct form II.
    #[inline]
    pub fn process(&mut self, x: f32) -> f32 {
        let y = self.b0 * x + self.z1;
        self.z1 = self.b1 * x - self.a1 * y + self.z2;
        self.z2 = self.b2 * x - self.a2 * y;
        y
    }

    /// Takes new coefficients but keeps the filter's state, so a setting change does not click.
    pub fn retune(&mut self, other: &Biquad) {
        self.b0 = other.b0;
        self.b1 = other.b1;
        self.b2 = other.b2;
        self.a1 = other.a1;
        self.a2 = other.a2;
    }
}

// ----------------------------------------------------------------------------------------------
// Dynamics

/// One-pole smoothing coefficient for a time constant.
fn coef(rate: f32, seconds: f32) -> f32 {
    (-1.0 / (rate * seconds.max(1e-5))).exp()
}

/// A feed-forward compressor on a peak envelope, with make-up gain.
#[derive(Clone, Debug)]
pub struct Compressor {
    threshold_db: f32,
    ratio: f32,
    makeup: f32,
    attack: f32,
    release: f32,
    env: f32,
    on: bool,
}

impl Compressor {
    pub fn new(rate: f32, mode: Compression) -> Self {
        let mut c = Compressor {
            threshold_db: 0.0,
            ratio: 1.0,
            makeup: 1.0,
            attack: coef(rate, 0.005),
            release: coef(rate, 0.12),
            env: 0.0,
            on: false,
        };
        c.set_mode(mode);
        c
    }

    /// Light and strong settings are our own: gentle levelling for a singer moving on the mic.
    pub fn set_mode(&mut self, mode: Compression) {
        let (on, threshold_db, ratio, makeup_db) = match mode {
            Compression::Off => (false, 0.0, 1.0, 0.0),
            Compression::Light => (true, -18.0, 2.0, 3.0),
            Compression::Strong => (true, -24.0, 4.0, 6.0),
        };
        self.on = on;
        self.threshold_db = threshold_db;
        self.ratio = ratio;
        self.makeup = db_to_gain(makeup_db);
    }

    #[inline]
    pub fn process(&mut self, x: f32) -> f32 {
        if !self.on {
            return x;
        }
        let level = x.abs();
        let c = if level > self.env {
            self.attack
        } else {
            self.release
        };
        self.env = c * self.env + (1.0 - c) * level;
        let env_db = gain_to_db(self.env);
        let over = env_db - self.threshold_db;
        let reduction_db = if over > 0.0 {
            over - over / self.ratio
        } else {
            0.0
        };
        x * db_to_gain(-reduction_db) * self.makeup
    }
}

/// A peak limiter for the final mix: never lets a sample past the ceiling, recovers smoothly.
#[derive(Clone, Debug)]
pub struct Limiter {
    ceiling: f32,
    gain: f32,
    release: f32,
}

impl Limiter {
    pub fn new(rate: f32, ceiling_db: f32) -> Self {
        Limiter {
            ceiling: db_to_gain(ceiling_db),
            gain: 1.0,
            release: coef(rate, 0.08),
        }
    }

    /// Limits one stereo frame with a shared gain, so the image does not shift.
    #[inline]
    pub fn process(&mut self, l: f32, r: f32) -> (f32, f32) {
        let peak = l.abs().max(r.abs());
        let needed = if peak * self.gain > self.ceiling {
            self.ceiling / peak
        } else {
            1.0
        };
        if needed < self.gain {
            self.gain = needed;
        } else {
            self.gain = self.release * self.gain + (1.0 - self.release) * needed.min(1.0);
        }
        (l * self.gain, r * self.gain)
    }
}

// ----------------------------------------------------------------------------------------------
// Echo

/// A delay line with feedback and a high cut on the repeats, so each echo is a little darker.
#[derive(Clone, Debug)]
pub struct Echo {
    buf: Vec<f32>,
    pos: usize,
    delay: usize,
    feedback: f32,
    wet: f32,
    damp: Biquad,
}

/// The longest echo time any speed uses, plus room.
const MAX_ECHO_SECONDS: f32 = 0.5;

impl Echo {
    pub fn new(rate: f32) -> Self {
        Echo {
            buf: vec![0.0; (rate * MAX_ECHO_SECONDS) as usize + 1],
            pos: 0,
            delay: 1,
            feedback: 0.0,
            wet: 0.0,
            damp: Biquad::lowpass(rate, 3500.0, 0.707),
        }
    }

    pub fn set(&mut self, rate: f32, amount: f32, speed: EchoSpeed) {
        let a = (amount / 100.0).clamp(0.0, 1.0);
        self.delay = ((rate * speed.seconds()) as usize).clamp(1, self.buf.len() - 1);
        self.wet = 0.6 * a;
        self.feedback = 0.15 + 0.4 * a;
    }

    /// Returns only the echoes (the dry voice is added by the caller).
    #[inline]
    pub fn process(&mut self, x: f32) -> f32 {
        if self.wet <= 0.0 {
            return 0.0;
        }
        let len = self.buf.len();
        let read = (self.pos + len - self.delay) % len;
        let delayed = self.buf[read];
        let darker = self.damp.process(delayed);
        self.buf[self.pos] = x + darker * self.feedback;
        self.pos = (self.pos + 1) % len;
        delayed * self.wet
    }
}

// ----------------------------------------------------------------------------------------------
// Freeverb (Jezar at Dreampoint, public domain), mono in, stereo out.

const COMBS: [usize; 8] = [1116, 1188, 1277, 1356, 1422, 1491, 1557, 1617];
const ALLPASSES: [usize; 4] = [556, 441, 341, 225];
const SPREAD: usize = 23;
const FIXED_GAIN: f32 = 0.015;

#[derive(Clone, Debug)]
struct Comb {
    buf: Vec<f32>,
    pos: usize,
    store: f32,
}

impl Comb {
    fn new(len: usize) -> Self {
        Comb {
            buf: vec![0.0; len.max(1)],
            pos: 0,
            store: 0.0,
        }
    }

    #[inline]
    fn process(&mut self, x: f32, feedback: f32, damp: f32) -> f32 {
        let out = self.buf[self.pos];
        self.store = out * (1.0 - damp) + self.store * damp;
        self.buf[self.pos] = x + self.store * feedback;
        self.pos = (self.pos + 1) % self.buf.len();
        out
    }
}

#[derive(Clone, Debug)]
struct Allpass {
    buf: Vec<f32>,
    pos: usize,
}

impl Allpass {
    fn new(len: usize) -> Self {
        Allpass {
            buf: vec![0.0; len.max(1)],
            pos: 0,
        }
    }

    #[inline]
    fn process(&mut self, x: f32) -> f32 {
        let delayed = self.buf[self.pos];
        let out = -x + delayed;
        self.buf[self.pos] = x + delayed * 0.5;
        self.pos = (self.pos + 1) % self.buf.len();
        out
    }
}

#[derive(Clone, Debug)]
pub struct Reverb {
    combs: [Vec<Comb>; 2],
    allpasses: [Vec<Allpass>; 2],
    feedback: f32,
    damp: f32,
    wet: f32,
}

impl Reverb {
    pub fn new(rate: f32) -> Self {
        // The tunings are for 44.1 kHz; scale them to this rate.
        let scale = |n: usize| ((n as f32) * rate / 44_100.0).round() as usize;
        let side = |extra: usize| -> (Vec<Comb>, Vec<Allpass>) {
            (
                COMBS.iter().map(|&n| Comb::new(scale(n + extra))).collect(),
                ALLPASSES
                    .iter()
                    .map(|&n| Allpass::new(scale(n + extra)))
                    .collect(),
            )
        };
        let (cl, al) = side(0);
        let (cr, ar) = side(SPREAD);
        Reverb {
            combs: [cl, cr],
            allpasses: [al, ar],
            feedback: 0.0,
            damp: 0.5,
            wet: 0.0,
        }
    }

    pub fn set(&mut self, amount: f32, space: Space) {
        let (room, damp) = space.room_and_damp();
        // Freeverb's own scaling: feedback = room * 0.28 + 0.7, damping * 0.4.
        self.feedback = room * 0.28 + 0.7;
        self.damp = damp * 0.4;
        self.wet = (amount / 100.0).clamp(0.0, 1.0) * 3.0;
    }

    /// Returns only the reverb (the dry voice is added by the caller).
    #[inline]
    pub fn process(&mut self, x: f32) -> (f32, f32) {
        if self.wet <= 0.0 {
            return (0.0, 0.0);
        }
        let input = x * FIXED_GAIN;
        let mut out = [0.0f32; 2];
        for (side, value) in out.iter_mut().enumerate() {
            let mut sum = 0.0;
            for comb in &mut self.combs[side] {
                sum += comb.process(input, self.feedback, self.damp);
            }
            for ap in &mut self.allpasses[side] {
                sum = ap.process(sum);
            }
            *value = sum * self.wet;
        }
        (out[0], out[1])
    }
}

// ----------------------------------------------------------------------------------------------
// Howl guard (our own design, not taken from a product)

/// Feedback howl is a loud, nearly pure tone that holds steady; singing has harmonics. The guard
/// follows the tone's frequency from zero crossings, measures how much of the signal sits in a
/// narrow band around it, and when one mic holds a loud pure tone for HOLD seconds it turns that
/// mic down by DUCK_DB for DUCK_SECONDS.
#[derive(Clone, Debug)]
pub struct HowlGuard {
    rate: f32,
    block: usize,
    count: usize,
    crossings: usize,
    last: f32,
    energy: f32,
    band_energy: f32,
    band: Biquad,
    band_freq: f32,
    held: f32,
    duck_left: f32,
    gain: f32,
    /// Set when the guard turns the mic down; the engine reads and clears it.
    pub tripped: bool,
}

pub const HOWL_HOLD_SECONDS: f32 = 0.5;
pub const HOWL_DUCK_DB: f32 = -6.0;
pub const HOWL_DUCK_SECONDS: f32 = 3.0;
/// Share of the signal in the narrow band that counts as a pure tone.
const HOWL_PURITY: f32 = 0.85;
/// Width of the band around the tone (a Q of 8 is about an eighth of the frequency wide).
const HOWL_Q: f32 = 8.0;
/// Level a howl must reach, in dBFS RMS.
const HOWL_LEVEL_DB: f32 = -20.0;

impl HowlGuard {
    pub fn new(rate: f32) -> Self {
        HowlGuard {
            rate,
            block: (rate * 0.04) as usize,
            count: 0,
            crossings: 0,
            last: 0.0,
            energy: 0.0,
            band_energy: 0.0,
            band: Biquad::bandpass(rate, 1000.0, HOWL_Q),
            band_freq: 1000.0,
            held: 0.0,
            duck_left: 0.0,
            gain: 1.0,
            tripped: false,
        }
    }

    /// Watches one dry sample and returns the gain to apply to this mic now.
    #[inline]
    pub fn process(&mut self, x: f32) -> f32 {
        if (x >= 0.0) != (self.last >= 0.0) {
            self.crossings += 1;
        }
        self.last = x;
        let b = self.band.process(x);
        self.energy += x * x;
        self.band_energy += b * b;
        self.count += 1;
        if self.count >= self.block {
            let seconds = self.count as f32 / self.rate;
            let rms_db = gain_to_db((self.energy / self.count as f32).sqrt());
            let purity = if self.energy > 0.0 {
                // A sine through a unity-peak band-pass keeps all its energy.
                (self.band_energy / self.energy).min(1.0)
            } else {
                0.0
            };
            if rms_db > HOWL_LEVEL_DB && purity > HOWL_PURITY {
                self.held += seconds;
            } else {
                self.held = 0.0;
            }
            if self.held >= HOWL_HOLD_SECONDS && self.duck_left <= 0.0 {
                self.duck_left = HOWL_DUCK_SECONDS;
                self.tripped = true;
                self.held = 0.0;
            }
            self.duck_left = (self.duck_left - seconds).max(0.0);
            // Follow the tone: retune the band to the frequency the crossings show.
            let freq = self.crossings as f32 / (2.0 * seconds);
            if freq > 80.0 && freq < self.rate / 4.0 && (freq - self.band_freq).abs() > 2.0 {
                self.band_freq = freq;
                let next = Biquad::bandpass(self.rate, freq, HOWL_Q);
                self.band.retune(&next);
            }
            self.count = 0;
            self.crossings = 0;
            self.energy = 0.0;
            self.band_energy = 0.0;
        }
        let target = if self.duck_left > 0.0 {
            db_to_gain(HOWL_DUCK_DB)
        } else {
            1.0
        };
        // Glide about 10 ms so the duck does not click.
        let glide = 1.0 - (-1.0 / (self.rate * 0.01)).exp();
        self.gain += (target - self.gain) * glide;
        self.gain
    }
}

// ----------------------------------------------------------------------------------------------
// One mic's chain

pub struct MicChain {
    rate: f32,
    gain: f32,
    low_cut: Option<Biquad>,
    presence: Option<Biquad>,
    compressor: Compressor,
    echo: Echo,
    reverb: Reverb,
    howl: HowlGuard,
    howl_on: bool,
    /// Highest output level since the engine last read it, for the admin's meter.
    pub peak: f32,
}

impl MicChain {
    pub fn new(rate: f32, fx: &MicFx, howl_guard: bool) -> Self {
        let mut chain = MicChain {
            rate,
            gain: 1.0,
            low_cut: None,
            presence: None,
            compressor: Compressor::new(rate, fx.compressor),
            echo: Echo::new(rate),
            reverb: Reverb::new(rate),
            howl: HowlGuard::new(rate),
            howl_on: howl_guard,
            peak: 0.0,
        };
        chain.set(fx, howl_guard);
        chain
    }

    /// Takes new settings without allocating or clearing the effect tails.
    pub fn set(&mut self, fx: &MicFx, howl_guard: bool) {
        let rate = self.rate;
        self.gain = volume_gain(fx.volume);
        let low = Biquad::highpass(rate, 100.0, 0.707);
        match (&mut self.low_cut, fx.low_cut) {
            (Some(f), true) => f.retune(&low),
            (slot, true) => *slot = Some(low),
            (slot, false) => *slot = None,
        }
        let lift = Biquad::peaking(rate, 4000.0, 0.8, 3.0);
        match (&mut self.presence, fx.presence) {
            (Some(f), true) => f.retune(&lift),
            (slot, true) => *slot = Some(lift),
            (slot, false) => *slot = None,
        }
        self.compressor.set_mode(fx.compressor);
        self.echo.set(rate, fx.echo, fx.echo_speed);
        self.reverb.set(fx.reverb, fx.space);
        self.howl_on = howl_guard;
    }

    /// One dry mic sample in, one stereo frame out.
    #[inline]
    pub fn process(&mut self, x: f32) -> (f32, f32) {
        let duck = self.howl.process(x);
        let duck = if self.howl_on { duck } else { 1.0 };
        let mut v = x;
        if let Some(f) = &mut self.low_cut {
            v = f.process(v);
        }
        if let Some(f) = &mut self.presence {
            v = f.process(v);
        }
        v = self.compressor.process(v);
        let echo = self.echo.process(v);
        let wet_in = v + echo;
        let (rl, rr) = self.reverb.process(wet_in);
        let g = self.gain * duck;
        let l = (wet_in + rl) * g;
        let r = (wet_in + rr) * g;
        self.peak = self.peak.max(l.abs()).max(r.abs());
        (l, r)
    }

    /// True once each time the howl guard turns this mic down.
    pub fn take_howl(&mut self) -> bool {
        std::mem::take(&mut self.howl.tripped) && self.howl_on
    }
}

#[cfg(test)]
mod tests {
    use super::*;

    const RATE: f32 = 48_000.0;

    fn sine(freq: f32, amp: f32, seconds: f32) -> Vec<f32> {
        (0..(RATE * seconds) as usize)
            .map(|i| amp * (2.0 * PI * freq * i as f32 / RATE).sin())
            .collect()
    }

    fn rms(x: &[f32]) -> f32 {
        (x.iter().map(|v| v * v).sum::<f32>() / x.len() as f32).sqrt()
    }

    #[test]
    fn volume_curve_is_unity_at_seventy() {
        assert_eq!(volume_gain(0.0), 0.0);
        assert!((volume_gain(70.0) - 1.0).abs() < 1e-6);
        assert!((gain_to_db(volume_gain(100.0)) - 6.0).abs() < 0.01);
        assert!(volume_gain(35.0) < volume_gain(50.0));
    }

    #[test]
    fn low_cut_removes_rumble_and_keeps_the_voice() {
        let mut f = Biquad::highpass(RATE, 100.0, 0.707);
        let rumble: Vec<f32> = sine(30.0, 0.5, 1.0)
            .into_iter()
            .map(|x| f.process(x))
            .collect();
        let mut f = Biquad::highpass(RATE, 100.0, 0.707);
        let voice: Vec<f32> = sine(1000.0, 0.5, 1.0)
            .into_iter()
            .map(|x| f.process(x))
            .collect();
        let half = (RATE * 0.5) as usize;
        assert!(gain_to_db(rms(&rumble[half..]) / rms(&sine(30.0, 0.5, 0.5))) < -18.0);
        assert!(gain_to_db(rms(&voice[half..]) / rms(&sine(1000.0, 0.5, 0.5))).abs() < 0.2);
    }

    #[test]
    fn presence_lifts_about_three_db_at_four_khz() {
        let mut f = Biquad::peaking(RATE, 4000.0, 0.8, 3.0);
        let out: Vec<f32> = sine(4000.0, 0.1, 1.0)
            .into_iter()
            .map(|x| f.process(x))
            .collect();
        let half = (RATE * 0.5) as usize;
        let lift = gain_to_db(rms(&out[half..]) / rms(&sine(4000.0, 0.1, 0.5)));
        assert!((lift - 3.0).abs() < 0.3, "{lift}");
    }

    #[test]
    fn compressor_turns_loud_singing_down_and_off_does_nothing() {
        let mut c = Compressor::new(RATE, Compression::Strong);
        let loud = sine(440.0, 0.9, 1.0);
        let out: Vec<f32> = loud.iter().map(|&x| c.process(x)).collect();
        let half = (RATE * 0.5) as usize;
        assert!(rms(&out[half..]) < rms(&loud[half..]) * 0.8);
        let mut off = Compressor::new(RATE, Compression::Off);
        assert_eq!(off.process(0.7), 0.7);
    }

    #[test]
    fn limiter_holds_the_ceiling() {
        let mut lim = Limiter::new(RATE, -1.0);
        let ceiling = db_to_gain(-1.0);
        for x in sine(200.0, 2.0, 0.5) {
            let (l, r) = lim.process(x, -x);
            assert!(l.abs() <= ceiling + 1e-5 && r.abs() <= ceiling + 1e-5);
        }
        let mut quiet = Limiter::new(RATE, -1.0);
        assert_eq!(quiet.process(0.1, 0.1), (0.1, 0.1));
    }

    #[test]
    fn echo_repeats_after_its_delay() {
        let mut e = Echo::new(RATE);
        e.set(RATE, 50.0, EchoSpeed::Quick);
        let delay = (RATE * EchoSpeed::Quick.seconds()) as usize;
        let mut out = Vec::new();
        for i in 0..delay * 3 {
            out.push(e.process(if i == 0 { 1.0 } else { 0.0 }));
        }
        assert_eq!(out[delay - 1], 0.0);
        assert!(out[delay] > 0.2, "first echo {}", out[delay]);
        let second = out[delay * 2 - 5..delay * 2 + 5]
            .iter()
            .fold(0f32, |m, v| m.max(v.abs()));
        assert!(second > 0.0 && second < out[delay], "repeats fade");
        let mut off = Echo::new(RATE);
        off.set(RATE, 0.0, EchoSpeed::Slow);
        assert_eq!(off.process(1.0), 0.0);
    }

    #[test]
    fn reverb_leaves_a_tail_that_dies_away() {
        let mut r = Reverb::new(RATE);
        r.set(50.0, Space::Hall);
        let mut tail = Vec::new();
        for i in 0..(RATE * 3.0) as usize {
            let (l, rr) = r.process(if i < 480 { 0.5 } else { 0.0 });
            tail.push(l.abs().max(rr.abs()));
        }
        let early = tail[(RATE * 0.1) as usize..(RATE * 0.3) as usize]
            .iter()
            .fold(0f32, |m, v| m.max(*v));
        let late = tail[(RATE * 2.7) as usize..]
            .iter()
            .fold(0f32, |m, v| m.max(*v));
        assert!(early > 1e-3, "tail {early}");
        assert!(late < early / 10.0, "early {early} late {late}");
        let mut dry = Reverb::new(RATE);
        dry.set(0.0, Space::Stadium);
        assert_eq!(dry.process(1.0), (0.0, 0.0));
    }

    #[test]
    fn howl_guard_ducks_a_loud_pure_tone() {
        let mut g = HowlGuard::new(RATE);
        let mut last = 1.0;
        let mut tripped_at = None;
        for (i, x) in sine(2200.0, 0.5, 1.5).into_iter().enumerate() {
            last = g.process(x);
            if g.tripped && tripped_at.is_none() {
                tripped_at = Some(i as f32 / RATE);
            }
        }
        let at = tripped_at.expect("a held loud tone trips the guard");
        assert!((0.45..0.9).contains(&at), "tripped at {at}");
        assert!((gain_to_db(last) - HOWL_DUCK_DB).abs() < 0.5);
    }

    #[test]
    fn howl_guard_leaves_singing_and_quiet_tones_alone() {
        // A held sung note: a fundamental with strong harmonics.
        let mut g = HowlGuard::new(RATE);
        for i in 0..(RATE * 2.0) as usize {
            let t = i as f32 / RATE;
            let x = (1..=6)
                .map(|h| 0.5 / h as f32 * (2.0 * PI * 220.0 * h as f32 * t).sin())
                .sum::<f32>();
            g.process(x * 0.6);
        }
        assert!(!g.tripped, "a sung note is not a howl");
        // A pure tone that stays quiet.
        let mut q = HowlGuard::new(RATE);
        for x in sine(2200.0, 0.02, 2.0) {
            q.process(x);
        }
        assert!(!q.tripped, "a quiet tone is not a howl");
    }

    #[test]
    fn chain_passes_a_dry_mic_at_unity_and_can_be_silenced() {
        let dry = MicFx {
            volume: 70.0,
            reverb: 0.0,
            echo: 0.0,
            compressor: Compression::Off,
            low_cut: false,
            presence: false,
            ..MicFx::default()
        };
        let mut chain = MicChain::new(RATE, &dry, true);
        assert_eq!(chain.process(0.25), (0.25, 0.25));
        let mut muted = MicChain::new(
            RATE,
            &MicFx {
                volume: 0.0,
                ..dry.clone()
            },
            true,
        );
        assert_eq!(muted.process(0.25), (0.0, 0.0));
    }

    #[test]
    fn settings_read_from_the_room_json() {
        let fx: MicFx = serde_json::from_str(
            r#"{"volume":55,"reverb":35,"space":"hall","echo":10,"echoSpeed":"slow","compressor":"strong","lowCut":false,"presence":true}"#,
        )
        .unwrap();
        assert_eq!(fx.space, Space::Hall);
        assert_eq!(fx.echo_speed, EchoSpeed::Slow);
        assert_eq!(fx.compressor, Compression::Strong);
        assert!(fx.presence && !fx.low_cut);
        let partial: MicFx = serde_json::from_str(r#"{"reverb":0}"#).unwrap();
        assert_eq!(partial.volume, 70.0);
    }
}
