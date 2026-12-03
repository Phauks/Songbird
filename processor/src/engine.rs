//! The pinned engine manifest (`engine.toml`), model downloads, and running `audiocpp_cli`.

use std::collections::BTreeMap;
use std::fs;
use std::io::{Read, Write};
use std::path::{Path, PathBuf};
use std::process::Command;

use anyhow::{Context, Result, anyhow, bail};
use serde::{Deserialize, Serialize};
use sha2::{Digest, Sha256};

#[derive(Debug, Deserialize)]
pub struct Manifest {
    pub engine: EngineInfo,
    pub models: BTreeMap<String, ModelInfo>,
}

#[derive(Debug, Deserialize)]
pub struct EngineInfo {
    pub name: String,
    pub version: String,
    pub commit: String,
    pub sample_rate: u32,
}

#[derive(Debug, Deserialize, Clone)]
pub struct ModelInfo {
    pub label: String,
    pub family: String,
    pub file: String,
    pub url: String,
    pub sha256: String,
    pub license: String,
    pub stems: Vec<String>,
}

/// The manifest compiled into the binary, so a release always knows its own pins.
pub const BUILTIN_MANIFEST: &str = include_str!("../engine.toml");

impl Manifest {
    pub fn parse(text: &str) -> Result<Self> {
        let m: Manifest = toml::from_str(text).context("parse engine.toml")?;
        for (id, model) in &m.models {
            if model.sha256.len() != 64 || !model.sha256.chars().all(|c| c.is_ascii_hexdigit()) {
                bail!("model {id}: sha256 must be 64 hex characters");
            }
            if model.stems.is_empty() {
                bail!("model {id}: no stems listed");
            }
        }
        Ok(m)
    }

    pub fn load(path: Option<&Path>) -> Result<Self> {
        match path {
            Some(p) => Self::parse(
                &fs::read_to_string(p).with_context(|| format!("read {}", p.display()))?,
            ),
            None => Self::parse(BUILTIN_MANIFEST),
        }
    }

    pub fn model(&self, id: &str) -> Result<&ModelInfo> {
        self.models.get(id).ok_or_else(|| {
            anyhow!(
                "unknown model {id}; known: {}",
                self.models.keys().cloned().collect::<Vec<_>>().join(", ")
            )
        })
    }

    /// The name recorded in each song package (ModelSet.separation in src/lib/core/version.ts):
    /// engine version, model id and the first 8 hex of its hash, so any change to either is seen.
    pub fn model_tag(&self, id: &str) -> Result<String> {
        let m = self.model(id)?;
        Ok(format!(
            "{}@{}/{}@{}",
            self.engine.name,
            self.engine.version,
            id,
            &m.sha256[..8]
        ))
    }
}

pub fn sha256_file(path: &Path) -> Result<String> {
    let mut f = fs::File::open(path).with_context(|| format!("open {}", path.display()))?;
    let mut h = Sha256::new();
    let mut buf = vec![0u8; 1 << 20];
    loop {
        let n = f.read(&mut buf)?;
        if n == 0 {
            break;
        }
        h.update(&buf[..n]);
    }
    Ok(hex::encode(h.finalize()))
}

/// Path of a model inside the models folder, if it is there and its hash matches.
pub fn installed_model(models_dir: &Path, model: &ModelInfo) -> Result<Option<PathBuf>> {
    let path = models_dir.join(&model.file);
    if !path.exists() {
        return Ok(None);
    }
    let got = sha256_file(&path)?;
    if got != model.sha256 {
        bail!(
            "{} has hash {got}, expected {}; delete it and run install again",
            path.display(),
            model.sha256
        );
    }
    Ok(Some(path))
}

