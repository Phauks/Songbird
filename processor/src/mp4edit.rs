//! MP4 edit lists, for exact timing of AAC in M4A files (YouTube's audio download format).
//!
//! An AAC encoder adds about 1024 frames of "priming" silence before the music, and the M4A file
//! says so in an edit list (`moov/trak/edts/elst`): play the media from `media_time`, for
//! `segment_duration`. Browsers and ffmpeg honour it; symphonia 0.6 does not, which would start
//! our stems ~21 ms late against the untouched video. So we read the edit list ourselves and trim.
//! Box layout: ISO/IEC 14496-12 (ISO base media file format), sections 8.3 (mvhd, tkhd),
//! 8.4 (mdhd, hdlr) and 8.6.5 (elst).

use std::fs::File;
use std::io::{Read, Seek, SeekFrom};
use std::path::Path;

use anyhow::Result;

/// Where the audio really starts and how long it lasts, in the audio track's own sample rate.
#[derive(Debug, Clone, Copy, PartialEq, Eq)]
pub struct Edit {
    /// Frames to drop from the start of the decoded audio.
    pub skip_frames: u64,
    /// Frames to keep after that, when the edit list says (None = to the end).
    pub keep_frames: Option<u64>,
}

struct BoxHeader {
    kind: [u8; 4],
    /// Offset of the box's payload and its end, in the file.
    body: u64,
    end: u64,
}

fn read_header(f: &mut File, at: u64, limit: u64) -> Result<Option<BoxHeader>> {
    if at + 8 > limit {
        return Ok(None);
    }
    f.seek(SeekFrom::Start(at))?;
    let mut h = [0u8; 8];
    f.read_exact(&mut h)?;
    let mut size = u64::from(u32::from_be_bytes([h[0], h[1], h[2], h[3]]));
    let kind = [h[4], h[5], h[6], h[7]];
    let mut body = at + 8;
    if size == 1 {
        let mut l = [0u8; 8];
        f.read_exact(&mut l)?;
        size = u64::from_be_bytes(l);
        body += 8;
    } else if size == 0 {
        size = limit - at;
    }
    if size < body - at || at + size > limit {
        return Ok(None);
    }
    Ok(Some(BoxHeader {
        kind,
        body,
        end: at + size,
    }))
}

fn children(f: &mut File, start: u64, end: u64) -> Result<Vec<BoxHeader>> {
    let mut out = Vec::new();
    let mut at = start;
    while let Some(h) = read_header(f, at, end)? {
        at = h.end;
        out.push(h);
    }
    Ok(out)
}

fn read_body(f: &mut File, h: &BoxHeader, max: u64) -> Result<Vec<u8>> {
    let len = (h.end - h.body).min(max);
    f.seek(SeekFrom::Start(h.body))?;
    let mut buf = vec![0u8; len as usize];
    f.read_exact(&mut buf)?;
    Ok(buf)
}

fn be_u32(b: &[u8], at: usize) -> Option<u64> {
    b.get(at..at + 4)
        .map(|s| u64::from(u32::from_be_bytes(s.try_into().unwrap())))
}

fn be_u64(b: &[u8], at: usize) -> Option<u64> {
    b.get(at..at + 8)
        .map(|s| u64::from_be_bytes(s.try_into().unwrap()))
}

/// Timescale from an mvhd or mdhd payload (version 0: offset 12, version 1: offset 20). A zero
/// timescale is malformed and would divide by zero when an edit is scaled, so it reads as none
/// (second app review, finding 67).
fn timescale(b: &[u8]) -> Option<u64> {
    let scale = if *b.first()? == 1 {
        be_u32(b, 20)
    } else {
        be_u32(b, 12)
    }?;
    (scale > 0).then_some(scale)
}

/// The audio track's edit, scaled to `rate` (the decoded sample rate). None when the file is
/// not an MP4, has no audio track, or has no edit list.
pub fn audio_edit(path: &Path, rate: u32) -> Result<Option<Edit>> {
    let mut f = File::open(path)?;
    let len = f.metadata()?.len();
    let top = children(&mut f, 0, len)?;
    let Some(moov) = top.iter().find(|h| &h.kind == b"moov") else {
        return Ok(None);
    };
    let moov_kids = children(&mut f, moov.body, moov.end)?;
    let Some(movie_scale) = moov_kids
        .iter()
        .find(|h| &h.kind == b"mvhd")
        .map(|h| read_body(&mut f, h, 64))
        .transpose()?
        .and_then(|b| timescale(&b))
    else {
        return Ok(None);
    };
    for trak in moov_kids.iter().filter(|h| &h.kind == b"trak") {
        let kids = children(&mut f, trak.body, trak.end)?;
        let Some(mdia) = kids.iter().find(|h| &h.kind == b"mdia") else {
            continue;
        };
        let mdia_kids = children(&mut f, mdia.body, mdia.end)?;
        let is_audio = match mdia_kids.iter().find(|h| &h.kind == b"hdlr") {
            Some(h) => read_body(&mut f, h, 16)?.get(8..12) == Some(b"soun"),
            None => false,
        };
        if !is_audio {
            continue;
        }
        let Some(media_scale) = mdia_kids
            .iter()
            .find(|h| &h.kind == b"mdhd")
            .map(|h| read_body(&mut f, h, 64))
            .transpose()?
            .and_then(|b| timescale(&b))
        else {
            return Ok(None);
        };
        let Some(edts) = kids.iter().find(|h| &h.kind == b"edts") else {
            return Ok(None);
        };
        let Some(elst) = children(&mut f, edts.body, edts.end)?
            .into_iter()
            .find(|h| &h.kind == b"elst")
        else {
            return Ok(None);
        };
        let b = read_body(&mut f, &elst, 4096)?;
        let version = *b.first().unwrap_or(&0);
        let count = be_u32(&b, 4).unwrap_or(0);
        // Entries: segment_duration (movie timescale), media_time (media timescale), rate.
        // An empty edit (media_time -1) delays the track; anything else is where media starts.
        let entry = if version == 1 { 20 } else { 12 };
        let mut delay_movie = 0u64;
        for i in 0..count as usize {
            let at = 8 + i * entry;
            let (dur, media_time) = if version == 1 {
                (be_u64(&b, at), be_u64(&b, at + 8).map(|v| v as i64))
            } else {
                (
                    be_u32(&b, at),
                    be_u32(&b, at + 4).map(|v| v as u32 as i32 as i64),
                )
            };
            let (Some(dur), Some(media_time)) = (dur, media_time) else {
                break;
            };
            if media_time < 0 {
                delay_movie += dur;
                continue;
            }
            if delay_movie > 0 {
                // A leading gap would need silence added; no AAC encoder we know writes one.
                anyhow::bail!("M4A edit list starts with a gap; not supported");
            }
            let scale =
                |v: u64, from: u64| (u128::from(v) * u128::from(rate) / u128::from(from)) as u64;
            return Ok(Some(Edit {
                skip_frames: scale(media_time as u64, media_scale),
                keep_frames: (dur > 0).then(|| scale(dur, movie_scale)),
            }));
        }
        return Ok(None);
    }
    Ok(None)
}

