//! Runs the mic chains on the computer's audio devices with cpal (https://docs.rs/cpal).
//!
//! Each input device gets one input stream; its callback splits out each mic's channel into that
//! mic's lock-free ring buffer (rtrb). One output stream pulls every mic from its buffer, runs its
//! chain ([`crate::fx::MicChain`]), mixes them, limits the result and plays it. The buffers are kept
//! nearly empty so the delay stays at about one device buffer each way.
//!
//! All streams live on one engine thread, so the rest of the app only sends it commands.

use std::collections::BTreeMap;
use std::sync::atomic::{AtomicBool, AtomicU32, AtomicU64, Ordering};
use std::sync::mpsc::{self, Receiver, Sender};
use std::sync::{Arc, Mutex};
use std::thread;
use std::time::{Duration, Instant};

use anyhow::{Context, Result, anyhow, bail};
use cpal::traits::{DeviceTrait, HostTrait, StreamTrait};
use cpal::{FromSample, SampleFormat, SizedSample, StreamConfig};
use serde::{Deserialize, Serialize};

use crate::fx::{Limiter, MicChain, MicFx, gain_to_db};

/// Device buffer we ask for, in frames: about 5 ms at 48 kHz. Hosts that refuse it get their default.
pub const WANTED_BUFFER: u32 = 256;
/// Ceiling for the mixed mics, in dBFS.
const MIX_CEILING_DB: f32 = -1.0;
/// Room in each mic's ring buffer, in seconds. Only a few milliseconds are ever kept.
const RING_SECONDS: f32 = 0.25;
/// Largest block the output callback processes at once, in frames.
const MAX_BLOCK: usize = 8192;

#[derive(Clone, Debug, Default, PartialEq, Serialize, Deserialize)]
#[serde(rename_all = "camelCase", default)]
pub struct MonitorConfig {
    /// "Play mics through speakers". Off stops every stream.
    pub enabled: bool,
    /// Output device name; `None` plays where the system plays by default (the same place as the
    /// music, unless the host picked another device for the stage).
    pub output: Option<String>,
    pub howl_guard: bool,
    pub mics: Vec<MicConfig>,
}

#[derive(Clone, Debug, Default, PartialEq, Serialize, Deserialize)]
#[serde(rename_all = "camelCase", default)]
pub struct MicConfig {
    pub id: String,
    /// The input device's name as the browser shows it (its label); matched to the system's
    /// device names. `None` uses the default input.
    pub input: Option<String>,
    /// Input channel on that device, from 0.
    pub channel: u16,
    pub fx: MicFx,
}

#[derive(Clone, Debug, Default, PartialEq, Serialize)]
#[serde(rename_all = "camelCase")]
pub struct MicStatus {
    pub id: String,
    /// The device this mic was opened on, or `None` when it could not be.
    pub input: Option<String>,
    /// Output level in dBFS since the last status read.
    pub level_db: f32,
    /// How many times the howl guard has turned this mic down since it started.
    pub howls: u64,
}

#[derive(Clone, Debug, Default, PartialEq, Serialize)]
#[serde(rename_all = "camelCase")]
pub struct Status {
    pub running: bool,
    pub error: Option<String>,
    pub output: Option<String>,
    pub sample_rate: Option<u32>,
    /// The engine's own estimate of mic-to-speaker delay: what the devices report for their
    /// buffers plus what waits in the ring buffer. Speakers and TVs can add more.
    pub latency_ms: Option<f64>,
    /// Times the output ran out of mic samples (each one is a tiny dropout).
    pub underruns: u64,
    pub mics: Vec<MicStatus>,
}

#[derive(Clone, Debug, Default, PartialEq, Serialize)]
#[serde(rename_all = "camelCase")]
pub struct DeviceInfo {
    pub name: String,
    pub channels: u16,
}

