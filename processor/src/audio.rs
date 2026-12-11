//! Decoding, resampling and WAV writing.
//!
//! Sync rule (Trevor, 2026-12-03): the stage may play the untouched YouTube video while the
//! stems play underneath, so stems must start at the same instant as the input and last exactly
//! as long. Nothing here trims, pads or shifts audio: the resampler is zero-phase (its kernel is
//! centred on each output instant) and the output length is the input length converted to the
//! new rate, rounded to the nearest frame.

use std::fs::File;
use std::io::{BufWriter, Read, Write};
use std::path::Path;

use anyhow::{Context, Result, anyhow, bail};
use symphonia::core::codecs::audio::AudioDecoderOptions;
use symphonia::core::codecs::audio::well_known::CODEC_ID_OPUS;
use symphonia::core::errors::Error as SymError;
use symphonia::core::formats::probe::Hint;
use symphonia::core::formats::{FormatOptions, TrackType};
use symphonia::core::io::MediaSourceStream;
use symphonia::core::meta::MetadataOptions;

/// Planar float audio: `channels[c][frame]`.
#[derive(Clone, Debug, PartialEq)]
pub struct Pcm {
    pub rate: u32,
    pub channels: Vec<Vec<f32>>,
}

impl Pcm {
    pub fn frames(&self) -> usize {
        self.channels.first().map_or(0, Vec::len)
    }

    pub fn seconds(&self) -> f64 {
        self.frames() as f64 / f64::from(self.rate)
    }
}

/// Decode any file symphonia can read (MP3, AAC/M4A, FLAC, WAV, Ogg Vorbis, ALAC), and Opus in
/// WebM or Ogg, which symphonia 0.6 reads but cannot decode: `opus_in` decodes its packets.
pub fn decode(path: &Path) -> Result<Pcm> {
    let file = File::open(path).with_context(|| format!("open {}", path.display()))?;
    let mss = MediaSourceStream::new(Box::new(file), Default::default());
    let mut hint = Hint::new();
    if let Some(ext) = path.extension().and_then(|e| e.to_str()) {
        hint.with_extension(ext);
    }
    let mut format = symphonia::default::get_probe()
        .probe(
            &hint,
            mss,
            FormatOptions::default(),
            MetadataOptions::default(),
        )
        .with_context(|| format!("unrecognised audio format: {}", path.display()))?;
    let track = format
        .default_track(TrackType::Audio)
        .ok_or_else(|| anyhow!("no audio track in {}", path.display()))?;
    let track_id = track.id;
    let params = track
        .codec_params
        .as_ref()
        .and_then(|p| p.audio())
        .ok_or_else(|| anyhow!("track has no audio codec parameters"))?
        .clone();
    if params.codec == CODEC_ID_OPUS {
        return crate::opus_in::decode(format.as_mut(), track_id, &params, path);
    }
    let mut decoder = symphonia::default::get_codecs()
        .make_audio_decoder(&params, &AudioDecoderOptions::default())
        .context("no decoder for this codec (use Opus, M4A, MP3 or FLAC)")?;

    let mut rate = 0u32;
    let mut channels: Vec<Vec<f32>> = Vec::new();
    let mut interleaved: Vec<f32> = Vec::new();
    loop {
        let packet = match format.next_packet() {
            Ok(Some(p)) => p,
            Ok(None) => break,
            Err(SymError::IoError(e)) if e.kind() == std::io::ErrorKind::UnexpectedEof => break,
            Err(e) => return Err(e).context("read packet"),
        };
        if packet.track_id != track_id {
            continue;
        }
        let buf = match decoder.decode(&packet) {
            Ok(b) => b,
            // A damaged packet is skipped by symphonia's own guidance; count it as silence so
            // the timeline does not shift.
            Err(SymError::DecodeError(_)) => {
                let n = packet.dur.get() as usize;
                for ch in &mut channels {
                    ch.extend(std::iter::repeat_n(0.0, n));
                }
                continue;
            }
            Err(e) => return Err(e).context("decode"),
        };
        let spec = buf.spec();
        let n_ch = spec.channels().count();
        if channels.is_empty() {
            rate = spec.rate();
            channels = vec![Vec::new(); n_ch];
        } else if n_ch != channels.len() || spec.rate() != rate {
            bail!("channel count or rate changed mid-stream");
        }
        interleaved.resize(buf.samples_interleaved(), 0.0);
        buf.copy_to_slice_interleaved(&mut interleaved);
        for frame in interleaved.chunks_exact(n_ch) {
            for (c, s) in frame.iter().enumerate() {
                channels[c].push(*s);
            }
        }
    }
    if channels.is_empty() || rate == 0 {
        bail!("no audio decoded from {}", path.display());
    }
    // M4A: honour the edit list (encoder priming and padding), as browsers and ffmpeg do.
    if let Some(edit) = crate::mp4edit::audio_edit(path, rate)? {
        let skip = (edit.skip_frames as usize).min(channels[0].len());
        for ch in &mut channels {
            ch.drain(..skip);
            if let Some(keep) = edit.keep_frames {
                ch.truncate(keep as usize);
            }
        }
    }
    Ok(Pcm { rate, channels })
}

