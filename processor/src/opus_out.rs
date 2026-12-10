//! Stems as Ogg Opus files, so a rented GPU sends a song over a slow line in seconds instead of
//! minutes (thread "Move song prep to rented GPU"). Four 4-minute stems are about 60 MB as the
//! 32-bit WAV files `package::separate` writes, and about 19 MB at 160 kbps each.
//!
//! The encoder is opus-rs, a pure-Rust port of libopus that is tested bit for bit against it
//! (BSD-3-Clause, https://github.com/restsend/opus-rs), so nothing here builds C. The file layout
//! is RFC 7845 (Ogg Opus): an `OpusHead` page, an `OpusTags` page, then 20 ms packets. Opus runs
//! at 48 kHz, so stems are resampled first; the stage gets exactly the stem's length back because
//! the head's pre-skip drops the encoder's lookahead at the start and the last page's granule
//! position trims the padding at the end (RFC 7845 sections 4.2 and 4.5).

use std::fs;
use std::io::Write;
use std::path::{Path, PathBuf};
use std::time::Instant;

use anyhow::{Context, Result, anyhow, bail};
use ogg::writing::{PacketWriteEndInfo, PacketWriter};
use opus_rs::{Application, OpusEncoder};
use serde::Serialize;

use crate::audio::{self, Pcm};

/// Bitrates a job may ask for per stem, in kbps. The room always asks for the highest, with no
/// setting (Trevor, 2026-12-10: "decided for highest bit rate"; src/lib/core/prep/gpu-jobs.ts
/// STEM_KBPS). The others stay because a room deployed before that still asks for 128.
pub const BITRATES_KBPS: [u32; 4] = [64, 96, 128, 160];
pub const DEFAULT_KBPS: u32 = 160;

/// Opus always codes at 48 kHz (RFC 6716 section 2).
pub const OPUS_RATE: u32 = 48_000;
/// 20 ms packets: the frame size libopus's own opusenc uses by default.
const FRAME: usize = 960;
/// Packets per Ogg page: one second, so a reader can start on a page soon after it is written.
const PACKETS_PER_PAGE: usize = 50;
/// Largest packet the encoder may write (RFC 6716 section 3.2.1 caps a frame at 1275 bytes).
const MAX_PACKET: usize = 1500;

/// What one encode made.
#[derive(Debug, Clone, Serialize, PartialEq)]
pub struct Encoded {
    pub path: PathBuf,
    pub bytes: u64,
    pub kbps: u32,
    pub channels: u8,
    /// Samples at 48 kHz the decoder drops at the start (the encoder's lookahead).
    pub pre_skip: u16,
    /// Samples at 48 kHz after the pre-skip: the stem's own length.
    pub samples: u64,
    pub seconds_taken: f64,
}

/// Whether `kbps` is one of the bitrates a host may ask for.
pub fn valid_kbps(kbps: u32) -> bool {
    BITRATES_KBPS.contains(&kbps)
}

/// The identification header (RFC 7845 section 5.1): channel mapping family 0, no output gain.
pub fn opus_head(channels: u8, pre_skip: u16, input_rate: u32) -> Vec<u8> {
    let mut head = Vec::with_capacity(19);
    head.extend_from_slice(b"OpusHead");
    head.push(1); // version
    head.push(channels);
    head.extend_from_slice(&pre_skip.to_le_bytes());
    head.extend_from_slice(&input_rate.to_le_bytes());
    head.extend_from_slice(&0i16.to_le_bytes()); // output gain
    head.push(0); // mapping family: mono or stereo
    head
}

/// The comment header (RFC 7845 section 5.2), with no comments.
pub fn opus_tags(vendor: &str) -> Vec<u8> {
    let mut tags = Vec::with_capacity(16 + vendor.len());
    tags.extend_from_slice(b"OpusTags");
    tags.extend_from_slice(&(vendor.len() as u32).to_le_bytes());
    tags.extend_from_slice(vendor.as_bytes());
    tags.extend_from_slice(&0u32.to_le_bytes());
    tags
}

/// Packets needed to code `samples` after a lookahead of `pre_skip`.
pub fn packet_count(samples: u64, pre_skip: u16) -> u64 {
    (samples + u64::from(pre_skip))
        .div_ceil(FRAME as u64)
        .max(1)
}

/// The granule position after packet `index` (from 0) of `packets`: whole frames until the last,
/// which ends exactly at the stem's end so the decoder trims the padding (RFC 7845 section 4.5).
pub fn granule_after(index: u64, packets: u64, samples: u64, pre_skip: u16) -> u64 {
    if index + 1 >= packets {
        samples + u64::from(pre_skip)
    } else {
        (index + 1) * FRAME as u64
    }
}

