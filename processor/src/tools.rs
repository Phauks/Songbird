//! Helper programs the GPU worker fetches into its data folder (`songbird-processor tools
//! install`, run when a rented machine starts): yt-dlp (song downloads), Deno (which yt-dlp needs
//! for YouTube) and audio.cpp's release, kept for `audiocpp_gguf` (it turns a checkpoint into a
//! GGUF; the engine itself is the CUDA build that CI adds to the bundle). The pins live in
//! `engine.toml`, `[tools]`.
//!
//! Layout:
//!
//! ```text
//! <dir>/yt-dlp/yt-dlp[.exe]
//! <dir>/deno/deno[.exe]
//! <dir>/audio.cpp/audiocpp_gguf[.exe]  (with its libraries and model_specs/)
//! <dir>/audio.cpp-cuda/audiocpp_cli    (the engine, packed by CI: worker-bundle.yml)
//! <dir>/llama.cpp/llama-server[.exe]   (fetched only once a machine is ready: text_model.rs)
//! <dir>/<name>/VERSION                 (what is installed there)
//! ```
//!
//! Deno and audio.cpp are pinned with SHA-256 and go into the worker bundle with the release.
//! yt-dlp follows its nightly channel, because YouTube changes break older versions: each machine
//! fetches the newest one when it starts, checked against the release's SHA2-256SUMS.

use std::collections::BTreeMap;
use std::fs;
use std::io::Read;
use std::path::{Path, PathBuf};
use std::process::Command;

use anyhow::{Context, Result, anyhow, bail};
use serde::{Deserialize, Serialize};

use crate::engine::download_checked;

#[derive(Debug, Deserialize, Clone)]
pub struct ToolPins {
    pub audiocpp: PinnedTool,
    pub deno: PinnedTool,
    pub ytdlp: YtdlpPin,
    /// llama.cpp's server, for the text model that picks song facts. Not in the bundle: fetched
    /// by [`install_llamacpp`] once a machine is ready.
    pub llamacpp: PinnedTool,
}

/// A program fetched at one version, per Rust target.
#[derive(Debug, Deserialize, Clone)]
pub struct PinnedTool {
    pub version: String,
    pub license: String,
    /// The program's name inside the archive, without `.exe`.
    pub program: String,
    /// Archive folders left out (audio.cpp ships test scripts we never run).
    #[serde(default)]
    pub skip: Vec<String>,
    /// The folder inside the archive that holds the program, when it is not at the top.
    #[serde(default)]
    pub inside: Option<String>,
    pub files: BTreeMap<String, PinnedFile>,
}

#[derive(Debug, Deserialize, Clone)]
pub struct PinnedFile {
    pub url: String,
    pub sha256: String,
}

#[derive(Debug, Deserialize, Clone)]
pub struct YtdlpPin {
    /// yt-dlp's release channel, for `--update-to`.
    pub channel: String,
    /// Base URL of the channel's newest release.
    pub release: String,
    /// The checksum file on that release.
    pub sums: String,
    pub license: String,
    /// Asset name per Rust target.
    pub files: BTreeMap<String, String>,
}

/// Where each program is (or will be) inside the tools folder.
#[derive(Debug, Clone, Serialize)]
pub struct ToolPaths {
    pub ytdlp: PathBuf,
    pub deno: PathBuf,
    pub audiocpp: PathBuf,
    pub llamacpp: PathBuf,
}

/// One program's state, reported when `tools install` finishes.
#[derive(Debug, Serialize)]
pub struct ToolState {
    pub id: &'static str,
    pub path: PathBuf,
    /// The installed version, if any.
    pub installed: Option<String>,
    /// The version this build wants; None for yt-dlp, which follows its channel.
    pub wanted: Option<String>,
}

const EXE: &str = if cfg!(windows) { ".exe" } else { "" };

/// The Rust target this program was built for, as engine.toml names them.
pub fn host_target() -> &'static str {
    match (std::env::consts::ARCH, std::env::consts::OS) {
        ("x86_64", "linux") => "x86_64-unknown-linux-gnu",
        ("aarch64", "linux") => "aarch64-unknown-linux-gnu",
        ("x86_64", "windows") => "x86_64-pc-windows-msvc",
        ("aarch64", "windows") => "aarch64-pc-windows-msvc",
        ("x86_64", "macos") => "x86_64-apple-darwin",
        ("aarch64", "macos") => "aarch64-apple-darwin",
        _ => "unknown",
    }
}

pub fn paths(dir: &Path, pins: &ToolPins) -> ToolPaths {
    ToolPaths {
        ytdlp: dir.join("yt-dlp").join(format!("yt-dlp{EXE}")),
        deno: dir.join("deno").join(format!("{}{EXE}", pins.deno.program)),
        audiocpp: dir
            .join("audio.cpp")
            .join(format!("{}{EXE}", pins.audiocpp.program)),
        llamacpp: dir
            .join("llama.cpp")
            .join(format!("{}{EXE}", pins.llamacpp.program)),
    }
}