fn gcd(a: u64, b: u64) -> u64 {
    if b == 0 { a } else { gcd(b, a % b) }
}

/// Frames after converting `frames` at `from` Hz to `to` Hz, rounded to the nearest frame.
pub fn converted_len(frames: usize, from: u32, to: u32) -> usize {
    let (f, from, to) = (frames as u128, u128::from(from), u128::from(to));
    ((f * to + from / 2) / from) as usize
}

fn bessel_i0(x: f64) -> f64 {
    let mut sum = 1.0;
    let mut term = 1.0;
    let q = x * x / 4.0;
    for k in 1..50 {
        term *= q / (k as f64 * k as f64);
        sum += term;
        if term < 1e-12 * sum {
            break;
        }
    }
    sum
}

/// Zero-phase rational resampler (windowed sinc, Kaiser beta 8.6, 32 zero crossings a side).
///
/// Output frame `i` is the band-limited input evaluated at time `i / to`, so a sound at time `t`
/// in the input lands at time `t` in the output. Basis: standard polyphase resampling; see
/// J. O. Smith, "Digital Audio Resampling Home Page", ccrma.stanford.edu/~jos/resample/.
pub fn resample(pcm: &Pcm, to: u32) -> Pcm {
    if pcm.rate == to {
        return pcm.clone();
    }
    const HALF: i64 = 32;
    const BETA: f64 = 8.6;
    let g = gcd(u64::from(pcm.rate), u64::from(to));
    let up = u64::from(to) / g; // phases
    let down = u64::from(pcm.rate) / g;
    // Cutoff relative to the input Nyquist; when downsampling, the output Nyquist.
    let cutoff = (to as f64 / pcm.rate as f64).min(1.0) * 0.97;
    // Taps span HALF zero crossings of the (possibly widened) kernel on each side.
    let reach = (HALF as f64 / cutoff).ceil() as i64;
    let i0_beta = bessel_i0(BETA);
    let table: Vec<Vec<f32>> = (0..up)
        .map(|phase| {
            let frac = phase as f64 / up as f64;
            let mut taps: Vec<f64> = (-reach + 1..=reach)
                .map(|k| {
                    let x = k as f64 - frac; // distance from output instant, in input samples
                    let sinc = if x.abs() < 1e-12 {
                        1.0
                    } else {
                        (std::f64::consts::PI * cutoff * x).sin()
                            / (std::f64::consts::PI * cutoff * x)
                    };
                    let r = x / reach as f64;
                    let w = if r.abs() >= 1.0 {
                        0.0
                    } else {
                        bessel_i0(BETA * (1.0 - r * r).sqrt()) / i0_beta
                    };
                    sinc * w
                })
                .collect();
            let sum: f64 = taps.iter().sum();
            for t in &mut taps {
                *t /= sum; // unity gain at DC for every phase
            }
            taps.into_iter().map(|t| t as f32).collect()
        })
        .collect();

    let in_len = pcm.frames() as i64;
    let out_len = converted_len(pcm.frames(), pcm.rate, to);
    // One thread, on purpose. Cutting a stem into runs on threads of their own made a lone
    // encode quicker (3.75 to 2.2 s) but seven encodes at once slower (3.8 to 5.1 s, using 39 s
    // of processor time, not 17): a rented machine lends a share of its processor, and threads
    // beyond that share only use it up sooner (measured 2026-12-11, docs/rented-gpu.md, "The
    // steps after separation").
    let channels = pcm
        .channels
        .iter()
        .map(|input| {
            (0..out_len)
                .map(|i| {
                    let pos = i as u64 * down;
                    let base = (pos / up) as i64;
                    let taps = &table[(pos % up) as usize];
                    let mut acc = 0.0f32;
                    for (j, h) in taps.iter().enumerate() {
                        let n = base + (-reach + 1 + j as i64);
                        if (0..in_len).contains(&n) {
                            acc += input[n as usize] * h;
                        }
                    }
                    acc
                })
                .collect()
        })
        .collect();
    Pcm { rate: to, channels }
}

