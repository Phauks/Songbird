//! Separation on another machine with a GPU, such as a rented one (optional, off by default;
//! Trevor, 2026-12-03: "I don't mind not being local if it allows for super cheap hardware
//! options", and 2026-12-04: "would love to have it, even if never used").
//!
//! Two halves of one program:
//!
//! - `gpu-worker` runs on the GPU machine. It takes the original recording, runs the same
//!   [`package::separate`] a local run does (with that machine's audio.cpp on CUDA), and answers
//!   with the package's stems in a tar file.
//! - `separate --remote` runs here. It sends the recording, checks every stem against its own
//!   decode of the recording, and stores the package in the cache exactly as a local run would.
//!
//! The link is TLS with keys made for one machine (`remote-keys`): a throwaway authority signs a
//! server certificate for the worker and a client certificate for this computer, and is then
//! forgotten. Each end only accepts the other's certificate, so nobody else can send the worker
//! work or read the stems, even though the worker listens on a public address. Nothing goes
//! through a relay (Trevor, 2026-12-04: no routing through the Durable Object).
//!
//! The worker also prepares whole songs (`/jobs`, src/jobs.rs): it downloads the recording
//! from YouTube itself, separates it, and serves Opus stems, timed lyrics and the rest as files
//! the room server fetches as soon as each one exists. `/separate` stays for a room server that
//! still sends the recording.
//!
//! The worker also ends itself: after `--max-seconds` in total or `--idle-seconds` without a job
//! it exits, and whatever started it (for a rented machine, its start script) deletes the machine.

use std::collections::BTreeMap;
use std::fs;
use std::io::{BufRead, BufReader, Read, Write};
use std::net::{TcpListener, TcpStream, ToSocketAddrs};
use std::path::{Path, PathBuf};
use std::sync::{Arc, Mutex};
use std::time::{Duration, Instant};

use anyhow::{Context, Result, anyhow, bail};
use rustls::pki_types::pem::PemObject;
use rustls::pki_types::{CertificateDer, PrivateKeyDer, ServerName};
use serde::{Deserialize, Serialize};
use serde_json::{Value, json};

use crate::audio;
use crate::engine::{self, Manifest};
use crate::jobs::{self, Jobs, Limits, MachineWork};
use crate::package::{self, Package};
use crate::text_model;
use crate::tunnel;
use crate::youtube;

/// The name in the worker's certificate. The client connects to an address but checks this name,
/// so the certificate never needs the rented machine's address, which is unknown when it is made.
pub const SERVER_NAME: &str = "songbird-gpu";

/// Largest recording the worker accepts. A 10-minute M4A is about 10 MB; this leaves room for
/// WAV or FLAC originals without letting a stray request fill the disk.
const MAX_UPLOAD: u64 = 512 << 20;
/// Largest JSON body: a job with its lyrics sent along, or a search.
const MAX_JSON: u64 = 1 << 20;

/// Largest answer the client reads: six 16-bit stereo stems of a 20-minute song are about 1.3 GB.
const MAX_ANSWER: u64 = 2 << 30;

/// Files `remote-keys` writes for this computer's end of the link.
pub const CA_FILE: &str = "ca.pem";
pub const CLIENT_CERT_FILE: &str = "client.pem";
pub const CLIENT_KEY_FILE: &str = "client.key";

fn provider() -> Arc<rustls::crypto::CryptoProvider> {
    Arc::new(rustls::crypto::ring::default_provider())
}

/// Keys for one GPU machine. `server_cert` and `server_key` go to the machine (for a rented one,
/// in its start settings); the rest stays here in the link folder.
#[derive(Debug, Serialize)]
pub struct LinkKeys {
    pub ca: String,
    pub server_cert: String,
    pub server_key: String,
    pub client_cert: String,
    pub client_key: String,
}

/// Make a fresh key set. The authority's private key is dropped when this returns, so nothing
/// else can ever be signed for this link.
pub fn make_link_keys() -> Result<LinkKeys> {
    use rcgen::{
        BasicConstraints, CertificateParams, CertifiedIssuer, DnType, ExtendedKeyUsagePurpose,
        IsCa, KeyPair, KeyUsagePurpose,
    };
    let mut ca_params = CertificateParams::new(Vec::<String>::new())?;
    ca_params.is_ca = IsCa::Ca(BasicConstraints::Constrained(0));
    ca_params
        .distinguished_name
        .push(DnType::CommonName, "Songbird GPU link");
    ca_params.key_usages = vec![KeyUsagePurpose::KeyCertSign];
    let ca = CertifiedIssuer::self_signed(ca_params, KeyPair::generate()?)?;

    let server_key = KeyPair::generate()?;
    let mut server_params = CertificateParams::new(vec![SERVER_NAME.to_string()])?;
    server_params.extended_key_usages = vec![ExtendedKeyUsagePurpose::ServerAuth];
    let server_cert = server_params.signed_by(&server_key, &ca)?;

    let client_key = KeyPair::generate()?;
    let mut client_params = CertificateParams::new(Vec::<String>::new())?;
    client_params
        .distinguished_name
        .push(DnType::CommonName, "Songbird");
    client_params.extended_key_usages = vec![ExtendedKeyUsagePurpose::ClientAuth];
    let client_cert = client_params.signed_by(&client_key, &ca)?;

    Ok(LinkKeys {
        ca: ca.pem(),
        server_cert: server_cert.pem(),
        server_key: server_key.serialize_pem(),
        client_cert: client_cert.pem(),
        client_key: client_key.serialize_pem(),
    })
}