fn version_file(program: &Path) -> PathBuf {
    program.with_file_name("VERSION")
}

/// The version recorded next to an installed program, if the program is there.
pub fn installed_version(program: &Path) -> Option<String> {
    if !program.is_file() {
        return None;
    }
    let text = fs::read_to_string(version_file(program)).ok()?;
    let text = text.trim();
    (!text.is_empty()).then(|| text.to_string())
}

pub fn status(dir: &Path, pins: &ToolPins) -> Vec<ToolState> {
    let p = paths(dir, pins);
    vec![
        ToolState {
            id: "yt-dlp",
            installed: installed_version(&p.ytdlp),
            wanted: None,
            path: p.ytdlp,
        },
        ToolState {
            id: "deno",
            installed: installed_version(&p.deno),
            wanted: Some(pins.deno.version.clone()),
            path: p.deno,
        },
        ToolState {
            id: "audio.cpp",
            installed: installed_version(&p.audiocpp),
            wanted: Some(pins.audiocpp.version.clone()),
            path: p.audiocpp,
        },
        ToolState {
            id: "llama.cpp",
            installed: installed_version(&p.llamacpp),
            wanted: Some(pins.llamacpp.version.clone()),
            path: p.llamacpp,
        },
    ]
}

/// Progress while installing: which program, bytes so far, total when known.
pub type Progress<'a> = &'a mut dyn FnMut(&str, u64, Option<u64>);

/// Installs whatever is missing or pinned at another version. Returns where each program is.
pub fn install(dir: &Path, pins: &ToolPins, progress: Progress) -> Result<ToolPaths> {
    let target = host_target();
    let p = paths(dir, pins);
    install_pinned(dir, "deno", &pins.deno, target, &p.deno, progress)?;
    install_pinned(
        dir,
        "audio.cpp",
        &pins.audiocpp,
        target,
        &p.audiocpp,
        progress,
    )?;
    if installed_version(&p.ytdlp).is_none() {
        install_ytdlp(&pins.ytdlp, target, &p.ytdlp, progress)?;
    }
    Ok(p)
}

/// Installs llama.cpp's server if it is missing, for the text model (text_model.rs). Kept out of
/// [`install`], so the worker bundle and a machine's start-up do not carry it.
pub fn install_llamacpp(dir: &Path, pins: &ToolPins, progress: Progress) -> Result<PathBuf> {
    let p = paths(dir, pins);
    install_pinned(
        dir,
        "llama.cpp",
        &pins.llamacpp,
        host_target(),
        &p.llamacpp,
        progress,
    )?;
    Ok(p.llamacpp)
}

fn install_pinned(
    dir: &Path,
    id: &str,
    pin: &PinnedTool,
    target: &str,
    program: &Path,
    progress: Progress,
) -> Result<()> {
    if installed_version(program).as_deref() == Some(pin.version.as_str()) {
        return Ok(());
    }
    let file = pin
        .files
        .get(target)
        .ok_or_else(|| anyhow!("{id} has no download for {target}"))?;
    let archive_name = file.url.rsplit('/').next().unwrap_or(id);
    let downloads = dir.join(".downloads");
    let archive = downloads.join(archive_name);
    download_checked(&file.url, &file.sha256, &archive, |done, total| {
        progress(id, done, total)
    })?;

    // Unpacked beside the old copy, then swapped in, so a failure leaves the old one working.
    let folder = program.parent().context("program folder")?;
    let folder_name = folder
        .file_name()
        .context("program folder name")?
        .to_string_lossy();
    let fresh = folder.with_file_name(format!("{folder_name}.new"));
    let _ = fs::remove_dir_all(&fresh);
    fs::create_dir_all(&fresh)?;
    unpack(&archive, &fresh, &pin.skip).with_context(|| format!("unpack {archive_name}"))?;
    let top = match &pin.inside {
        Some(inside) => fresh.join(inside.trim_end_matches('/')),
        None => fresh.clone(),
    };
    let name = program.file_name().context("program name")?;
    let unpacked = top.join(name);
    if !unpacked.is_file() {
        bail!("{archive_name} has no {}", name.to_string_lossy());
    }
    make_runnable(&unpacked)?;
    fs::write(version_file(&unpacked), &pin.version)?;
    let _ = fs::remove_dir_all(folder);
    fs::rename(&top, folder)?;
    let _ = fs::remove_dir_all(&fresh);
    let _ = fs::remove_file(&archive);
    Ok(())
}