#[derive(Clone, Debug, Default, PartialEq, Serialize)]
#[serde(rename_all = "camelCase")]
pub struct Devices {
    pub inputs: Vec<DeviceInfo>,
    pub outputs: Vec<DeviceInfo>,
    pub default_input: Option<String>,
    pub default_output: Option<String>,
}

/// Picks the device whose name best fits `wanted`: the same name ignoring case, then one name
/// containing the other (browsers often add or drop words such as "Microphone (…)").
pub fn match_device(names: &[String], wanted: &str) -> Option<usize> {
    let w = wanted.trim().to_lowercase();
    if w.is_empty() {
        return None;
    }
    let lower: Vec<String> = names.iter().map(|n| n.trim().to_lowercase()).collect();
    if let Some(i) = lower.iter().position(|n| *n == w) {
        return Some(i);
    }
    lower
        .iter()
        .enumerate()
        .filter(|(_, n)| !n.is_empty() && (n.contains(&w) || w.contains(n.as_str())))
        // The closest in length is the most specific match.
        .min_by_key(|(_, n)| n.len().abs_diff(w.len()))
        .map(|(i, _)| i)
}

/// Turns a resampling ratio and a fill target into how many frames to drop so the buffer holds
/// at most `target + slack` frames. Pure, so the latency rule is tested without devices.
pub fn frames_to_drop(available: usize, target: usize, slack: usize) -> usize {
    available.saturating_sub(target + slack)
}

fn device_name(device: &cpal::Device) -> String {
    device
        .description()
        .map(|d| d.name().to_string())
        .unwrap_or_else(|_| device.to_string())
}

/// Lists the computer's audio inputs and outputs.
pub fn devices() -> Result<Devices> {
    let host = cpal::default_host();
    let info = |d: &cpal::Device, input: bool| -> Option<DeviceInfo> {
        let config = if input {
            d.default_input_config().ok()?
        } else {
            d.default_output_config().ok()?
        };
        Some(DeviceInfo {
            name: device_name(d),
            channels: config.channels(),
        })
    };
    Ok(Devices {
        inputs: host
            .input_devices()?
            .filter_map(|d| info(&d, true))
            .collect(),
        outputs: host
            .output_devices()?
            .filter_map(|d| info(&d, false))
            .collect(),
        default_input: host.default_input_device().map(|d| device_name(&d)),
        default_output: host.default_output_device().map(|d| device_name(&d)),
    })
}

// ----------------------------------------------------------------------------------------------
// Shared between the engine thread and the audio callbacks. Nothing here blocks the audio
// thread: settings are taken with try_lock, everything else is atomics.

struct Shared {
    /// Raised whenever `fx` changes, so the output callback knows to look.
    version: AtomicU64,
    fx: Mutex<(Vec<MicFx>, bool)>,
    levels: Vec<AtomicU32>,
    howls: Vec<AtomicU64>,
    underruns: AtomicU64,
    /// Device delay the callbacks see, in microseconds.
    out_delay_us: AtomicU64,
    in_delay_us: AtomicU64,
    error: Mutex<Option<String>>,
    click: Click,
}

/// The delay test: the output plays one short click; the inputs listen for it.
#[derive(Default)]
struct Click {
    requested: AtomicBool,
    /// When the click leaves the speaker, by the wall clock.
    sent: Mutex<Option<Instant>>,
    /// When a mic heard it.
    heard: Mutex<Option<Instant>>,
}

struct Running {
    key: Vec<(Option<String>, u16)>,
    output: Option<String>,
    rate: u32,
    shared: Arc<Shared>,
    mic_inputs: Vec<Option<String>>,
    ids: Vec<String>,
    ring_fill_frames: usize,
    _streams: Vec<cpal::Stream>,
}

enum Cmd {
    Apply(MonitorConfig, Sender<Result<()>>),
    Status(Sender<Status>),
    TestDelay(Sender<Result<f64>>),
}

/// The monitor as the app holds it: a handle to the engine thread.
pub struct Monitor {
    tx: Sender<Cmd>,
}

