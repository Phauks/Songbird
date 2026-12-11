//! A song package: the stems for one recording and one model, with the facts the stage needs to
//! keep them in sync with the original (and with the untouched video, when one is shown).

use std::collections::BTreeMap;
use std::fs;
use std::path::{Path, PathBuf};
use std::sync::Arc;
use std::thread;
use std::time::Instant;

use anyhow::{Context, Result, bail};
use serde::{Deserialize, Serialize};
use serde_json::{Value, json};

use crate::audio;
use crate::engine::{self, Manifest};
use crate::engine_lib::Warm;

/// HT-Demucs with six stems: vocals, drums, bass, guitar, piano and the rest (Trevor, 2026-12-03:
/// "HT-Demucs is sufficient and really good"; 2026-12-04: "run the 6 stem model change").
pub const DEFAULT_MODEL: &str = "htdemucs6";

/// BS-RoFormer SW, the other six-part model the host can choose in Settings > Song parts (Trevor,
/// 2026-12-11: "Offer both in Settings"; engine.toml `[models.bs-roformer-sw]`).
pub const SW_MODEL: &str = "bs-roformer-sw";

/// Splits the lead singer from the rest first, so the rest's vocals are the backing vocals
/// (Trevor, 2026-12-04: "GPL model, best quality"; engine.toml `[models.karaoke]`).
pub const LEAD_MODEL: &str = "karaoke";

/// The stem the lead model's split adds: what the main model calls vocals in the rest.
pub const BACKING_STEM: &str = "backing";

/// Largest end-length difference we silently fix. audio.cpp should return the input length; a
/// larger gap means something is wrong and the package is refused rather than drifting.
const MAX_FIX_SECONDS: f64 = 0.05;

pub struct Request {
    pub input: PathBuf,
    pub cache: PathBuf,
    pub models_dir: PathBuf,
    pub model: String,
    pub backend: String,
    pub overlap: Option<u32>,
    pub engine: Option<PathBuf>,
    pub force: bool,
    /// Label the package with this engine version instead of engine.toml's, for a GPU machine
    /// whose audio.cpp is another build (src/worker.rs). None for a run by hand.
    pub engine_version: Option<String>,
    /// Run this model (LEAD_MODEL) on the mix first: its vocals become `vocals` and the main
    /// model runs on its instrumental, whose vocals become `backing`. None for one plain split.
    pub lead: Option<String>,
    /// audio.cpp's library with the models kept loaded (engine_lib.rs), used instead of
    /// `audiocpp_cli` once the worker has it. None runs the program, as by hand.
    pub warm: Option<Arc<Warm>>,
}

impl Request {
    /// The package's name in the cache and in package.json: the model, plus the lead model. Only
    /// lower-case letters, digits and `-`: the relay refuses any other model name, since it is a
    /// folder name there (relay/src/prep.ts, `#package`).
    pub fn model_key(&self) -> String {
        match &self.lead {
            Some(lead) => format!("{}-{lead}", self.model),
            None => self.model.clone(),
        }
    }
}

#[derive(Debug, Serialize, Deserialize, Clone, PartialEq)]
pub struct Package {
    /// sha256 of the original recording file: the cache key.
    pub input_sha256: String,
    /// Model id from engine.toml and the full tag stored as ModelSet.separation.
    pub model: String,
    pub model_tag: String,
    /// The original's rate and length, as decoded.
    pub input_rate: u32,
    pub input_frames: usize,
    /// Stem rate and length. `frames` equals `input_frames` converted to `rate`, exactly.
    pub rate: u32,
    pub frames: usize,
    pub seconds: f64,
    /// Stems start at the same instant as the original; always 0 today, kept so a later engine
    /// that does shift audio has somewhere to say so.
    pub start_offset_seconds: f64,
    /// Stem name to file name inside the package folder.
    pub stems: BTreeMap<String, String>,
    /// Frames added (+) or cut (-) at the end of each stem to match the input exactly.
    pub length_fix_frames: BTreeMap<String, i64>,
    pub backend: String,
    pub seconds_taken: f64,
}

