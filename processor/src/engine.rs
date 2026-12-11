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
    /// Small text models that pick song facts on the rented GPU (text_model.rs), by id.
    #[serde(default)]
    pub text_models: BTreeMap<String, TextModelInfo>,
}

/// A text model llama.cpp's server runs (engine.toml, `[text_models]`).
#[derive(Debug, Deserialize, Clone)]
pub struct TextModelInfo {
    pub label: String,
    /// The GGUF's name in the models folder.
    pub file: String,
    pub url: String,
    pub sha256: String,
    pub license: String,
    /// Context size in tokens (`llama-server --ctx-size`).
    pub context: u32,
    /// Merged into every chat request: settings this model needs, such as turning thinking off.
    #[serde(default)]
    pub request: serde_json::Map<String, serde_json::Value>,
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
    /// RoFormer passes to run when the caller does not ask for a number (audio.cpp's
    /// `num_overlap`); the package's own default when unset.
    #[serde(default)]
    pub overlap: Option<u32>,
    /// Set when no GGUF is published: `url` and `sha256` then name the source checkpoint, which
    /// `audiocpp_gguf` turns into `file` on the machine (install_model_with).
    #[serde(default)]
    pub convert: Option<Convert>,
}

/// How a checkpoint becomes the GGUF that audio.cpp runs.
#[derive(Debug, Deserialize, Clone)]
pub struct Convert {
    /// `audiocpp_gguf --type`, such as `q8_0`.
    pub quant: String,
    /// sha256 of the GGUF it makes: the same engine and inputs always give the same file.
    pub sha256: String,
    /// The model's config.json, byte for byte, since audiocpp_gguf embeds it in the GGUF.
    pub config: String,
}

impl ModelInfo {
    /// The hash the installed `file` must have.
    pub fn file_sha256(&self) -> &str {
        self.convert.as_ref().map_or(&self.sha256, |c| &c.sha256)
    }
}

fn is_sha256(s: &str) -> bool {
    s.len() == 64 && s.chars().all(|c| c.is_ascii_hexdigit())
}

/// The manifest compiled into the binary, so a release always knows its own pins.
pub const BUILTIN_MANIFEST: &str = include_str!("../engine.toml");

