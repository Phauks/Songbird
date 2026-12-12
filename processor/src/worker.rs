//! The worker on a rented GPU machine (`gpu-worker`, docs/rented-gpu.md). It connects out to the
//! room that rented it (src/tunnel.rs), answers the room's requests (`/health`, `/jobs`, a song's
//! files and `/search`), prepares whole songs (src/jobs.rs), and ends itself: after
//! `--max-seconds` in total or `--idle-seconds` without a song it exits, and its start script
//! deletes the machine.

use std::collections::BTreeMap;
use std::fs;
use std::io::{BufReader, Read, Write};
use std::path::{Path, PathBuf};
use std::sync::{Arc, Mutex};
use std::time::{Duration, Instant};

use anyhow::{Context, Result};
use serde::Deserialize;
use serde_json::{Value, json};

use crate::audio;
use crate::cores::Cores;
use crate::engine::Manifest;
use crate::http::{read_head, read_json_body, send_file, write_json};
use crate::jobs::{self, Jobs, Limits, MachineWork};
use crate::package;
use crate::text_model;
use crate::tunnel;
use crate::youtube;

pub struct WorkerOptions {
    /// The room to connect out to (src/tunnel.rs). None only in tests, which call [`answer`].
    pub room: Option<tunnel::RoomLink>,
    /// Work folder: the songs' files and the warm-up.
    pub work: PathBuf,
    pub models_dir: PathBuf,
    pub engine: Option<PathBuf>,
    pub backend: String,
    /// Recorded in each package instead of engine.toml's version, because the GPU machine's
    /// audio.cpp build is not the pinned release (for example "423d43f-cuda12").
    pub engine_version: Option<String>,
    /// Exit after this long in total, busy or not.
    pub max_seconds: u64,
    /// Exit after this long without a job.
    pub idle_seconds: u64,
    /// yt-dlp and Deno, for `/search` and `/jobs` downloads.
    pub tools: youtube::Tools,
    /// The songbird-lyrics program, for word timing.
    pub lyrics_bin: PathBuf,
    /// Songs separated at the same time, and downloads at the same time (worker/profile.json).
    pub songs_at_once: usize,
    pub downloads_at_once: usize,
    /// A YouTube video id to read at start, so a machine YouTube refuses is never kept.
    pub youtube_check: Option<String>,
    /// The text model that picks song facts (engine.toml `[text_models]`, worker/profile.json
    /// `worker.textModel`), fetched once the machine is ready; None for no `/facts`.
    pub text_model: Option<String>,
    /// Where llama.cpp goes for the text model (the tools folder).
    pub tools_dir: Option<PathBuf>,
}

#[derive(Debug, Clone, Copy, PartialEq, Eq)]
pub enum Stop {
    MaxTime,
    Idle,
}

/// Whether the worker should end now. Pure, so the rule is tested without a clock.
pub fn should_stop(
    since_start: Duration,
    since_last_job: Duration,
    busy: bool,
    max_seconds: u64,
    idle_seconds: u64,
) -> Option<Stop> {
    if since_start.as_secs() >= max_seconds {
        return Some(Stop::MaxTime);
    }
    if !busy && since_last_job.as_secs() >= idle_seconds {
        return Some(Stop::Idle);
    }
    None
}

struct WorkerState {
    started: Instant,
    /// Seconds the warm-up separation took, once it is done.
    warmed: Option<f64>,
    /// Start-up checks by name: "pending", "ok", or "failed: <why>".
    checks: BTreeMap<&'static str, String>,
    /// Seconds from the worker's start to each check's end, and to each download in `later`'s,
    /// for the host's console (Trevor, 2026-12-05: "can we get more verbose logs").
    seconds: BTreeMap<&'static str, f64>,
    /// Downloads that are not start-up checks (the word-timing models), the same way.
    later: BTreeMap<&'static str, String>,
    /// The text model for `/facts`, when the worker runs one.
    text: Option<Arc<text_model::TextModel>>,
}

