//! songbird-processor: Songbird's local audio worker, started by the Box (or hub) server.
//!
//! Every command prints one JSON object per line on stdout, so the Bun server can follow progress:
//! `{"event":"progress",...}` lines, then a final `{"event":"done",...}` or `{"event":"error",...}`.
//! Audio stays on this machine unless `separate --remote` names a GPU server (optional, off by
//! default; Trevor, 2026-12-03).

use songbird_processor::{engine, package};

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
    /// List the pinned engine and models, and which models are installed.
    Models {
        #[arg(long)]
        models_dir: PathBuf,
    },
    /// Download models (hash-checked). With no --model, installs the default.
    Install {
        #[arg(long)]
        models_dir: PathBuf,
        #[arg(long = "model")]
        models: Vec<String>,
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
        /// Path to audiocpp_cli (else $SONGBIRD_AUDIOCPP, else PATH).
        #[arg(long)]
        engine: Option<PathBuf>,
        /// Separate again even if the cache already has this song and model.
        #[arg(long)]
        force: bool,
        /// Separate on this audio.cpp server (for example a rented GPU) instead of locally. A
        /// bearer token for it is read from $SONGBIRD_REMOTE_TOKEN, never from the command line.
        #[arg(long)]
        remote: Option<String>,
        /// Model id on the remote server; defaults to the model's audio.cpp family.
        #[arg(long, requires = "remote")]
        remote_model: Option<String>,
    },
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

fn run(cli: Cli) -> Result<()> {
    let manifest = Manifest::load(cli.manifest.as_deref())?;
    match cli.command {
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
        Cmd::Install { models_dir, models } => {
            let ids = if models.is_empty() {
                vec![package::DEFAULT_MODEL.to_string()]
            } else {
                models
            };
            for id in &ids {
                let m = manifest.model(id)?;
                let mut last = 0u64;
                let path = engine::install_model(&models_dir, m, |done, total| {
                    if done - last >= 8 << 20 {
                        last = done;
                        emit(
                            json!({ "event": "progress", "stage": "download", "model": id, "bytes": done, "total": total }),
                        );
                    }
                })?;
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
            engine,
            force,
            remote,
            remote_model,
        } => {
            let remote = match remote {
                Some(url) => Some(engine::Remote {
                    url,
                    model_id: match remote_model {
                        Some(id) => id,
                        None => manifest.model(&model)?.family.clone(),
                    },
                    token: std::env::var("SONGBIRD_REMOTE_TOKEN")
                        .ok()
                        .filter(|t| !t.is_empty()),
                }),
                None => None,
            };
            let req = package::Request {
                input,
                cache,
                models_dir,
                model,
                backend,
                overlap,
                engine,
                force,
                remote,
            };
            let pkg = package::separate(&manifest, &req, |stage, extra| {
                let mut v = json!({ "event": "progress", "stage": stage });
                if let (Some(obj), serde_json::Value::Object(more)) = (v.as_object_mut(), extra) {
                    obj.extend(more);
                }
                emit(v);
            })?;
            emit(json!({ "event": "done", "package": pkg }));
        }
    }
    Ok(())
}
