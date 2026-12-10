//! Decoding Opus, for YouTube's Opus downloads (WebM) and the worker's own stems (Ogg Opus).
//!
//! symphonia 0.6 reads both containers but has no Opus decoder, so the packets it hands out are
//! decoded here with opus-rs, the pure-Rust port of libopus that `opus_out` already encodes with
//! (BSD-3-Clause, https://github.com/restsend/opus-rs). Nothing here builds C.
//!
//! Timing follows the sync rule in `audio`: the decoded audio starts at the stream's first real
//! sample and lasts exactly as long as the stream says.
//! - Start: the first `pre-skip` samples are dropped (RFC 7845 section 4.2). The count is in the
//!   `OpusHead` header, which WebM stores as the track's CodecPrivate.
//! - End: the encoder's padding is dropped. Ogg says it in the last page's granule position
//!   (RFC 7845 section 4.5), which symphonia turns into the packet's `trim_end`. WebM says it in
//!   the last block's DiscardPadding element, in nanoseconds
//!   (https://www.matroska.org/technical/elements.html). symphonia 0.6 reads that element and
//!   then drops it, so `webm_end_padding` reads it from the file.

use std::fs::File;
use std::io::{BufReader, Read};
use std::path::Path;

use anyhow::{Context, Result, anyhow, bail};
use opus_rs::OpusDecoder;
use symphonia::core::codecs::audio::AudioCodecParameters;
use symphonia::core::errors::Error as SymError;
use symphonia::core::formats::FormatReader;

use crate::audio::Pcm;

/// Opus always decodes at 48 kHz (RFC 6716 section 2).
const RATE: u32 = 48_000;
/// The longest packet: 120 ms (RFC 6716 section 3.2.5).
const MAX_PACKET_SAMPLES: usize = 5760;

/// The fields of the identification header that decoding needs (RFC 7845 section 5.1).
#[derive(Debug, Clone, Copy, PartialEq)]
pub struct Head {
    pub channels: usize,
    /// Samples at 48 kHz to drop from the start.
    pub pre_skip: usize,
    /// What to multiply every sample by: the header's output gain, which a player must apply.
    pub gain: f32,
}

/// Read an `OpusHead`. Only mapping family 0 (mono or stereo) is read: the other families are
/// surround layouts, which music uploads do not use and the separation engine does not take.
pub fn parse_head(head: &[u8]) -> Result<Head> {
    if head.len() < 19 || &head[..8] != b"OpusHead" {
        bail!("the Opus stream has no OpusHead header");
    }
    let channels = usize::from(head[9]);
    if head[18] != 0 || !(1..=2).contains(&channels) {
        bail!("only mono and stereo Opus streams are read, not {channels} channels");
    }
    let pre_skip = usize::from(u16::from_le_bytes([head[10], head[11]]));
    // Q7.8 decibels: gain = 10^(value / (20 * 256)).
    let gain_q8 = i16::from_le_bytes([head[16], head[17]]);
    let gain = 10f32.powf(f32::from(gain_q8) / (20.0 * 256.0));
    Ok(Head {
        channels,
        pre_skip,
        gain,
    })
}

/// How many samples at 48 kHz a packet decodes to, from its first byte or two
/// (RFC 6716 section 3.1). None for an empty or malformed packet.
pub fn packet_samples(packet: &[u8]) -> Option<usize> {
    let toc = *packet.first()?;
    // Frame lengths by configuration number, in samples at 48 kHz (RFC 6716 table 2).
    let frame = match toc >> 3 {
        0..=11 => [480, 960, 1920, 2880][usize::from((toc >> 3) & 3)],
        12..=15 => [480, 960][usize::from((toc >> 3) & 1)],
        _ => [120, 240, 480, 960][usize::from((toc >> 3) & 3)],
    };
    let frames = match toc & 3 {
        0 => 1,
        1 | 2 => 2,
        _ => usize::from(*packet.get(1)? & 0x3f),
    };
    let samples = frame * frames;
    (1..=MAX_PACKET_SAMPLES)
        .contains(&samples)
        .then_some(samples)
}

