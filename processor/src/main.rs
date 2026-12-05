//! songbird-processor: Songbird's local audio worker, started by the Box (or hub) server.
//!
//! Every command prints one JSON object per line on stdout, so the Bun server can follow progress:
//! `{"event":"progress",...}` lines, then a final `{"event":"done",...}` or `{"event":"error",...}`.
//! Audio stays on this machine unless `separate --remote` names a GPU machine running
//! `gpu-worker` (optional and off by default; src/remote.rs).

use songbird_processor::{
    beats, engine, envelope, loudness, melody, package, remote, roman, tools, youtube,
};

use std::path::PathBuf;

use anyhow::Result;
use clap::{Parser, Subcommand};
use serde_json::json;

use engine::Manifest;

#[derive(Parser)]
#[command(
    name = "songbird-processor",
    version,
    about = "Songbird's local audio worker"
)]
struct Cli {
    /// Use this engine.toml instead of the one built in.
    #[arg(long, global = true)]
    manifest: Option<PathBuf>,
    #[command(subcommand)]
    command: Cmd,
}

#[derive(Subcommand)]
enum Cmd {
    /// Helper programs in the tools folder: yt-dlp, Deno and audio.cpp (src/tools.rs).
    Tools {
        #[command(subcommand)]
        action: ToolsCmd,
    },
    /// List the pinned engine and models, and which models are installed.
    Models {
        #[arg(long)]
        models_dir: PathBuf,
    },
    /// Download models (hash-checked). With no --model, installs the default. The lead vocal
    /// model is a checkpoint that audiocpp_gguf converts; the worker installs it itself at start.
    Install {
        #[arg(long)]
        models_dir: PathBuf,
        #[arg(long = "model")]
        models: Vec<String>,
        /// Path to audiocpp_cli, whose audiocpp_gguf converts a checkpoint (else
        /// $SONGBIRD_AUDIOCPP, else PATH).
        #[arg(long)]
        engine: Option<PathBuf>,
    },
    /// Split a recording into stems and cache them by the recording's hash.
    Separate {
        /// The original recording (M4A, MP3, FLAC, WAV or Ogg Vorbis).
        #[arg(long)]
        input: PathBuf,
        /// Stem cache root; stems go to <cache>/<input sha256>/<model>/.
        #[arg(long)]
        cache: PathBuf,
        #[arg(long)]
        models_dir: PathBuf,
        #[arg(long, default_value = package::DEFAULT_MODEL)]
        model: String,
        /// audio.cpp backend: cpu, cuda, vulkan, metal or best.
        #[arg(long, default_value = "best")]
        backend: String,
        /// RoFormer overlap count; lower is faster, package default when unset.
        #[arg(long)]
        overlap: Option<u32>,
        /// Split the lead singer off first with this model (karaoke), so the rest's vocals
        /// become a `backing` stem.
        #[arg(long)]
        lead: Option<String>,
        /// Path to audiocpp_cli (else $SONGBIRD_AUDIOCPP, else PATH).
        #[arg(long)]
        engine: Option<PathBuf>,
        /// Separate again even if the cache already has this song and model.
        #[arg(long)]
        force: bool,
        /// Separate on a GPU machine running `gpu-worker` at this host:port instead of here.
        #[arg(long, requires = "link")]
        remote: Option<String>,
        /// The link folder `remote-keys` wrote for that machine.
        #[arg(long, requires = "remote")]
        link: Option<PathBuf>,
    },
    /// Make keys for one GPU machine: writes this computer's end into --link and prints the
    /// machine's certificate and key, to hand to the machine when it starts.
    RemoteKeys {
        #[arg(long)]
        link: PathBuf,
    },
    /// Ask a GPU machine running `gpu-worker` whether it is up, over its locked link.
    RemoteHealth {
        #[arg(long)]
        remote: String,
        #[arg(long)]
        link: PathBuf,
    },
    /// Run on a GPU machine: prepare the songs a room sends until a time limit. With
    /// $SONGBIRD_ROOM_URL and $SONGBIRD_ROOM_TOKEN it connects out to that room (Songbird in the
    /// browser) and listens on no port; otherwise it listens on --port behind the link keys from
    /// $SONGBIRD_LINK_CA, $SONGBIRD_LINK_CERT and $SONGBIRD_LINK_KEY (PEM text). Neither comes
    /// from the command line.
    GpuWorker {
        #[arg(long, default_value_t = 8443)]
        port: u16,
        #[arg(long)]
        work: PathBuf,
        #[arg(long)]
        models_dir: PathBuf,
        /// Path to audiocpp_cli (else $SONGBIRD_AUDIOCPP, else PATH).
        #[arg(long)]
        engine: Option<PathBuf>,
        #[arg(long, default_value = "cuda")]
        backend: String,
        /// The engine build, recorded in each package (for example 5cfb72a-cuda12).
        #[arg(long)]
        engine_version: Option<String>,
        /// Stop after this many seconds in total.
        #[arg(long)]
        max_seconds: u64,
        /// Stop after this many seconds without a song.
        #[arg(long)]
        idle_seconds: u64,
        /// The tools folder `tools install` filled (yt-dlp and Deno, for whole-song jobs);
        /// else $SONGBIRD_YTDLP and $SONGBIRD_DENO, else the PATH.
        #[arg(long)]
        tools_dir: Option<PathBuf>,
        /// The songbird-lyrics program; else the one beside this program.
        #[arg(long)]
        lyrics_bin: Option<PathBuf>,
        /// Songs separated on the GPU at the same time (worker/profile.json, per tier).
        #[arg(long, default_value_t = 1)]
        songs_at_once: usize,
        /// Songs downloaded from YouTube at the same time.
        #[arg(long, default_value_t = 3)]
        downloads_at_once: usize,
        /// A YouTube video id read at start; the worker is not ready until it can be fetched.
        #[arg(long)]
        youtube_check: Option<String>,
        /// The text model that picks song facts (engine.toml `[text_models]`), fetched once the
        /// machine is ready for songs.
        #[arg(long)]
        text_model: Option<String>,
    },
    /// Read the sung melody from a package's vocal stem and store it as melody.json beside it.
    /// With --input instead, track any vocal file and print the melody (nothing is stored).
    Melody {
        /// A stem package folder made by `separate`.
        #[arg(long, conflicts_with = "input")]
        package: Option<PathBuf>,
        /// A vocal file (WAV, M4A, MP3, FLAC or Ogg Vorbis).
        #[arg(long)]
        input: Option<PathBuf>,
        /// Track again even if melody.json is already there for this tracker version.
        #[arg(long)]
        force: bool,
    },
    /// Measure how loud a song is (EBU R128) and store it as loudness.json in the package.
    /// With --input instead, measure any audio file and print the result (nothing is stored).
    Loudness {
        /// A stem package folder made by `separate`; its stems are added up and measured.
        #[arg(long, conflicts_with = "input")]
        package: Option<PathBuf>,
        /// An audio file (WAV, M4A, MP3, FLAC or Ogg Vorbis).
        #[arg(long)]
        input: Option<PathBuf>,
        /// Measure again even if loudness.json is already there for this method.
        #[arg(long)]
        force: bool,
    },
    /// Measure each stem's loudness 30 times a second for the stage visuals, stored as
    /// envelopes.json in the package folder.
    Envelopes {
        /// A stem package folder made by `separate`.
        #[arg(long)]
        package: PathBuf,
        /// Measure again even if envelopes.json is already there for this version.
        #[arg(long)]
        force: bool,
    },
    /// Write roman.json beside the package's lyrics.json: Latin letters for non-Latin lyrics.
    /// With --models-dir, Japanese kanji get dictionary readings (downloaded once).
    Romanize {
        /// A song package folder holding lyrics.json.
        #[arg(long)]
        package: PathBuf,
        #[arg(long)]
        models_dir: Option<PathBuf>,
        /// Romanize again even if roman.json is already there for this version.
        #[arg(long)]
        force: bool,
    },
    /// Find beats and bar starts with Beat This! and store them as beats.json in the package,
    /// or print them for one file. The model is downloaded hash-checked the first time.
    Beats {
        /// A stem package folder (its stems are added up and tracked).
        #[arg(long, conflicts_with = "input")]
        package: Option<PathBuf>,
        /// Any audio file instead, printed and not stored.
        #[arg(long)]
        input: Option<PathBuf>,
        #[arg(long)]
        models_dir: PathBuf,
        /// Beat This! model: full (most accurate) or small (faster).
        #[arg(long, default_value = "full")]
        size: String,
        /// Track again even if beats.json is already there for this tracker.
        #[arg(long)]
        force: bool,
    },
    /// Search YouTube for a song's uploads (flat results; nothing is downloaded).
    Search {
        #[arg(long)]
        title: String,
        #[arg(long)]
        artist: String,
        /// Also look for the official music video (the stage's video mode).
        #[arg(long)]
        video: bool,
        #[command(flatten)]
        tools: ToolArgs,
    },
    /// Download one YouTube upload's audio stream as served (M4A), and its video with --video.
    Fetch {
        /// The YouTube video id.
        #[arg(long)]
        id: String,
        /// Download folder; files are named <id>.m4a and <id>.video.mp4 and kept as a cache.
        #[arg(long)]
        out: PathBuf,
        #[arg(long)]
        video: bool,
        #[command(flatten)]
        tools: ToolArgs,
    },
}