impl Default for Monitor {
    fn default() -> Self {
        Self::new()
    }
}

impl Monitor {
    pub fn new() -> Self {
        let (tx, rx) = mpsc::channel();
        thread::Builder::new()
            .name("songbird-monitor".into())
            .spawn(move || engine_thread(rx))
            .expect("start the mic monitor thread");
        Monitor { tx }
    }

    /// Starts, changes or stops monitoring. Effect changes apply without restarting the streams.
    pub fn apply(&self, config: MonitorConfig) -> Result<()> {
        let (reply, answer) = mpsc::channel();
        self.tx
            .send(Cmd::Apply(config, reply))
            .map_err(|_| anyhow!("the mic monitor stopped"))?;
        answer
            .recv()
            .map_err(|_| anyhow!("the mic monitor stopped"))?
    }

    pub fn status(&self) -> Status {
        let (reply, answer) = mpsc::channel();
        if self.tx.send(Cmd::Status(reply)).is_err() {
            return Status {
                error: Some("the mic monitor stopped".into()),
                ..Status::default()
            };
        }
        answer.recv().unwrap_or_default()
    }

    /// Plays a click and times how long until a mic hears it: the real round trip through the
    /// speakers, the air and the mic, in milliseconds.
    pub fn test_delay(&self) -> Result<f64> {
        let (reply, answer) = mpsc::channel();
        self.tx
            .send(Cmd::TestDelay(reply))
            .map_err(|_| anyhow!("the mic monitor stopped"))?;
        answer
            .recv()
            .map_err(|_| anyhow!("the mic monitor stopped"))?
    }
}

fn engine_thread(rx: Receiver<Cmd>) {
    let mut running: Option<Running> = None;
    let mut last_error: Option<String> = None;
    while let Ok(cmd) = rx.recv() {
        match cmd {
            Cmd::Apply(config, reply) => {
                let result = apply(&mut running, &config);
                last_error = result.as_ref().err().map(|e| format!("{e:#}"));
                let _ = reply.send(result);
            }
            Cmd::Status(reply) => {
                let _ = reply.send(status_of(running.as_ref(), last_error.clone()));
            }
            Cmd::TestDelay(reply) => {
                let _ = reply.send(test_delay(running.as_ref()));
            }
        }
    }
}

fn apply(running: &mut Option<Running>, config: &MonitorConfig) -> Result<()> {
    if !config.enabled || config.mics.is_empty() {
        *running = None;
        return Ok(());
    }
    let key: Vec<(Option<String>, u16)> = config
        .mics
        .iter()
        .map(|m| (m.input.clone(), m.channel))
        .collect();
    if let Some(r) = running.as_ref()
        && r.key == key
        && r.output == config.output
    {
        // Same devices: only the effects changed.
        let mut fx = r.shared.fx.lock().unwrap();
        *fx = (
            config.mics.iter().map(|m| m.fx.clone()).collect(),
            config.howl_guard,
        );
        r.shared.version.fetch_add(1, Ordering::Release);
        return Ok(());
    }
    *running = None;
    *running = Some(start(config, key)?);
    Ok(())
}

fn status_of(running: Option<&Running>, last_error: Option<String>) -> Status {
    let Some(r) = running else {
        return Status {
            error: last_error,
            ..Status::default()
        };
    };
    let s = &r.shared;
    let micros = s.out_delay_us.load(Ordering::Relaxed) + s.in_delay_us.load(Ordering::Relaxed);
    let latency = micros as f64 / 1000.0 + r.ring_fill_frames as f64 * 1000.0 / f64::from(r.rate);
    Status {
        running: true,
        error: s.error.lock().unwrap().clone(),
        output: r.output.clone(),
        sample_rate: Some(r.rate),
        latency_ms: Some((latency * 10.0).round() / 10.0),
        underruns: s.underruns.load(Ordering::Relaxed),
        mics: r
            .ids
            .iter()
            .enumerate()
            .map(|(i, id)| MicStatus {
                id: id.clone(),
                input: r.mic_inputs[i].clone(),
                level_db: gain_to_db(f32::from_bits(s.levels[i].swap(0, Ordering::Relaxed))),
                howls: s.howls[i].load(Ordering::Relaxed),
            })
            .collect(),
    }
}