/// Write 32-bit float WAV, so nothing clips.
pub fn write_wav(path: &Path, pcm: &Pcm) -> Result<()> {
    // 32-bit float, written in blocks: one sample at a time through hound took about 0.5 s per
    // 4-minute stereo stem, which made the kept-loaded engine (engine_lib.rs) slower than
    // audiocpp_cli writing its own files (our measurement, 2026-12-11, docs/rented-gpu.md).
    let n_ch = pcm.channels.len();
    let frames = pcm.frames();
    let data_len = frames * n_ch * 4;
    let data_len = u32::try_from(data_len)
        .ok()
        .filter(|n| *n <= u32::MAX - 64)
        .ok_or_else(|| anyhow!("{} is too long for a WAV file", path.display()))?;
    let file = File::create(path).with_context(|| format!("create {}", path.display()))?;
    let mut w = BufWriter::with_capacity(1 << 20, file);
    let mut head = Vec::with_capacity(46);
    head.extend_from_slice(b"RIFF");
    head.extend_from_slice(&(4 + 8 + 18 + 8 + data_len).to_le_bytes());
    head.extend_from_slice(b"WAVEfmt ");
    head.extend_from_slice(&18u32.to_le_bytes());
    head.extend_from_slice(&3u16.to_le_bytes()); // IEEE float
    head.extend_from_slice(&(n_ch as u16).to_le_bytes());
    head.extend_from_slice(&pcm.rate.to_le_bytes());
    head.extend_from_slice(&(pcm.rate * n_ch as u32 * 4).to_le_bytes());
    head.extend_from_slice(&(n_ch as u16 * 4).to_le_bytes());
    head.extend_from_slice(&32u16.to_le_bytes());
    head.extend_from_slice(&0u16.to_le_bytes());
    head.extend_from_slice(b"data");
    head.extend_from_slice(&data_len.to_le_bytes());
    w.write_all(&head)?;
    const BLOCK: usize = 16_384;
    let mut bytes = Vec::with_capacity(BLOCK * n_ch * 4);
    let mut at = 0;
    while at < frames {
        let take = (frames - at).min(BLOCK);
        bytes.clear();
        for i in at..at + take {
            for ch in &pcm.channels {
                bytes.extend_from_slice(&ch[i].to_le_bytes());
            }
        }
        w.write_all(&bytes)
            .with_context(|| format!("write {}", path.display()))?;
        at += take;
    }
    w.flush()
        .with_context(|| format!("write {}", path.display()))?;
    Ok(())
}