/// Write this computer's end of the link into `dir` (private files where the system allows).
pub fn write_client_end(dir: &Path, keys: &LinkKeys) -> Result<()> {
    fs::create_dir_all(dir)?;
    for (name, text) in [
        (CA_FILE, &keys.ca),
        (CLIENT_CERT_FILE, &keys.client_cert),
        (CLIENT_KEY_FILE, &keys.client_key),
    ] {
        let path = dir.join(name);
        fs::write(&path, text)?;
        #[cfg(unix)]
        {
            use std::os::unix::fs::PermissionsExt;
            fs::set_permissions(&path, fs::Permissions::from_mode(0o600))?;
        }
    }
    Ok(())
}

fn certs(pem: &[u8]) -> Result<Vec<CertificateDer<'static>>> {
    let certs: Vec<_> = CertificateDer::pem_slice_iter(pem).collect::<Result<_, _>>()?;
    if certs.is_empty() {
        bail!("no certificate found");
    }
    Ok(certs)
}

fn roots(ca_pem: &[u8]) -> Result<rustls::RootCertStore> {
    let mut roots = rustls::RootCertStore::empty();
    for cert in certs(ca_pem)? {
        roots.add(cert)?;
    }
    Ok(roots)
}

/// TLS settings for the worker: its own certificate, and only clients signed by the link's
/// authority are let in.
pub fn server_config(ca: &[u8], cert: &[u8], key: &[u8]) -> Result<Arc<rustls::ServerConfig>> {
    let verifier = rustls::server::WebPkiClientVerifier::builder_with_provider(
        Arc::new(roots(ca)?),
        provider(),
    )
    .build()?;
    let config = rustls::ServerConfig::builder_with_provider(provider())
        .with_safe_default_protocol_versions()?
        .with_client_cert_verifier(verifier)
        .with_single_cert(certs(cert)?, PrivateKeyDer::from_pem_slice(key)?)?;
    Ok(Arc::new(config))
}

/// TLS settings for this computer: trust only the link's authority, and prove who we are.
pub fn client_config(link_dir: &Path) -> Result<Arc<rustls::ClientConfig>> {
    let read = |name: &str| {
        fs::read(link_dir.join(name)).with_context(|| format!("read {} from the link folder", name))
    };
    let config = rustls::ClientConfig::builder_with_provider(provider())
        .with_safe_default_protocol_versions()?
        .with_root_certificates(roots(&read(CA_FILE)?)?)
        .with_client_auth_cert(
            certs(&read(CLIENT_CERT_FILE)?)?,
            PrivateKeyDer::from_pem_slice(&read(CLIENT_KEY_FILE)?)?,
        )?;
    Ok(Arc::new(config))
}

// ---------------------------------------------------------------------------------------------
// A small HTTP/1.1 over the TLS stream. Both ends are this program, one request per connection,
// bodies always sized by Content-Length, so a full HTTP library is not needed.

struct Head {
    first: String,
    headers: BTreeMap<String, String>,
}

fn read_head(r: &mut impl BufRead) -> Result<Head> {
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
    fn length(&self) -> Result<u64> {
        match self.headers.get("content-length") {
            Some(v) => v.parse().context("bad Content-Length"),
            None => Ok(0),
        }
    }
}

fn write_head(w: &mut impl Write, status: &str, content_type: &str, len: u64) -> Result<()> {
    write_head_with(w, status, content_type, len, &[])
}