pub fn package_dir(cache: &Path, input_sha256: &str, model: &str) -> PathBuf {
    cache.join(input_sha256).join(model)
}

pub fn separate(
    manifest: &Manifest,
    req: &Request,
    mut progress: impl FnMut(&str, Value),
) -> Result<Package> {
    let started = Instant::now();
    let model = manifest.model(&req.model)?.clone();
    let mut model_tag = match &req.engine_version {
        Some(v) => manifest.model_tag_on(&req.model, v)?,
        None => manifest.model_tag(&req.model)?,
    };
    let lead = match &req.lead {
        Some(id) => {
            let info = manifest.model(id)?.clone();
            model_tag = format!("{model_tag}+{id}@{}", &info.file_sha256()[..8]);
            Some(info)
        }
        None => None,
    };
    let key = req.model_key();

    progress("hash", json!({}));
    let input_sha256 = engine::sha256_file(&req.input)?;
    let dir = package_dir(&req.cache, &input_sha256, &key);
    let meta_path = dir.join("package.json");
    // The small files made from the stems (melody.json, lyrics.json, loudness.json, ...), kept
    // when only the stems were cleared. They carry over
    // to the new package only when it is the same recording and the same model, so they still fit.
    let mut keep_beside = false;
    if meta_path.exists() {
        let pkg: Package = serde_json::from_str(&fs::read_to_string(&meta_path)?)?;
        if pkg.model_tag == model_tag {
            if !req.force && pkg.stems.values().all(|file| dir.join(file).is_file()) {
                progress("cached", json!({ "dir": dir }));
                return Ok(pkg);
            }
            keep_beside = !req.force;
        }
    }

    let installed = |id: &str, info: &engine::ModelInfo| {
        engine::installed_model(&req.models_dir, info)?.with_context(|| {
            format!("model {id} is not installed; run `songbird-processor install --model {id}`")
        })
    };
    let model_path = installed(&req.model, &model)?;
    let lead_path = match (&req.lead, &lead) {
        (Some(id), Some(info)) => Some(installed(id, info)?),
        _ => None,
    };
    let cli = engine::find_cli(req.engine.as_deref())?;

    progress("decode", json!({}));
    let original = audio::decode(&req.input)?;
    let rate = manifest.engine.sample_rate;
    let frames = audio::converted_len(original.frames(), original.rate, rate);
    let mut mix = audio::resample(&original, rate);
    // audio.cpp wants mono or stereo; fold anything wider to stereo by taking the front pair.
    mix.channels.truncate(2);

    let work = req.cache.join(format!(".work-{input_sha256}-{key}"));
    if work.exists() {
        fs::remove_dir_all(&work)?;
    }
    fs::create_dir_all(work.join("out"))?;
    let mix_path = work.join("mix.wav");
    audio::write_wav(&mix_path, &mix)?;
    drop(mix);

    // With a lead model: split the lead singer off, then split what is left.
    let mut lead_vocals = None;
    let mut main_input = mix_path.clone();
    if let (Some(info), Some(path)) = (&lead, &lead_path) {
        progress(
            "separate-lead",
            json!({ "model": req.lead, "backend": req.backend, "seconds": original.seconds() }),
        );
        let out = work.join("lead");
        fs::create_dir_all(&out)?;
        let found = run_either(req, &cli, info, path, &mix_path, &out, None, &mut progress)?;
        lead_vocals = Some(found["vocals"].clone());
        main_input = found["instrumental"].clone();
    }

    progress(
        "separate",
        json!({ "model": req.model, "backend": req.backend, "seconds": original.seconds() }),
    );
    let mut found = run_either(
        req,
        &cli,
        &model,
        &model_path,
        &main_input,
        &work.join("out"),
        req.overlap,
        &mut progress,
    )?;
    if let Some(lead) = lead_vocals {
        let rest = found.remove("vocals").context("no vocals in the rest")?;
        found.insert(BACKING_STEM.to_string(), rest);
        found.insert("vocals".to_string(), lead);
    }
    let tmp_dir = work.join("package");
    fs::create_dir_all(&tmp_dir)?;
    // Each stem is checked and stored on a thread of its own: one after the other, seven stems
    // took 1.5 s of a song's separation, and at once 0.2 s (measured 2026-12-11 on a rented
    // machine, docs/rented-gpu.md, "The steps after separation").
    let store = |name: &String, path: &PathBuf| -> Result<(String, i64)> {
        let mut pcm = audio::read_wav(path)?;
        if pcm.rate != rate {
            bail!("stem {name} came back at {} Hz, expected {rate}", pcm.rate);
        }
        let diff = audio::fit_length(&mut pcm, frames);
        if (diff.unsigned_abs() as f64) > MAX_FIX_SECONDS * f64::from(rate) {
            bail!(
                "stem {name} is {diff} frames off the input length; refusing a package that would drift"
            );
        }
        let file = format!("{name}.wav");
        audio::write_wav(&tmp_dir.join(&file), &pcm)?;
        Ok((file, diff))
    };
    let stored: Vec<Result<(String, i64)>> = thread::scope(|s| {
        let running: Vec<_> = found
            .iter()
            .map(|(name, path)| s.spawn(|| store(name, path)))
            .collect();
        running
            .into_iter()
            .map(|h| h.join().unwrap_or_else(|_| bail!("storing a stem stopped")))
            .collect()
    });
    let mut stems = BTreeMap::new();
    let mut fixes = BTreeMap::new();
    for (name, result) in found.keys().zip(stored) {
        let (file, diff) = result?;
        stems.insert(name.clone(), file);
        fixes.insert(name.clone(), diff);
    }

    let pkg = Package {
        input_sha256,
        model: key,
        model_tag,
        input_rate: original.rate,
        input_frames: original.frames(),
        rate,
        frames,
        seconds: frames as f64 / f64::from(rate),
        start_offset_seconds: 0.0,
        stems,
        length_fix_frames: fixes,
        backend: req.backend.clone(),
        seconds_taken: started.elapsed().as_secs_f64(),
    };
    fs::write(
        tmp_dir.join("package.json"),
        serde_json::to_string_pretty(&pkg)?,
    )?;
    swap_in(&dir, &tmp_dir, keep_beside)?;
    fs::remove_dir_all(&work)?;
    progress("stored", json!({ "dir": dir }));
    Ok(pkg)
}

