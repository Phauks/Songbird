//! YouTube as the `AudioSource` behind Songbird (Trevor, 2026-12-03: official "Topic" uploads,
//! fetched with the standalone yt-dlp program plus Deno).
//!
//! This module only searches and downloads. Which upload is the right recording is decided in
//! TypeScript by `src/lib/core/songs/audio-match.ts`, so the rules live in one tested place.
//!
//! - `search` asks YouTube for a few queries and returns the flat results (id, title, channel,
//!   length) without opening each video.
//! - `fetch` downloads the audio stream exactly as YouTube serves it (Opus in WebM, or AAC in M4A
//!   when an upload has no Opus), never re-encoded or remuxed, so the processor sees the same
//!   pre-skip, padding and edit list a browser would; with `video` it also downloads the H.264
//!   video stream (at most 1080p) as its own file.
//!
//! yt-dlp runs as a child process and we read its JSON and progress lines ourselves. We used to
//! go through the `yt-dlp` crate, which does the same, but it is GPL-3.0-only and would have made
//! our shipped programs GPL (THIRD_PARTY_NOTICES.md; Trevor chose to replace it, 2026-12-04).
//! Options used: https://github.com/yt-dlp/yt-dlp#usage-and-options
//!
//! yt-dlp needs a JavaScript runtime to solve YouTube's challenges since 2025.11.12, and Deno is
//! the one it enables by default (https://github.com/yt-dlp/yt-dlp/wiki/EJS), so putting Deno's
//! folder first on PATH is enough.

use std::collections::BTreeSet;
use std::io::{BufRead, BufReader, Read};
use std::path::{Path, PathBuf};
use std::process::{Command, Stdio};
use std::sync::Mutex;

use anyhow::{Context, Result, anyhow, bail};
use serde::Serialize;
use serde_json::{Value, json};

/// Results asked for per query. Flat search is one request per query, so this is cheap.
pub const RESULTS_PER_QUERY: usize = 10;

/// Tallest video stream music-video mode may ask for.
pub const MAX_VIDEO_HEIGHT: u32 = 1080;

/// Where the tools are. `ffmpeg` is never run: Songbird downloads raw streams only.
pub struct Tools {
    pub ytdlp: PathBuf,
    pub deno: Option<PathBuf>,
}

/// One upload as YouTube's search lists it, before anything is downloaded.
#[derive(Debug, Serialize, Clone, PartialEq)]
pub struct Found {
    pub id: String,
    pub title: String,
    /// The channel name; official audio comes from "<Artist> - Topic".
    pub channel: String,
    /// Length in seconds, when the search gives it.
    pub duration: Option<f64>,
    /// Which query found it, for the admin's "why this one" details.
    pub query: String,
}

/// The finished download.
#[derive(Debug, Serialize, Clone, PartialEq)]
pub struct Fetched {
    pub id: String,
    pub path: PathBuf,
    pub codec: String,
    pub bitrate_kbps: Option<f64>,
    pub video_path: Option<PathBuf>,
    pub title: String,
    pub channel: String,
    pub duration: Option<f64>,
}

/// The queries for one song. Our own choice: the plain "artist title" query finds music videos
/// and many Topic uploads; naming the Topic channel pulls official audio up when the first query
/// is crowded with lyric videos and covers. An artist with an official artist channel has no
/// Topic channel to name: YouTube moves its uploads to the artist's channel. "artist title topic"
/// found that album upload first for "All I Want for Christmas Is You", where neither query
/// before it found it at all (rented machine, 2026-12-05).
pub fn queries(title: &str, artist: &str, video: bool) -> Vec<String> {
    let mut list = vec![
        format!("{artist} {title}"),
        format!("{artist} - Topic {title}"),
        format!("{artist} {title} topic"),
    ];
    if video {
        list.insert(0, format!("{artist} {title} official music video"));
    }
    list
}

/// A YouTube video id: 11 characters of letters, digits, `-` and `_`.
pub fn is_video_id(id: &str) -> bool {
    id.len() == 11
        && id
            .bytes()
            .all(|b| b.is_ascii_alphanumeric() || b == b'-' || b == b'_')
}

/// Put Deno's folder first on PATH, so yt-dlp finds it.
pub fn use_deno(deno: &Path) -> Result<()> {
    let dir = deno
        .parent()
        .ok_or_else(|| anyhow!("{} is not a file in a folder", deno.display()))?;
    let mut paths = vec![dir.to_path_buf()];
    if let Some(old) = std::env::var_os("PATH") {
        paths.extend(std::env::split_paths(&old));
    }
    let joined = std::env::join_paths(paths).context("build PATH")?;
    // SAFETY: called from `main` before any thread is started.
    unsafe { std::env::set_var("PATH", joined) };
    Ok(())
}