/// Encode 48 kHz audio into an Ogg Opus stream. Returns the pre-skip and the length in samples.
pub fn encode_pcm(pcm: &Pcm, kbps: u32, input_rate: u32, out: impl Write) -> Result<(u16, u64)> {
    if pcm.rate != OPUS_RATE {
        bail!("Opus needs 48 kHz audio, not {} Hz", pcm.rate);
    }
    let channels = pcm.channels.len();
    if !(1..=2).contains(&channels) {
        bail!("Opus stems are mono or stereo, not {channels} channels");
    }
    if !valid_kbps(kbps) {
        bail!("{kbps} kbps is not one of {BITRATES_KBPS:?}");
    }
    let mut enc = OpusEncoder::new(OPUS_RATE as i32, channels, Application::Audio)
        .map_err(|e| anyhow!("Opus encoder: {e}"))?;
    enc.bitrate_bps = (kbps * 1000) as i32;
    enc.complexity = 10;
    enc.use_cbr = false;
    let pre_skip = u16::try_from(enc.lookahead()).context("lookahead too long")?;

    let samples = pcm.frames() as u64;
    let packets = packet_count(samples, pre_skip);
    let serial = 0x5342_4952; // "SBIR": any value works for a file with one stream
    let mut writer = PacketWriter::new(out);
    writer.write_packet(
        opus_head(channels as u8, pre_skip, input_rate),
        serial,
        PacketWriteEndInfo::EndPage,
        0,
    )?;
    writer.write_packet(
        opus_tags(concat!("songbird-processor ", env!("CARGO_PKG_VERSION"))),
        serial,
        PacketWriteEndInfo::EndPage,
        0,
    )?;

    let mut frame = vec![0f32; FRAME * channels];
    let mut packet = vec![0u8; MAX_PACKET];
    for index in 0..packets {
        // The audio is fed from the start; the decoder skips `pre_skip` samples of output, which
        // is the encoder's delay, so output sample `pre_skip` is input sample 0.
        let first = index as usize * FRAME;
        for (i, slot) in frame.chunks_exact_mut(channels).enumerate() {
            for (c, s) in slot.iter_mut().enumerate() {
                *s = pcm.channels[c].get(first + i).copied().unwrap_or(0.0);
            }
        }
        let len = enc
            .encode(&frame, FRAME, &mut packet)
            .map_err(|e| anyhow!("Opus encode: {e}"))?;
        let last = index + 1 == packets;
        let end = if last {
            PacketWriteEndInfo::EndStream
        } else if (index as usize + 1).is_multiple_of(PACKETS_PER_PAGE) {
            PacketWriteEndInfo::EndPage
        } else {
            PacketWriteEndInfo::NormalPacket
        };
        let granule = granule_after(index, packets, samples, pre_skip);
        writer.write_packet(packet[..len].to_vec(), serial, end, granule)?;
    }
    writer.inner_mut().flush()?;
    Ok((pre_skip, samples))
}

/// Encode one stem file (any format `audio::decode` reads) to `out`. The file appears only once
/// it is whole: it is written beside `out` and renamed, so a reader never sees half a stem.
pub fn encode_file(input: &Path, out: &Path, kbps: u32) -> Result<Encoded> {
    let started = Instant::now();
    let pcm = audio::decode(input).with_context(|| format!("read {}", input.display()))?;
    let input_rate = pcm.rate;
    let mut pcm = audio::resample(&pcm, OPUS_RATE);
    pcm.channels.truncate(2);
    let part = out.with_extension("opus.part");
    let file = fs::File::create(&part).with_context(|| format!("create {}", part.display()))?;
    let mut buffered = std::io::BufWriter::new(file);
    let (pre_skip, samples) = encode_pcm(&pcm, kbps, input_rate, &mut buffered)?;
    buffered.flush()?;
    drop(buffered);
    fs::rename(&part, out).with_context(|| format!("rename to {}", out.display()))?;
    Ok(Encoded {
        path: out.to_path_buf(),
        bytes: fs::metadata(out)?.len(),
        kbps,
        channels: pcm.channels.len() as u8,
        pre_skip,
        samples,
        seconds_taken: started.elapsed().as_secs_f64(),
    })
}

#[cfg(test)]
mod tests {
    use super::*;
    use opus_rs::OpusDecoder;

    fn tone(seconds: f64, channels: usize) -> Pcm {
        let n = (seconds * OPUS_RATE as f64) as usize;
        Pcm {
            rate: OPUS_RATE,
            channels: (0..channels)
                .map(|c| {
                    (0..n)
                        .map(|i| {
                            let t = i as f32 / OPUS_RATE as f32;
                            0.4 * (2.0 * std::f32::consts::PI * (440.0 + 110.0 * c as f32) * t)
                                .sin()
                        })
                        .collect()
                })
                .collect(),
        }
    }