/// Runs one separation and finds its stems.
///
/// audio.cpp sometimes crashes (signal 11) after writing every stem correctly, on 3 of 13 rented
/// machines at random (docs/vast-host-study.md, section 4, 2026-12-04). So the stems decide: a run that failed but
/// left every stem is checked like any other, and the length check refuses stems cut short.
/// One separation: through the kept-loaded library when the worker has it, else (or when the
/// library fails) through `audiocpp_cli`.
#[allow(clippy::too_many_arguments)]
fn run_either(
    req: &Request,
    cli: &Path,
    info: &engine::ModelInfo,
    model_path: &Path,
    input: &Path,
    out: &Path,
    overlap: Option<u32>,
    progress: &mut impl FnMut(&str, Value),
) -> Result<BTreeMap<String, PathBuf>> {
    if let Some(warm) = &req.warm {
        let ran = warm.separate(info, model_path, overlap, input, out);
        progress("check", json!({}));
        match ran.and_then(|()| engine::collect_stems(out, &info.stems)) {
            Ok(found) => return Ok(found),
            Err(e) => {
                progress("library-failed", json!({ "message": format!("{e:#}") }));
                if out.exists() {
                    fs::remove_dir_all(out)?;
                }
                fs::create_dir_all(out)?;
            }
        }
    }
    let args = engine::sep_args(info, model_path, input, out, &req.backend, overlap);
    run_and_collect(cli, &args, out, &info.stems, progress)
}