/// Options on every call: no config files from the machine, so every host behaves the same; no
/// warnings mixed into the output; one video, never a playlist it sits in.
const COMMON: [&str; 3] = ["--ignore-config", "--no-warnings", "--no-playlist"];

fn ytdlp(tools: &Tools) -> Result<Command> {
    if !tools.ytdlp.exists() {
        bail!(
            "yt-dlp is not at {} (get the standalone binary from https://github.com/yt-dlp/yt-dlp/releases)",
            tools.ytdlp.display()
        );
    }
    let mut command = Command::new(&tools.ytdlp);
    command.args(COMMON).stdin(Stdio::null());
    Ok(command)
}

/// The last few lines yt-dlp wrote to stderr, for an error message.
fn tail(stderr: &[u8]) -> String {
    let text = String::from_utf8_lossy(stderr);
    let lines: Vec<&str> = text.lines().filter(|l| !l.trim().is_empty()).collect();
    lines[lines.len().saturating_sub(3)..].join(" / ")
}

/// Runs yt-dlp and reads the one JSON document it prints.
fn run_json(tools: &Tools, args: &[String]) -> Result<Value> {
    let out = ytdlp(tools)?.args(args).output().context("start yt-dlp")?;
    if !out.status.success() {
        bail!("yt-dlp failed: {}", tail(&out.stderr));
    }
    serde_json::from_slice(&out.stdout).context("read yt-dlp's JSON")
}

/// The player client asked first. Its answers need no JavaScript challenge (so no Deno run)
/// and came with no pre-roll ad, so yt-dlp skips its wait for the ad's skip time: downloads took
/// 1.4 to 3.9 s instead of 7.3 to 10.8 s with yt-dlp's default clients on 12 of 13 rented
/// machines (thread "Find what makes Vast hosts fast", 2026-12-04, docs/vast-host-study.md, section 1).
pub const FAST_CLIENT: &str = "youtube:player_client=visionos";

/// Arguments to read one video's details, with the fast client or with yt-dlp's own choice.
pub fn info_args(url: &str, fast: bool) -> Vec<String> {
    let mut args = Vec::new();
    if fast {
        args.extend(["--extractor-args".to_string(), FAST_CLIENT.to_string()]);
    }
    args.extend(["--dump-single-json".to_string(), url.to_string()]);
    args
}

/// A video's details: from the fast client when it gives audio Songbird decodes, else from
/// yt-dlp's default clients. Some machines get "Sign in to confirm you're not a bot" from the fast
/// client only.
fn read_info(tools: &Tools, url: &str) -> Result<Value> {
    match run_json(tools, &info_args(url, true)) {
        Ok(info) if pick_audio(&info).is_some() => Ok(info),
        _ => run_json(tools, &info_args(url, false)),
    }
}

/// Whether this machine can download from YouTube: reads one video's details and checks it
/// offers audio Songbird can decode. Some machines' addresses are refused outright ("Sign in to
/// confirm you're not a bot" for every song on one host, docs/vast-host-study.md).
pub fn can_fetch(tools: &Tools, id: &str) -> Result<()> {
    if !is_video_id(id) {
        bail!("{id:?} is not a YouTube video id");
    }
    let info = read_info(tools, &format!("https://www.youtube.com/watch?v={id}"))?;
    if pick_audio(&info).is_none() {
        bail!("YouTube offers no Opus or AAC audio for {id}");
    }
    Ok(())
}

/// Arguments for one flat search.
pub fn search_args(query: &str) -> Vec<String> {
    vec![
        "--flat-playlist".into(),
        "--dump-single-json".into(),
        // The query follows the prefix, so it can never be read as an option.
        format!("ytsearch{RESULTS_PER_QUERY}:{query}"),
    ]
}

fn text(value: &Value, key: &str) -> Option<String> {
    value
        .get(key)
        .and_then(Value::as_str)
        .filter(|s| !s.is_empty())
        .map(str::to_string)
}

/// The uploads in one flat search result, in order, skipping anything that is not a video.
pub fn parse_search(result: &Value, query: &str) -> Vec<Found> {
    let entries = result
        .get("entries")
        .and_then(Value::as_array)
        .map(Vec::as_slice)
        .unwrap_or_default();
    entries
        .iter()
        .filter_map(|entry| {
            let id = text(entry, "id").filter(|id| is_video_id(id))?;
            Some(Found {
                id,
                title: text(entry, "title").unwrap_or_default(),
                channel: text(entry, "channel")
                    .or_else(|| text(entry, "uploader"))
                    .unwrap_or_default(),
                duration: entry.get("duration").and_then(Value::as_f64),
                query: query.to_string(),
            })
        })
        .collect()
}

