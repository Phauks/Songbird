//! YouTube as the `AudioSource` behind Songbird (Trevor, 2026-12-03: official "Topic" uploads,
//! fetched with the standalone yt-dlp binary plus Deno, through the `yt-dlp` crate).
//!
//! This module only searches and downloads. Which upload is the right recording is decided in
//! TypeScript by `src/lib/core/songs/audio-match.ts`, so the rules live in one tested place.
//!
//! - `search` asks YouTube for a few queries and returns the flat results (id, title, channel,
//!   length) without opening each video.
//! - `fetch` downloads the audio stream exactly as YouTube serves it (M4A, AAC), never re-encoded
//!   or remuxed, so the processor sees the same edit list and priming a browser would; with
//!   `video` it also downloads the H.264 video stream (at most 1080p) as its own file.
//!
//! yt-dlp needs a JavaScript runtime to solve YouTube's challenges since 2025.11.12, and Deno is
//! the one it enables by default (https://github.com/yt-dlp/yt-dlp/wiki/EJS). The crate starts
//! yt-dlp as a child process, so putting Deno's folder first on PATH is enough.

use std::collections::BTreeSet;
use std::path::{Path, PathBuf};
use std::sync::{Arc, Mutex};

use anyhow::{Context, Result, anyhow, bail};
use serde::Serialize;
use serde_json::{Value, json};
use yt_dlp::Downloader;
use yt_dlp::client::deps::Libraries;
use yt_dlp::client::streams::selection::VideoSelection;
use yt_dlp::model::selector::{
    AudioCodecPreference, AudioQuality, VideoCodecPreference, VideoQuality,
};