/// Where yt-dlp and Deno are: flags, then $SONGBIRD_YTDLP and $SONGBIRD_DENO, then the PATH.
#[derive(clap::Args)]
struct ToolArgs {
    #[arg(long)]
    ytdlp: Option<PathBuf>,
    #[arg(long)]
    deno: Option<PathBuf>,
}

impl ToolArgs {
    fn resolve(self) -> Result<youtube::Tools> {
        let ytdlp = self
            .ytdlp
            .or_else(|| std::env::var_os("SONGBIRD_YTDLP").map(PathBuf::from))
            .or_else(|| {
                on_path(if cfg!(windows) {
                    "yt-dlp.exe"
                } else {
                    "yt-dlp"
                })
            })
            .ok_or_else(|| {
                anyhow::anyhow!("yt-dlp not found: pass --ytdlp or set SONGBIRD_YTDLP")
            })?;
        let deno = self
            .deno
            .or_else(|| std::env::var_os("SONGBIRD_DENO").map(PathBuf::from));
        if let Some(deno) = &deno {
            youtube::use_deno(deno)?;
        }
        Ok(youtube::Tools { ytdlp, deno })
    }
}

fn on_path(name: &str) -> Option<PathBuf> {
    std::env::split_paths(&std::env::var_os("PATH")?)
        .map(|dir| dir.join(name))
        .find(|p| p.is_file())
}