fn install_ytdlp(pin: &YtdlpPin, target: &str, program: &Path, progress: Progress) -> Result<()> {
    let asset = pin
        .files
        .get(target)
        .ok_or_else(|| anyhow!("yt-dlp has no download for {target}"))?;
    // "latest" moves when a nightly lands, so it is read once: GitHub answers it with a redirect to
    // the release itself (`releases/download/<tag>/`, checked 2026-12-18), and the checksums and the
    // program both come from that one release (second app review, finding 72).
    let latest = format!("{}{}", pin.release, pin.sums);
    let no_redirects: ureq::Agent = ureq::Agent::config_builder()
        .max_redirects(0)
        .http_status_as_error(false)
        .build()
        .into();
    let release = no_redirects
        .head(&latest)
        .call()
        .ok()
        .and_then(|answer| {
            let location = answer.headers().get("location")?.to_str().ok()?.to_string();
            release_of(&location, &pin.sums)
        })
        .unwrap_or_else(|| pin.release.clone());
    let sums_url = format!("{release}{}", pin.sums);
    let mut sums = String::new();
    ureq::get(&sums_url)
        .call()
        .with_context(|| format!("download {sums_url}"))?
        .into_body()
        .into_reader()
        .read_to_string(&mut sums)?;
    let sha256 =
        checksum_for(&sums, asset).ok_or_else(|| anyhow!("{} does not list {asset}", pin.sums))?;
    download_checked(
        &format!("{release}{asset}"),
        &sha256,
        program,
        |done, total| progress("yt-dlp", done, total),
    )?;
    make_runnable(program)?;
    let version = program_version(program)?;
    fs::write(version_file(program), version)?;
    Ok(())
}

/// The fixed release folder of a file, from the address GitHub's `releases/latest/download/<name>`
/// redirects to (`releases/download/<tag>/<name>`); None when the address is not such a release file.
pub fn release_of(served: &str, name: &str) -> Option<String> {
    let folder = served.strip_suffix(name)?;
    folder
        .contains("/releases/download/")
        .then(|| folder.to_string())
}

/// The hash for `name` in a `sha256sum`-style file ("<hash>  <name>" per line).
pub fn checksum_for(sums: &str, name: &str) -> Option<String> {
    sums.lines().find_map(|line| {
        let mut parts = line.split_whitespace();
        let hash = parts.next()?;
        let file = parts.next()?.trim_start_matches('*');
        (file == name && hash.len() == 64 && hash.chars().all(|c| c.is_ascii_hexdigit()))
            .then(|| hash.to_ascii_lowercase())
    })
}

fn program_version(program: &Path) -> Result<String> {
    let out = Command::new(program)
        .arg("--version")
        .output()
        .with_context(|| format!("run {} --version", program.display()))?;
    let text = String::from_utf8_lossy(&out.stdout).trim().to_string();
    if !out.status.success() || text.is_empty() {
        bail!("{} --version did not answer", program.display());
    }
    Ok(text)
}

#[cfg(unix)]
fn make_runnable(path: &Path) -> Result<()> {
    use std::os::unix::fs::PermissionsExt;
    let mut perms = fs::metadata(path)?.permissions();
    perms.set_mode(perms.mode() | 0o755);
    fs::set_permissions(path, perms)?;
    Ok(())
}

#[cfg(not(unix))]
fn make_runnable(_path: &Path) -> Result<()> {
    Ok(())
}

/// True when an archive entry should be left out: in a skipped folder, or trying to leave `to`.
fn skipped(name: &str, skip: &[String]) -> bool {
    let name = name.trim_start_matches("./");
    skip.iter().any(|prefix| name.starts_with(prefix.as_str()))
}

fn unpack(archive: &Path, to: &Path, skip: &[String]) -> Result<()> {
    let name = archive.to_string_lossy();
    if name.ends_with(".zip") {
        let mut zip = zip::ZipArchive::new(fs::File::open(archive)?)?;
        for i in 0..zip.len() {
            let mut entry = zip.by_index(i)?;
            // enclosed_name refuses absolute paths and "..", so nothing lands outside `to`.
            let Some(rel) = entry.enclosed_name() else {
                continue;
            };
            if skipped(&rel.to_string_lossy(), skip) {
                continue;
            }
            let out = to.join(rel);
            if entry.is_dir() {
                fs::create_dir_all(&out)?;
                continue;
            }
            if let Some(parent) = out.parent() {
                fs::create_dir_all(parent)?;
            }
            let mut file = fs::File::create(&out)?;
            std::io::copy(&mut entry, &mut file)?;
        }
    } else if name.ends_with(".tar.gz") || name.ends_with(".tgz") {
        let gz = flate2::read::GzDecoder::new(fs::File::open(archive)?);
        let mut tar = tar::Archive::new(gz);
        tar.set_preserve_permissions(true);
        for entry in tar.entries()? {
            let mut entry = entry?;
            let path = entry.path()?.to_string_lossy().to_string();
            if skipped(&path, skip) {
                continue;
            }
            // unpack_in refuses paths that would leave `to`.
            entry.unpack_in(to)?;
        }
    } else {
        bail!("unknown archive type: {name}");
    }
    Ok(())
}