/// Download a model to `models_dir`, checking its hash before it takes the final name.
pub fn install_model(
    models_dir: &Path,
    model: &ModelInfo,
    mut progress: impl FnMut(u64, Option<u64>),
) -> Result<PathBuf> {
    if let Some(p) = installed_model(models_dir, model)? {
        return Ok(p);
    }
    fs::create_dir_all(models_dir)?;
    let part = models_dir.join(format!("{}.part", model.file));
    let resp = ureq::get(&model.url)
        .call()
        .with_context(|| format!("download {}", model.url))?;
    let total = resp
        .headers()
        .get("content-length")
        .and_then(|v| v.to_str().ok())
        .and_then(|v| v.parse().ok());
    let mut reader = resp.into_body().into_reader();
    let mut out = fs::File::create(&part)?;
    let mut h = Sha256::new();
    let mut buf = vec![0u8; 1 << 20];
    let mut done = 0u64;
    loop {
        let n = reader.read(&mut buf)?;
        if n == 0 {
            break;
        }
        h.update(&buf[..n]);
        out.write_all(&buf[..n])?;
        done += n as u64;
        progress(done, total);
    }
    out.flush()?;
    let got = hex::encode(h.finalize());
    if got != model.sha256 {
        let _ = fs::remove_file(&part);
        bail!(
            "download of {} has hash {got}, expected {}",
            model.file,
            model.sha256
        );
    }
    let path = models_dir.join(&model.file);
    fs::rename(&part, &path)?;
    Ok(path)
}

/// Where `audiocpp_cli` is: the given path, `$SONGBIRD_AUDIOCPP`, or the PATH.
pub fn find_cli(explicit: Option<&Path>) -> Result<PathBuf> {
    if let Some(p) = explicit {
        return Ok(p.to_path_buf());
    }
    if let Some(p) = std::env::var_os("SONGBIRD_AUDIOCPP") {
        return Ok(PathBuf::from(p));
    }
    let exe = if cfg!(windows) {
        "audiocpp_cli.exe"
    } else {
        "audiocpp_cli"
    };
    std::env::var_os("PATH")
        .and_then(|paths| {
            std::env::split_paths(&paths)
                .map(|d| d.join(exe))
                .find(|p| p.is_file())
        })
        .ok_or_else(|| {
            anyhow!(
                "audiocpp_cli not found; pass --engine, set SONGBIRD_AUDIOCPP, or add it to PATH"
            )
        })
}

/// The audiocpp_cli arguments for one separation (audio.cpp docs/audio_tools.md, "Mel-Band
/// RoFormer", "BS-RoFormer" and "HTDemucs"). Float output so loud songs do not clip.
pub fn sep_args(
    model: &ModelInfo,
    model_path: &Path,
    input: &Path,
    out_dir: &Path,
    backend: &str,
    overlap: Option<u32>,
) -> Vec<String> {
    let mut args = vec![
        "--task".into(),
        "sep".into(),
        "--family".into(),
        model.family.clone(),
        "--model".into(),
        model_path.display().to_string(),
        "--backend".into(),
        backend.into(),
        "--audio".into(),
        input.display().to_string(),
        "--out-dir".into(),
        out_dir.display().to_string(),
        "--out-format".into(),
        "float32".into(),
    ];
    if let Some(n) = overlap
        && model.family.ends_with("roformer")
    {
        args.push("--session-option".into());
        args.push(format!("{}.num_overlap={n}", model.family));
    }
    args
}

pub fn run_cli(cli: &Path, args: &[String]) -> Result<()> {
    let out = Command::new(cli)
        .args(args)
        .output()
        .with_context(|| format!("start {}", cli.display()))?;
    if !out.status.success() {
        bail!(
            "audiocpp_cli failed ({}):\n{}\n{}",
            out.status,
            String::from_utf8_lossy(&out.stdout).trim_end(),
            String::from_utf8_lossy(&out.stderr).trim_end()
        );
    }
    Ok(())
}

/// An `audiocpp_server` to separate on instead of the local `audiocpp_cli`: a rented GPU, or a
/// computer with a GPU on the home network. Optional and off by default (Trevor, 2026-12-03:
/// "I don't mind not being local if it allows for super cheap hardware options").
#[derive(Debug, Clone)]
pub struct Remote {
    /// Base URL, for example `http://192.168.1.20:8080`.
    pub url: String,
    /// Model id the server was started with; audio.cpp uses the family name unless told otherwise.
    pub model_id: String,
    /// Sent as `Authorization: Bearer <token>`. audio.cpp's server has no authentication of its own
    /// (audio.cpp app/server/api.md), so a server off the home network must sit behind a gateway
    /// that checks this, such as a Runpod endpoint.
    pub token: Option<String>,
}