fn emit(v: serde_json::Value) {
    println!("{v}");
}

fn main() {
    let cli = Cli::parse();
    if let Err(e) = run(cli) {
        emit(json!({ "event": "error", "message": format!("{e:#}") }));
        std::process::exit(1);
    }
}

#[derive(Subcommand)]
enum ToolsCmd {
    /// Download whatever is missing or at another pinned version (hash-checked).
    Install {
        #[arg(long)]
        dir: PathBuf,
    },
}

fn run_tools(manifest: &Manifest, action: ToolsCmd) -> Result<()> {
    let pins = &manifest.tools;
    let mut last = (String::new(), 0u64);
    let mut progress = |id: &str, done: u64, total: Option<u64>| {
        if id != last.0 || done - last.1 >= 4 << 20 || Some(done) == total {
            last = (id.to_string(), done);
            emit(
                json!({ "event": "progress", "stage": "download", "tool": id, "bytes": done, "total": total }),
            );
        }
    };
    match action {
        ToolsCmd::Install { dir } => {
            let paths = tools::install(&dir, pins, &mut progress)?;
            emit(json!({ "event": "done", "paths": paths, "tools": tools::status(&dir, pins) }));
        }
    }
    Ok(())
}

fn run(cli: Cli) -> Result<()> {
    let manifest = Manifest::load(cli.manifest.as_deref())?;
    match cli.command {
        Cmd::Tools { action } => run_tools(&manifest, action)?,
        Cmd::Models { models_dir } => {
            let models: Vec<_> = manifest
                .models
                .iter()
                .map(|(id, m)| {
                    let installed = engine::installed_model(&models_dir, m)
                        .ok()
                        .flatten()
                        .is_some();
                    json!({
                        "id": id, "label": m.label, "stems": m.stems, "license": m.license,
                        "tag": manifest.model_tag(id).ok(), "installed": installed,
                        "default": id == package::DEFAULT_MODEL,
                    })
                })
                .collect();
            emit(json!({
                "event": "done",
                "engine": { "name": manifest.engine.name, "version": manifest.engine.version, "commit": manifest.engine.commit },
                "models": models,
            }));
        }
        Cmd::Install {
            models_dir,
            models,
            engine,
        } => {
            let ids = if models.is_empty() {
                vec![package::DEFAULT_MODEL.to_string()]
            } else {
                models
            };
            for id in &ids {
                let m = manifest.model(id)?;
                let mut last = 0u64;
                let path = engine::install_model_with(
                    &models_dir,
                    m,
                    engine.as_deref(),
                    |done, total| {
                        if done - last >= 8 << 20 {
                            last = done;
                            emit(
                                json!({ "event": "progress", "stage": "download", "model": id, "bytes": done, "total": total }),
                            );
                        }
                    },
                )?;
                emit(
                    json!({ "event": "progress", "stage": "installed", "model": id, "path": path }),
                );
            }
            emit(json!({ "event": "done", "installed": ids }));
        }
        Cmd::Separate {
            input,
            cache,
            models_dir,
            model,
            backend,
            overlap,
            lead,
            engine,
            force,
            remote,
            link,
        } => {
            let req = package::Request {
                input,
                cache,
                models_dir,
                model,
                backend,
                overlap,
                engine,
                force,
                engine_version: None,
                lead,
            };
            let progress = |stage: &str, extra: serde_json::Value| {
                let mut v = json!({ "event": "progress", "stage": stage });
                if let (Some(obj), serde_json::Value::Object(more)) = (v.as_object_mut(), extra) {
                    obj.extend(more);
                }
                emit(v);
            };
            let pkg = match (remote, link) {
                (Some(address), Some(link_dir)) => remote::separate(
                    &manifest,
                    &req,
                    &remote::Remote { address, link_dir },
                    progress,
                )?,
                _ => package::separate(&manifest, &req, progress)?,
            };
            emit(json!({ "event": "done", "package": pkg }));
        }
        Cmd::RemoteKeys { link } => {
            let keys = remote::make_link_keys()?;
            remote::write_client_end(&link, &keys)?;
            emit(
                json!({ "event": "done", "server_cert": keys.server_cert, "server_key": keys.server_key }),
            );
        }
        Cmd::RemoteHealth { remote, link } => {
            let h = remote::health(&remote::Remote {
                address: remote,
                link_dir: link,
            })?;
            emit(json!({ "event": "done", "health": h }));
        }
        Cmd::GpuWorker {
            port,
            work,
            models_dir,
            engine,
            backend,
            engine_version,
            max_seconds,
            idle_seconds,
            tools_dir,
            lyrics_bin,
            songs_at_once,
            downloads_at_once,
            youtube_check,
            text_model,
        } => {
            if let Some(id) = &text_model {
                manifest.text_model(id)?;
            }
            let tools = match tools_dir.clone() {
                Some(dir) => {
                    let paths = tools::paths(&dir, &manifest.tools);
                    ToolArgs {
                        ytdlp: Some(paths.ytdlp),
                        deno: Some(paths.deno),
                    }
                }
                None => ToolArgs {
                    ytdlp: None,
                    deno: None,
                },
            }
            .resolve()?;
            let lyrics_bin = match lyrics_bin {
                Some(bin) => bin,
                None => std::env::current_exe()?.with_file_name(if cfg!(windows) {
                    "songbird-lyrics.exe"
                } else {
                    "songbird-lyrics"
                }),
            };
            let pem = |name: &str| -> Result<Vec<u8>> {
                std::env::var(name)
                    .map(|v| v.into_bytes())
                    .map_err(|_| anyhow::anyhow!("${name} is not set"))
            };
            // A machine rented for a room in the browser connects out to it (src/tunnel.rs); the
            // token comes from the environment so it is not in the process list.
            let room = match (
                std::env::var("SONGBIRD_ROOM_URL"),
                std::env::var("SONGBIRD_ROOM_TOKEN"),
            ) {
                (Ok(url), Ok(token)) if !url.is_empty() && !token.is_empty() => {
                    Some(songbird_processor::tunnel::RoomLink { url, token })
                }
                _ => None,
            };
            let pem_or_none = |name: &str| -> Result<Vec<u8>> {
                if room.is_some() {
                    Ok(Vec::new())
                } else {
                    pem(name)
                }
            };
            let opts = remote::WorkerOptions {
                port,
                ca: pem_or_none("SONGBIRD_LINK_CA")?,
                cert: pem_or_none("SONGBIRD_LINK_CERT")?,
                key: pem_or_none("SONGBIRD_LINK_KEY")?,
                room,
                work,
                models_dir,
                engine,
                backend,
                engine_version,
                max_seconds,
                idle_seconds,
                tools,
                lyrics_bin,
                songs_at_once,
                downloads_at_once,
                youtube_check,
                text_model,
                tools_dir,
            };
            let stop = remote::serve(manifest, opts, emit)?;
            emit(json!({ "event": "done", "stopped": format!("{stop:?}") }));
            return Ok(());
        }
        Cmd::Melody {
            package,
            input,
            force,
        } => match (package, input) {
            (Some(dir), _) => {
                let (m, path) = melody::melody_for_package(&dir, force, |stage, extra| {
                    let mut v = json!({ "event": "progress", "stage": stage });
                    if let (Some(obj), serde_json::Value::Object(more)) = (v.as_object_mut(), extra)
                    {
                        obj.extend(more);
                    }
                    emit(v);
                })?;
                emit(json!({
                    "event": "done", "path": path, "pitch_tag": m.pitch_tag,
                    "notes": m.notes.len(), "tuning_cents": m.tuning_cents, "seconds_taken": m.seconds_taken,
                }));
            }
            (None, Some(file)) => {
                let m = melody::melody_of_file(&file)?;
                emit(json!({ "event": "done", "melody": m }));
            }
            (None, None) => anyhow::bail!("give --package DIR or --input FILE"),
        },
        Cmd::Loudness {
            package,
            input,
            force,
        } => match (package, input) {
            (Some(dir), _) => {
                let (l, path) = loudness::loudness_for_package(&dir, force, |stage, extra| {
                    let mut v = json!({ "event": "progress", "stage": stage });
                    if let (Some(obj), serde_json::Value::Object(more)) = (v.as_object_mut(), extra)
                    {
                        obj.extend(more);
                    }
                    emit(v);
                })?;
                emit(json!({ "event": "done", "path": path, "loudness": l }));
            }
            (None, Some(file)) => {
                let l = loudness::loudness_of_file(&file)?;
                emit(json!({ "event": "done", "loudness": l }));
            }
            (None, None) => anyhow::bail!("give --package DIR or --input FILE"),
        },
        Cmd::Search {
            title,
            artist,
            video,
            tools,
        } => {
            let tools = tools.resolve()?;
            let found = youtube::search(&tools, &title, &artist, video)?;
            emit(youtube::search_event(&found));
        }
        Cmd::Fetch {
            id,
            out,
            video,
            tools,
        } => {
            let tools = tools.resolve()?;
            let fetched = youtube::fetch(
                &tools,
                &id,
                &out,
                video.then_some(youtube::MAX_VIDEO_HEIGHT),
                youtube::throttle(emit),
            )?;
            emit(json!({ "event": "done", "fetched": fetched }));
        }
        Cmd::Envelopes { package, force } => {
            let (e, path) = envelope::envelopes_for_package(&package, force)?;
            emit(
                json!({ "event": "done", "path": path, "tag": e.tag, "stems": e.stems.keys().collect::<Vec<_>>() }),
            );
        }
        Cmd::Beats {
            package,
            input,
            models_dir,
            size,
            force,
        } => {
            let size = beats::Size::parse(&size)?;
            match (package, input) {
                (Some(dir), _) => {
                    let (b, path) = beats::beats_for_package(
                        &dir,
                        &models_dir,
                        size,
                        force,
                        |stage, extra| {
                            let mut v = json!({ "event": "progress", "stage": stage });
                            if let (Some(obj), serde_json::Value::Object(more)) =
                                (v.as_object_mut(), extra)
                            {
                                obj.extend(more);
                            }
                            emit(v);
                        },
                    )?;
                    emit(json!({
                        "event": "done", "path": path, "beats_tag": b.beats_tag, "beats": b.beats.len(),
                        "downbeats": b.downbeats.len(), "bpm": b.bpm, "seconds_taken": b.seconds_taken,
                    }));
                }
                (None, Some(file)) => {
                    let b = beats::beats_of_file(&file, &models_dir, size, true)?;
                    emit(json!({ "event": "done", "beats": b }));
                }
                (None, None) => anyhow::bail!("give --package DIR or --input FILE"),
            }
        }
        Cmd::Romanize {
            package,
            models_dir,
            force,
        } => {
            let (r, path) = roman::roman_for_package(&package, models_dir.as_deref(), force)?;
            let romanized = r.lines.iter().filter(|l| l.is_some()).count();
            emit(
                json!({ "event": "done", "path": path, "tag": r.tag, "lines": r.lines.len(), "romanized": romanized, "japaneseDictionary": r.japanese_dictionary }),
            );
        }
    }
    Ok(())
}