impl Manifest {
    pub fn parse(text: &str) -> Result<Self> {
        let m: Manifest = toml::from_str(text).context("parse engine.toml")?;
        for (id, model) in &m.models {
            if !is_sha256(&model.sha256) {
                bail!("model {id}: sha256 must be 64 hex characters");
            }
            if let Some(c) = &model.convert {
                if !is_sha256(&c.sha256) {
                    bail!("model {id}: convert.sha256 must be 64 hex characters");
                }
                serde_json::from_str::<serde_json::Value>(&c.config)
                    .with_context(|| format!("model {id}: convert.config is not JSON"))?;
            }
            if model.stems.is_empty() {
                bail!("model {id}: no stems listed");
            }
        }
        for (id, model) in &m.text_models {
            if !is_sha256(&model.sha256) {
                bail!("text model {id}: sha256 must be 64 hex characters");
            }
            if model.context < 1024 {
                bail!("text model {id}: context must be at least 1024 tokens");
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

    pub fn text_model(&self, id: &str) -> Result<&TextModelInfo> {
        self.text_models.get(id).ok_or_else(|| {
            anyhow!(
                "unknown text model {id}; known: {}",
                self.text_models
                    .keys()
                    .cloned()
                    .collect::<Vec<_>>()
                    .join(", ")
            )
        })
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
    /// (src/worker.rs): the model part stays, so the model file is still checked.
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
    if got != model.file_sha256() {
        bail!(
            "{} has hash {got}, expected {}; delete it and run install again",
            path.display(),
            model.file_sha256()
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
    install_model_with(models_dir, model, None, progress)
}

/// The same, for any model: one with `convert` needs audio.cpp's `audiocpp_gguf`, found next to
/// the given `audiocpp_cli`. Its checkpoint is downloaded and checked, converted beside the final
/// file, checked again, and deleted.
pub fn install_model_with(
    models_dir: &Path,
    model: &ModelInfo,
    cli: Option<&Path>,
    progress: impl FnMut(u64, Option<u64>),
) -> Result<PathBuf> {
    if let Some(p) = installed_model(models_dir, model)? {
        return Ok(p);
    }
    let path = models_dir.join(&model.file);
    let Some(convert) = &model.convert else {
        download_checked(&model.url, &model.sha256, &path, progress)?;
        return Ok(path);
    };
    let tool = gguf_tool(&find_cli(cli)?);
    let top = models_dir.join(format!(".convert-{}", model.file));
    if top.exists() {
        fs::remove_dir_all(&top)?;
    }
    // audiocpp_gguf writes this folder's name and the checkpoint's file name into the GGUF, so
    // both stay the same everywhere and the result's hash can be pinned.
    let work = top.join("model");
    fs::create_dir_all(&work)?;
    let source = work.join("source.ckpt");
    download_checked(&model.url, &model.sha256, &source, progress)?;
    let made = convert_checkpoint(model, convert, &source, &work, &tool);
    let result = made.and_then(|made| Ok(fs::rename(made, &path)?));
    fs::remove_dir_all(&top).ok();
    result.map(|()| path)
}

/// Runs `audiocpp_gguf` on a downloaded checkpoint in `work` and checks the GGUF it makes.
fn convert_checkpoint(
    model: &ModelInfo,
    convert: &Convert,
    source: &Path,
    work: &Path,
    tool: &Path,
) -> Result<PathBuf> {
    fs::write(work.join("config.json"), &convert.config)?;
    let made = work.join("model.gguf");
    let args: Vec<String> = vec![
        "--input".into(),
        format!("weights={}", source.display()),
        "--root".into(),
        work.display().to_string(),
        "--family".into(),
        model.family.clone(),
        "--output".into(),
        made.display().to_string(),
        "--type".into(),
        convert.quant.clone(),
    ];
    run_tool(tool, &args)?;
    let got = sha256_file(&made)?;
    if got != convert.sha256 {
        bail!(
            "converting {} made a file with hash {got}, expected {}",
            model.file,
            convert.sha256
        );
    }
    Ok(made)
}

/// `audiocpp_gguf`, which audio.cpp's release archives and images put beside `audiocpp_cli`.
pub fn gguf_tool(cli: &Path) -> PathBuf {
    cli.with_file_name(if cfg!(windows) {
        "audiocpp_gguf.exe"
    } else {
        "audiocpp_gguf"
    })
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
    if let Some(n) = overlap.or(model.overlap)
        && model.family.ends_with("roformer")
    {
        args.push("--session-option".into());
        args.push(format!("{}.num_overlap={n}", model.family));
    }
    args
}

pub fn run_cli(cli: &Path, args: &[String]) -> Result<()> {
    run_tool(cli, args)
}

/// Runs one of audio.cpp's programs and fails with its output when it does.
fn run_tool(exe: &Path, args: &[String]) -> Result<()> {
    let out = Command::new(exe)
        .args(args)
        .output()
        .with_context(|| format!("start {}", exe.display()))?;
    if !out.status.success() {
        bail!(
            "{} failed ({}):\n{}\n{}",
            exe.file_name().unwrap_or_default().to_string_lossy(),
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
            if model.convert.is_some() {
                // A checkpoint from its own repository, pinned to one revision.
                assert!(model.url.contains("/resolve/") && model.url.ends_with(".ckpt"));
                continue;
            }
            // Pinned to one revision of the GGUF repository, never to a branch.
            let revision = model
                .url
                .split("/resolve/")
                .nth(1)
                .and_then(|rest| rest.split('/').next())
                .unwrap_or_default();
            assert!(
                revision.len() == 40 && revision.bytes().all(|b| b.is_ascii_hexdigit()),
                "{} not pinned",
                model.file
            );
            assert!(model.url.ends_with(&model.file));
        }
        let karaoke = m.model("karaoke").unwrap();
        assert_eq!(karaoke.stems, ["vocals", "instrumental"]);
        assert_eq!(karaoke.license, "GPL-3.0");
        assert_eq!(
            karaoke.file_sha256(),
            &karaoke.convert.as_ref().unwrap().sha256
        );
        let sw = m.model(crate::package::SW_MODEL).unwrap();
        assert_eq!(sw.family, "bs_roformer");
        assert_eq!(
            sw.stems,
            ["vocals", "drums", "bass", "other", "guitar", "piano"]
        );
        assert_eq!(
            m.model_tag("htdemucs").unwrap(),
            "audio.cpp@v0.9.8/htdemucs@b0f532ac"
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

    /// A stand-in for audiocpp_gguf that writes `bytes` to its --output and keeps its arguments.
    #[cfg(unix)]
    fn fake_gguf(dir: &Path, bytes: &str) -> PathBuf {
        use std::os::unix::fs::PermissionsExt;
        let tool = dir.join("audiocpp_gguf");
        let script = format!(
            "#!/bin/sh\necho \"$@\" > \"{}\"\nwhile [ $# -gt 0 ]; do [ \"$1\" = --output ] && printf '{bytes}' > \"$2\"; shift; done\n",
            dir.join("args.txt").display()
        );
        fs::write(&tool, script).unwrap();
        fs::set_permissions(&tool, fs::Permissions::from_mode(0o755)).unwrap();
        tool
    }

    #[cfg(unix)]
    #[test]
    fn a_checkpoint_is_converted_and_its_result_checked() {
        let dir = tempfile::tempdir().unwrap();
        let m = Manifest::parse(BUILTIN_MANIFEST).unwrap();
        let model = m.model("karaoke").unwrap();
        let mut convert = model.convert.clone().unwrap();
        convert.sha256 = hex::encode(Sha256::digest(b"gguf"));
        let source = dir.path().join("source.ckpt");
        fs::write(&source, b"ckpt").unwrap();
        let tool = fake_gguf(dir.path(), "gguf");
        let made = convert_checkpoint(model, &convert, &source, dir.path(), &tool).unwrap();
        assert_eq!(fs::read(&made).unwrap(), b"gguf");
        // The config goes beside it byte for byte, and the tool is told the family and type.
        assert_eq!(
            fs::read_to_string(dir.path().join("config.json")).unwrap(),
            convert.config
        );
        let args = fs::read_to_string(dir.path().join("args.txt")).unwrap();
        assert!(args.contains("--family bs_roformer") && args.contains("--type q8_0"));
        assert!(args.contains(&format!("weights={}", source.display())));
        // A different result is refused.
        let tool = fake_gguf(dir.path(), "other");
        assert!(convert_checkpoint(model, &convert, &source, dir.path(), &tool).is_err());
    }

    #[test]
    fn the_karaoke_model_runs_two_passes_unless_asked() {
        let m = Manifest::parse(BUILTIN_MANIFEST).unwrap();
        let p = Path::new("x");
        let karaoke = m.model("karaoke").unwrap();
        let a = sep_args(karaoke, p, p, p, "vulkan", None);
        assert!(a.contains(&"bs_roformer.num_overlap=2".to_string()));
        let b = sep_args(karaoke, p, p, p, "vulkan", Some(4));
        assert!(b.contains(&"bs_roformer.num_overlap=4".to_string()));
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