/// What one remote run cost in transfer and time, for the spike's numbers and the progress line.
#[derive(Debug, Clone, Serialize)]
pub struct RemoteRun {
    pub engine_git: String,
    pub bytes_sent: usize,
    pub bytes_received: usize,
    pub seconds: f64,
}

#[derive(Deserialize)]
struct Health {
    #[serde(default)]
    git: String,
}

#[derive(Deserialize)]
struct NamedAudio {
    id: String,
    /// Base64 of a 16-bit PCM WAV (audio.cpp app/server/server_protocol.cpp).
    audio: String,
}

#[derive(Deserialize)]
struct TaskResult {
    #[serde(default)]
    named_audio_outputs: Vec<NamedAudio>,
}

/// Check that a remote server runs the pinned engine. Its model file cannot be hashed from here,
/// so the commit is the strongest check available; a mismatch would mislabel the package.
pub fn check_remote(remote: &Remote, manifest: &Manifest) -> Result<String> {
    let url = format!("{}/health", remote.url.trim_end_matches('/'));
    let mut req = ureq::get(&url);
    if let Some(t) = &remote.token {
        req = req.header("Authorization", &format!("Bearer {t}"));
    }
    let mut resp = req.call().with_context(|| format!("reach {url}"))?;
    let health: Health = serde_json::from_str(&resp.body_mut().read_to_string()?)
        .context("read the remote server's /health")?;
    if health.git.is_empty() || !manifest.engine.commit.starts_with(&health.git) {
        bail!(
            "remote server runs audio.cpp commit {:?}, but engine.toml pins {} ({}); stems would be labelled with the wrong engine",
            health.git,
            manifest.engine.version,
            &manifest.engine.commit[..8]
        );
    }
    Ok(health.git)
}

/// Send one WAV to the remote server's generic task route and write each returned stem to
/// `out_dir/<stem>.wav`, where `collect_stems` finds them just as it finds the CLI's files.
pub fn run_remote(
    remote: &Remote,
    engine_git: &str,
    input: &Path,
    out_dir: &Path,
) -> Result<RemoteRun> {
    use base64::Engine as _;
    let b64 = base64::engine::general_purpose::STANDARD;
    let started = std::time::Instant::now();
    let wav = fs::read(input)?;
    let body = serde_json::to_vec(&serde_json::json!({
        "model": remote.model_id,
        "request": { "audio_base64": b64.encode(&wav) },
    }))?;
    let url = format!("{}/v1/tasks/run", remote.url.trim_end_matches('/'));
    let mut req = ureq::post(&url).header("Content-Type", "application/json");
    if let Some(t) = &remote.token {
        req = req.header("Authorization", &format!("Bearer {t}"));
    }
    let mut resp = req
        .send(&body[..])
        .with_context(|| format!("separate on {url}"))?;
    // Four 16-bit stems of a long song in Base64 run to a few hundred MB.
    let text = resp
        .body_mut()
        .with_config()
        .limit(2 << 30)
        .read_to_string()?;
    let result: TaskResult =
        serde_json::from_str(&text).context("read the remote separation result")?;
    if result.named_audio_outputs.is_empty() {
        bail!("remote server returned no stems");
    }
    fs::create_dir_all(out_dir)?;
    for stem in &result.named_audio_outputs {
        let name: String = stem
            .id
            .chars()
            .filter(|c| c.is_ascii_alphanumeric() || *c == '_' || *c == '-')
            .collect();
        if name.is_empty() {
            bail!("remote stem has an unusable id {:?}", stem.id);
        }
        let bytes = b64
            .decode(stem.audio.as_bytes())
            .with_context(|| format!("decode remote stem {name}"))?;
        fs::write(out_dir.join(format!("{name}.wav")), bytes)?;
    }
    Ok(RemoteRun {
        engine_git: engine_git.to_string(),
        bytes_sent: body.len(),
        bytes_received: text.len(),
        seconds: started.elapsed().as_secs_f64(),
    })
}