#[cfg(test)]
mod tests {
    use super::*;
    use crate::engine::Manifest;

    #[test]
    fn the_gpu_machine_has_its_tools() {
        let manifest = Manifest::load(None).unwrap();
        let pins = &manifest.tools;
        // The rented GPU machine is the only place the tools run (worker-bundle.yml).
        let target = "x86_64-unknown-linux-gnu";
        assert!(pins.deno.files.contains_key(target), "deno for {target}");
        assert!(
            pins.audiocpp.files.contains_key(target),
            "audio.cpp for {target}"
        );
        assert!(pins.ytdlp.files.contains_key(target), "yt-dlp for {target}");
        assert!(
            pins.llamacpp.files.contains_key(target),
            "llama.cpp for {target}"
        );
        for file in pins
            .deno
            .files
            .values()
            .chain(pins.audiocpp.files.values())
            .chain(pins.llamacpp.files.values())
        {
            assert_eq!(file.sha256.len(), 64);
            assert!(file.url.starts_with("https://"));
        }
        // audio.cpp's programs must match the engine version the processor expects.
        assert_eq!(pins.audiocpp.version, manifest.engine.version);
    }

    #[test]
    fn finds_a_checksum_by_file_name() {
        let sums = "5a57b338061b9061d3799a60c6eb5209e2e7d87cd5a894d893b1eb21342753e4  yt-dlp\n\
                    21C14C79BAE21F0A53550261A07C0171A6F63A00FB5407ED4B0B47114FDCB662 *yt-dlp_linux\n";
        assert_eq!(
            checksum_for(sums, "yt-dlp_linux").unwrap(),
            "21c14c79bae21f0a53550261a07c0171a6f63a00fb5407ed4b0b47114fdcb662"
        );
        assert!(checksum_for(sums, "yt-dlp_macos").is_none());
        assert!(checksum_for("short  yt-dlp", "yt-dlp").is_none());
    }

    #[test]
    fn takes_the_program_from_the_release_the_checksums_came_from() {
        // The redirect GitHub gave for releases/latest/download/SHA2-256SUMS on 2026-12-18.
        let served = "https://github.com/yt-dlp/yt-dlp-nightly-builds/releases/download/2026.12.17.232812/SHA2-256SUMS";
        assert_eq!(
            release_of(served, "SHA2-256SUMS").as_deref(),
            Some(
                "https://github.com/yt-dlp/yt-dlp-nightly-builds/releases/download/2026.12.17.232812/"
            )
        );
        // Still "latest": no fixed release to name.
        assert!(release_of("https://github.com/yt-dlp/yt-dlp-nightly-builds/releases/latest/download/SHA2-256SUMS", "SHA2-256SUMS").is_none());
        assert!(release_of("https://example.com/other", "SHA2-256SUMS").is_none());
    }

    #[test]
    fn skips_folders_we_never_run() {
        let skip = vec!["tools/".to_string()];
        assert!(skipped("./tools/audiocpp_cli/run.py", &skip));
        assert!(skipped("tools/models/README.md", &skip));
        assert!(!skipped("./audiocpp_cli", &skip));
        assert!(!skipped("model_specs/htdemucs.json", &skip));
    }

    #[test]
    fn a_program_without_a_version_file_counts_as_missing() {
        let dir = tempfile::tempdir().unwrap();
        let program = dir.path().join("deno").join("deno");
        assert_eq!(installed_version(&program), None);
        fs::create_dir_all(program.parent().unwrap()).unwrap();
        fs::write(&program, b"").unwrap();
        assert_eq!(installed_version(&program), None);
        fs::write(version_file(&program), "v2.9.8\n").unwrap();
        assert_eq!(installed_version(&program).as_deref(), Some("v2.9.8"));
    }

    #[test]
    fn unpacks_a_zip_and_leaves_skipped_folders_out() {
        use std::io::Write;
        let dir = tempfile::tempdir().unwrap();
        let archive = dir.path().join("tool.zip");
        let mut zip = zip::ZipWriter::new(fs::File::create(&archive).unwrap());
        let options = zip::write::SimpleFileOptions::default();
        zip.start_file("deno", options).unwrap();
        zip.write_all(b"program").unwrap();
        zip.start_file("tools/test.py", options).unwrap();
        zip.write_all(b"never run").unwrap();
        zip.finish().unwrap();

        let out = dir.path().join("out");
        fs::create_dir_all(&out).unwrap();
        unpack(&archive, &out, &["tools/".to_string()]).unwrap();
        assert_eq!(fs::read(out.join("deno")).unwrap(), b"program");
        assert!(!out.join("tools").exists());
    }
}