/// Where the start-up checks stand: "pending" while any runs, then "failed" if any failed, else
/// "ready". A room keeps the first machine that is ready, and drops one that failed
/// (docs/vast-host-study.md: choose the winner on "worker ready", not on "running").
pub fn readiness<'a>(checks: impl IntoIterator<Item = &'a String>) -> &'static str {
    let mut failed = false;
    for value in checks {
        if value == "pending" {
            return "pending";
        }
        failed |= value != "ok";
    }
    if failed { "failed" } else { "ready" }
}

/// The checks a starting worker runs before it counts as ready. The word-timing models are not
/// one of them (jobs.rs `MachineWork::warm_up`).
fn start_checks(youtube: bool) -> BTreeMap<&'static str, String> {
    let mut names = vec!["engine", "beat-models", "lead-model"];
    if youtube {
        names.push("youtube");
    }
    names
        .into_iter()
        .map(|n| (n, "pending".to_string()))
        .collect()
}

fn check_result(result: &Result<(), String>) -> String {
    match result {
        Ok(()) => "ok".into(),
        Err(e) => format!("failed: {}", e.chars().take(300).collect::<String>()),
    }
}

/// The tag a package made on this worker is labelled with.
pub fn worker_model_tag(
    manifest: &Manifest,
    model: &str,
    engine_version: Option<&str>,
) -> Result<String> {
    match engine_version {
        None => manifest.model_tag(model),
        Some(v) => manifest.model_tag_on(model, v),
    }
}

/// Run the worker until a time limit ends it. Prints one JSON line per event, like every command.
pub fn serve(
    manifest: Manifest,
    opts: WorkerOptions,
    emit: impl Fn(Value) + Send + Sync + 'static,
) -> Result<Stop> {
    fs::create_dir_all(&opts.work)?;
    let state = Arc::new(Mutex::new(WorkerState {
        started: Instant::now(),
        warmed: None,
        checks: start_checks(opts.youtube_check.is_some()),
        seconds: BTreeMap::new(),
        later: BTreeMap::from([("lyrics-models", "pending".to_string())]),
        text: None,
    }));
    let emit: Arc<dyn Fn(Value) + Send + Sync> = Arc::new(emit);
    let manifest = Arc::new(manifest);
    let gpu = Arc::new(text_model::GpuTurns::default());
    if let Some(id) = &opts.text_model {
        let st = state.clone();
        let ready = move || match readiness(st.lock().unwrap().checks.values()) {
            "ready" => Some(true),
            "failed" => Some(false),
            _ => None,
        };
        let tools_dir = opts
            .tools_dir
            .clone()
            .unwrap_or_else(|| opts.work.join("tools"));
        let model = text_model::TextModel::start(
            &manifest,
            id,
            tools_dir,
            opts.models_dir.clone(),
            &opts.work,
            gpu.clone(),
            ready,
        )?;
        state.lock().unwrap().text = Some(model);
    }
    let work = MachineWork {
        manifest: manifest.clone(),
        work: opts.work.join("jobs"),
        models_dir: opts.models_dir.clone(),
        engine: opts.engine.clone(),
        backend: opts.backend.clone(),
        engine_version: opts.engine_version.clone(),
        lead_model: Default::default(),
        part_models: Default::default(),
        tools: youtube::Tools {
            ytdlp: opts.tools.ytdlp.clone(),
            deno: opts.tools.deno.clone(),
        },
        lyrics_bin: opts.lyrics_bin.clone(),
        lyrics_models: Arc::default(),
        beat_models: Arc::default(),
        gpu: gpu.clone(),
        cores: Arc::new(Cores::of_this_machine()),
    };
    let heard = |later: bool| -> jobs::Report {
        let (state, emit) = (state.clone(), emit.clone());
        Arc::new(move |name, result| {
            let value = check_result(&result);
            let mut s = state.lock().unwrap();
            let seconds = s.started.elapsed().as_secs_f64();
            let stage = if later { "later" } else { "check" };
            emit(json!({
                "event": "progress", "stage": stage, "check": name, "result": value, "seconds": seconds,
            }));
            s.seconds.insert(name, seconds);
            let list = if later { &mut s.later } else { &mut s.checks };
            list.insert(name, value);
        })
    };
    let report = heard(false);
    work.warm_up(report.clone(), heard(true));
    if let Some(id) = opts.youtube_check.clone() {
        let (report, tools) = (
            report.clone(),
            youtube::Tools {
                ytdlp: opts.tools.ytdlp.clone(),
                deno: opts.tools.deno.clone(),
            },
        );
        std::thread::spawn(move || {
            report(
                "youtube",
                youtube::can_fetch(&tools, &id).map_err(|e| format!("{e:#}")),
            )
        });
    }
    let jobs = Jobs::start(
        work,
        Limits {
            songs_at_once: opts.songs_at_once,
            downloads_at_once: opts.downloads_at_once,
        },
    );
    let opts = Arc::new(opts);
    {
        let (state, opts, manifest, emit) =
            (state.clone(), opts.clone(), manifest.clone(), emit.clone());
        std::thread::spawn(move || {
            let result = warm_up_engine(&manifest, &opts);
            if let Ok(seconds) = result {
                state.lock().unwrap().warmed = Some(seconds);
                emit(json!({ "event": "progress", "stage": "warmed", "seconds": seconds }));
            }
            report("engine", result.map(|_| ()).map_err(|e| format!("{e:#}")));
        });
    }
    // The room's requests are answered on their own threads; this one only watches the clock.
    if let Some(room) = opts.room.clone() {
        let (state, opts, manifest, jobs) =
            (state.clone(), opts.clone(), manifest.clone(), jobs.clone());
        let handler: tunnel::Handler =
            Arc::new(move |reader| answer(reader, &state, &opts, &manifest, &jobs));
        let emit = emit.clone();
        std::thread::spawn(move || tunnel::run(room, handler, emit));
    }
    loop {
        std::thread::sleep(Duration::from_secs(2));
        let s = state.lock().unwrap();
        if let Some(stop) = should_stop(
            s.started.elapsed(),
            jobs.last_activity().elapsed(),
            jobs.active() > 0,
            opts.max_seconds,
            opts.idle_seconds,
        ) {
            emit(
                json!({ "event": "progress", "stage": "stopping", "reason": format!("{stop:?}") }),
            );
            return Ok(stop);
        }
    }
}

