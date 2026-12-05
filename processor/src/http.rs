//! A small HTTP/1.1 for the worker's routes (src/worker.rs). The room sends them over the worker's
//! link (src/tunnel.rs) as if over HTTP: one request at a time, bodies always sized by
//! Content-Length, so a full HTTP library is not needed (our own design; both ends are Songbird).

use std::collections::BTreeMap;
use std::fs;
use std::io::{BufRead, Read, Write};
use std::path::Path;

use anyhow::{Context, Result, bail};
use serde_json::Value;

/// Largest JSON body: a job with its lyrics sent along, or a search.
const MAX_JSON: u64 = 1 << 20;

/// A request's first line and its headers, names in lower case.
pub struct Head {
    pub first: String,
    pub headers: BTreeMap<String, String>,
}

pub fn read_head(r: &mut impl BufRead) -> Result<Head> {
    let mut first = String::new();
    r.read_line(&mut first)?;
    if first.is_empty() {
        bail!("connection closed before a request");
    }
    let mut headers = BTreeMap::new();
    for _ in 0..64 {
        let mut line = String::new();
        r.read_line(&mut line)?;
        let line = line.trim_end();
        if line.is_empty() {
            return Ok(Head {
                first: first.trim_end().to_string(),
                headers,
            });
        }
        if let Some((k, v)) = line.split_once(':') {
            headers.insert(k.trim().to_ascii_lowercase(), v.trim().to_string());
        }
    }
    bail!("too many header lines")
}

impl Head {
    pub fn length(&self) -> Result<u64> {
        match self.headers.get("content-length") {
            Some(v) => v.parse().context("bad Content-Length"),
            None => Ok(0),
        }
    }
}

pub fn write_head(w: &mut impl Write, status: &str, content_type: &str, len: u64) -> Result<()> {
    write_head_with(w, status, content_type, len, &[])
}

pub fn write_head_with(
    w: &mut impl Write,
    status: &str,
    content_type: &str,
    len: u64,
    extra: &[(&str, String)],
) -> Result<()> {
    write!(
        w,
        "HTTP/1.1 {status}\r\nContent-Type: {content_type}\r\nContent-Length: {len}\r\nConnection: close\r\n"
    )?;
    for (name, value) in extra {
        write!(w, "{name}: {value}\r\n")?;
    }
    write!(w, "\r\n")?;
    Ok(())
}

/// The part of a file a `Range` header asks for.
#[derive(Debug, Clone, Copy, PartialEq, Eq)]
pub enum ByteRange {
    Whole,
    /// First and last byte, inclusive.
    Part(u64, u64),
    /// Starts past the end (416 Range Not Satisfiable, RFC 9110 section 15.5.17).
    Unsatisfiable,
}

/// Only the single ranges a resumed download sends (`bytes=N-` and `bytes=N-M`) are read;
/// anything else gets the whole file, which RFC 9110 section 14.2 allows.
pub fn byte_range(header: Option<&str>, len: u64) -> ByteRange {
    let Some(spec) = header.and_then(|h| h.trim().strip_prefix("bytes=")) else {
        return ByteRange::Whole;
    };
    let Some((first, last)) = spec.split_once('-').filter(|_| !spec.contains(',')) else {
        return ByteRange::Whole;
    };
    let Ok(first) = first.trim().parse::<u64>() else {
        return ByteRange::Whole;
    };
    if first >= len {
        return ByteRange::Unsatisfiable;
    }
    match last.trim() {
        "" => ByteRange::Part(first, len - 1),
        text => match text.parse::<u64>() {
            Ok(n) if n >= first => ByteRange::Part(first, n.min(len - 1)),
            _ => ByteRange::Whole,
        },
    }
}

/// Media type of a served job file, by its name.
fn content_type(name: &str) -> &'static str {
    match name.rsplit('.').next() {
        Some("json") => "application/json",
        Some("opus") => "audio/ogg; codecs=opus",
        Some("m4a") => "audio/mp4",
        Some("mp4") => "video/mp4",
        _ => "application/octet-stream",
    }
}