/// Decode every packet of the Opus track `track_id`. `path` is the file the reader has open.
pub fn decode(
    format: &mut dyn FormatReader,
    track_id: u32,
    params: &AudioCodecParameters,
    path: &Path,
) -> Result<Pcm> {
    let head = parse_head(params.extra_data.as_deref().unwrap_or_default())?;
    let n_ch = head.channels;
    let mut decoder =
        OpusDecoder::new(RATE as i32, n_ch).map_err(|e| anyhow!("Opus decoder: {e}"))?;
    // The padding is the file's last block, so one track must own every block.
    let end_padding = if format.tracks().len() == 1 {
        webm_end_padding(path)?
    } else {
        None
    };

    let mut channels: Vec<Vec<f32>> = vec![Vec::new(); n_ch];
    let mut interleaved = vec![0f32; MAX_PACKET_SAMPLES * n_ch];
    let mut trim_end = end_padding.map_or(0, |ns| ns_to_samples(ns) as usize);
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
        trim_end += packet.trim_end.get() as usize;
        match decoder.decode(&packet.data, MAX_PACKET_SAMPLES, &mut interleaved) {
            Ok(n) => {
                for frame in interleaved[..n * n_ch].chunks_exact(n_ch) {
                    for (c, s) in frame.iter().enumerate() {
                        channels[c].push(*s * head.gain);
                    }
                }
            }
            // A damaged packet counts as silence of its own length, so the timeline does not
            // shift (the same rule as `audio::decode`).
            Err(_) => {
                let n = packet_samples(&packet.data).unwrap_or(0);
                for ch in &mut channels {
                    ch.extend(std::iter::repeat_n(0.0, n));
                }
            }
        }
    }
    let keep = channels[0].len().saturating_sub(head.pre_skip + trim_end);
    if keep == 0 {
        bail!("no audio decoded from {}", path.display());
    }
    for ch in &mut channels {
        ch.drain(..head.pre_skip);
        ch.truncate(keep);
    }
    Ok(Pcm {
        rate: RATE,
        channels,
    })
}

/// Nanoseconds as samples at 48 kHz, rounded to the nearest sample.
fn ns_to_samples(ns: u64) -> u64 {
    ((u128::from(ns) * u128::from(RATE) + 500_000_000) / 1_000_000_000) as u64
}

// Matroska element IDs (https://www.matroska.org/technical/elements.html).
const EBML_HEADER: u32 = 0x1A45_DFA3;
const SEGMENT: u32 = 0x1853_8067;
const CLUSTER: u32 = 0x1F43_B675;
const BLOCK_GROUP: u32 = 0xA0;
const SIMPLE_BLOCK: u32 = 0xA3;
const DISCARD_PADDING: u32 = 0x75A2;

/// An element header: its ID and the size of its data (None = unknown, RFC 8794 section 6.2).
fn read_element(r: &mut impl Read) -> Result<Option<(u32, Option<u64>)>> {
    let mut first = [0u8; 1];
    if r.read(&mut first)? == 0 {
        return Ok(None);
    }
    // An ID keeps its length marker: 1 to 4 bytes (RFC 8794 section 5).
    let id_len = first[0].leading_zeros() as usize + 1;
    if id_len > 4 {
        bail!("not a Matroska element");
    }
    let mut id = u32::from(first[0]);
    for _ in 1..id_len {
        r.read_exact(&mut first)?;
        id = (id << 8) | u32::from(first[0]);
    }
    // A size drops its length marker: 1 to 8 bytes; all ones means unknown.
    r.read_exact(&mut first)?;
    let size_len = first[0].leading_zeros() as usize + 1;
    if size_len > 8 {
        bail!("not a Matroska element size");
    }
    let mut size = u64::from(first[0]) & (0xff >> size_len);
    for _ in 1..size_len {
        r.read_exact(&mut first)?;
        size = (size << 8) | u64::from(first[0]);
    }
    let unknown = size == (1u64 << (7 * size_len)) - 1;
    Ok(Some((id, (!unknown).then_some(size))))
}