/// Answers one request from the room, sent through [`tunnel`].
fn answer<S: Read + Write>(
    reader: &mut BufReader<S>,
    state: &Mutex<WorkerState>,
    opts: &WorkerOptions,
    manifest: &Manifest,
    jobs: &Arc<Jobs<MachineWork>>,
) -> Result<()> {
    let head = read_head(reader)?;
    let mut parts = head.first.split_whitespace();
    let (method, target) = (parts.next().unwrap_or(""), parts.next().unwrap_or(""));
    let (path, query) = target.split_once('?').unwrap_or((target, ""));
    let query: BTreeMap<&str, &str> = query
        .split('&')
        .filter_map(|kv| kv.split_once('='))
        .collect();

    let job_path: Vec<&str> = path
        .strip_prefix("/jobs/")
        .map(|rest| rest.split('/').collect())
        .unwrap_or_default();

    match (method, path) {
        ("GET", "/jobs") => {
            let after = query.get("after").and_then(|v| v.parse().ok());
            let wait = query
                .get("wait")
                .and_then(|v| v.parse().ok())
                .map(Duration::from_secs)
                .unwrap_or(Duration::ZERO);
            let body = jobs.statuses(after, wait);
            write_json(reader.get_mut(), "200 OK", &body)
        }
        ("POST", "/jobs") => {
            let spec = read_json_body(reader, &head).and_then(|b| jobs::parse_spec(&b));
            let spec = match spec {
                Ok(spec) if manifest.model(&spec.model).is_ok() => spec,
                Ok(spec) => {
                    return write_json(
                        reader.get_mut(),
                        "400 Bad Request",
                        &json!({ "error": format!("unknown model {}", spec.model) }),
                    );
                }
                Err(e) => {
                    return write_json(
                        reader.get_mut(),
                        "400 Bad Request",
                        &json!({ "error": format!("{e:#}") }),
                    );
                }
            };
            let id = spec.id.clone();
            match jobs.submit(spec) {
                Ok(jobs::Submitted::New) => {
                    write_json(reader.get_mut(), "201 Created", &json!({ "id": id }))
                }
                Ok(jobs::Submitted::Reordered) => write_json(
                    reader.get_mut(),
                    "200 OK",
                    &json!({ "id": id, "reordered": true }),
                ),
                Err(e) => write_json(
                    reader.get_mut(),
                    "409 Conflict",
                    &json!({ "error": format!("{e:#}") }),
                ),
            }
        }
        ("GET", _) if job_path.len() == 3 && job_path[1] == "files" => {
            match jobs.file(job_path[0], job_path[2]) {
                Some(file) => {
                    let range = head.headers.get("range").map(String::as_str);
                    send_file(reader.get_mut(), &file, job_path[2], range)
                }
                None => write_json(
                    reader.get_mut(),
                    "404 Not Found",
                    &json!({ "error": "no such file yet" }),
                ),
            }
        }
        ("DELETE", _) if job_path.len() == 1 => {
            if jobs.remove(job_path[0]) {
                write_json(
                    reader.get_mut(),
                    "200 OK",
                    &json!({ "removed": job_path[0] }),
                )
            } else {
                write_json(
                    reader.get_mut(),
                    "404 Not Found",
                    &json!({ "error": "no such job" }),
                )
            }
        }
        ("POST", "/search") => {
            #[derive(Deserialize)]
            struct Search {
                title: String,
                artist: String,
                #[serde(default)]
                video: bool,
            }
            let asked = read_json_body(reader, &head).and_then(|b| {
                serde_json::from_slice::<Search>(&b).context("search is not valid JSON")
            });
            let asked = match asked {
                Ok(asked) => asked,
                Err(e) => {
                    return write_json(
                        reader.get_mut(),
                        "400 Bad Request",
                        &json!({ "error": format!("{e:#}") }),
                    );
                }
            };
            match youtube::search(&opts.tools, &asked.title, &asked.artist, asked.video) {
                Ok(found) => write_json(reader.get_mut(), "200 OK", &json!({ "found": found })),
                Err(e) => write_json(
                    reader.get_mut(),
                    "502 Bad Gateway",
                    &json!({ "error": format!("{e:#}") }),
                ),
            }
        }
        ("POST", "/facts") => {
            let text = state.lock().unwrap().text.clone();
            let Some(text) = text else {
                return write_json(
                    reader.get_mut(),
                    "404 Not Found",
                    &json!({ "error": "this machine runs no text model" }),
                );
            };
            let ask = read_json_body(reader, &head).and_then(|b| {
                serde_json::from_slice::<text_model::Ask>(&b).context("request is not valid JSON")
            });
            let ask = match ask {
                Ok(ask) => ask,
                Err(e) => {
                    return write_json(
                        reader.get_mut(),
                        "400 Bad Request",
                        &json!({ "error": format!("{e:#}") }),
                    );
                }
            };
            match text.ask(&ask) {
                Ok(answer) => write_json(reader.get_mut(), "200 OK", &answer),
                Err(text_model::AskError::NotReady(status)) => write_json(
                    reader.get_mut(),
                    "503 Service Unavailable",
                    &json!({ "error": "not ready", "status": status }),
                ),
                Err(text_model::AskError::Busy) => write_json(
                    reader.get_mut(),
                    "503 Service Unavailable",
                    &json!({ "error": "busy" }),
                ),
                Err(text_model::AskError::Failed(e)) => write_json(
                    reader.get_mut(),
                    "502 Bad Gateway",
                    &json!({ "error": format!("{e:#}") }),
                ),
            }
        }
        ("GET", "/health") => {
            let s = state.lock().unwrap();
            let tags: BTreeMap<&String, String> = manifest
                .models
                .keys()
                .filter_map(|id| {
                    worker_model_tag(manifest, id, opts.engine_version.as_deref())
                        .ok()
                        .map(|t| (id, t))
                })
                .collect();
            let body = json!({
                "ok": true,
                "model_tags": tags,
                "seconds_left": opts.max_seconds.saturating_sub(s.started.elapsed().as_secs()),
                "warmed_seconds": s.warmed,
                "ready": readiness(s.checks.values()),
                "checks": s.checks,
                "later": s.later,
                "check_seconds": s.seconds,
                // The fact-picking model: fetched after the machine is ready, so not a check.
                "text_model": s.text.as_ref().map(|t| json!({ "id": t.id, "status": t.status() })),
                // The whole-song API (src/jobs.rs) and how much it does at once.
                "songs": {
                    "active": jobs.active(),
                    "songsAtOnce": jobs.limits().songs_at_once,
                    "downloadsAtOnce": jobs.limits().downloads_at_once,
                },
            });
            drop(s);
            write_json(reader.get_mut(), "200 OK", &body)
        }
        _ => write_json(
            reader.get_mut(),
            "404 Not Found",
            &json!({ "error": "not found" }),
        ),
    }
}