/// Results asked for per query. Flat search is one request per query, so this is cheap.
pub const RESULTS_PER_QUERY: usize = 10;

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
/// is crowded with lyric videos and covers.
pub fn queries(title: &str, artist: &str, video: bool) -> Vec<String> {
    let mut list = vec![
        format!("{artist} {title}"),
        format!("{artist} - Topic {title}"),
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

/// Put Deno's folder first on PATH, so yt-dlp (started by the crate) finds it.
pub fn use_deno(deno: &Path) -> Result<()> {
    let dir = deno
        .parent()
        .ok_or_else(|| anyhow!("{} is not a file in a folder", deno.display()))?;
    let mut paths = vec![dir.to_path_buf()];
    if let Some(old) = std::env::var_os("PATH") {
        paths.extend(std::env::split_paths(&old));
    }
    let joined = std::env::join_paths(paths).context("build PATH")?;
    // SAFETY: called from `main` before any thread is started (the tokio runtime comes later).
    unsafe { std::env::set_var("PATH", joined) };
    Ok(())
}

fn runtime() -> Result<tokio::runtime::Runtime> {
    tokio::runtime::Builder::new_multi_thread()
        .worker_threads(2)
        .enable_all()
        .build()
        .context("start the async runtime")
}

async fn downloader(tools: &Tools, out_dir: &Path) -> Result<Downloader> {
    if !tools.ytdlp.exists() {
        bail!(
            "yt-dlp is not at {} (get the standalone binary from https://github.com/yt-dlp/yt-dlp/releases)",
            tools.ytdlp.display()
        );
    }
    // ffmpeg is never started: only raw streams are downloaded. The crate wants a path anyway.
    let libraries = Libraries::new(
        tools.ytdlp.clone(),
        tools.ytdlp.with_file_name("ffmpeg-unused"),
    );
    Downloader::builder(libraries, out_dir)
        .build()
        .await
        .map_err(|e| anyhow!("{e}"))
}

/// Search YouTube with each query and return every distinct upload, in the order found.
pub fn search(tools: &Tools, title: &str, artist: &str, video: bool) -> Result<Vec<Found>> {
    let tmp = std::env::temp_dir().join("songbird-search");
    runtime()?.block_on(async {
        let dl = downloader(tools, &tmp).await?;
        let mut seen = BTreeSet::new();
        let mut found = Vec::new();
        let mut errors = Vec::new();
        for query in queries(title, artist, video) {
            match dl
                .youtube_extractor()
                .search(&query, RESULTS_PER_QUERY)
                .await
            {
                Ok(list) => {
                    for entry in list.entries {
                        if !is_video_id(&entry.id) || !seen.insert(entry.id.clone()) {
                            continue;
                        }
                        found.push(Found {
                            id: entry.id,
                            title: entry.title,
                            channel: entry.uploader.unwrap_or_default(),
                            duration: entry.duration,
                            query: query.clone(),
                        });
                    }
                }
                Err(e) => errors.push(format!("{query}: {e}")),
            }
        }
        if found.is_empty() && !errors.is_empty() {
            bail!("YouTube search failed: {}", errors.join("; "));
        }
        Ok(found)
    })
}

/// Download one upload's audio (and video, when asked) into `out_dir`, named by its id.
/// A file already there is kept: downloads are cached like stems.
pub fn fetch(
    tools: &Tools,
    id: &str,
    out_dir: &Path,
    with_video: bool,
    progress: impl Fn(&str, f64) + Send + Sync + 'static,
) -> Result<Fetched> {
    if !is_video_id(id) {
        bail!("{id:?} is not a YouTube video id");
    }
    std::fs::create_dir_all(out_dir).with_context(|| format!("create {}", out_dir.display()))?;
    let progress = Arc::new(progress);
    runtime()?.block_on(async {
        let dl = downloader(tools, out_dir).await?;
        let url = format!("https://www.youtube.com/watch?v={id}");
        let video = dl
            .fetch_video_infos(&url)
            .await
            .map_err(|e| anyhow!("{e}"))?;
        // Prefer AAC in M4A: symphonia has no Opus decoder (processor/README.md).
        let format = video
            .select_audio_format(AudioQuality::Best, AudioCodecPreference::AAC)
            .ok_or_else(|| anyhow!("YouTube offers no audio stream for {id}"))?;
        let ext = format.download_info.ext.to_string();
        let codec = format
            .codec_info
            .audio_codec
            .clone()
            .unwrap_or_else(|| ext.clone());
        let bitrate_kbps = format.rates_info.audio_rate.map(|r| r.into_inner());
        if ext != "m4a" && ext != "mp4" {
            bail!("YouTube only offers {ext} audio for {id}, which Songbird cannot decode yet");
        }
        let audio_path = out_dir.join(format!("{id}.m4a"));
        if !audio_path.exists() {
            let part = out_dir.join(format!("{id}.m4a.part"));
            let cb = Arc::clone(&progress);
            dl.download(&video, &part)
                .audio_quality(AudioQuality::Best)
                .audio_codec(AudioCodecPreference::AAC)
                .with_progress(move |p| cb("audio", p))
                .execute_audio_stream()
                .await
                .map_err(|e| anyhow!("download audio: {e}"))?;
            std::fs::rename(&part, &audio_path).context("keep the downloaded audio")?;
        }
        let mut video_path = None;
        if with_video {
            let path = out_dir.join(format!("{id}.video.mp4"));
            if !path.exists() {
                let part = out_dir.join(format!("{id}.video.mp4.part"));
                let cb = Arc::clone(&progress);
                dl.download(&video, &part)
                    .video_quality(VideoQuality::CustomHeight(1080))
                    .video_codec(VideoCodecPreference::AVC1)
                    .with_progress(move |p| cb("video", p))
                    .execute_video_stream()
                    .await
                    .map_err(|e| anyhow!("download video: {e}"))?;
                std::fs::rename(&part, &path).context("keep the downloaded video")?;
            }
            video_path = Some(path);
        }
        Ok(Fetched {
            id: id.to_string(),
            path: audio_path,
            codec,
            bitrate_kbps,
            video_path,
            title: video.title.clone(),
            channel: video
                .channel
                .clone()
                .or(video.uploader.clone())
                .unwrap_or_default(),
            duration: video.duration.map(|d| d as f64),
        })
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
    use super::*;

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
            vec!["Queen Bohemian Rhapsody", "Queen - Topic Bohemian Rhapsody"]
        );
        let v = queries("Bohemian Rhapsody", "Queen", true);
        assert_eq!(v[0], "Queen Bohemian Rhapsody official music video");
        assert_eq!(v.len(), 3);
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
}