/// Send one job file, or the part a resumed download asks for.
pub fn send_file(w: &mut impl Write, path: &Path, name: &str, range: Option<&str>) -> Result<()> {
    let mut file = fs::File::open(path)?;
    let len = file.metadata()?.len();
    let ctype = content_type(name);
    match byte_range(range, len) {
        ByteRange::Unsatisfiable => write_head_with(
            w,
            "416 Range Not Satisfiable",
            ctype,
            0,
            &[("Content-Range", format!("bytes */{len}"))],
        )?,
        ByteRange::Whole => {
            write_head_with(
                w,
                "200 OK",
                ctype,
                len,
                &[("Accept-Ranges", "bytes".into())],
            )?;
            std::io::copy(&mut file, w)?;
        }
        ByteRange::Part(first, last) => {
            use std::io::Seek;
            file.seek(std::io::SeekFrom::Start(first))?;
            let part = last - first + 1;
            write_head_with(
                w,
                "206 Partial Content",
                ctype,
                part,
                &[
                    ("Accept-Ranges", "bytes".into()),
                    ("Content-Range", format!("bytes {first}-{last}/{len}")),
                ],
            )?;
            std::io::copy(&mut file.take(part), w)?;
        }
    }
    w.flush()?;
    Ok(())
}

/// A JSON request body of at most MAX_JSON bytes.
pub fn read_json_body(reader: &mut impl Read, head: &Head) -> Result<Vec<u8>> {
    let len = head.length()?;
    if len > MAX_JSON {
        bail!("body too large");
    }
    let mut body = Vec::with_capacity(len as usize);
    reader.take(len).read_to_end(&mut body)?;
    if body.len() as u64 != len {
        bail!("body cut short");
    }
    Ok(body)
}

pub fn write_json(w: &mut impl Write, status: &str, body: &Value) -> Result<()> {
    let text = body.to_string();
    write_head(w, status, "application/json", text.len() as u64)?;
    w.write_all(text.as_bytes())?;
    w.flush()?;
    Ok(())
}

#[cfg(test)]
mod tests {
    use super::*;

    #[test]
    fn a_resumed_download_gets_the_rest_of_the_file() {
        assert_eq!(byte_range(None, 100), ByteRange::Whole);
        assert_eq!(byte_range(Some("bytes=40-"), 100), ByteRange::Part(40, 99));
        assert_eq!(byte_range(Some("bytes=0-9"), 100), ByteRange::Part(0, 9));
        assert_eq!(
            byte_range(Some("bytes=90-500"), 100),
            ByteRange::Part(90, 99)
        );
        assert_eq!(
            byte_range(Some("bytes=100-"), 100),
            ByteRange::Unsatisfiable
        );
        // Ranges a resumed download never sends get the whole file.
        assert_eq!(byte_range(Some("bytes=-20"), 100), ByteRange::Whole);
        assert_eq!(byte_range(Some("bytes=0-1,5-6"), 100), ByteRange::Whole);
        assert_eq!(byte_range(Some("bytes=9-3"), 100), ByteRange::Whole);
        assert_eq!(byte_range(Some("items=1-2"), 100), ByteRange::Whole);

        let dir = tempfile::tempdir().unwrap();
        let path = dir.path().join("vocals.opus");
        fs::write(&path, b"0123456789").unwrap();
        let mut out = Vec::new();
        send_file(&mut out, &path, "vocals.opus", Some("bytes=7-")).unwrap();
        let text = String::from_utf8(out).unwrap();
        assert!(
            text.starts_with("HTTP/1.1 206 Partial Content\r\n"),
            "{text}"
        );
        assert!(text.contains("Content-Range: bytes 7-9/10\r\n"));
        assert!(text.contains("Content-Type: audio/ogg; codecs=opus\r\n"));
        assert!(text.ends_with("\r\n\r\n789"));
        let mut out = Vec::new();
        send_file(&mut out, &path, "vocals.opus", None).unwrap();
        assert!(String::from_utf8(out).unwrap().ends_with("0123456789"));
    }
}