/// The DiscardPadding of the last block of a WebM or Matroska file, in nanoseconds: the audio at
/// the end of that block that is the encoder's padding. None when the file is not Matroska or
/// its last block has no padding to drop.
pub fn webm_end_padding(path: &Path) -> Result<Option<u64>> {
    let file = File::open(path).with_context(|| format!("open {}", path.display()))?;
    let mut r = BufReader::new(file);
    match read_element(&mut r) {
        Ok(Some((EBML_HEADER, Some(size)))) => r.seek_relative(size as i64)?,
        _ => return Ok(None),
    }
    // One pass over the element headers: the segment, its clusters and their block groups are
    // stepped into, and everything else is stepped over. The padding belongs to the last block,
    // so each new block forgets the one before.
    let mut padding = None;
    while let Ok(Some((id, size))) = read_element(&mut r) {
        match (id, size) {
            (SEGMENT | CLUSTER, _) => {}
            (BLOCK_GROUP, _) => padding = None,
            (DISCARD_PADDING, Some(size @ 1..=8)) => {
                let mut bytes = [0u8; 8];
                r.read_exact(&mut bytes[..size as usize])?;
                // A signed big-endian integer of `size` bytes.
                let shift = 64 - 8 * size as u32;
                let ns = i64::from_be_bytes(bytes) >> shift;
                padding = u64::try_from(ns).ok().filter(|ns| *ns > 0);
            }
            (id, Some(size)) => {
                if id == SIMPLE_BLOCK {
                    padding = None;
                }
                if r.seek_relative(size as i64).is_err() {
                    break;
                }
            }
            // Only a segment or cluster may have an unknown size.
            (_, None) => break,
        }
    }
    Ok(padding)
}

#[cfg(test)]
mod tests {
    use super::*;
    use crate::{audio, opus_out};

    fn tone(seconds: f64, channels: usize) -> Pcm {
        let n = (seconds * f64::from(RATE)) as usize;
        let wave = |c: usize| {
            let hz = 440.0 + 110.0 * c as f32;
            (0..n)
                .map(|i| 0.4 * (std::f32::consts::TAU * hz * i as f32 / RATE as f32).sin())
                .collect()
        };
        Pcm {
            rate: RATE,
            channels: (0..channels).map(wave).collect(),
        }
    }

    /// One Matroska element with an 8-byte size.
    fn el(id: &[u8], data: &[u8]) -> Vec<u8> {
        let mut out = id.to_vec();
        out.extend_from_slice(&(data.len() as u64 | 1 << 56).to_be_bytes());
        out.extend_from_slice(data);
        out
    }

    fn uint(id: &[u8], value: u64) -> Vec<u8> {
        el(id, &value.to_be_bytes())
    }