/// The six-part model the warm-up runs: the one the start script installed, which is the host's
/// choice in Settings > Song parts (relay/src/vast.ts `install --model`). A machine has only that
/// one at start, so warming up with any other failed the engine check at once on every machine
/// (2026-12-12: "Vocal removal engine failed after 0.0 s" with BS-RoFormer SW chosen).
fn warm_up_model(manifest: &Manifest, models_dir: &Path) -> String {
    [package::DEFAULT_MODEL, package::SW_MODEL]
        .into_iter()
        .find(|id| {
            manifest
                .model(id)
                .is_ok_and(|m| models_dir.join(&m.file).exists())
        })
        .unwrap_or(package::DEFAULT_MODEL)
        .to_string()
}

/// Separate one second of silence, so the first song does not pay the GPU's start-up: on a fresh
/// machine the first engine run spent 4 to 14 s warming up Vulkan, and later runs about 0.5 to
/// 1 s (docs/vast-host-study.md, section 4, 2026-12-04). Returns how long it took.
fn warm_up_engine(manifest: &Manifest, opts: &WorkerOptions) -> Result<f64> {
    let started = Instant::now();
    let dir = opts.work.join("warm-up");
    fs::create_dir_all(&dir)?;
    let input = dir.join("silence.wav");
    let rate = manifest.engine.sample_rate;
    audio::write_wav(
        &input,
        &audio::Pcm {
            rate,
            channels: vec![vec![0.0; rate as usize]; 2],
        },
    )?;
    let req = package::Request {
        input,
        cache: dir.join("cache"),
        models_dir: opts.models_dir.clone(),
        model: warm_up_model(manifest, &opts.models_dir),
        backend: opts.backend.clone(),
        overlap: None,
        engine: opts.engine.clone(),
        force: true,
        engine_version: opts.engine_version.clone(),
        lead: None,
    };
    let result = package::separate(manifest, &req, |_, _| {});
    fs::remove_dir_all(&dir).ok();
    result?;
    Ok(started.elapsed().as_secs_f64())
}