fn test_delay(running: Option<&Running>) -> Result<f64> {
    let Some(r) = running else {
        bail!("turn on \"Play mics through speakers\" first");
    };
    let click = &r.shared.click;
    *click.sent.lock().unwrap() = None;
    *click.heard.lock().unwrap() = None;
    click.requested.store(true, Ordering::Release);
    let deadline = Instant::now() + Duration::from_secs(2);
    while Instant::now() < deadline {
        thread::sleep(Duration::from_millis(20));
        let sent = *click.sent.lock().unwrap();
        let heard = *click.heard.lock().unwrap();
        if let (Some(sent), Some(heard)) = (sent, heard) {
            let ms = heard.saturating_duration_since(sent).as_secs_f64() * 1000.0;
            return Ok((ms * 10.0).round() / 10.0);
        }
    }
    click.requested.store(false, Ordering::Release);
    bail!("no mic heard the test click: turn the speakers up or hold a mic near one")
}

// ----------------------------------------------------------------------------------------------
// Starting the streams

fn find(devices: impl Iterator<Item = cpal::Device>, wanted: &str) -> Option<cpal::Device> {
    let list: Vec<cpal::Device> = devices.collect();
    let names: Vec<String> = list.iter().map(device_name).collect();
    match_device(&names, wanted).map(|i| list[i].clone())
}

/// A stream config, its sample format and the buffer sizes the device allows.
type InputChoice = (StreamConfig, SampleFormat, Option<(u32, u32)>);

/// A config for `device` at `rate` with at least `channels`, preferring f32; else its default.
fn input_config(device: &cpal::Device, rate: u32, channels: u16) -> Result<InputChoice> {
    let mut best: Option<cpal::SupportedStreamConfigRange> = None;
    for range in device.supported_input_configs()? {
        if range.channels() < channels
            || range.min_sample_rate() > rate
            || range.max_sample_rate() < rate
        {
            continue;
        }
        let better = match &best {
            None => true,
            Some(b) => {
                (range.sample_format() == SampleFormat::F32
                    && b.sample_format() != SampleFormat::F32)
                    || (range.channels() < b.channels()
                        && (range.sample_format() == SampleFormat::F32)
                            == (b.sample_format() == SampleFormat::F32))
            }
        };
        if better {
            best = Some(range);
        }
    }
    let supported = match best {
        Some(range) => range.with_sample_rate(rate),
        None => device.default_input_config()?,
    };
    if supported.channels() < channels {
        bail!(
            "{} has {} input channels; this mic wants input {}",
            device_name(device),
            supported.channels(),
            channels
        );
    }
    let buffer = match supported.buffer_size() {
        cpal::SupportedBufferSize::Range { min, max } => Some((*min, *max)),
        cpal::SupportedBufferSize::Unknown => None,
    };
    Ok((supported.config(), supported.sample_format(), buffer))
}

fn with_buffer(mut config: StreamConfig, range: Option<(u32, u32)>) -> StreamConfig {
    if let Some((min, max)) = range
        && (min..=max).contains(&WANTED_BUFFER)
    {
        config.buffer_size = cpal::BufferSize::Fixed(WANTED_BUFFER);
    }
    config
}