    /// Reads an Ogg Opus stream back: the head, then every packet decoded, with the pre-skip and
    /// the last granule applied as RFC 7845 says a player must.
    fn decode(bytes: &[u8]) -> (Vec<u8>, Vec<Vec<f32>>) {
        let mut reader = ogg::reading::PacketReader::new(std::io::Cursor::new(bytes));
        let head = reader.read_packet().unwrap().unwrap().data;
        let tags = reader.read_packet().unwrap().unwrap().data;
        assert!(tags.starts_with(b"OpusTags"));
        let channels = head[9] as usize;
        let pre_skip = u16::from_le_bytes([head[10], head[11]]) as usize;
        let mut dec = OpusDecoder::new(OPUS_RATE as i32, channels).unwrap();
        let mut out: Vec<Vec<f32>> = vec![Vec::new(); channels];
        let mut pcm = vec![0f32; FRAME * channels];
        let mut last_granule = 0;
        while let Some(p) = reader.read_packet().unwrap() {
            let n = dec.decode(&p.data, FRAME, &mut pcm).unwrap();
            for i in 0..n {
                for (c, ch) in out.iter_mut().enumerate() {
                    ch.push(pcm[i * channels + c]);
                }
            }
            if p.last_in_page() {
                last_granule = p.absgp_page() as usize;
            }
        }
        for ch in &mut out {
            ch.truncate(last_granule);
            ch.drain(..pre_skip);
        }
        (head, out)
    }

    #[test]
    fn headers_follow_rfc_7845() {
        let head = opus_head(2, 312, 44_100);
        assert_eq!(&head[..8], b"OpusHead");
        assert_eq!(head.len(), 19);
        assert_eq!(head[8], 1);
        assert_eq!(head[9], 2);
        assert_eq!(u16::from_le_bytes([head[10], head[11]]), 312);
        assert_eq!(
            u32::from_le_bytes([head[12], head[13], head[14], head[15]]),
            44_100
        );
        assert_eq!(head[18], 0);
        let tags = opus_tags("x");
        assert_eq!(tags, b"OpusTags\x01\x00\x00\x00x\x00\x00\x00\x00");
    }

    #[test]
    fn the_last_granule_trims_the_padding() {
        // 1000 samples with a 312 lookahead need two 960-sample packets.
        assert_eq!(packet_count(1000, 312), 2);
        assert_eq!(granule_after(0, 2, 1000, 312), 960);
        assert_eq!(granule_after(1, 2, 1000, 312), 1312);
        assert_eq!(packet_count(0, 312), 1);
        assert_eq!(packet_count(648, 312), 1);
        assert_eq!(packet_count(649, 312), 2);
    }

    #[test]
    fn only_the_offered_bitrates_are_taken() {
        assert!(valid_kbps(DEFAULT_KBPS));
        assert!(!valid_kbps(65));
        let mut out = Vec::new();
        assert!(encode_pcm(&tone(0.1, 2), 65, 44_100, &mut out).is_err());
        let mut wrong_rate = tone(0.1, 2);
        wrong_rate.rate = 44_100;
        assert!(encode_pcm(&wrong_rate, 128, 44_100, &mut out).is_err());
    }

    #[test]
    fn a_stem_comes_back_the_same_length_and_in_time() {
        for channels in [1, 2] {
            let pcm = tone(1.234, channels);
            let mut bytes = Vec::new();
            let (pre_skip, samples) = encode_pcm(&pcm, 128, 44_100, &mut bytes).unwrap();
            assert_eq!(samples as usize, pcm.frames());
            let (head, back) = decode(&bytes);
            assert_eq!(head[9] as usize, channels);
            assert_eq!(u16::from_le_bytes([head[10], head[11]]), pre_skip);
            for (c, ch) in back.iter().enumerate() {
                assert_eq!(ch.len(), pcm.frames(), "channel {c} length");
                // In time: the decoded tone lines up with the input, so the error is small
                // compared with the signal (a shift of even one sample at 550 Hz would not be).
                let range = 4800..ch.len() - 4800;
                let err: f32 = range
                    .clone()
                    .map(|i| (ch[i] - pcm.channels[c][i]).powi(2))
                    .sum();
                let sig: f32 = range.map(|i| pcm.channels[c][i].powi(2)).sum();
                assert!(err / sig < 0.01, "channel {c}: error {}", err / sig);
            }
        }
    }

    #[test]
    fn the_bitrate_sets_the_size() {
        let pcm = tone(3.0, 2);
        let size = |kbps| {
            let mut bytes = Vec::new();
            encode_pcm(&pcm, kbps, 44_100, &mut bytes).unwrap();
            bytes.len() as f64
        };
        // A pure tone is easy to code, so VBR spends less than asked; the order still holds.
        assert!(size(64) < size(160));
        assert!(size(160) < 3.0 * 160_000.0 / 8.0 * 1.1);
    }

    #[test]
    fn a_file_appears_only_when_whole() {
        let dir = tempfile::tempdir().unwrap();
        let wav = dir.path().join("vocals.wav");
        let mut pcm = tone(0.5, 2);
        pcm = audio::resample(&pcm, 44_100);
        audio::write_wav(&wav, &pcm).unwrap();
        let out = dir.path().join("vocals.opus");
        let done = encode_file(&wav, &out, 96).unwrap();
        assert!(out.is_file());
        assert!(!dir.path().join("vocals.opus.part").exists());
        assert_eq!(done.kbps, 96);
        assert_eq!(done.samples, 24_000);
        assert_eq!(
            done.bytes,
            fs::metadata(&out).unwrap().len(),
            "reported size is the file's"
        );
    }
}