/// Match the WAV files audio.cpp wrote to the stem names the manifest expects. audio.cpp names
/// files after the stem (`vocals.wav`, `instrumental.wav`, ...), sometimes with a prefix, so a
/// file matches a stem when its name without extension ends with that stem's name.
pub fn collect_stems(out_dir: &Path, stems: &[String]) -> Result<BTreeMap<String, PathBuf>> {
    let mut wavs: Vec<PathBuf> = fs::read_dir(out_dir)?
        .filter_map(|e| e.ok().map(|e| e.path()))
        .filter(|p| p.extension().is_some_and(|e| e.eq_ignore_ascii_case("wav")))
        .collect();
    wavs.sort();
    let mut found = BTreeMap::new();
    for stem in stems {
        let hit = wavs.iter().find(|p| {
            let name = p
                .file_stem()
                .and_then(|s| s.to_str())
                .unwrap_or("")
                .to_ascii_lowercase();
            name == *stem
                || name.ends_with(&format!("_{stem}"))
                || name.ends_with(&format!("-{stem}"))
                || name.ends_with(&format!(".{stem}"))
        });
        match hit {
            Some(p) => {
                found.insert(stem.clone(), p.clone());
            }
            None => bail!(
                "audio.cpp wrote no file for stem {stem}; it wrote: {}",
                wavs.iter()
                    .filter_map(|p| p.file_name()?.to_str())
                    .collect::<Vec<_>>()
                    .join(", ")
            ),
        }
    }
    Ok(found)
}

#[cfg(test)]
mod tests {
    use super::*;

    /// A one-thread stand-in for audiocpp_server: answers /health with `git`, and /v1/tasks/run
    /// with two stems. Returns its URL and the Authorization headers it saw.
    fn fake_server(git: &'static str) -> (String, std::sync::Arc<std::sync::Mutex<Vec<String>>>) {
        use std::io::{BufRead, BufReader};
        use std::net::TcpListener;
        let listener = TcpListener::bind("127.0.0.1:0").unwrap();
        let url = format!("http://{}", listener.local_addr().unwrap());
        let seen = std::sync::Arc::new(std::sync::Mutex::new(Vec::new()));
        let seen2 = seen.clone();
        std::thread::spawn(move || {
            for stream in listener.incoming() {
                let mut stream = stream.unwrap();
                let mut reader = BufReader::new(stream.try_clone().unwrap());
                let mut line = String::new();
                reader.read_line(&mut line).unwrap();
                let path = line.split_whitespace().nth(1).unwrap_or("").to_string();
                let mut len = 0usize;
                loop {
                    let mut h = String::new();
                    reader.read_line(&mut h).unwrap();
                    if h == "\r\n" || h.is_empty() {
                        break;
                    }
                    let lower = h.to_ascii_lowercase();
                    if let Some(v) = lower.strip_prefix("content-length:") {
                        len = v.trim().parse().unwrap();
                    }
                    if lower.starts_with("authorization:") {
                        seen2.lock().unwrap().push(h.trim().to_string());
                    }
                }
                let mut body = vec![0u8; len];
                reader.read_exact(&mut body).unwrap();
                let reply = if path == "/health" {
                    format!("{{\"status\":\"ok\",\"git\":\"{git}\"}}")
                } else {
                    use base64::Engine as _;
                    let req: serde_json::Value = serde_json::from_slice(&body).unwrap();
                    let wav = base64::engine::general_purpose::STANDARD
                        .decode(req["request"]["audio_base64"].as_str().unwrap())
                        .unwrap();
                    let b64 = base64::engine::general_purpose::STANDARD.encode(&wav);
                    format!(
                        "{{\"named_audio_outputs\":[{{\"id\":\"vocals\",\"audio\":\"{b64}\"}},{{\"id\":\"instrumental\",\"audio\":\"{b64}\"}}],\"timing\":null}}"
                    )
                };
                write!(
                    stream,
                    "HTTP/1.1 200 OK\r\nContent-Type: application/json\r\nContent-Length: {}\r\nConnection: close\r\n\r\n{reply}",
                    reply.len()
                )
                .unwrap();
            }
        });
        (url, seen)
    }