fn start(config: &MonitorConfig, key: Vec<(Option<String>, u16)>) -> Result<Running> {
    let host = cpal::default_host();
    let output = match &config.output {
        Some(name) => find(host.output_devices()?, name)
            .with_context(|| format!("no speaker output called {name}"))?,
        None => host
            .default_output_device()
            .context("this computer has no speaker output")?,
    };
    let out_supported = output.default_output_config()?;
    let rate = out_supported.sample_rate();
    let out_buffer = match out_supported.buffer_size() {
        cpal::SupportedBufferSize::Range { min, max } => Some((*min, *max)),
        cpal::SupportedBufferSize::Unknown => None,
    };
    let out_format = out_supported.sample_format();
    let out_config = with_buffer(out_supported.config(), out_buffer);

    // Group the mics by input device.
    let mut by_device: BTreeMap<String, (cpal::Device, Vec<usize>)> = BTreeMap::new();
    let mut mic_inputs = vec![None; config.mics.len()];
    for (i, mic) in config.mics.iter().enumerate() {
        let device = match &mic.input {
            Some(name) => find(host.input_devices()?, name),
            None => host.default_input_device(),
        };
        let Some(device) = device else { continue };
        let name = device_name(&device);
        mic_inputs[i] = Some(name.clone());
        by_device
            .entry(name)
            .or_insert((device, Vec::new()))
            .1
            .push(i);
    }
    if by_device.is_empty() {
        bail!("none of the mics' inputs were found on this computer");
    }

    let shared = Arc::new(Shared {
        version: AtomicU64::new(0),
        fx: Mutex::new((
            config.mics.iter().map(|m| m.fx.clone()).collect(),
            config.howl_guard,
        )),
        levels: config.mics.iter().map(|_| AtomicU32::new(0)).collect(),
        howls: config.mics.iter().map(|_| AtomicU64::new(0)).collect(),
        underruns: AtomicU64::new(0),
        out_delay_us: AtomicU64::new(0),
        in_delay_us: AtomicU64::new(0),
        error: Mutex::new(None),
        click: Click::default(),
    });

    let mut streams = Vec::new();
    let mut readers: Vec<Option<Reader>> = (0..config.mics.len()).map(|_| None).collect();
    for (device, mics) in by_device.values() {
        let channels = mics
            .iter()
            .map(|&i| config.mics[i].channel + 1)
            .max()
            .unwrap_or(1);
        let (in_config, format, buffer) = input_config(device, rate, channels)?;
        let in_config = with_buffer(in_config, buffer);
        let in_rate = in_config.sample_rate;
        let mut writers = Vec::new();
        for &i in mics {
            let cap = (in_rate as f32 * RING_SECONDS) as usize;
            let (producer, consumer) = rtrb::RingBuffer::new(cap);
            writers.push((usize::from(config.mics[i].channel), producer));
            readers[i] = Some(Reader {
                consumer,
                step: f64::from(in_rate) / f64::from(rate),
                pos: 1.0,
                prev: 0.0,
                cur: 0.0,
            });
        }
        let input = InputSide {
            channels: usize::from(in_config.channels),
            rate: in_rate,
            writers,
            shared: shared.clone(),
            floor: 0.0,
        };
        // A fixed buffer is only asked for when the device says it supports it (`with_buffer`).
        let stream = build_input(device, &in_config, format, input)
            .with_context(|| format!("open {}", device_name(device)))?;
        stream.play()?;
        streams.push(stream);
    }

    let chains = config
        .mics
        .iter()
        .map(|m| MicChain::new(rate as f32, &m.fx, config.howl_guard))
        .collect();
    let block = match out_config.buffer_size {
        cpal::BufferSize::Fixed(n) => n as usize,
        cpal::BufferSize::Default => 512,
    };
    let out = OutputSide {
        channels: usize::from(out_config.channels),
        rate,
        readers,
        chains,
        limiter: Limiter::new(rate as f32, MIX_CEILING_DB),
        shared: shared.clone(),
        seen_version: 0,
        target: block,
        click_left: 0,
        mix_l: vec![0.0; MAX_BLOCK],
        mix_r: vec![0.0; MAX_BLOCK],
    };
    let stream = build_output(&output, &out_config, out_format, out)
        .with_context(|| format!("open {}", device_name(&output)))?;
    stream.play()?;
    streams.push(stream);

    Ok(Running {
        key,
        output: Some(device_name(&output)),
        rate,
        shared,
        mic_inputs,
        ids: config.mics.iter().map(|m| m.id.clone()).collect(),
        ring_fill_frames: block,
        _streams: streams,
    })
}