#[cfg(test)]
mod tests {
    use super::*;

    fn bx(kind: &[u8; 4], body: &[u8]) -> Vec<u8> {
        let mut v = ((body.len() + 8) as u32).to_be_bytes().to_vec();
        v.extend_from_slice(kind);
        v.extend_from_slice(body);
        v
    }

    /// Version-0 mvhd/mdhd payload: version+flags, created, modified, timescale, duration.
    fn hd(scale: u32) -> Vec<u8> {
        [0u32, 0, 0, scale, 0]
            .iter()
            .flat_map(|v| v.to_be_bytes())
            .collect()
    }

    fn m4a(handler: &[u8; 4], edits: &[(u32, i32)]) -> Vec<u8> {
        m4a_scaled(handler, edits, 1000, 48_000)
    }

    fn m4a_scaled(handler: &[u8; 4], edits: &[(u32, i32)], movie: u32, media: u32) -> Vec<u8> {
        let mut elst: Vec<u8> = vec![0, 0, 0, 0];
        elst.extend((edits.len() as u32).to_be_bytes());
        for (dur, media_time) in edits {
            elst.extend(dur.to_be_bytes());
            elst.extend(media_time.to_be_bytes());
            elst.extend(0x0001_0000u32.to_be_bytes());
        }
        let mut hdlr = vec![0u8; 8];
        hdlr.extend_from_slice(handler);
        hdlr.extend([0u8; 12]);
        let mdia = bx(
            b"mdia",
            &[bx(b"mdhd", &hd(media)), bx(b"hdlr", &hdlr)].concat(),
        );
        let trak = bx(b"trak", &[bx(b"edts", &bx(b"elst", &elst)), mdia].concat());
        [
            bx(b"ftyp", b"M4A \0\0\0\0"),
            bx(b"moov", &[bx(b"mvhd", &hd(movie)), trak].concat()),
            bx(b"mdat", &[0u8; 32]),
        ]
        .concat()
    }

    fn edit_of(bytes: &[u8], rate: u32) -> Option<Edit> {
        let dir = tempfile::tempdir().unwrap();
        let path = dir.path().join("a.m4a");
        std::fs::write(&path, bytes).unwrap();
        audio_edit(&path, rate).unwrap()
    }

    #[test]
    fn reads_aac_priming_from_the_edit_list() {
        // 2.0 s of music after 1024 frames of encoder priming, as ffmpeg writes it.
        let e = edit_of(&m4a(b"soun", &[(2000, 1024)]), 48_000).unwrap();
        assert_eq!(
            e,
            Edit {
                skip_frames: 1024,
                keep_frames: Some(96_000)
            }
        );
        // Scaled when the decoder reports another rate.
        assert_eq!(
            edit_of(&m4a(b"soun", &[(2000, 1024)]), 24_000)
                .unwrap()
                .skip_frames,
            512
        );
    }

    #[test]
    fn reads_no_edit_from_a_zero_timescale_rather_than_divide_by_zero() {
        assert_eq!(
            edit_of(&m4a_scaled(b"soun", &[(2000, 1024)], 1000, 0), 48_000),
            None
        );
        assert_eq!(
            edit_of(&m4a_scaled(b"soun", &[(2000, 1024)], 0, 48_000), 48_000),
            None
        );
    }

    #[test]
    fn ignores_video_tracks_and_files_without_edits() {
        assert_eq!(edit_of(&m4a(b"vide", &[(2000, 1024)]), 48_000), None);
        assert_eq!(edit_of(&m4a(b"soun", &[]), 48_000), None);
        assert_eq!(edit_of(b"RIFF....WAVE", 48_000), None);
    }

    #[test]
    fn refuses_a_leading_gap() {
        let dir = tempfile::tempdir().unwrap();
        let path = dir.path().join("a.m4a");
        std::fs::write(&path, m4a(b"soun", &[(500, -1), (2000, 0)])).unwrap();
        assert!(audio_edit(&path, 48_000).is_err());
    }
}
