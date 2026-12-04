//! The pinned engine manifest (`engine.toml`), model downloads, and running `audiocpp_cli`.

use std::collections::BTreeMap;
use std::fs;
use std::io::{Read, Write};
use std::path::{Path, PathBuf};
use std::process::Command;

use anyhow::{Context, Result, anyhow, bail};
use serde::Deserialize;
use sha2::{Digest, Sha256};

#[derive(Debug, Deserialize)]
pub struct Manifest {
    pub engine: EngineInfo,
    pub models: BTreeMap<String, ModelInfo>,
    /// Helper programs fetched into the tools folder (tools.rs).
    pub tools: crate::tools::ToolPins,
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

    /// The name recorded in each song package (ModelSet.separation in src/lib/core/updates/version.ts):
    /// engine version, model id and the first 8 hex of its hash, so any change to either is seen.
    pub fn model_tag(&self, id: &str) -> Result<String> {
        self.model_tag_on(id, &self.engine.version)
    }

    /// The same tag for another build of the engine, such as the CUDA build a GPU machine runs
    /// (src/remote.rs): the model part stays, so the model file is still checked.
    pub fn model_tag_on(&self, id: &str, engine_version: &str) -> Result<String> {
        let m = self.model(id)?;
        Ok(format!(
            "{}@{}/{}@{}",
            self.engine.name,
            engine_version,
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
    progress: impl FnMut(u64, Option<u64>),
) -> Result<PathBuf> {
    if let Some(p) = installed_model(models_dir, model)? {
        return Ok(p);
    }
    let path = models_dir.join(&model.file);
    download_checked(&model.url, &model.sha256, &path, progress)?;
    Ok(path)
}

/// Downloads `url` to `path`, checking its SHA-256 before the file takes its final name, so a
/// half or wrong download never sits where a good one is expected.
pub fn download_checked(
    url: &str,
    sha256: &str,
    path: &Path,
    mut progress: impl FnMut(u64, Option<u64>),
) -> Result<()> {
    if let Some(dir) = path.parent() {
        fs::create_dir_all(dir)?;
    }
    let name = path
        .file_name()
        .map(|n| n.to_string_lossy().to_string())
        .unwrap_or_default();
    let part = path.with_file_name(format!("{name}.part"));
    let resp = ureq::get(url)
        .call()
        .with_context(|| format!("download {url}"))?;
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
    drop(out);
    let got = hex::encode(h.finalize());
    if !got.eq_ignore_ascii_case(sha256) {
        let _ = fs::remove_file(&part);
        bail!("download of {name} has hash {got}, expected {sha256}");
    }
    fs::rename(&part, path)?;
    Ok(())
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