// ----------------------------------------------------------------------------------------------
// Input side

struct InputSide {
    channels: usize,
    rate: u32,
    writers: Vec<(usize, rtrb::Producer<f32>)>,
    shared: Arc<Shared>,
    /// Running average level, so the delay test hears a click above the room.
    floor: f32,
}

impl InputSide {
    fn take<T>(&mut self, data: &[T], info: &cpal::InputCallbackInfo)
    where
        T: SizedSample,
        f32: FromSample<T>,
    {
        let now = Instant::now();
        let ts = info.timestamp();
        let held = ts.callback.duration_since(ts.capture);
        self.shared
            .in_delay_us
            .store(held.as_micros() as u64, Ordering::Relaxed);
        let listening = self.shared.click.requested.load(Ordering::Acquire)
            || self
                .shared
                .click
                .sent
                .try_lock()
                .map(|s| s.is_some())
                .unwrap_or(false);
        let frames = data.len() / self.channels.max(1);
        for f in 0..frames {
            for (channel, producer) in &mut self.writers {
                let x: f32 = data[f * self.channels + *channel].to_sample();
                let _ = producer.push(x);
                if listening {
                    let level = x.abs();
                    if level > 0.2 && level > self.floor * 8.0 {
                        let heard_at = now
                            .checked_sub(held)
                            .and_then(|t| {
                                t.checked_add(Duration::from_secs_f64(
                                    f as f64 / f64::from(self.rate),
                                ))
                            })
                            .unwrap_or(now);
                        if let Ok(mut heard) = self.shared.click.heard.try_lock()
                            && heard.is_none()
                            && self
                                .shared
                                .click
                                .sent
                                .try_lock()
                                .map(|s| s.is_some())
                                .unwrap_or(false)
                        {
                            *heard = Some(heard_at);
                        }
                    }
                    self.floor = 0.999 * self.floor + 0.001 * level;
                }
            }
        }
    }
}

fn build_input(
    device: &cpal::Device,
    config: &StreamConfig,
    format: SampleFormat,
    side: InputSide,
) -> Result<cpal::Stream> {
    fn go<T>(
        device: &cpal::Device,
        config: &StreamConfig,
        mut side: InputSide,
    ) -> Result<cpal::Stream>
    where
        T: SizedSample + Send + 'static,
        f32: FromSample<T>,
    {
        let shared = side.shared.clone();
        Ok(device.build_input_stream::<T, _, _>(
            *config,
            move |data: &[T], info| side.take(data, info),
            move |e| *shared.error.lock().unwrap() = Some(e.to_string()),
            None,
        )?)
    }
    match format {
        SampleFormat::F32 => go::<f32>(device, config, side),
        SampleFormat::I16 => go::<i16>(device, config, side),
        SampleFormat::I32 => go::<i32>(device, config, side),
        SampleFormat::U16 => go::<u16>(device, config, side),
        other => bail!("input sample format {other} is not supported"),
    }
}

// ----------------------------------------------------------------------------------------------
// Output side

/// Reads one mic's samples at the output's rate (linear interpolation; a step of 1 when the
/// rates match, which costs one sample of delay).
struct Reader {
    consumer: rtrb::Consumer<f32>,
    step: f64,
    pos: f64,
    prev: f32,
    cur: f32,
}

