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
use crate::package::{self, Package};

/// The name in the worker's certificate. The client connects to an address but checks this name,
/// so the certificate never needs the rented machine's address, which is unknown when it is made.
pub const SERVER_NAME: &str = "songbird-gpu";

/// Largest recording the worker accepts. A 10-minute M4A is about 10 MB; this leaves room for
/// WAV or FLAC originals without letting a stray request fill the disk.
const MAX_UPLOAD: u64 = 512 << 20;

/// Largest answer the client reads: four 16-bit stereo stems of a 20-minute song are about 850 MB.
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
    write!(
        w,
        "HTTP/1.1 {status}\r\nContent-Type: {content_type}\r\nContent-Length: {len}\r\nConnection: close\r\n\r\n"
    )?;
    Ok(())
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
    let config = server_config(&opts.ca, &opts.cert, &opts.key)?;
    let listener = TcpListener::bind(("0.0.0.0", opts.port))
        .with_context(|| format!("listen on port {}", opts.port))?;
    fs::create_dir_all(&opts.work)?;
    let now = Instant::now();
    let state = Arc::new(Mutex::new(WorkerState {
        started: now,
        last_job: now,
        busy: false,
        jobs: 0,
    }));
    let emit = Arc::new(emit);
    let opts = Arc::new(opts);
    let manifest = Arc::new(manifest);
    emit(json!({ "event": "progress", "stage": "listening", "port": opts.port }));

    // Connections are taken on their own thread; this one only watches the clock.
    {
        let (state, opts, manifest, emit) =
            (state.clone(), opts.clone(), manifest.clone(), emit.clone());
        std::thread::spawn(move || {
            for stream in listener.incoming() {
                let Ok(stream) = stream else { continue };
                let (state, opts, manifest, emit, config) = (
                    state.clone(),
                    opts.clone(),
                    manifest.clone(),
                    emit.clone(),
                    config.clone(),
                );
                std::thread::spawn(move || {
                    if let Err(e) = handle(stream, config, &state, &opts, &manifest) {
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
        if let Some(stop) = should_stop(
            s.started.elapsed(),
            s.last_job.elapsed(),
            s.busy,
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
) -> Result<()> {
    stream.set_read_timeout(Some(Duration::from_secs(120)))?;
    stream.set_write_timeout(Some(Duration::from_secs(120)))?;
    let conn = rustls::ServerConnection::new(config)?;
    let tls = rustls::StreamOwned::new(conn, stream);
    let mut reader = BufReader::new(tls);
    let head = read_head(&mut reader)?;
    let mut parts = head.first.split_whitespace();
    let (method, target) = (parts.next().unwrap_or(""), parts.next().unwrap_or(""));
    let (path, query) = target.split_once('?').unwrap_or((target, ""));
    let query: BTreeMap<&str, &str> = query
        .split('&')
        .filter_map(|kv| kv.split_once('='))
        .collect();

    match (method, path) {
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
            let result = separate_job(&mut reader, len, &model, &ext, opts, manifest);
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
        }));
        let opts = Arc::new(WorkerOptions {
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
        });
        {
            let (state, opts) = (state.clone(), opts.clone());
            let m = Manifest::parse(engine::BUILTIN_MANIFEST).unwrap();
            std::thread::spawn(move || {
                for stream in listener.incoming().take(3) {
                    let _ = handle(stream.unwrap(), config.clone(), &state, &opts, &m);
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
        }));
        let opts = Arc::new(WorkerOptions {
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
        });
        {
            let (state, opts, manifest) = (state.clone(), opts.clone(), manifest.clone());
            std::thread::spawn(move || {
                for stream in listener.incoming() {
                    if let Err(e) =
                        handle(stream.unwrap(), config.clone(), &state, &opts, &manifest)
                    {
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
                .starts_with("audio.cpp@abc1234-cuda12/htdemucs@")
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