fn run_and_collect(
    cli: &Path,
    args: &[String],
    out: &Path,
    stems: &[String],
    progress: &mut impl FnMut(&str, Value),
) -> Result<BTreeMap<String, PathBuf>> {
    let ran = engine::run_cli(cli, args);
    progress("check", json!({}));
    match (engine::collect_stems(out, stems), ran) {
        (Ok(found), Ok(())) => Ok(found),
        (Ok(found), Err(e)) => {
            progress(
                "engine-crashed-after-stems",
                json!({ "message": format!("{e:#}") }),
            );
            Ok(found)
        }
        (Err(_), Err(e)) | (Err(e), Ok(())) => Err(e),
    }
}

/// Put a finished package folder in place of `dir` in one step, so a reader never sees half of
/// one. With `keep_beside`, the old package's small JSON files move over first.
pub fn swap_in(dir: &Path, tmp_dir: &Path, keep_beside: bool) -> Result<()> {
    if keep_beside {
        carry_over(dir, tmp_dir)?;
    }
    if dir.exists() {
        fs::remove_dir_all(dir)?;
    }
    fs::create_dir_all(dir.parent().unwrap())?;
    fs::rename(tmp_dir, dir)?;
    Ok(())
}

/// Moves the files in an old package that the new one does not have (its small JSON files, not
/// stems or package.json) into the new package before it is swapped in.
fn carry_over(old: &Path, new: &Path) -> Result<()> {
    for entry in fs::read_dir(old)? {
        let entry = entry?;
        let name = entry.file_name();
        let path = entry.path();
        let is_json = path.extension().is_some_and(|ext| ext == "json");
        if !entry.file_type()?.is_file() || !is_json || name == "package.json" {
            continue;
        }
        let to = new.join(&name);
        if !to.exists() {
            fs::rename(&path, &to)?;
        }
    }
    Ok(())
}

#[cfg(test)]
pub(crate) mod tests {
    use super::*;
    use audio::Pcm;

    /// A stand-in for audiocpp_cli: a shell script that writes the stems the way audio.cpp does,
    /// optionally a few frames short, so the whole pipeline runs without the real engine.
    #[cfg(unix)]
    fn fake_engine(dir: &Path, stems: &[&str], short_by: usize) -> PathBuf {
        fake_engine_ending(dir, stems, short_by, 0)
    }

    /// The fake engine, ending with `exit` after writing `stems`.
    #[cfg(unix)]
    fn fake_engine_ending(dir: &Path, stems: &[&str], short_by: usize, exit: i32) -> PathBuf {
        use std::os::unix::fs::PermissionsExt;
        let bin = std::env::current_exe().unwrap();
        let script = dir.join(format!("audiocpp_cli_{exit}_{}", stems.len()));
        let names = stems.join(" ");
        fs::write(
            &script,
            format!(
                "#!/bin/sh\nwhile [ $# -gt 0 ]; do case $1 in --audio) A=$2;; --out-dir) O=$2;; esac; shift; done\n\
                 for s in {names}; do FAKE_IN=$A FAKE_OUT=$O/mix_$s.wav FAKE_SHORT={short_by} {bin} --exact --ignored package::tests::fake_stem_writer >/dev/null || exit 1; done\n\
                 exit {exit}\n",
                bin = bin.display()
            ),
        )
        .unwrap();
        fs::set_permissions(&script, fs::Permissions::from_mode(0o755)).unwrap();
        script
    }

    /// Run only by the fake engine above: copies its input WAV to its output, minus FAKE_SHORT frames.
    #[test]
    #[ignore]
    fn fake_stem_writer() {
        let (Ok(i), Ok(o)) = (std::env::var("FAKE_IN"), std::env::var("FAKE_OUT")) else {
            return;
        };
        let short: usize = std::env::var("FAKE_SHORT").unwrap().parse().unwrap();
        let mut pcm = audio::read_wav(Path::new(&i)).unwrap();
        let n = pcm.frames() - short;
        audio::fit_length(&mut pcm, n);
        audio::write_wav(Path::new(&o), &pcm).unwrap();
    }