    #[test]
    fn remote_stems_land_where_collect_stems_finds_them() {
        let m = Manifest::parse(BUILTIN_MANIFEST).unwrap();
        let (url, seen) = fake_server("b913f2e");
        let remote = Remote {
            url,
            model_id: "htdemucs".into(),
            token: Some("secret".into()),
        };
        let git = check_remote(&remote, &m).unwrap();
        let dir = tempfile::tempdir().unwrap();
        let input = dir.path().join("mix.wav");
        fs::write(&input, b"RIFF-not-really-a-wav").unwrap();
        let run = run_remote(&remote, &git, &input, &dir.path().join("out")).unwrap();
        assert!(run.bytes_sent > 0 && run.bytes_received > 0);
        let found = collect_stems(
            &dir.path().join("out"),
            &["vocals".into(), "instrumental".into()],
        )
        .unwrap();
        assert_eq!(
            fs::read(&found["vocals"]).unwrap(),
            b"RIFF-not-really-a-wav"
        );
        let seen = seen.lock().unwrap();
        assert_eq!(seen.len(), 2);
        assert!(seen.iter().all(|h| h.ends_with("Bearer secret")));
    }

    #[test]
    fn a_remote_on_another_engine_is_refused() {
        let m = Manifest::parse(BUILTIN_MANIFEST).unwrap();
        let (url, _) = fake_server("1234abc");
        let remote = Remote {
            url,
            model_id: "htdemucs".into(),
            token: None,
        };
        let err = check_remote(&remote, &m).unwrap_err().to_string();
        assert!(err.contains("1234abc"), "{err}");
    }

    #[test]
    fn builtin_manifest_parses_and_pins_every_model() {
        let m = Manifest::parse(BUILTIN_MANIFEST).unwrap();
        assert_eq!(m.engine.sample_rate, 44_100);
        assert!(m.models.contains_key("htdemucs"));
        for model in m.models.values() {
            assert!(
                model
                    .url
                    .contains("/resolve/af8e30c95ed885d889cee2d4963c10204d6730bb/"),
                "{} not pinned",
                model.file
            );
            assert!(model.url.ends_with(&model.file));
        }
        assert_eq!(
            m.model_tag("htdemucs").unwrap(),
            "audio.cpp@v0.9.7/htdemucs@b0f532ac"
        );
    }

    #[test]
    fn rejects_a_bad_hash() {
        let bad = BUILTIN_MANIFEST.replacen("b0f532ac", "zzzz", 1);
        assert!(Manifest::parse(&bad).is_err());
    }

    #[test]
    fn a_tampered_model_is_refused() {
        let dir = tempfile::tempdir().unwrap();
        let m = Manifest::parse(BUILTIN_MANIFEST).unwrap();
        let model = m.model("htdemucs").unwrap();
        fs::write(dir.path().join(&model.file), b"not a model").unwrap();
        assert!(installed_model(dir.path(), model).is_err());
    }

    #[test]
    fn overlap_only_applies_to_roformers() {
        let m = Manifest::parse(BUILTIN_MANIFEST).unwrap();
        let p = Path::new("x");
        let mut rof = m.model("htdemucs").unwrap().clone();
        rof.family = "mel_band_roformer".into();
        let a = sep_args(&rof, p, p, p, "best", Some(2));
        assert!(a.contains(&"mel_band_roformer.num_overlap=2".to_string()));
        let d = sep_args(m.model("htdemucs").unwrap(), p, p, p, "best", Some(2));
        assert!(!d.iter().any(|s| s.contains("num_overlap")));
    }

    #[test]
    fn stems_are_matched_by_name() {
        let dir = tempfile::tempdir().unwrap();
        for f in ["song_vocals.wav", "song_instrumental.wav", "log.txt"] {
            fs::write(dir.path().join(f), b"").unwrap();
        }
        let got = collect_stems(dir.path(), &["vocals".into(), "instrumental".into()]).unwrap();
        assert!(got["vocals"].ends_with("song_vocals.wav"));
        assert!(collect_stems(dir.path(), &["drums".into()]).is_err());
    }
}