/// A job board for tests of the link, with no tools: its songs would fail to download.
#[cfg(test)]
fn test_jobs(opts: &WorkerOptions) -> Arc<Jobs<MachineWork>> {
    let manifest = Arc::new(Manifest::parse(crate::engine::BUILTIN_MANIFEST).unwrap());
    Jobs::start(
        MachineWork {
            manifest,
            work: opts.work.join("jobs"),
            models_dir: opts.models_dir.clone(),
            engine: opts.engine.clone(),
            backend: opts.backend.clone(),
            engine_version: opts.engine_version.clone(),
            lead_model: Default::default(),
            part_models: Default::default(),
            tools: youtube::Tools {
                ytdlp: opts.tools.ytdlp.clone(),
                deno: None,
            },
            lyrics_bin: opts.lyrics_bin.clone(),
            lyrics_models: Arc::default(),
            beat_models: Arc::default(),
            gpu: Arc::default(),
            cores: Arc::new(Cores::of_this_machine()),
        },
        Limits {
            songs_at_once: 1,
            downloads_at_once: 1,
        },
    )
}

#[cfg(test)]
mod tests {
    use super::*;
    use crate::engine;

    #[test]
    fn the_worker_stops_on_its_own_clocks() {
        let s = Duration::from_secs;
        assert_eq!(should_stop(s(10), s(10), false, 3600, 600), None);
        assert_eq!(
            should_stop(s(3600), s(1), true, 3600, 600),
            Some(Stop::MaxTime)
        );
        assert_eq!(
            should_stop(s(700), s(600), false, 3600, 600),
            Some(Stop::Idle)
        );
        // A job in progress keeps it from stopping for idleness, never past the total limit.
        assert_eq!(should_stop(s(700), s(650), true, 3600, 600), None);
    }