    #[cfg(unix)]
    pub(crate) fn setup(short_by: usize) -> (tempfile::TempDir, Manifest, Request, usize) {
        let dir = tempfile::tempdir().unwrap();
        let manifest = Manifest::parse(crate::engine::BUILTIN_MANIFEST).unwrap();
        // Pretend the model is installed: point the manifest hash at a small file we write.
        let models_dir = dir.path().join("models");
        fs::create_dir_all(&models_dir).unwrap();
        let mut manifest = manifest;
        let model = manifest.models.get_mut(DEFAULT_MODEL).unwrap();
        fs::write(models_dir.join(&model.file), b"weights").unwrap();
        model.sha256 = engine::sha256_file(&models_dir.join(&model.file)).unwrap();
        let stems: Vec<&str> = model.stems.iter().map(String::as_str).collect();
        let engine = fake_engine(dir.path(), &stems, short_by);

        // 2.5 s of 48 kHz stereo, as YouTube serves, with a click at 1.0 s.
        let frames = 120_000;
        let mut ch = vec![0.0f32; frames];
        ch[48_000] = 0.9;
        let input = dir.path().join("song.wav");
        audio::write_wav(
            &input,
            &Pcm {
                rate: 48_000,
                channels: vec![ch.clone(), ch],
            },
        )
        .unwrap();
        let req = Request {
            input,
            cache: dir.path().join("cache"),
            models_dir,
            model: DEFAULT_MODEL.into(),
            backend: "cpu".into(),
            overlap: None,
            engine: Some(engine),
            force: false,
            engine_version: None,
            lead: None,
            warm: None,
        };
        (dir, manifest, req, frames)
    }

    #[cfg(unix)]
    #[test]
    fn a_lead_split_gives_lead_and_backing_vocals() {
        let (dir, mut manifest, mut req, _) = setup(0);
        // The fake engine writes every stem name both runs ask for.
        let mut stems: Vec<String> = manifest.models[DEFAULT_MODEL].stems.clone();
        stems.push("instrumental".into());
        let names: Vec<&str> = stems.iter().map(String::as_str).collect();
        req.engine = Some(fake_engine(dir.path(), &names, 0));
        let lead = manifest.models.get_mut(LEAD_MODEL).unwrap();
        fs::write(req.models_dir.join(&lead.file), b"lead weights").unwrap();
        lead.convert.as_mut().unwrap().sha256 =
            engine::sha256_file(&req.models_dir.join(&lead.file)).unwrap();
        req.lead = Some(LEAD_MODEL.into());

        let pkg = separate(&manifest, &req, |_, _| {}).unwrap();
        let mut want: Vec<&str> = manifest.models[DEFAULT_MODEL]
            .stems
            .iter()
            .map(String::as_str)
            .collect();
        want.push(BACKING_STEM);
        want.sort();
        assert_eq!(
            pkg.stems.keys().map(String::as_str).collect::<Vec<_>>(),
            want
        );
        assert_eq!(pkg.model, "htdemucs6-karaoke");
        assert!(
            pkg.model
                .bytes()
                .all(|b| b.is_ascii_lowercase() || b.is_ascii_digit() || b == b'-')
        );
        assert!(pkg.model_tag.contains("/htdemucs6@") && pkg.model_tag.contains("+karaoke@"));
        let dir = package_dir(&req.cache, &pkg.input_sha256, "htdemucs6-karaoke");
        assert!(dir.join("backing.wav").is_file() && dir.join("vocals.wav").is_file());
        // A plain split of the same recording is a different package.
        req.lead = None;
        let plain = separate(&manifest, &req, |_, _| {}).unwrap();
        assert!(!plain.stems.contains_key(BACKING_STEM));
    }