/// Search YouTube with each query and return every distinct upload, in the order found.
pub fn search(tools: &Tools, title: &str, artist: &str, video: bool) -> Result<Vec<Found>> {
    let mut seen = BTreeSet::new();
    let mut found = Vec::new();
    let mut errors = Vec::new();
    // The searches run at once; each is a yt-dlp run of a few seconds. Results keep query order.
    let list = queries(title, artist, video);
    let results: Vec<Result<Value>> = std::thread::scope(|s| {
        let handles: Vec<_> = list
            .iter()
            .map(|query| s.spawn(move || run_json(tools, &search_args(query))))
            .collect();
        handles
            .into_iter()
            .map(|h| {
                h.join()
                    .unwrap_or_else(|_| Err(anyhow!("search thread panicked")))
            })
            .collect()
    });
    for (query, result) in list.into_iter().zip(results) {
        match result {
            Ok(result) => {
                for entry in parse_search(&result, &query) {
                    if seen.insert(entry.id.clone()) {
                        found.push(entry);
                    }
                }
            }
            Err(e) => errors.push(format!("{query}: {e:#}")),
        }
    }
    if found.is_empty() && !errors.is_empty() {
        bail!("YouTube search failed: {}", errors.join("; "));
    }
    Ok(found)
}

fn number(format: &Value, key: &str) -> f64 {
    format.get(key).and_then(Value::as_f64).unwrap_or(0.0)
}

fn codec<'a>(format: &'a Value, key: &str) -> &'a str {
    format.get(key).and_then(Value::as_str).unwrap_or("none")
}

fn formats(info: &Value) -> impl Iterator<Item = &Value> {
    info.get("formats")
        .and_then(Value::as_array)
        .into_iter()
        .flatten()
}

/// Whether a format is one file fetched as it is (YouTube's DASH streams), not a playlist of
/// pieces. Apple player clients such as `visionos` also list HLS (`m3u8_native`) copies of every
/// video stream, at a higher listed bitrate. yt-dlp joins an HLS copy's pieces without ffmpeg, and
/// the joined file is not an MP4 a browser plays: the Soundstage asked for Boulevard of Broken
/// Dreams' video (format 232, HLS) and showed nothing (relay logs, 2026-12-06), where the DASH copy
/// of the same height (136) is the plain MP4 file. Protocol names:
/// https://github.com/yt-dlp/yt-dlp#format-selection (`proto`).
fn is_plain_file(format: &Value) -> bool {
    matches!(text(format, "protocol").as_deref(), Some("https" | "http"))
}

/// The audio streams Songbird decodes: YouTube's Opus in WebM (`opus_in`) and AAC in M4A
/// (symphonia, `audio::decode`).
#[derive(Debug, Clone, Copy, PartialEq, Eq)]
pub enum AudioKind {
    Opus,
    Aac,
}

impl AudioKind {
    /// The download's file extension: the container YouTube serves the stream in.
    pub fn ext(self) -> &'static str {
        match self {
            AudioKind::Opus => "webm",
            AudioKind::Aac => "m4a",
        }
    }
}

/// Which kind of audio a format is, or None when Songbird cannot decode it.
pub fn audio_kind(format: &Value) -> Option<AudioKind> {
    let ext = text(format, "ext");
    match (codec(format, "acodec"), ext.as_deref()) {
        ("opus", Some("webm")) => Some(AudioKind::Opus),
        (aac, Some("m4a" | "mp4")) if aac.starts_with("mp4a") => Some(AudioKind::Aac),
        _ => None,
    }
}

/// How much more an Opus stream's bitrate counts than an AAC stream's when the two are ranked.
/// Our own margin, from our own measurements (16 uploads on a rented machine, 2026-12-10,
/// docs/rented-gpu.md): YouTube's two best streams are about the same size, Opus (format 251)
/// at 127.5 to 150.5 kbps and AAC (format 140) at 129.5 kbps, and the Opus one keeps sound up to
/// 20 kHz where the AAC one stops near 15.7 kHz. So Opus wins unless an AAC stream is more than
/// a quarter larger, which keeps a low Opus stream (formats 249 and 250, 47 to 74 kbps) from
/// beating the 129.5 kbps AAC one on an upload with no format 251.
const OPUS_WEIGHT: f64 = 1.25;