    /// The packets of an Ogg Opus stream as a WebM file laid out as YouTube's are: the head as
    /// the track's CodecPrivate, one block per packet at millisecond timestamps, and the last
    /// one in a BlockGroup with the padding as DiscardPadding.
    fn webm(ogg_opus: &[u8], end_padding_ns: i64) -> Vec<u8> {
        let mut reader = ogg::reading::PacketReader::new(std::io::Cursor::new(ogg_opus));
        let head = reader.read_packet().unwrap().unwrap().data;
        reader.read_packet().unwrap().unwrap(); // OpusTags
        let mut packets = Vec::new();
        while let Some(p) = reader.read_packet().unwrap() {
            packets.push(p.data);
        }
        let pre_skip_ns =
            u64::from(u16::from_le_bytes([head[10], head[11]])) * 1_000_000_000 / u64::from(RATE);

        let ebml = [
            el(&[0x42, 0x82], b"webm"),
            uint(&[0x42, 0x87], 4),
            uint(&[0x42, 0x85], 2),
        ]
        .concat();
        let info = [
            uint(&[0x2A, 0xD7, 0xB1], 1_000_000),
            el(&[0x4D, 0x80], b"test"),
            el(&[0x57, 0x41], b"test"),
        ]
        .concat();
        let sound = [
            el(&[0xB5], &48_000f64.to_be_bytes()),
            uint(&[0x9F], u64::from(head[9])),
        ]
        .concat();
        let track = [
            uint(&[0xD7], 1),
            uint(&[0x73, 0xC5], 1),
            uint(&[0x83], 2),
            el(&[0x86], b"A_OPUS"),
            uint(&[0x56, 0xAA], pre_skip_ns),
            uint(&[0x56, 0xBB], 80_000_000),
            el(&[0x63, 0xA2], &head),
            el(&[0xE1], &sound),
        ]
        .concat();
        let mut cluster = uint(&[0xE7], 0);
        for (i, packet) in packets.iter().enumerate() {
            let last = i + 1 == packets.len();
            let ms = (i * 20) as i16;
            let mut block = vec![0x81];
            block.extend_from_slice(&ms.to_be_bytes());
            block.push(if last { 0x00 } else { 0x80 });
            block.extend_from_slice(packet);
            if last {
                let group = [
                    el(&[0xA1], &block),
                    el(&[0x75, 0xA2], &end_padding_ns.to_be_bytes()),
                ]
                .concat();
                cluster.extend(el(&[0xA0], &group));
            } else {
                cluster.extend(el(&[0xA3], &block));
            }
        }
        let segment = [
            el(&[0x15, 0x49, 0xA9, 0x66], &info),
            el(&[0x16, 0x54, 0xAE, 0x6B], &el(&[0xAE], &track)),
            el(&[0x1F, 0x43, 0xB6, 0x75], &cluster),
        ]
        .concat();
        [
            el(&[0x1A, 0x45, 0xDF, 0xA3], &ebml),
            el(&[0x18, 0x53, 0x80, 0x67], &segment),
        ]
        .concat()
    }

    /// How far `back` is from `pcm`, as error power over signal power, away from the ends.
    fn error(back: &Pcm, pcm: &Pcm) -> f32 {
        let range = 4800..pcm.frames() - 4800;
        let mut err = 0.0;
        let mut sig = 0.0;
        for c in 0..pcm.channels.len() {
            for i in range.clone() {
                err += (back.channels[c][i] - pcm.channels[c][i]).powi(2);
                sig += pcm.channels[c][i].powi(2);
            }
        }
        err / sig
    }

    #[test]
    fn the_head_gives_channels_pre_skip_and_gain() {
        let head = parse_head(&opus_out::opus_head(2, 312, 44_100)).unwrap();
        assert_eq!(
            head,
            Head {
                channels: 2,
                pre_skip: 312,
                gain: 1.0
            }
        );
        // An output gain of -6 dB in Q7.8 halves every sample (10^(-6/20) = 0.501).
        let mut quiet = opus_out::opus_head(1, 0, 48_000);
        quiet[16..18].copy_from_slice(&(-6i16 * 256).to_le_bytes());
        assert!((parse_head(&quiet).unwrap().gain - 0.501).abs() < 0.001);
        // Surround (mapping family 1) and anything that is not a head are refused.
        let mut surround = opus_out::opus_head(6, 312, 48_000);
        surround[18] = 1;
        assert!(parse_head(&surround).is_err());
        assert!(parse_head(b"OpusTags").is_err());
        assert!(parse_head(&[]).is_err());
    }