/// Read a WAV written by audio.cpp (16, 24 or 32-bit int, or 32-bit float).
pub fn read_wav(path: &Path) -> Result<Pcm> {
    let mut r = hound::WavReader::open(path).with_context(|| format!("open {}", path.display()))?;
    let spec = r.spec();
    let n_ch = spec.channels as usize;
    // 32-bit float, which every stem is: the sample bytes are read in blocks and turned straight
    // into channels. One sample at a time through hound took 0.27 s for a 4-minute stereo stem
    // against 0.05 s this way, and every step after separation reads the stems again
    // (measured 2026-12-11, docs/rented-gpu.md, "The steps after separation").
    if spec.sample_format == hound::SampleFormat::Float && spec.bits_per_sample == 32 && n_ch > 0 {
        let frames = r.duration() as usize;
        // hound stops at the first sample of the data chunk.
        let mut file = r.into_inner();
        let mut channels = vec![vec![0f32; frames]; n_ch];
        const BLOCK: usize = 16_384;
        let mut bytes = vec![0u8; BLOCK * n_ch * 4];
        let mut at = 0;
        while at < frames {
            let take = (frames - at).min(BLOCK);
            let block = &mut bytes[..take * n_ch * 4];
            file.read_exact(block)
                .with_context(|| format!("read {}", path.display()))?;
            for (c, channel) in channels.iter_mut().enumerate() {
                let samples = block.as_chunks::<4>().0.iter().skip(c).step_by(n_ch);
                for (out, s) in channel[at..at + take].iter_mut().zip(samples) {
                    *out = f32::from_le_bytes(*s);
                }
            }
            at += take;
        }
        return Ok(Pcm {
            rate: spec.sample_rate,
            channels,
        });
    }
    let samples: Vec<f32> = match spec.sample_format {
        hound::SampleFormat::Float => r.samples::<f32>().collect::<Result<_, _>>()?,
        hound::SampleFormat::Int => {
            let scale = 1.0 / (1u64 << (spec.bits_per_sample - 1)) as f32;
            r.samples::<i32>()
                .map(|s| s.map(|v| v as f32 * scale))
                .collect::<Result<_, _>>()?
        }
    };
    let mut channels = vec![Vec::with_capacity(samples.len() / n_ch.max(1)); n_ch];
    for frame in samples.chunks_exact(n_ch) {
        for (c, s) in frame.iter().enumerate() {
            channels[c].push(*s);
        }
    }
    Ok(Pcm {
        rate: spec.sample_rate,
        channels,
    })
}

/// Make `pcm` exactly `frames` long by cutting or adding silence at the END only, so the start
/// never moves. Returns how many frames were added (positive) or cut (negative).
pub fn fit_length(pcm: &mut Pcm, frames: usize) -> i64 {
    let diff = frames as i64 - pcm.frames() as i64;
    for ch in &mut pcm.channels {
        ch.resize(frames, 0.0);
    }
    diff
}

#[cfg(test)]
mod tests {
    use super::*;

    fn impulse(rate: u32, frames: usize, at: usize) -> Pcm {
        let mut ch = vec![0.0f32; frames];
        ch[at] = 1.0;
        Pcm {
            rate,
            channels: vec![ch.clone(), ch],
        }
    }

    #[test]
    fn a_float_wav_reads_back_sample_for_sample() {
        let dir = tempfile::tempdir().unwrap();
        // Longer than one read block, with a different signal in each channel.
        let frames = 40_000;
        let pcm = Pcm {
            rate: 44_100,
            channels: vec![
                (0..frames).map(|i| (i as f32 * 0.01).sin()).collect(),
                (0..frames).map(|i| 1.5 - i as f32 * 1e-4).collect(),
                (0..frames).map(|i| -(i as f32)).collect(),
            ],
        };
        let path = dir.path().join("three.wav");
        write_wav(&path, &pcm).unwrap();
        let back = read_wav(&path).unwrap();
        assert_eq!(back.rate, pcm.rate);
        assert_eq!(back.channels, pcm.channels);
        // The same file through hound one sample at a time, as it was read before.
        let slow: Vec<f32> = hound::WavReader::open(&path)
            .unwrap()
            .samples::<f32>()
            .map(Result::unwrap)
            .collect();
        for (i, frame) in slow.as_chunks::<3>().0.iter().enumerate() {
            for (c, s) in frame.iter().enumerate() {
                assert_eq!(back.channels[c][i], *s);
            }
        }
    }

    #[test]
    fn a_16_bit_wav_still_reads() {
        let dir = tempfile::tempdir().unwrap();
        let path = dir.path().join("int.wav");
        let spec = hound::WavSpec {
            channels: 2,
            sample_rate: 22_050,
            bits_per_sample: 16,
            sample_format: hound::SampleFormat::Int,
        };
        let mut w = hound::WavWriter::create(&path, spec).unwrap();
        for s in [0i16, 16_384, -32_768, 32_767] {
            w.write_sample(s).unwrap();
        }
        w.finalize().unwrap();
        let back = read_wav(&path).unwrap();
        assert_eq!(back.channels[0], vec![0.0, -1.0]);
        assert_eq!(back.channels[1], vec![0.5, 32_767.0 / 32_768.0]);
    }