/// The audio-only stream to fetch. Our own ranking: the plain stream before YouTube's "DRC"
/// (dynamic range compressed) copy, the original language before dubs, then the highest bitrate
/// with Opus counted for more ([`OPUS_WEIGHT`]), then Opus.
pub fn pick_audio(info: &Value) -> Option<&Value> {
    formats(info)
        .filter(|f| is_plain_file(f) && codec(f, "vcodec") == "none")
        .filter_map(|f| audio_kind(f).map(|kind| (f, kind)))
        .max_by(|(a, a_kind), (b, b_kind)| {
            let key = |f: &Value, kind: AudioKind| {
                let drc = text(f, "format_id").is_some_and(|id| id.contains("drc"));
                let opus = kind == AudioKind::Opus;
                let weight = if opus { OPUS_WEIGHT } else { 1.0 };
                (
                    !drc,
                    number(f, "language_preference"),
                    number(f, "abr") * weight,
                    opus,
                )
            };
            key(a, *a_kind)
                .partial_cmp(&key(b, *b_kind))
                .unwrap_or(std::cmp::Ordering::Equal)
        })
        .map(|(format, _)| format)
}

/// The H.264 video-only stream for music-video mode: one plain MP4 file (never an HLS copy, see
/// [`is_plain_file`]), the tallest up to `max_height` lines, then the highest bitrate.
pub fn pick_video(info: &Value, max_height: u32) -> Option<&Value> {
    formats(info)
        .filter(|f| is_plain_file(f))
        .filter(|f| codec(f, "vcodec").starts_with("avc1") && codec(f, "acodec") == "none")
        .filter(|f| {
            let height = number(f, "height");
            height > 0.0 && height <= f64::from(max_height)
        })
        .max_by(|a, b| {
            let key = |f: &Value| (number(f, "height"), number(f, "tbr"));
            key(a)
                .partial_cmp(&key(b))
                .unwrap_or(std::cmp::Ordering::Equal)
        })
}

/// The audio codecs YouTube offers, for the error when Songbird reads none of them.
fn audio_codecs(info: &Value) -> String {
    let set: BTreeSet<&str> = formats(info)
        .filter(|f| codec(f, "vcodec") == "none")
        .map(|f| codec(f, "acodec"))
        .filter(|c| *c != "none")
        .collect();
    set.into_iter().collect::<Vec<_>>().join(", ")
}

/// Marks a progress line among yt-dlp's output.
const PROGRESS: &str = "songbird-progress";

/// yt-dlp's `-o` is a template where `%` starts a field, so a literal `%` in a path is doubled.
fn template_path(path: &Path) -> String {
    path.to_string_lossy().replace('%', "%%")
}

/// Arguments to download one chosen stream from the saved video details to `path`. yt-dlp writes
/// `<path>.part` and renames it when done, so a file at `path` is always complete.
pub fn download_args(info_json: &Path, format_id: &str, path: &Path) -> Vec<String> {
    vec![
        "--load-info-json".into(),
        info_json.to_string_lossy().into_owned(),
        "--format".into(),
        format_id.into(),
        "--output".into(),
        template_path(path),
        // The stream as YouTube serves it: no fix-ups, which would need ffmpeg and remux.
        "--fixup".into(),
        "never".into(),
        "--quiet".into(),
        "--progress".into(),
        "--newline".into(),
        "--progress-template".into(),
        format!(
            "download:{PROGRESS} %(progress.downloaded_bytes)s %(progress.total_bytes)s %(progress.total_bytes_estimate)s"
        ),
    ]
}

/// The fraction done in one progress line, if it is one and the size is known.
pub fn parse_progress(line: &str) -> Option<f64> {
    let mut parts = line.trim().strip_prefix(PROGRESS)?.split_whitespace();
    let done: f64 = parts.next()?.parse().ok()?;
    let total = parts
        .filter_map(|p| p.parse::<f64>().ok())
        .find(|t| *t > 0.0)?;
    Some((done / total).clamp(0.0, 1.0))
}