fn write_head_with(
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
fn send_file(w: &mut impl Write, path: &Path, name: &str, range: Option<&str>) -> Result<()> {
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
fn read_json_body(reader: &mut impl Read, head: &Head) -> Result<Vec<u8>> {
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

fn write_json(w: &mut impl Write, status: &str, body: &Value) -> Result<()> {
    let text = body.to_string();
    write_head(w, status, "application/json", text.len() as u64)?;
    w.write_all(text.as_bytes())?;
    w.flush()?;
    Ok(())
}

// ---------------------------------------------------------------------------------------------
// The worker.

pub struct WorkerOptions {
    pub port: u16,
    /// The night's room to connect out to (Songbird in the browser, src/tunnel.rs). When set the
    /// worker listens on no port, and the link keys below are not used.
    pub room: Option<tunnel::RoomLink>,
    pub ca: Vec<u8>,
    pub cert: Vec<u8>,
    pub key: Vec<u8>,
    /// Work folder: uploads, the stem cache and the tar files sent back.
    pub work: PathBuf,
    pub models_dir: PathBuf,
    pub engine: Option<PathBuf>,
    pub backend: String,
    /// Recorded in each package instead of engine.toml's version, because the GPU machine's
    /// audio.cpp build is not the pinned release (for example "5cfb72a-cuda12").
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
    last_job: Instant,
    busy: bool,
    jobs: u64,
    /// Seconds the warm-up separation took, once it is done.
    warmed: Option<f64>,
    /// Start-up checks by name: "pending", "ok", or "failed: <why>".
    checks: BTreeMap<&'static str, String>,
    /// The text model for `/facts`, when the worker runs one.
    text: Option<Arc<text_model::TextModel>>,
}

/// Where the start-up checks stand: "pending" while any runs, then "failed" if any failed, else
/// "ready". A room server keeps the first machine that is ready, and drops one that failed
/// (vast-study/REPORT.md: choose the winner on "worker ready", not on "running").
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

/// The checks a starting worker runs before it counts as ready.
fn start_checks(youtube: bool) -> BTreeMap<&'static str, String> {
    let mut names = vec!["engine", "lyrics-models", "beat-models", "lead-model"];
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
    // A worker for a room in the browser connects out and listens on nothing.
    let listen = match opts.room {
        Some(_) => None,
        None => Some((
            server_config(&opts.ca, &opts.cert, &opts.key)?,
            TcpListener::bind(("0.0.0.0", opts.port))
                .with_context(|| format!("listen on port {}", opts.port))?,
        )),
    };
    fs::create_dir_all(&opts.work)?;
    let now = Instant::now();
    let state = Arc::new(Mutex::new(WorkerState {
        started: now,
        last_job: now,
        busy: false,
        jobs: 0,
        warmed: None,
        checks: start_checks(opts.youtube_check.is_some()),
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
        tools: youtube::Tools {
            ytdlp: opts.tools.ytdlp.clone(),
            deno: opts.tools.deno.clone(),
        },
        lyrics_bin: opts.lyrics_bin.clone(),
        lyrics_models: Arc::default(),
        beat_models: Arc::default(),
        gpu: gpu.clone(),
    };
    let report: Arc<dyn Fn(&'static str, Result<(), String>) + Send + Sync> = {
        let (state, emit) = (state.clone(), emit.clone());
        Arc::new(move |name, result| {
            let value = check_result(&result);
            emit(json!({ "event": "progress", "stage": "check", "check": name, "result": value }));
            state.lock().unwrap().checks.insert(name, value);
        })
    };
    work.warm_up(report.clone());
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
    // Connections are taken on their own thread; this one only watches the clock.
    if let Some(room) = opts.room.clone() {
        let (state, opts, manifest, jobs) =
            (state.clone(), opts.clone(), manifest.clone(), jobs.clone());
        let handler: tunnel::Handler =
            Arc::new(move |reader| answer(reader, &state, &opts, &manifest, &jobs));
        let emit = emit.clone();
        std::thread::spawn(move || tunnel::run(room, handler, emit));
    }
    if let Some((config, listener)) = listen {
        emit(json!({ "event": "progress", "stage": "listening", "port": opts.port }));
        let (state, opts, manifest, emit, jobs) = (
            state.clone(),
            opts.clone(),
            manifest.clone(),
            emit.clone(),
            jobs.clone(),
        );
        std::thread::spawn(move || {
            for stream in listener.incoming() {
                let Ok(stream) = stream else { continue };
                let (state, opts, manifest, emit, config, jobs) = (
                    state.clone(),
                    opts.clone(),
                    manifest.clone(),
                    emit.clone(),
                    config.clone(),
                    jobs.clone(),
                );
                std::thread::spawn(move || {
                    if let Err(e) = handle(stream, config, &state, &opts, &manifest, &jobs) {
                        emit(
                            json!({ "event": "progress", "stage": "request-failed", "message": format!("{e:#}") }),
                        );
                    }
                });
            }
        });
    }
    loop {
        std::thread::sleep(Duration::from_secs(2));
        let s = state.lock().unwrap();
        let since_last_job = s.last_job.elapsed().min(jobs.last_activity().elapsed());
        if let Some(stop) = should_stop(
            s.started.elapsed(),
            since_last_job,
            s.busy || jobs.active() > 0,
            opts.max_seconds,
            opts.idle_seconds,
        ) {
            emit(
                json!({ "event": "progress", "stage": "stopping", "reason": format!("{stop:?}"), "jobs": s.jobs }),
            );
            return Ok(stop);
        }
    }
}

fn handle(
    stream: TcpStream,
    config: Arc<rustls::ServerConfig>,
    state: &Mutex<WorkerState>,
    opts: &WorkerOptions,
    manifest: &Manifest,
    jobs: &Arc<Jobs<MachineWork>>,
) -> Result<()> {
    stream.set_read_timeout(Some(Duration::from_secs(120)))?;
    stream.set_write_timeout(Some(Duration::from_secs(120)))?;
    let conn = rustls::ServerConnection::new(config)?;
    let tls = rustls::StreamOwned::new(conn, stream);
    let mut reader = BufReader::new(tls);
    let answered = answer(&mut reader, state, opts, manifest, jobs);
    // End the TLS session cleanly, so a client reading to the end sees a whole answer.
    let tls = reader.get_mut();
    tls.conn.send_close_notify();
    let _ = tls.flush();
    answered
}

/// Answers one request: over the locked link, or from the room through [`tunnel`].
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
                "busy": s.busy,
                "jobs": s.jobs,
                "model_tags": tags,
                "seconds_left": opts.max_seconds.saturating_sub(s.started.elapsed().as_secs()),
                "warmed_seconds": s.warmed,
                "ready": readiness(s.checks.values()),
                "checks": s.checks,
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
        ("POST", "/separate") => {
            let len = head.length()?;
            if len == 0 || len > MAX_UPLOAD {
                return write_json(
                    reader.get_mut(),
                    "413 Payload Too Large",
                    &json!({ "error": "recording missing or too large" }),
                );
            }
            let model = query
                .get("model")
                .copied()
                .unwrap_or(package::DEFAULT_MODEL)
                .to_string();
            if manifest.model(&model).is_err() {
                return write_json(
                    reader.get_mut(),
                    "400 Bad Request",
                    &json!({ "error": format!("unknown model {model}") }),
                );
            }
            // Only the extension is taken from the client, and only letters and digits of it.
            let ext: String = query
                .get("ext")
                .copied()
                .unwrap_or("m4a")
                .chars()
                .filter(|c| c.is_ascii_alphanumeric())
                .take(5)
                .collect();
            {
                let mut s = state.lock().unwrap();
                if s.busy {
                    drop(s);
                    return write_json(
                        reader.get_mut(),
                        "503 Service Unavailable",
                        &json!({ "error": "busy" }),
                    );
                }
                s.busy = true;
            }
            let result = separate_job(reader, len, &model, &ext, opts, manifest);
            {
                let mut s = state.lock().unwrap();
                s.busy = false;
                s.last_job = Instant::now();
                s.jobs += 1;
            }
            match result {
                Ok(tar) => {
                    let size = fs::metadata(&tar)?.len();
                    let w = reader.get_mut();
                    write_head(w, "200 OK", "application/x-tar", size)?;
                    std::io::copy(&mut fs::File::open(&tar)?, w)?;
                    w.flush()?;
                    fs::remove_file(&tar).ok();
                    Ok(())
                }
                Err(e) => write_json(
                    reader.get_mut(),
                    "500 Internal Server Error",
                    &json!({ "error": format!("{e:#}") }),
                ),
            }
        }
        _ => write_json(
            reader.get_mut(),
            "404 Not Found",
            &json!({ "error": "not found" }),
        ),
    }
}

/// Separate one second of silence, so the first song does not pay the GPU's start-up: on a fresh
/// machine the first engine run spent 4 to 14 s warming up Vulkan, and later runs about 0.5 to
/// 1 s (vast-study/round2, 2026-12-04). Returns how long it took.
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
        model: package::DEFAULT_MODEL.into(),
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

/// Receive one recording, separate it, and pack the package into a tar file.
fn separate_job(
    reader: &mut impl Read,
    len: u64,
    model: &str,
    ext: &str,
    opts: &WorkerOptions,
    manifest: &Manifest,
) -> Result<PathBuf> {
    fs::create_dir_all(&opts.work)?;
    let upload = opts.work.join(format!("upload.{ext}"));
    let mut file = fs::File::create(&upload)?;
    let copied = std::io::copy(&mut reader.take(len), &mut file)?;
    drop(file);
    if copied != len {
        bail!("recording cut short: {copied} of {len} bytes");
    }
    let req = package::Request {
        input: upload.clone(),
        cache: opts.work.join("cache"),
        models_dir: opts.models_dir.clone(),
        model: model.to_string(),
        backend: opts.backend.clone(),
        overlap: None,
        engine: opts.engine.clone(),
        force: false,
        engine_version: opts.engine_version.clone(),
        lead: None,
    };
    let pkg = package::separate(manifest, &req, |_, _| {})?;
    fs::remove_file(&upload).ok();
    let dir = package::package_dir(&req.cache, &pkg.input_sha256, model);
    let tar_path = opts.work.join(format!("{}-{model}.tar", pkg.input_sha256));
    let mut tar = tar::Builder::new(fs::File::create(&tar_path)?);
    tar.append_path_with_name(dir.join("package.json"), "package.json")?;
    for file in pkg.stems.values() {
        tar.append_path_with_name(dir.join(file), file)?;
    }
    tar.finish()?;
    // The worker keeps nothing it does not need: the next song gets the disk.
    fs::remove_dir_all(&dir).ok();
    Ok(tar_path)
}

// ---------------------------------------------------------------------------------------------
// The client.

/// A GPU machine to separate on.
#[derive(Debug, Clone)]
pub struct Remote {
    /// host:port of the worker.
    pub address: String,
    /// Folder with this computer's end of the link (`remote-keys`).
    pub link_dir: PathBuf,
}

fn connect(
    remote: &Remote,
    read_timeout: Duration,
) -> Result<rustls::StreamOwned<rustls::ClientConnection, TcpStream>> {
    let addr = remote
        .address
        .to_socket_addrs()
        .with_context(|| format!("look up {}", remote.address))?
        .next()
        .ok_or_else(|| anyhow!("no address for {}", remote.address))?;
    let tcp = TcpStream::connect_timeout(&addr, Duration::from_secs(15))
        .with_context(|| format!("reach the GPU machine at {}", remote.address))?;
    tcp.set_read_timeout(Some(read_timeout))?;
    tcp.set_write_timeout(Some(Duration::from_secs(120)))?;
    let conn = rustls::ClientConnection::new(
        client_config(&remote.link_dir)?,
        ServerName::try_from(SERVER_NAME)?,
    )?;
    Ok(rustls::StreamOwned::new(conn, tcp))
}

fn read_error(reader: &mut impl Read, head: &Head) -> String {
    let mut body = String::new();
    let _ = reader
        .take(head.length().unwrap_or(0).min(64 << 10))
        .read_to_string(&mut body);
    serde_json::from_str::<Value>(&body)
        .ok()
        .and_then(|v| v["error"].as_str().map(str::to_string))
        .unwrap_or_else(|| head.first.clone())
}

#[derive(Debug, Clone, Deserialize, Serialize)]
pub struct Health {
    pub ok: bool,
    pub busy: bool,
    pub jobs: u64,
    pub model_tags: BTreeMap<String, String>,
    pub seconds_left: u64,
    /// "pending", "ready" or "failed" (`readiness`); absent from workers before checks existed.
    #[serde(default)]
    pub ready: Option<String>,
    #[serde(default)]
    pub checks: BTreeMap<String, String>,
}

/// Ask the worker whether it is up, over the same locked link.
pub fn health(remote: &Remote) -> Result<Health> {
    let mut tls = connect(remote, Duration::from_secs(20))?;
    write!(
        tls,
        "GET /health HTTP/1.1\r\nHost: {SERVER_NAME}\r\nConnection: close\r\n\r\n"
    )?;
    tls.flush()?;
    let mut reader = BufReader::new(tls);
    let head = read_head(&mut reader)?;
    if !head.first.contains(" 200 ") {
        bail!("GPU machine answered: {}", read_error(&mut reader, &head));
    }
    let mut body = String::new();
    reader
        .take(head.length()?.min(1 << 20))
        .read_to_string(&mut body)?;
    Ok(serde_json::from_str(&body)?)
}

/// Does the worker's tag name the same model file as ours? Only the engine build may differ.
pub fn same_model(manifest: &Manifest, model: &str, tag: &str) -> Result<bool> {
    let ours = manifest.model_tag(model)?;
    let model_part = ours.split_once('/').map(|(_, m)| m).unwrap_or(&ours);
    Ok(tag.starts_with(&format!("{}@", manifest.engine.name))
        && tag.ends_with(&format!("/{model_part}")))
}

/// Separate on the remote worker and store the package in the local cache, with the same checks
/// a local run makes: every stem at the expected rate and exactly the recording's length.
pub fn separate(
    manifest: &Manifest,
    req: &package::Request,
    remote: &Remote,
    mut progress: impl FnMut(&str, Value),
) -> Result<Package> {
    let started = Instant::now();
    let model = manifest.model(&req.model)?.clone();

    progress("hash", json!({}));
    let input_sha256 = engine::sha256_file(&req.input)?;
    let dir = package::package_dir(&req.cache, &input_sha256, &req.model);
    let meta_path = dir.join("package.json");
    let mut keep_beside = false;
    if meta_path.exists() {
        let pkg: Package = serde_json::from_str(&fs::read_to_string(&meta_path)?)?;
        if same_model(manifest, &req.model, &pkg.model_tag)? {
            if !req.force && pkg.stems.values().all(|file| dir.join(file).is_file()) {
                progress("cached", json!({ "dir": dir }));
                return Ok(pkg);
            }
            keep_beside = !req.force;
        }
    }

    progress("remote-check", json!({ "address": remote.address }));
    let h = health(remote)?;
    let tag = h
        .model_tags
        .get(&req.model)
        .ok_or_else(|| anyhow!("the GPU machine does not have model {}", req.model))?;
    if !same_model(manifest, &req.model, tag)? {
        bail!(
            "the GPU machine's model {tag} is not the pinned one; its stems would be labelled wrongly"
        );
    }

    // Our own decode says how long every stem must be.
    progress("decode", json!({}));
    let original = audio::decode(&req.input)?;
    let rate = manifest.engine.sample_rate;
    let frames = audio::converted_len(original.frames(), original.rate, rate);

    let work = req
        .cache
        .join(format!(".work-{input_sha256}-{}", req.model));
    if work.exists() {
        fs::remove_dir_all(&work)?;
    }
    let tmp_dir = work.join("package");
    fs::create_dir_all(&tmp_dir)?;

    let size = fs::metadata(&req.input)?.len();
    progress(
        "upload",
        json!({ "bytes": size, "address": remote.address }),
    );
    let ext = req
        .input
        .extension()
        .and_then(|e| e.to_str())
        .unwrap_or("m4a");
    // A GPU does a song in seconds, but the machine may first load the model.
    let mut tls = connect(remote, Duration::from_secs(15 * 60))?;
    write!(
        tls,
        "POST /separate?model={}&ext={} HTTP/1.1\r\nHost: {SERVER_NAME}\r\nContent-Type: application/octet-stream\r\nContent-Length: {size}\r\nConnection: close\r\n\r\n",
        req.model, ext
    )?;
    // If the worker stops reading early it has already said why; read that instead of the
    // broken pipe.
    let sent = std::io::copy(&mut fs::File::open(&req.input)?, &mut tls).and_then(|_| tls.flush());
    progress(
        "separate",
        json!({ "model": req.model, "backend": "remote", "seconds": original.seconds() }),
    );
    let mut reader = BufReader::new(tls);
    let head = match (read_head(&mut reader), sent) {
        (Ok(head), _) => head,
        (Err(_), Err(e)) => return Err(e).context("send the recording to the GPU machine"),
        (Err(e), Ok(())) => return Err(e).context("read the GPU machine's answer"),
    };
    if !head.first.contains(" 200 ") {
        bail!(
            "GPU machine could not separate: {}",
            read_error(&mut reader, &head)
        );
    }
    let len = head.length()?;
    if len > MAX_ANSWER {
        bail!("GPU machine's answer is too large ({len} bytes)");
    }
    progress("download", json!({ "bytes": len }));
    let received = unpack(&mut reader.take(len), &tmp_dir)?;

    progress("check", json!({}));
    let theirs: Package = serde_json::from_slice(
        &fs::read(tmp_dir.join("package.json")).context("the GPU machine sent no package.json")?,
    )?;
    if theirs.input_sha256 != input_sha256 {
        bail!("the GPU machine separated a different file");
    }
    if theirs.model_tag != *tag {
        bail!(
            "the GPU machine labelled the stems {}, expected {tag}",
            theirs.model_tag
        );
    }
    let mut stems = BTreeMap::new();
    for name in &model.stems {
        let file = format!("{name}.wav");
        if !received.contains(&file) {
            bail!("the GPU machine sent no {name} stem");
        }
        let pcm = audio::read_wav(&tmp_dir.join(&file))?;
        if pcm.rate != rate || pcm.frames() != frames {
            bail!(
                "stem {name} is {} frames at {} Hz, expected exactly {frames} at {rate} Hz; refusing a package that would drift",
                pcm.frames(),
                pcm.rate
            );
        }
        stems.insert(name.clone(), file);
    }
    for file in &received {
        if file != "package.json" && !stems.values().any(|s| s == file) {
            fs::remove_file(tmp_dir.join(file))?;
        }
    }

    let pkg = Package {
        input_sha256,
        model: req.model.clone(),
        model_tag: tag.clone(),
        input_rate: original.rate,
        input_frames: original.frames(),
        rate,
        frames,
        seconds: frames as f64 / f64::from(rate),
        start_offset_seconds: 0.0,
        stems,
        length_fix_frames: theirs.length_fix_frames,
        backend: format!("remote:{}", theirs.backend),
        seconds_taken: started.elapsed().as_secs_f64(),
    };
    fs::write(
        tmp_dir.join("package.json"),
        serde_json::to_string_pretty(&pkg)?,
    )?;
    package::swap_in(&dir, &tmp_dir, keep_beside)?;
    fs::remove_dir_all(&work)?;
    progress("stored", json!({ "dir": dir }));
    Ok(pkg)
}

/// Unpack the worker's tar into `dir`, taking only plain files with plain names, so a bad
/// answer cannot write anywhere else. Returns the file names.
fn unpack(r: &mut impl Read, dir: &Path) -> Result<Vec<String>> {
    let mut names = Vec::new();
    let mut archive = tar::Archive::new(r);
    for entry in archive.entries()? {
        let mut entry = entry?;
        if !entry.header().entry_type().is_file() {
            continue;
        }
        let path = entry.path()?.into_owned();
        let name = path
            .to_str()
            .filter(|n| {
                !n.is_empty()
                    && n.len() < 64
                    && n.chars()
                        .all(|c| c.is_ascii_alphanumeric() || matches!(c, '_' | '-' | '.'))
                    && !n.starts_with('.')
            })
            .ok_or_else(|| anyhow!("the GPU machine sent a file with an unusable name"))?
            .to_string();
        entry.unpack(dir.join(&name))?;
        names.push(name);
    }
    Ok(names)
}

/// A job board for tests of the link, with no tools: its songs would fail to download.
#[cfg(test)]
fn test_jobs(opts: &WorkerOptions) -> Arc<Jobs<MachineWork>> {
    let manifest = Arc::new(Manifest::parse(engine::BUILTIN_MANIFEST).unwrap());
    Jobs::start(
        MachineWork {
            manifest,
            work: opts.work.join("jobs"),
            models_dir: opts.models_dir.clone(),
            engine: opts.engine.clone(),
            backend: opts.backend.clone(),
            engine_version: opts.engine_version.clone(),
            lead_model: Default::default(),
            tools: youtube::Tools {
                ytdlp: opts.tools.ytdlp.clone(),
                deno: None,
            },
            lyrics_bin: opts.lyrics_bin.clone(),
            lyrics_models: Arc::default(),
            beat_models: Arc::default(),
            gpu: Arc::default(),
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
    fn a_worker_tag_must_name_the_pinned_model_file() {
        let m = Manifest::parse(engine::BUILTIN_MANIFEST).unwrap();
        let tag = worker_model_tag(&m, "htdemucs", Some("5cfb72a-cuda12")).unwrap();
        assert!(tag.starts_with("audio.cpp@5cfb72a-cuda12/htdemucs@"));
        assert!(same_model(&m, "htdemucs", &tag).unwrap());
        assert!(same_model(&m, "htdemucs", &m.model_tag("htdemucs").unwrap()).unwrap());
        assert!(!same_model(&m, "htdemucs", "audio.cpp@x/htdemucs@00000000").unwrap());
    }

    #[test]
    fn unpack_refuses_paths_that_leave_the_folder() {
        let dir = tempfile::tempdir().unwrap();
        let mut data = Vec::new();
        {
            let mut b = tar::Builder::new(&mut data);
            let mut h = tar::Header::new_gnu();
            h.set_size(2);
            h.set_mode(0o644);
            h.set_cksum();
            b.append_data(&mut h, "vocals.wav", &b"ok"[..]).unwrap();
            b.finish().unwrap();
        }
        assert_eq!(
            unpack(&mut &data[..], dir.path()).unwrap(),
            vec!["vocals.wav"]
        );

        let mut bad = Vec::new();
        {
            let mut b = tar::Builder::new(&mut bad);
            let mut h = tar::Header::new_gnu();
            h.set_size(2);
            h.set_mode(0o644);
            // Written straight into the header: the builder itself refuses "..".
            h.as_gnu_mut().unwrap().name[..12].copy_from_slice(b"../evil.wav\0");
            h.set_cksum();
            b.append(&h, &b"no"[..]).unwrap();
            b.finish().unwrap();
        }
        assert!(unpack(&mut &bad[..], dir.path()).is_err());
        assert!(!dir.path().parent().unwrap().join("evil.wav").exists());
    }

    /// The whole link on this machine: keys, worker, client. A stranger's keys are refused, and
    /// the worker's answers reach the client intact.
    #[test]
    fn a_worker_is_ready_once_every_check_is_done() {
        let checks = |values: &[&str]| values.iter().map(|v| v.to_string()).collect::<Vec<_>>();
        assert_eq!(readiness(&checks(&["ok", "pending"])), "pending");
        assert_eq!(readiness(&checks(&["failed: x", "pending"])), "pending");
        assert_eq!(readiness(&checks(&["ok", "failed: no route"])), "failed");
        assert_eq!(readiness(&checks(&["ok", "ok"])), "ready");
        assert_eq!(readiness(&checks(&[])), "ready");
        assert_eq!(start_checks(true).len(), 5);
        assert!(!start_checks(false).contains_key("youtube"));
        assert_eq!(check_result(&Ok(())), "ok");
        assert_eq!(check_result(&Err("refused".into())), "failed: refused");
    }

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

    #[test]
    fn only_this_computers_keys_open_the_link() {
        let keys = make_link_keys().unwrap();
        let dir = tempfile::tempdir().unwrap();
        let link = dir.path().join("link");
        write_client_end(&link, &keys).unwrap();

        let listener = TcpListener::bind("127.0.0.1:0").unwrap();
        let address = listener.local_addr().unwrap().to_string();
        let config = server_config(
            keys.ca.as_bytes(),
            keys.server_cert.as_bytes(),
            keys.server_key.as_bytes(),
        )
        .unwrap();
        let now = Instant::now();
        let state = Arc::new(Mutex::new(WorkerState {
            started: now,
            last_job: now,
            busy: false,
            jobs: 0,
            warmed: None,
            checks: BTreeMap::new(),
            text: None,
        }));
        let opts = Arc::new(WorkerOptions {
            room: None,
            port: 0,
            ca: vec![],
            cert: vec![],
            key: vec![],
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
                    let _ = handle(stream.unwrap(), config.clone(), &state, &opts, &m, &jobs);
                }
            });
        }

        let remote = Remote {
            address: address.clone(),
            link_dir: link,
        };
        let h = health(&remote).unwrap();
        assert!(h.ok && !h.busy);
        assert!(h.model_tags["htdemucs"].starts_with("audio.cpp@test/"));

        // The whole-song API answers over the same link.
        let ask = |method: &str, path: &str, body: &str| -> (String, Value) {
            let mut tls = connect(&remote, Duration::from_secs(20)).unwrap();
            write!(
                tls,
                "{method} {path} HTTP/1.1\r\nHost: {SERVER_NAME}\r\nContent-Length: {}\r\nConnection: close\r\n\r\n{body}",
                body.len()
            )
            .unwrap();
            tls.flush().unwrap();
            let mut reader = BufReader::new(tls);
            let head = read_head(&mut reader).unwrap();
            let mut text = String::new();
            reader.read_to_string(&mut text).unwrap();
            (
                head.first,
                serde_json::from_str(&text).unwrap_or(Value::Null),
            )
        };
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

        // A client cert from another key set is refused by the worker, even when the client
        // trusts the right authority.
        let stranger = make_link_keys().unwrap();
        let other = dir.path().join("other");
        write_client_end(
            &other,
            &LinkKeys {
                ca: keys.ca.clone(),
                ..stranger
            },
        )
        .unwrap();
        assert!(
            health(&Remote {
                address: address.clone(),
                link_dir: other
            })
            .is_err()
        );
        // And a client that trusts another authority will not talk to this worker.
        let third = dir.path().join("third");
        write_client_end(&third, &make_link_keys().unwrap()).unwrap();
        assert!(
            health(&Remote {
                address,
                link_dir: third
            })
            .is_err()
        );
    }
}

#[cfg(all(test, unix))]
mod end_to_end {
    use super::*;

    /// A song goes to a worker (with the test stand-in for audio.cpp) and comes back as a package
    /// in the local cache, checked and labelled with the worker's engine build.
    #[test]
    fn a_song_separated_remotely_lands_in_the_cache_like_a_local_one() {
        let (dir, manifest, req, in_frames) = package::tests::setup(3);
        let keys = make_link_keys().unwrap();
        let link = dir.path().join("link");
        write_client_end(&link, &keys).unwrap();
        let listener = TcpListener::bind("127.0.0.1:0").unwrap();
        let address = listener.local_addr().unwrap().to_string();
        let config = server_config(
            keys.ca.as_bytes(),
            keys.server_cert.as_bytes(),
            keys.server_key.as_bytes(),
        )
        .unwrap();
        let manifest = Arc::new(manifest);
        let now = Instant::now();
        let state = Arc::new(Mutex::new(WorkerState {
            started: now,
            last_job: now,
            busy: false,
            jobs: 0,
            warmed: None,
            checks: BTreeMap::new(),
            text: None,
        }));
        let opts = Arc::new(WorkerOptions {
            room: None,
            port: 0,
            ca: vec![],
            cert: vec![],
            key: vec![],
            work: dir.path().join("worker"),
            models_dir: req.models_dir.clone(),
            engine: req.engine.clone(),
            backend: "cuda".into(),
            engine_version: Some("abc1234-cuda12".into()),
            max_seconds: 600,
            idle_seconds: 600,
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
            let (state, opts, manifest) = (state.clone(), opts.clone(), manifest.clone());
            let jobs = test_jobs(&opts);
            std::thread::spawn(move || {
                for stream in listener.incoming() {
                    if let Err(e) = handle(
                        stream.unwrap(),
                        config.clone(),
                        &state,
                        &opts,
                        &manifest,
                        &jobs,
                    ) {
                        eprintln!("worker: {e:#}");
                    }
                }
            });
        }
        let remote = Remote {
            address,
            link_dir: link,
        };
        let pkg = separate(&manifest, &req, &remote, |_, _| {}).unwrap();
        assert_eq!(pkg.input_frames, in_frames);
        assert_eq!(pkg.frames, audio::converted_len(in_frames, 48_000, 44_100));
        assert!(
            pkg.model_tag
                .starts_with("audio.cpp@abc1234-cuda12/htdemucs6@")
        );
        assert_eq!(pkg.backend, "remote:cuda");
        assert_eq!(pkg.length_fix_frames["vocals"], 3);
        let dir_out = package::package_dir(&req.cache, &pkg.input_sha256, &req.model);
        for file in pkg.stems.values() {
            assert_eq!(
                audio::read_wav(&dir_out.join(file)).unwrap().frames(),
                pkg.frames
            );
        }
        assert_eq!(state.lock().unwrap().jobs, 1);
        // The worker keeps nothing once the stems are sent.
        assert!(
            fs::read_dir(opts.work.join("cache"))
                .unwrap()
                .all(|e| fs::read_dir(e.unwrap().path()).unwrap().next().is_none())
        );
        // Asked again, the cache answers and the worker is not used.
        let again = separate(&manifest, &req, &remote, |_, _| {}).unwrap();
        assert_eq!(again, pkg);
        assert_eq!(state.lock().unwrap().jobs, 1);
    }
}