    #[test]
    fn a_worker_tag_names_its_engine_build() {
        let m = Manifest::parse(engine::BUILTIN_MANIFEST).unwrap();
        let tag = worker_model_tag(&m, "htdemucs", Some("423d43f-cuda12")).unwrap();
        assert!(tag.starts_with("audio.cpp@423d43f-cuda12/htdemucs@"));
        assert_eq!(
            worker_model_tag(&m, "htdemucs", None).unwrap(),
            m.model_tag("htdemucs").unwrap()
        );
    }

    #[test]
    fn the_warm_up_runs_the_six_part_model_the_machine_installed() {
        let manifest = Manifest::parse(engine::BUILTIN_MANIFEST).unwrap();
        let dir = tempfile::tempdir().unwrap();
        // Nothing installed yet: the default, which then fails with "not installed" as before.
        assert_eq!(warm_up_model(&manifest, dir.path()), package::DEFAULT_MODEL);
        // The start script installed only BS-RoFormer SW, the host's choice.
        let sw = manifest.model(package::SW_MODEL).unwrap();
        fs::write(dir.path().join(&sw.file), b"").unwrap();
        assert_eq!(warm_up_model(&manifest, dir.path()), package::SW_MODEL);
        // Only HT-Demucs.
        let other = tempfile::tempdir().unwrap();
        let h6 = manifest.model(package::DEFAULT_MODEL).unwrap();
        fs::write(other.path().join(&h6.file), b"").unwrap();
        assert_eq!(
            warm_up_model(&manifest, other.path()),
            package::DEFAULT_MODEL
        );
    }

    #[test]
    fn a_worker_is_ready_once_every_check_is_done() {
        let checks = |values: &[&str]| values.iter().map(|v| v.to_string()).collect::<Vec<_>>();
        assert_eq!(readiness(&checks(&["ok", "pending"])), "pending");
        assert_eq!(readiness(&checks(&["failed: x", "pending"])), "pending");
        assert_eq!(readiness(&checks(&["ok", "failed: no route"])), "failed");
        assert_eq!(readiness(&checks(&["ok", "ok"])), "ready");
        assert_eq!(readiness(&checks(&[])), "ready");
        assert_eq!(start_checks(true).len(), 4);
        // Word timing's models are fetched beside the checks, never holding a machine back.
        assert!(!start_checks(true).contains_key("lyrics-models"));
        assert!(!start_checks(false).contains_key("youtube"));
        assert_eq!(check_result(&Ok(())), "ok");
        assert_eq!(check_result(&Err("refused".into())), "failed: refused");
    }