impl Reader {
    #[inline]
    fn next(&mut self, underrun: &mut bool) -> f32 {
        self.pos += self.step;
        while self.pos >= 1.0 {
            self.prev = self.cur;
            match self.consumer.pop() {
                Ok(x) => self.cur = x,
                Err(_) => {
                    *underrun = true;
                    // Fade toward silence instead of holding a stuck value.
                    self.cur *= 0.5;
                }
            }
            self.pos -= 1.0;
        }
        self.prev + (self.cur - self.prev) * self.pos as f32
    }

    /// Drops what has piled up beyond the target, so delay cannot creep up.
    fn trim(&mut self, target: usize, slack: usize) {
        let drop = frames_to_drop(self.consumer.slots(), target, slack);
        if drop > 0
            && let Ok(chunk) = self.consumer.read_chunk(drop)
        {
            chunk.commit_all();
        }
    }
}

struct OutputSide {
    channels: usize,
    rate: u32,
    readers: Vec<Option<Reader>>,
    chains: Vec<MicChain>,
    limiter: Limiter,
    shared: Arc<Shared>,
    seen_version: u64,
    target: usize,
    click_left: usize,
    mix_l: Vec<f32>,
    mix_r: Vec<f32>,
}

impl OutputSide {
    fn fill<T>(&mut self, data: &mut [T], info: &cpal::OutputCallbackInfo)
    where
        T: SizedSample + FromSample<f32>,
    {
        let ts = info.timestamp();
        let ahead = ts.playback.duration_since(ts.callback);
        self.shared
            .out_delay_us
            .store(ahead.as_micros() as u64, Ordering::Relaxed);

        // New effect settings?
        let version = self.shared.version.load(Ordering::Acquire);
        if version != self.seen_version
            && let Ok(fx) = self.shared.fx.try_lock()
        {
            for (chain, settings) in self.chains.iter_mut().zip(fx.0.iter()) {
                chain.set(settings, fx.1);
            }
            self.seen_version = version;
        }

        // The delay test's click starts at the top of this block.
        if self.shared.click.requested.swap(false, Ordering::AcqRel) {
            self.click_left = (self.rate / 500) as usize; // 2 ms
            if let Ok(mut sent) = self.shared.click.sent.lock() {
                *sent = Some(Instant::now() + ahead);
            }
        }

        let channels = self.channels.max(1);
        let frames = data.len() / channels;
        let mut done = 0;
        while done < frames {
            let n = (frames - done).min(MAX_BLOCK);
            self.mix_l[..n].fill(0.0);
            self.mix_r[..n].fill(0.0);
            let mut underrun = false;
            for (reader, chain) in self.readers.iter_mut().zip(self.chains.iter_mut()) {
                let Some(reader) = reader else { continue };
                let target = (self.target as f64 * reader.step) as usize;
                reader.trim(target, target);
                for f in 0..n {
                    let x = reader.next(&mut underrun);
                    let (l, r) = chain.process(x);
                    self.mix_l[f] += l;
                    self.mix_r[f] += r;
                }
            }
            if underrun {
                self.shared.underruns.fetch_add(1, Ordering::Relaxed);
            }
            for f in 0..n {
                let (mut l, mut r) = self.limiter.process(self.mix_l[f], self.mix_r[f]);
                if self.click_left > 0 {
                    let phase = (self.click_left % 48) as f32 / 48.0;
                    let click = 0.8 * (2.0 * std::f32::consts::PI * phase).sin();
                    l += click;
                    r += click;
                    self.click_left -= 1;
                }
                let frame = &mut data[(done + f) * channels..(done + f + 1) * channels];
                if channels == 1 {
                    frame[0] = T::from_sample(0.5 * (l + r));
                } else {
                    frame[0] = T::from_sample(l);
                    frame[1] = T::from_sample(r);
                    for extra in &mut frame[2..] {
                        *extra = T::from_sample(0.0f32);
                    }
                }
            }
            done += n;
        }

        for (i, chain) in self.chains.iter_mut().enumerate() {
            let peak = std::mem::take(&mut chain.peak);
            let slot = &self.shared.levels[i];
            let prev = f32::from_bits(slot.load(Ordering::Relaxed));
            if peak > prev {
                slot.store(peak.to_bits(), Ordering::Relaxed);
            }
            if chain.take_howl() {
                self.shared.howls[i].fetch_add(1, Ordering::Relaxed);
            }
        }
    }
}