/// Downloads one stream, reporting progress, then checks the file is there.
fn download(
    tools: &Tools,
    info_json: &Path,
    format_id: &str,
    path: &Path,
    report: &dyn Fn(f64),
) -> Result<()> {
    let mut child = ytdlp(tools)?
        .args(download_args(info_json, format_id, path))
        .stdout(Stdio::piped())
        .stderr(Stdio::piped())
        .spawn()
        .context("start yt-dlp")?;
    // stderr is read on its own thread so a full pipe can never stall the download.
    let mut stderr = child.stderr.take().expect("stderr is piped");
    let errors = std::thread::spawn(move || {
        let mut buf = Vec::new();
        let _ = stderr.read_to_end(&mut buf);
        buf
    });
    let stdout = child.stdout.take().expect("stdout is piped");
    for line in BufReader::new(stdout).lines() {
        if let Some(fraction) = parse_progress(&line.context("read yt-dlp's output")?) {
            report(fraction);
        }
    }
    let status = child.wait().context("wait for yt-dlp")?;
    let stderr = errors.join().unwrap_or_default();
    if !status.success() {
        bail!("yt-dlp failed: {}", tail(&stderr));
    }
    if !path.exists() {
        bail!("yt-dlp finished but {} is missing", path.display());
    }
    report(1.0);
    Ok(())
}

/// The longest upload the worker downloads, in seconds. Our own number: a long song or medley runs
/// to about 20 minutes, while an hour-long upload would fill the machine's disk and run past the
/// room's stall limit (second app review, finding 4).
pub const MAX_SECONDS: f64 = 30.0 * 60.0;

/// Refuses a live stream, an upload with no length and one longer than `MAX_SECONDS`, before any
/// download. yt-dlp's `is_live`, `live_status` and `duration` fields
/// (https://github.com/yt-dlp/yt-dlp#output-template).
pub fn check_length(info: &Value) -> Result<()> {
    let live = info.get("is_live").and_then(Value::as_bool) == Some(true)
        || matches!(
            info.get("live_status").and_then(Value::as_str),
            Some("is_live" | "is_upcoming" | "post_live")
        );
    if live {
        bail!("the upload is a live stream, not a song");
    }
    match info.get("duration").and_then(Value::as_f64) {
        None => bail!("YouTube gives no length for the upload"),
        Some(seconds) if seconds > MAX_SECONDS => bail!(
            "the upload is {} minutes long, more than the {} a song may be",
            (seconds / 60.0).round(),
            (MAX_SECONDS / 60.0).round()
        ),
        Some(_) => Ok(()),
    }
}

/// Download one upload's audio (and its video, at most `video` lines tall, when asked) into
/// `out_dir`, named by its id. A file already there is kept: downloads are cached like stems.
pub fn fetch(
    tools: &Tools,
    id: &str,
    out_dir: &Path,
    video: Option<u32>,
    progress: impl Fn(&str, f64) + Send + Sync + 'static,
) -> Result<Fetched> {
    if !is_video_id(id) {
        bail!("{id:?} is not a YouTube video id");
    }
    std::fs::create_dir_all(out_dir).with_context(|| format!("create {}", out_dir.display()))?;
    let url = format!("https://www.youtube.com/watch?v={id}");
    let info = read_info(tools, &url)?;
    check_length(&info)?;

    let audio = pick_audio(&info).ok_or_else(|| {
        anyhow!(
            "YouTube offers no Opus or AAC audio for {id} (only {}), which Songbird cannot decode",
            audio_codecs(&info)
        )
    })?;
    let kind = audio_kind(audio).context("the picked audio stream is not one Songbird reads")?;
    let codec = text(audio, "acodec").unwrap_or_else(|| kind.ext().into());
    let bitrate_kbps = audio.get("abr").and_then(Value::as_f64);
    let audio_id = text(audio, "format_id").ok_or_else(|| anyhow!("audio stream has no id"))?;
    let video_id = if let Some(height) = video {
        let video = pick_video(&info, height)
            .ok_or_else(|| anyhow!("YouTube offers no H.264 video up to {height}p for {id}"))?;
        Some(text(video, "format_id").ok_or_else(|| anyhow!("video stream has no id"))?)
    } else {
        None
    };

    // The details yt-dlp just read, so each download reuses them instead of asking YouTube again.
    let info_json = out_dir.join(format!("{id}.info.json"));
    std::fs::write(&info_json, serde_json::to_vec(&info)?)
        .with_context(|| format!("write {}", info_json.display()))?;
    let result = (|| {
        let audio_path = out_dir.join(format!("{id}.{}", kind.ext()));
        if !audio_path.exists() {
            download(tools, &info_json, &audio_id, &audio_path, &|f| {
                progress("audio", f)
            })
            .context("download audio")?;
        }
        let mut video_path = None;
        if let Some(video_id) = &video_id {
            let path = out_dir.join(format!("{id}.video.mp4"));
            if !path.exists() {
                download(tools, &info_json, video_id, &path, &|f| {
                    progress("video", f)
                })
                .context("download video")?;
            }
            video_path = Some(path);
        }
        Ok::<_, anyhow::Error>((audio_path, video_path))
    })();
    let _ = std::fs::remove_file(&info_json);
    let (audio_path, video_path) = result?;

    Ok(Fetched {
        id: id.to_string(),
        path: audio_path,
        codec,
        bitrate_kbps,
        video_path,
        title: text(&info, "title").unwrap_or_default(),
        channel: text(&info, "channel")
            .or_else(|| text(&info, "uploader"))
            .unwrap_or_default(),
        duration: info.get("duration").and_then(Value::as_f64),
    })
}