    /// The room's routes, answered as the tunnel hands them over: here a plain local socket.
    #[test]
    fn the_worker_answers_the_rooms_requests() {
        let dir = tempfile::tempdir().unwrap();
        let listener = std::net::TcpListener::bind("127.0.0.1:0").unwrap();
        let address = listener.local_addr().unwrap();
        let state = Arc::new(Mutex::new(WorkerState {
            started: Instant::now(),
            warmed: None,
            checks: BTreeMap::new(),
            seconds: BTreeMap::new(),
            later: BTreeMap::new(),
            text: None,
        }));
        let opts = Arc::new(WorkerOptions {
            room: None,
            work: dir.path().join("work"),
            models_dir: dir.path().join("models"),
            engine: None,
            backend: "cpu".into(),
            engine_version: Some("test".into()),
            max_seconds: 60,
            idle_seconds: 60,
            tools: youtube::Tools {
                ytdlp: PathBuf::from("/nonexistent/yt-dlp"),
                deno: None,
            },
            lyrics_bin: PathBuf::from("/nonexistent/songbird-lyrics"),
            songs_at_once: 1,
            downloads_at_once: 1,
            youtube_check: None,
            text_model: None,
            tools_dir: None,
        });
        {
            let (state, opts) = (state.clone(), opts.clone());
            let m = Manifest::parse(engine::BUILTIN_MANIFEST).unwrap();
            let jobs = test_jobs(&opts);
            std::thread::spawn(move || {
                for stream in listener.incoming() {
                    let mut reader = BufReader::new(stream.unwrap());
                    let _ = answer(&mut reader, &state, &opts, &m, &jobs);
                }
            });
        }
        let ask = |method: &str, path: &str, body: &str| -> (String, Value) {
            let mut socket = std::net::TcpStream::connect(address).unwrap();
            write!(
                socket,
                "{method} {path} HTTP/1.1\r\nContent-Length: {}\r\n\r\n{body}",
                body.len()
            )
            .unwrap();
            socket.flush().unwrap();
            let mut reader = BufReader::new(socket);
            let head = read_head(&mut reader).unwrap();
            let mut text = String::new();
            reader.read_to_string(&mut text).unwrap();
            (
                head.first,
                serde_json::from_str(&text).unwrap_or(Value::Null),
            )
        };
        let (status, health) = ask("GET", "/health", "");
        assert!(status.contains(" 200 "), "{status}");
        assert_eq!(health["ready"], "ready");
        assert!(
            health["model_tags"]["htdemucs"]
                .as_str()
                .unwrap()
                .starts_with("audio.cpp@test/")
        );
        let (status, body) = ask("GET", "/jobs", "");
        assert!(status.contains(" 200 "), "{status}");
        assert_eq!(body["jobs"], json!([]));
        assert!(body["version"].is_u64());
        let (status, body) = ask("POST", "/jobs", r#"{"id":"../up","youtube":"dQw4w9WgXcQ"}"#);
        assert!(status.contains(" 400 "), "{status} {body}");
        let (status, _) = ask(
            "POST",
            "/jobs",
            r#"{"id":"a","youtube":"dQw4w9WgXcQ","model":"nope"}"#,
        );
        assert!(status.contains(" 400 "), "{status}");
        let (status, _) = ask("GET", "/jobs/a/files/vocals.opus", "");
        assert!(status.contains(" 404 "), "{status}");
        let (status, _) = ask("DELETE", "/jobs/a", "");
        assert!(status.contains(" 404 "), "{status}");
        let (status, _) = ask("POST", "/search", "{");
        assert!(status.contains(" 400 "), "{status}");
        // A real job is taken; with no yt-dlp here its download fails, and says why.
        let (status, _) = ask("POST", "/jobs", r#"{"id":"a","youtube":"dQw4w9WgXcQ"}"#);
        assert!(status.contains(" 201 "), "{status}");
        let started = Instant::now();
        loop {
            let (_, body) = ask("GET", "/jobs", "");
            if body["jobs"][0]["phase"] == "failed" {
                assert!(
                    body["jobs"][0]["error"]
                        .as_str()
                        .unwrap()
                        .contains("yt-dlp")
                );
                break;
            }
            assert!(started.elapsed() < Duration::from_secs(10), "{body}");
            std::thread::sleep(Duration::from_millis(20));
        }
        let (status, _) = ask("DELETE", "/jobs/a", "");
        assert!(status.contains(" 200 "), "{status}");
    }
}