fn build_output(
    device: &cpal::Device,
    config: &StreamConfig,
    format: SampleFormat,
    side: OutputSide,
) -> Result<cpal::Stream> {
    fn go<T>(
        device: &cpal::Device,
        config: &StreamConfig,
        mut side: OutputSide,
    ) -> Result<cpal::Stream>
    where
        T: SizedSample + FromSample<f32> + Send + 'static,
    {
        let shared = side.shared.clone();
        Ok(device.build_output_stream::<T, _, _>(
            *config,
            move |data: &mut [T], info| side.fill(data, info),
            move |e| *shared.error.lock().unwrap() = Some(e.to_string()),
            None,
        )?)
    }
    match format {
        SampleFormat::F32 => go::<f32>(device, config, side),
        SampleFormat::I16 => go::<i16>(device, config, side),
        SampleFormat::I32 => go::<i32>(device, config, side),
        SampleFormat::U16 => go::<u16>(device, config, side),
        other => bail!("output sample format {other} is not supported"),
    }
}

#[cfg(test)]
mod tests {
    use super::*;

    fn names(list: &[&str]) -> Vec<String> {
        list.iter().map(|s| s.to_string()).collect()
    }

    #[test]
    fn matches_device_names_the_browser_shows() {
        let list = names(&[
            "MacBook Pro Microphone",
            "Scarlett 2i2 USB",
            "Microphone (Scarlett 2i2 USB)",
        ]);
        assert_eq!(match_device(&list, "scarlett 2i2 usb"), Some(1));
        assert_eq!(
            match_device(&list, "Microphone (Scarlett 2i2 USB)"),
            Some(2)
        );
        assert_eq!(match_device(&list, "Scarlett 2i2"), Some(1));
        assert_eq!(match_device(&list, "Yeti"), None);
        assert_eq!(match_device(&list, "  "), None);
    }

    #[test]
    fn drops_only_what_piles_up() {
        assert_eq!(frames_to_drop(100, 256, 256), 0);
        assert_eq!(frames_to_drop(600, 256, 256), 88);
    }

    #[test]
    fn config_reads_the_rooms_plan() {
        let config: MonitorConfig = serde_json::from_str(
            r#"{"enabled":true,"output":null,"howlGuard":true,"mics":[{"id":"mic1","input":"Scarlett 2i2 USB","channel":1,"fx":{"reverb":35,"space":"hall"}}]}"#,
        )
        .unwrap();
        assert!(config.enabled && config.howl_guard);
        assert_eq!(config.mics[0].channel, 1);
        assert_eq!(config.mics[0].fx.reverb, 35.0);
        assert_eq!(config.mics[0].fx.volume, 70.0);
    }

    #[test]
    fn reader_interpolates_and_reports_underruns() {
        let (mut p, c) = rtrb::RingBuffer::new(16);
        for x in [0.0, 1.0, 2.0, 3.0] {
            p.push(x).unwrap();
        }
        let mut r = Reader {
            consumer: c,
            step: 0.5,
            pos: 1.0,
            prev: 0.0,
            cur: 0.0,
        };
        let mut under = false;
        let got: Vec<f32> = (0..4).map(|_| r.next(&mut under)).collect();
        assert_eq!(got, [0.0, 0.0, 0.5, 1.0]);
        assert!(!under);
        for _ in 0..8 {
            r.next(&mut under);
        }
        assert!(under);
    }

    #[test]
    fn monitor_off_needs_no_devices() {
        let m = Monitor::new();
        m.apply(MonitorConfig::default()).unwrap();
        let s = m.status();
        assert!(!s.running);
        assert!(m.test_delay().is_err());
    }
}