    /// RFC 6716 section 3.1: the first byte holds the frame length and how many frames follow.
    #[test]
    fn a_packet_says_how_long_it_is() {
        // Configuration 31 (CELT fullband, 20 ms), one frame: what YouTube and our stems use.
        assert_eq!(packet_samples(&[31 << 3]), Some(960));
        // Configuration 3 (SILK narrowband, 60 ms), two frames.
        assert_eq!(packet_samples(&[3 << 3 | 1]), Some(5760));
        // Configuration 16 (CELT narrowband, 2.5 ms), a frame count of 4 in the second byte.
        assert_eq!(packet_samples(&[16 << 3 | 3, 4]), Some(480));
        // Configuration 13 (hybrid, 20 ms), one frame.
        assert_eq!(packet_samples(&[13 << 3]), Some(960));
        // More than 120 ms, no frames, or nothing at all is not a packet.
        assert_eq!(packet_samples(&[3 << 3 | 3, 3]), None);
        assert_eq!(packet_samples(&[31 << 3 | 3, 0]), None);
        assert_eq!(packet_samples(&[31 << 3 | 3]), None);
        assert_eq!(packet_samples(&[]), None);
    }

    #[test]
    fn nanoseconds_round_to_the_nearest_sample() {
        assert_eq!(ns_to_samples(6_500_000), 312);
        assert_eq!(ns_to_samples(13_479_167), 647);
        assert_eq!(ns_to_samples(0), 0);
    }

    #[test]
    fn our_own_stems_decode_to_their_exact_length() {
        let dir = tempfile::tempdir().unwrap();
        for channels in [1, 2] {
            let pcm = tone(1.234, channels);
            let mut bytes = Vec::new();
            opus_out::encode_pcm(&pcm, 160, 48_000, &mut bytes).unwrap();
            let path = dir.path().join(format!("{channels}.opus"));
            std::fs::write(&path, &bytes).unwrap();
            assert_eq!(webm_end_padding(&path).unwrap(), None);
            let back = audio::decode(&path).unwrap();
            assert_eq!(back.rate, RATE);
            assert_eq!(back.channels.len(), channels);
            assert_eq!(back.frames(), pcm.frames());
            assert!(error(&back, &pcm) < 0.01, "error {}", error(&back, &pcm));
        }
    }

    #[test]
    fn a_webm_download_decodes_in_time_and_to_its_exact_length() {
        let dir = tempfile::tempdir().unwrap();
        let pcm = tone(1.234, 2);
        let mut ogg_opus = Vec::new();
        let (pre_skip, samples) = opus_out::encode_pcm(&pcm, 160, 48_000, &mut ogg_opus).unwrap();
        // What the packets hold beyond the pre-skip and the audio is the padding.
        let packets = opus_out::packet_count(samples, pre_skip);
        let padding = packets * 960 - u64::from(pre_skip) - samples;
        assert!(padding > 0);
        let padding_ns = (padding * 1_000_000_000).div_ceil(u64::from(RATE));

        let path = dir.path().join("download.webm");
        std::fs::write(&path, webm(&ogg_opus, padding_ns as i64)).unwrap();
        assert_eq!(webm_end_padding(&path).unwrap(), Some(padding_ns));
        let back = audio::decode(&path).unwrap();
        assert_eq!(back.frames(), pcm.frames());
        assert!(error(&back, &pcm) < 0.01, "error {}", error(&back, &pcm));

        // The same packets from the Ogg file decode to the same samples.
        let ogg_path = dir.path().join("download.opus");
        std::fs::write(&ogg_path, &ogg_opus).unwrap();
        assert_eq!(back, audio::decode(&ogg_path).unwrap());

        // With no DiscardPadding the padding stays: the file is the packets less the pre-skip.
        std::fs::write(&path, webm(&ogg_opus, 0)).unwrap();
        assert_eq!(webm_end_padding(&path).unwrap(), None);
        let whole = audio::decode(&path).unwrap();
        assert_eq!(whole.frames() as u64, packets * 960 - u64::from(pre_skip));
    }

    #[test]
    fn padding_is_only_read_from_matroska_files() {
        let dir = tempfile::tempdir().unwrap();
        let path = dir.path().join("x.wav");
        audio::write_wav(&path, &tone(0.1, 1)).unwrap();
        assert_eq!(webm_end_padding(&path).unwrap(), None);
    }
}