/// The `done` event for `search`.
pub fn search_event(found: &[Found]) -> Value {
    json!({ "event": "done", "found": found })
}

/// Shared progress throttle: one event per whole percent per stream.
pub fn throttle(
    emit: impl Fn(Value) + Send + Sync + 'static,
) -> impl Fn(&str, f64) + Send + Sync + 'static {
    let last = Mutex::new((String::new(), -1i64));
    move |stream: &str, fraction: f64| {
        let percent = (fraction * 100.0).floor() as i64;
        let mut last = last.lock().unwrap();
        if last.0 == stream && last.1 == percent {
            return;
        }
        *last = (stream.to_string(), percent);
        emit(
            json!({ "event": "progress", "stage": "download", "stream": stream, "fraction": fraction }),
        );
    }
}

#[cfg(test)]
mod tests {
    #[test]
    fn refuses_live_streams_and_uploads_too_long_or_of_no_length() {
        use serde_json::json;
        assert!(
            super::check_length(&json!({ "duration": 213.0, "live_status": "not_live" })).is_ok()
        );
        assert!(super::check_length(&json!({ "duration": 213.0, "is_live": true })).is_err());
        assert!(
            super::check_length(&json!({ "duration": 213.0, "live_status": "is_upcoming" }))
                .is_err()
        );
        assert!(super::check_length(&json!({ "title": "no length" })).is_err());
        assert!(super::check_length(&json!({ "duration": 3.0 * 3600.0 })).is_err());
        assert!(super::check_length(&json!({ "duration": super::MAX_SECONDS })).is_ok());
    }

    use super::*;
    use std::sync::Arc;

    #[test]
    fn the_fast_client_is_asked_first() {
        let url = "https://www.youtube.com/watch?v=dQw4w9WgXcQ";
        assert_eq!(
            info_args(url, true),
            [
                "--extractor-args",
                "youtube:player_client=visionos",
                "--dump-single-json",
                url
            ]
        );
        assert_eq!(info_args(url, false), ["--dump-single-json", url]);
    }

    #[test]
    fn video_ids() {
        assert!(is_video_id("dQw4w9WgXcQ"));
        assert!(is_video_id("a-b_c-d_e-f"));
        assert!(!is_video_id("dQw4w9WgXc"));
        assert!(!is_video_id("../../etc/pa"));
        assert!(!is_video_id("UCEPMVbUzImPl4p8k4LkGevA"));
    }

    #[test]
    fn queries_name_the_topic_channel() {
        let q = queries("Bohemian Rhapsody", "Queen", false);
        assert_eq!(
            q,
            vec![
                "Queen Bohemian Rhapsody",
                "Queen - Topic Bohemian Rhapsody",
                "Queen Bohemian Rhapsody topic"
            ]
        );
        let v = queries("Bohemian Rhapsody", "Queen", true);
        assert_eq!(v[0], "Queen Bohemian Rhapsody official music video");
        assert_eq!(v.len(), 4);
    }

    #[test]
    fn throttle_sends_each_percent_once() {
        let sent = Arc::new(Mutex::new(Vec::new()));
        let s = Arc::clone(&sent);
        let t = throttle(move |v| s.lock().unwrap().push(v));
        t("audio", 0.101);
        t("audio", 0.105);
        t("audio", 0.11);
        t("video", 0.11);
        assert_eq!(sent.lock().unwrap().len(), 3);
    }

    #[test]
    fn search_query_cannot_become_an_option() {
        let args = search_args("--exec rm");
        assert_eq!(args.last().unwrap(), "ytsearch10:--exec rm");
        assert!(args.contains(&"--flat-playlist".to_string()));
    }