    #[cfg(unix)]
    #[test]
    fn stems_keep_the_input_length_and_start() {
        let (_dir, manifest, req, in_frames) = setup(7);
        let pkg = separate(&manifest, &req, |_, _| {}).unwrap();
        assert_eq!(pkg.input_frames, in_frames);
        assert_eq!(pkg.frames, audio::converted_len(in_frames, 48_000, 44_100));
        assert_eq!(pkg.start_offset_seconds, 0.0);
        let dir = package_dir(&req.cache, &pkg.input_sha256, DEFAULT_MODEL);
        assert_eq!(pkg.stems.len(), 6);
        for (name, file) in &pkg.stems {
            let stem = audio::read_wav(&dir.join(file)).unwrap();
            assert_eq!(
                stem.frames(),
                pkg.frames,
                "{name}: stem length must equal input length at 44.1 kHz"
            );
            assert_eq!(pkg.length_fix_frames[name], 7);
            let peak = stem.channels[0]
                .iter()
                .enumerate()
                .max_by(|a, b| a.1.abs().total_cmp(&b.1.abs()))
                .unwrap()
                .0;
            assert!(
                (peak as i64 - 44_100).abs() <= 1,
                "{name}: click moved to frame {peak}"
            );
        }
    }

    #[cfg(unix)]
    #[test]
    fn a_crash_after_every_stem_is_written_still_makes_the_package() {
        let (dir, manifest, mut req, _) = setup(0);
        let stems: Vec<&str> = manifest.models[DEFAULT_MODEL]
            .stems
            .iter()
            .map(String::as_str)
            .collect();
        req.engine = Some(fake_engine_ending(dir.path(), &stems, 0, 139));
        let mut stages = Vec::new();
        let pkg = separate(&manifest, &req, |s, _| stages.push(s.to_string())).unwrap();
        assert_eq!(pkg.stems.len(), 6);
        assert!(
            stages.contains(&"engine-crashed-after-stems".to_string()),
            "{stages:?}"
        );

        // A crash with a stem missing is still a failure.
        let (dir, manifest, mut req, _) = setup(0);
        req.engine = Some(fake_engine_ending(dir.path(), &stems[..3], 0, 139));
        let err = separate(&manifest, &req, |_, _| {}).unwrap_err();
        assert!(
            format!("{err:#}").contains("audiocpp_cli_139_3 failed ("),
            "{err:#}"
        );
    }

    #[cfg(unix)]
    #[test]
    fn second_run_comes_from_the_cache() {
        let (_dir, manifest, req, _) = setup(0);
        let first = separate(&manifest, &req, |_, _| {}).unwrap();
        let mut stages = Vec::new();
        let again = separate(&manifest, &req, |s, _| stages.push(s.to_string())).unwrap();
        assert_eq!(first, again);
        assert_eq!(stages, ["hash", "cached"]);
    }

    #[cfg(unix)]
    #[test]
    fn cleared_stems_are_made_again_and_small_files_stay() {
        let (_dir, manifest, req, _) = setup(0);
        let first = separate(&manifest, &req, |_, _| {}).unwrap();
        let dir = package_dir(&req.cache, &first.input_sha256, DEFAULT_MODEL);
        fs::write(dir.join("lyrics.json"), "{\"kept\":true}").unwrap();
        for file in first.stems.values() {
            fs::remove_file(dir.join(file)).unwrap();
        }
        let mut stages = Vec::new();
        let again = separate(&manifest, &req, |s, _| stages.push(s.to_string())).unwrap();
        assert!(stages.contains(&"separate".to_string()), "{stages:?}");
        for file in again.stems.values() {
            assert!(dir.join(file).is_file(), "{file} is back");
        }
        assert_eq!(
            fs::read_to_string(dir.join("lyrics.json")).unwrap(),
            "{\"kept\":true}"
        );
    }

    #[cfg(unix)]
    #[test]
    fn a_stem_far_off_the_input_length_is_refused() {
        let (_dir, manifest, req, _) = setup(44_100);
        let err = separate(&manifest, &req, |_, _| {}).unwrap_err();
        assert!(format!("{err:#}").contains("drift"), "{err:#}");
        assert!(
            !package_dir(
                &req.cache,
                &engine::sha256_file(&req.input).unwrap(),
                DEFAULT_MODEL
            )
            .exists()
        );
    }
}