    fn peak(ch: &[f32]) -> usize {
        ch.iter()
            .enumerate()
            .max_by(|a, b| a.1.abs().total_cmp(&b.1.abs()))
            .unwrap()
            .0
    }

    #[test]
    fn length_is_input_length_at_new_rate() {
        // 3 min 7.3 s of 48 kHz audio, the rate YouTube serves.
        let frames = 48_000 * 187 + 14_400;
        assert_eq!(converted_len(frames, 48_000, 44_100), 8_259_930);
        let pcm = Pcm {
            rate: 48_000,
            channels: vec![vec![0.0; 48_013]],
        };
        let out = resample(&pcm, 44_100);
        assert_eq!(out.frames(), converted_len(48_013, 48_000, 44_100));
        assert_eq!(out.rate, 44_100);
    }

    #[test]
    fn a_click_keeps_its_time_after_resampling() {
        for (from, at_s) in [(48_000u32, 1.25f64), (22_050, 0.5), (96_000, 2.0)] {
            let at = (at_s * f64::from(from)) as usize;
            let out = resample(&impulse(from, from as usize * 3, at), 44_100);
            let expected = (at_s * 44_100.0).round() as i64;
            let got = peak(&out.channels[0]) as i64;
            assert!(
                (got - expected).abs() <= 1,
                "{from} Hz: click at {got}, expected {expected}"
            );
        }
    }

    #[test]
    fn a_tone_keeps_its_level() {
        let from = 48_000u32;
        let ch: Vec<f32> = (0..from as usize)
            .map(|i| (2.0 * std::f32::consts::PI * 1000.0 * i as f32 / from as f32).sin() * 0.5)
            .collect();
        let out = resample(
            &Pcm {
                rate: from,
                channels: vec![ch],
            },
            44_100,
        );
        let mid = &out.channels[0][4_410..out.frames() - 4_410];
        let rms = (mid.iter().map(|s| s * s).sum::<f32>() / mid.len() as f32).sqrt();
        assert!((rms - 0.5 / 2f32.sqrt()).abs() < 0.005, "rms {rms}");
    }

    #[test]
    fn fit_length_only_touches_the_end() {
        let mut pcm = impulse(44_100, 100, 3);
        assert_eq!(fit_length(&mut pcm, 98), -2);
        assert_eq!(pcm.frames(), 98);
        assert_eq!(peak(&pcm.channels[0]), 3);
        assert_eq!(fit_length(&mut pcm, 101), 3);
        assert_eq!(pcm.channels[1][100], 0.0);
        assert_eq!(peak(&pcm.channels[1]), 3);
    }

    #[test]
    fn wav_round_trip_is_exact() {
        let dir = tempfile::tempdir().unwrap();
        let path = dir.path().join("t.wav");
        let pcm = Pcm {
            rate: 44_100,
            channels: vec![vec![0.1, -0.2, 1.5], vec![0.0, 0.3, -1.25]],
        };
        write_wav(&path, &pcm).unwrap();
        assert_eq!(read_wav(&path).unwrap(), pcm);
        // symphonia reads it too, with the same frames.
        assert_eq!(decode(&path).unwrap().frames(), 3);
    }

    #[test]
    fn a_long_wav_is_written_whole_in_blocks() {
        let dir = tempfile::tempdir().unwrap();
        let path = dir.path().join("long.wav");
        let frames = 40_000; // more than two of the writer's blocks
        let pcm = Pcm {
            rate: 48_000,
            channels: (0..3)
                .map(|c| (0..frames).map(|i| (i * 3 + c) as f32 / 1e5).collect())
                .collect(),
        };
        write_wav(&path, &pcm).unwrap();
        let r = hound::WavReader::open(&path).unwrap();
        assert_eq!(r.spec().channels, 3);
        assert_eq!(r.spec().sample_rate, 48_000);
        assert_eq!(r.duration() as usize, frames);
        assert_eq!(read_wav(&path).unwrap(), pcm);
    }
}