    #[test]
    fn search_results_keep_videos_only() {
        // Shape of yt-dlp's flat YouTube search output (`--flat-playlist -J ytsearchN:...`).
        let result = json!({ "entries": [
            { "id": "dQw4w9WgXcQ", "title": "Song", "channel": "Artist - Topic", "duration": 213.0 },
            { "id": "UCEPMVbUzImPl4p8k4LkGevA", "title": "A channel" },
            { "id": "a-b_c-d_e-f", "title": "Live", "uploader": "Someone" }
        ]});
        let found = parse_search(&result, "q");
        assert_eq!(found.len(), 2);
        assert_eq!(found[0].channel, "Artist - Topic");
        assert_eq!(found[0].duration, Some(213.0));
        assert_eq!(found[1].channel, "Someone");
        assert_eq!(found[1].duration, None);
        assert!(parse_search(&json!({}), "q").is_empty());
    }

    fn info() -> Value {
        json!({ "formats": [
            { "protocol": "https", "format_id": "251", "ext": "webm", "acodec": "opus", "vcodec": "none", "abr": 160.0 },
            { "protocol": "https", "format_id": "139", "ext": "m4a", "acodec": "mp4a.40.5", "vcodec": "none", "abr": 48.0 },
            { "protocol": "https", "format_id": "140-drc", "ext": "m4a", "acodec": "mp4a.40.2", "vcodec": "none", "abr": 130.0 },
            { "protocol": "https", "format_id": "140", "ext": "m4a", "acodec": "mp4a.40.2", "vcodec": "none", "abr": 129.0 },
            { "protocol": "https", "format_id": "137", "ext": "mp4", "acodec": "none", "vcodec": "avc1.640028", "height": 1080, "tbr": 4000.0 },
            { "protocol": "https", "format_id": "136", "ext": "mp4", "acodec": "none", "vcodec": "avc1.4d401f", "height": 720, "tbr": 2000.0 },
            { "protocol": "https", "format_id": "299", "ext": "mp4", "acodec": "none", "vcodec": "avc1.64002a", "height": 1080, "fps": 60, "tbr": 6000.0 },
            { "protocol": "https", "format_id": "264", "ext": "mp4", "acodec": "none", "vcodec": "avc1.640032", "height": 1440, "tbr": 9000.0 },
            { "protocol": "https", "format_id": "248", "ext": "webm", "acodec": "none", "vcodec": "vp9", "height": 1080, "tbr": 3000.0 },
            { "protocol": "https", "format_id": "18", "ext": "mp4", "acodec": "mp4a.40.2", "vcodec": "avc1.42001E", "height": 360 }
        ]})
    }

    #[test]
    fn audio_is_the_opus_stream() {
        let i = info();
        let audio = pick_audio(&i).unwrap();
        assert_eq!(audio["format_id"], "251");
        assert_eq!(audio_kind(audio), Some(AudioKind::Opus));
        assert_eq!(AudioKind::Opus.ext(), "webm");
        assert_eq!(AudioKind::Aac.ext(), "m4a");
    }

    /// The audio formats every one of 16 uploads listed on a rented machine, 2026-12-10, with
    /// the lowest bitrates seen for the Opus ones (docs/rented-gpu.md).
    #[test]
    fn opus_wins_at_about_the_same_bitrate_and_loses_when_far_smaller() {
        let low = |id: &str, abr: f64| json!({ "protocol": "https", "format_id": id, "ext": "webm", "acodec": "opus", "vcodec": "none", "abr": abr });
        let aac = json!({ "protocol": "https", "format_id": "140", "ext": "m4a", "acodec": "mp4a.40.2", "vcodec": "none", "abr": 129.5 });
        let he_aac = json!({ "protocol": "https", "format_id": "139", "ext": "m4a", "acodec": "mp4a.40.5", "vcodec": "none", "abr": 48.8 });
        let all = json!({ "formats": [he_aac, low("249", 46.6), low("250", 61.9), aac, low("251", 127.5)] });
        assert_eq!(pick_audio(&all).unwrap()["format_id"], "251");
        // An upload with no format 251: the 129.5 kbps AAC stream beats Opus at half its size.
        let no_251 = json!({ "formats": [he_aac, low("249", 55.8), low("250", 73.8), aac] });
        assert_eq!(pick_audio(&no_251).unwrap()["format_id"], "140");
        // The plain stream before its "DRC" copy, whatever the copy's listed bitrate.
        let drc = json!({ "formats": [low("251-drc", 140.0), aac, low("251", 127.5)] });
        assert_eq!(pick_audio(&drc).unwrap()["format_id"], "251");
    }

    #[test]
    fn audio_prefers_the_original_language() {
        let i = json!({ "formats": [
            { "protocol": "https", "format_id": "140-0", "ext": "m4a", "acodec": "mp4a.40.2", "vcodec": "none", "abr": 129.0, "language_preference": -1 },
            { "protocol": "https", "format_id": "140-1", "ext": "m4a", "acodec": "mp4a.40.2", "vcodec": "none", "abr": 128.0, "language_preference": 10 }
        ]});
        assert_eq!(pick_audio(&i).unwrap()["format_id"], "140-1");
    }

    #[test]
    fn audio_songbird_cannot_decode_is_no_audio() {
        let i = json!({ "formats": [
            { "protocol": "https", "format_id": "380", "ext": "m4a", "acodec": "ac-3", "vcodec": "none", "abr": 384.0 },
            { "protocol": "https", "format_id": "171", "ext": "webm", "acodec": "vorbis", "vcodec": "none", "abr": 128.0 }
        ]});
        assert!(pick_audio(&i).is_none());
        assert_eq!(audio_codecs(&i), "ac-3, vorbis");
    }

    #[test]
    fn video_is_h264_up_to_1080p() {
        let i = info();
        assert_eq!(pick_video(&i, 1080).unwrap()["format_id"], "299");
        assert!(pick_video(&json!({}), 1080).is_none());
    }

    /// The formats the `visionos` client listed for Boulevard of Broken Dreams (Soa3gO7tL-c) on a
    /// rented machine, 2026-12-06, cut to the ones that matter: each H.264 height comes twice, as
    /// HLS at a higher listed bitrate and as a plain DASH file.
    #[test]
    fn video_and_audio_are_never_an_hls_playlist() {
        let i = json!({ "formats": [
            { "protocol": "m3u8_native", "format_id": "233", "ext": "mp4", "vcodec": "none" },
            { "protocol": "https", "format_id": "140", "ext": "m4a", "acodec": "mp4a.40.2", "vcodec": "none", "abr": 129.5 },
            { "protocol": "m3u8_native", "format_id": "231", "ext": "mp4", "acodec": "none", "vcodec": "avc1.4D401E", "height": 480, "tbr": 1048.0 },
            { "protocol": "https", "format_id": "135", "ext": "mp4", "acodec": "none", "vcodec": "avc1.4D401E", "height": 480, "tbr": 461.4 },
            { "protocol": "m3u8_native", "format_id": "232", "ext": "mp4", "acodec": "none", "vcodec": "avc1.4D401F", "height": 720, "tbr": 1585.2 },
            { "protocol": "https", "format_id": "136", "ext": "mp4", "acodec": "none", "vcodec": "avc1.4D401F", "height": 720, "tbr": 773.8 },
            { "protocol": "m3u8_native", "format_id": "270", "ext": "mp4", "acodec": "none", "vcodec": "avc1.640028", "height": 1080, "tbr": 3551.6 },
            { "protocol": "https", "format_id": "137", "ext": "mp4", "acodec": "none", "vcodec": "avc1.640028", "height": 1080, "tbr": 2379.7 }
        ]});
        assert_eq!(pick_video(&i, 720).unwrap()["format_id"], "136");
        assert_eq!(pick_video(&i, 1080).unwrap()["format_id"], "137");
        assert_eq!(pick_audio(&i).unwrap()["format_id"], "140");
        let hls_only = json!({ "formats": [
            { "protocol": "m3u8_native", "format_id": "232", "ext": "mp4", "acodec": "none", "vcodec": "avc1.4D401F", "height": 720, "tbr": 1585.2 }
        ]});
        assert!(pick_video(&hls_only, 720).is_none());
    }

    #[test]
    fn download_writes_the_stream_as_is() {
        let args = download_args(
            Path::new("/d/x.info.json"),
            "140",
            Path::new("/d/100%/x.m4a"),
        );
        let at = |flag: &str| &args[args.iter().position(|a| a == flag).unwrap() + 1];
        assert_eq!(at("--format"), "140");
        assert_eq!(at("--output"), "/d/100%%/x.m4a");
        assert_eq!(at("--fixup"), "never");
        assert_eq!(at("--load-info-json"), "/d/x.info.json");
    }

    #[test]
    fn progress_lines() {
        assert_eq!(parse_progress("songbird-progress 50 200 NA"), Some(0.25));
        assert_eq!(parse_progress("songbird-progress 50 NA 100"), Some(0.5));
        assert_eq!(parse_progress("songbird-progress 50 NA NA"), None);
        assert_eq!(parse_progress("[download] 50%"), None);
        assert_eq!(parse_progress("songbird-progress 300 200 NA"), Some(1.0));
    }
}
