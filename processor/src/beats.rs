//! Beats and bar starts (downbeats) of a song, found once while it is prepared, so skips, break
//! trims and endings land on bar lines and count-ins follow the song's own beat (src/lib/core/playback/trim.ts).
//!
//! The tracker is Beat This! (Foscarin, Schlüter and Widmer, ISMIR 2024,
//! https://arxiv.org/pdf/2407.21658), run through its MIT-licensed pure-Rust port, the `beat-this`
//! crate (https://crates.io/crates/beat-this, https://github.com/danigb/beat-this-rs), on the
//! `rten` runtime, so nothing native is needed. The model weights are MIT too
//! (https://github.com/CPJKU/beat_this#license). They are downloaded hash-checked into the models
//! folder the first time, like the separation model.
//!
//! It runs on the sum of the package's stems (the song as recorded), mixed to mono. The result is
//! stored as `beats.json` beside the stems; the room joins it with the sung lines into
//! `songmap.json`.

use std::collections::{HashMap, VecDeque};
use std::fs;
use std::path::{Path, PathBuf};
use std::sync::atomic::{AtomicUsize, Ordering};
use std::sync::{Arc, Mutex};
use std::thread;
use std::time::Instant;

use anyhow::{Context, Result, anyhow, bail};
use beat_this::{BeatAnalysis, BeatThis, Model, Tensor};
use rten_tensor::Layout;
use serde::{Deserialize, Serialize};
use serde_json::{Value, json};

use crate::audio::{self, Pcm};
use crate::cores::Cores;
use crate::engine::{self, ModelInfo};
use crate::package::Package;

/// The `beat-this` crate version the tag names (keep in step with Cargo.toml).
const CRATE_VERSION: &str = "1.1.0";

/// Which Beat This! model to run.
#[derive(Clone, Copy, Debug, PartialEq, Eq)]
pub enum Size {
    /// The paper's main model ("final0", about 83 MB).
    Full,
    /// The paper's smaller model ("small1", about 10 MB): faster, a little less accurate.
    Small,
}

impl Size {
    pub fn parse(text: &str) -> Result<Self> {
        match text {
            "full" => Ok(Self::Full),
            "small" => Ok(Self::Small),
            other => bail!("unknown beat model size {other:?}: use full or small"),
        }
    }

    fn name(self) -> &'static str {
        match self {
            Self::Full => "final0",
            Self::Small => "small1",
        }
    }
}

/// Names the tracker and model. Changes whenever the beats would change, so songs are redone.
pub fn beats_tag(size: Size) -> String {
    format!("beat-this-{CRATE_VERSION}-{}", size.name())
}

/// The repository commit the mel front end and small model are pinned to (2026-10-02).
const REPO_COMMIT: &str = "1ae768e78f1ad83b0ed3886241dc29ffde853c40";

/// The log-mel front end both models share.
pub fn mel_model() -> ModelInfo {
    ModelInfo {
        label: "Beat This! log-mel front end".into(),
        family: "beat-this".into(),
        file: "beat-this-mel_spectrogram.onnx".into(),
        url: format!(
            "https://raw.githubusercontent.com/danigb/beat-this-rs/{REPO_COMMIT}/models/mel_spectrogram.onnx"
        ),
        sha256: "fdd59e65c515331308e4c8841edf99972deca646bdf6197744c2a5b7755e3de9".into(),
        license: "MIT".into(),
        stems: Vec::new(),
        overlap: None,
        convert: None,
    }
}

/// The beat model of the given size.
pub fn beat_model(size: Size) -> ModelInfo {
    match size {
        Size::Full => ModelInfo {
            label: "Beat This! (final0)".into(),
            family: "beat-this".into(),
            file: "beat-this-final0.onnx".into(),
            url: "https://github.com/danigb/beat-this-rs/releases/download/model-large/beat_this.onnx"
                .into(),
            sha256: "5f810debe53459b559127fb55bbad40035bb47cc567b20e501670f968c770f02".into(),
            license: "MIT".into(),
            stems: Vec::new(),
            overlap: None,
            convert: None,
        },
        Size::Small => ModelInfo {
            label: "Beat This! small (small1)".into(),
            family: "beat-this".into(),
            file: "beat-this-small1.onnx".into(),
            url: format!(
                "https://raw.githubusercontent.com/danigb/beat-this-rs/{REPO_COMMIT}/models/beat_this_small.onnx"
            ),
            sha256: "a5f8d39d989f31859454ba27afe61c5317ca95e4d9373e6853e5361b8937172f".into(),
            license: "MIT".into(),
            stems: Vec::new(),
            overlap: None,
            convert: None,
        },
    }
}

/// Beats and bar starts in seconds of the recording.
#[derive(Clone, Debug, Serialize, Deserialize, PartialEq)]
pub struct Beats {
    pub version: u32,
    pub beats_tag: String,
    pub beats: Vec<f64>,
    pub downbeats: Vec<f64>,
    /// Beats per minute from the median beat step; `None` with fewer than 3 beats.
    pub bpm: Option<f64>,
    pub seconds: f64,
    pub seconds_taken: f64,
}

/// The two model files, downloading them first if `download` is set.
pub fn model_paths(models_dir: &Path, size: Size, download: bool) -> Result<(PathBuf, PathBuf)> {
    let get = |info: ModelInfo| -> Result<PathBuf> {
        match engine::installed_model(models_dir, &info)? {
            Some(path) => Ok(path),
            None if download => engine::install_model(models_dir, &info, |_, _| {}),
            None => bail!("{} is not installed in {}", info.file, models_dir.display()),
        }
    };
    Ok((get(mel_model())?, get(beat_model(size))?))
}

/// Mixes every channel to one, as the tracker expects.
pub fn mono(pcm: &Pcm) -> Vec<f32> {
    let n = pcm.channels.len().max(1) as f32;
    (0..pcm.frames())
        .map(|i| pcm.channels.iter().map(|c| c[i]).sum::<f32>() / n)
        .collect()
}

/// A time in seconds, kept to the millisecond (the model's frames are 20 ms apart).
fn millis(t: f32) -> f64 {
    (f64::from(t) * 1000.0).round() / 1000.0
}

/// The median gap between beats as beats per minute.
pub fn bpm_of(beats: &[f64]) -> Option<f64> {
    if beats.len() < 3 {
        return None;
    }
    let mut steps: Vec<f64> = beats
        .windows(2)
        .map(|w| w[1] - w[0])
        .filter(|s| *s > 0.0)
        .collect();
    if steps.is_empty() {
        return None;
    }
    steps.sort_by(f64::total_cmp);
    Some(60.0 / steps[steps.len() / 2])
}

/// Tracks beats in a block of audio.
pub fn beats_of(
    pcm: &Pcm,
    models_dir: &Path,
    size: Size,
    download: bool,
    cores: &Cores,
) -> Result<Beats> {
    beats_of_mono(mono(pcm), pcm.rate, models_dir, size, download, cores)
}

/// Tracks beats in mono samples at `rate`; the buffer is freed as soon as the tracker has read it.
pub fn beats_of_mono(
    samples: Vec<f32>,
    rate: u32,
    models_dir: &Path,
    size: Size,
    download: bool,
    cores: &Cores,
) -> Result<Beats> {
    let started = Instant::now();
    let seconds = samples.len() as f64 / f64::from(rate.max(1));
    let (mel, beat) = model_paths(models_dir, size, download)?;
    let analysis = analyze_pieces_at_once(samples, rate, &mel, &beat, cores)?;
    let beats: Vec<f64> = analysis.beats.iter().map(|&t| millis(t)).collect();
    let downbeats: Vec<f64> = analysis.downbeats.iter().map(|&t| millis(t)).collect();
    Ok(Beats {
        version: 1,
        beats_tag: beats_tag(size),
        bpm: bpm_of(&beats),
        beats,
        downbeats,
        seconds,
        seconds_taken: started.elapsed().as_secs_f64(),
    })
}

/// What a model answers: its outputs by name.
type Answer = HashMap<String, Tensor>;

/// Stands in for one of Beat This!'s two models, so the song's 30-second pieces can run through
/// the beat model at the same time (see [`analyze_pieces_at_once`]).
enum Stand {
    /// The real model on one thread, keeping each answer in order.
    Real(
        Box<OneModel>,
        Arc<rten::ThreadPool>,
        Arc<Mutex<Vec<Answer>>>,
    ),
    /// Keeps each piece it is asked about, with the input's name, and answers silence of the
    /// same length.
    Ask(Arc<Mutex<Vec<(String, Tensor)>>>),
    /// Answers from a list, in order.
    Told(VecDeque<Answer>),
}

impl Model for Stand {
    fn run(&mut self, inputs: &[(&str, &Tensor)]) -> Result<Answer> {
        match self {
            Stand::Real(model, alone, kept) => {
                let (name, input) = inputs.first().context("a model run with no input")?;
                let answer = model.run(name, input, alone)?;
                kept.lock().unwrap().push(answer.clone());
                Ok(answer)
            }
            Stand::Ask(asked) => {
                let (name, piece) = inputs.first().context("a model run with no input")?;
                let frames = piece.shape.get(1).copied().unwrap_or(0);
                asked
                    .lock()
                    .unwrap()
                    .push((name.to_string(), (*piece).clone()));
                let quiet = Tensor {
                    shape: vec![1, frames],
                    data: vec![0.0; frames],
                };
                Ok(HashMap::from([
                    ("beat".to_string(), quiet.clone()),
                    ("downbeat".to_string(), quiet),
                ]))
            }
            Stand::Told(answers) => answers
                .pop_front()
                .context("a model was run more often than the first time"),
        }
    }
}

/// One of Beat This!'s models on rten itself rather than through the crate, so a run stays on
/// the thread that asked for it: the crate's model takes turns (`&mut self`) and spreads each run
/// over one shared pool with a thread for every physical core of the machine, more than a rented
/// machine lends us. Inputs and outputs are named as the crate names them (beat-this 1.1.0,
/// src/runtime/rten.rs).
struct OneModel {
    model: rten::Model,
    outputs: Vec<(rten::NodeId, String)>,
}

impl OneModel {
    fn load(path: &Path) -> Result<Self> {
        let model =
            rten::Model::load_file(path).map_err(|e| anyhow!("load {}: {e}", path.display()))?;
        let outputs = model
            .output_ids()
            .iter()
            .map(|&id| {
                let name = model
                    .node_info(id)
                    .and_then(|info| info.name().map(String::from));
                (id, name.unwrap_or_else(|| format!("output_{id:?}")))
            })
            .collect();
        Ok(Self { model, outputs })
    }

    /// One input through the model, on the calling thread only.
    fn run(&self, input: &str, piece: &Tensor, alone: &Arc<rten::ThreadPool>) -> Result<Answer> {
        let id = self
            .model
            .find_node(input)
            .with_context(|| format!("the model has no input {input:?}"))?;
        let view = rten::ValueView::from_shape(piece.shape.as_slice(), piece.data.as_slice())
            .map_err(|e| anyhow!("model input: {e}"))?;
        let ids: Vec<rten::NodeId> = self.outputs.iter().map(|(id, _)| *id).collect();
        let options = rten::RunOptions::default().with_thread_pool(Some(alone.clone()));
        let values = self
            .model
            .run(vec![(id, view.into())], &ids, Some(options))
            .map_err(|e| anyhow!("run the model: {e}"))?;
        let mut answer = HashMap::new();
        for ((_, name), value) in self.outputs.iter().zip(values) {
            let tensor = value
                .into_tensor::<f32>()
                .with_context(|| format!("model output {name} is not f32"))?;
            let shape = tensor.shape().to_vec();
            answer.insert(
                name.clone(),
                Tensor {
                    shape,
                    data: tensor.into_data(),
                },
            );
        }
        Ok(answer)
    }
}

/// Beat This! on a whole song, with the song's pieces run through the beat model at the same
/// time instead of one after the other.
///
/// Beat This! cuts a song into 30-second pieces and runs its beat model on each in turn; the
/// model is nearly all of the time, and one run gains little from more threads: a 4-minute song
/// on a rented machine's 13-core share took 48 s on one thread and 17 s on 16, using 103 s of
/// processor time (measured 2026-12-11, docs/rented-gpu.md, "The steps after separation"). The
/// pieces do not depend on each other, so here each runs on one thread, as many at once as
/// there are free cores. The crate has no entry point for that, so the song goes through it
/// twice: first with a stand-in beat model that only keeps the pieces it is asked about, then,
/// once the real model has answered them, with stand-ins that hand the answers back. Every
/// piece and every answer is what the plain run makes, so the beats are the same.
fn analyze_pieces_at_once(
    samples: Vec<f32>,
    rate: u32,
    mel: &Path,
    beat: &Path,
    cores: &Cores,
) -> Result<BeatAnalysis> {
    let mel_said = Arc::new(Mutex::new(Vec::new()));
    let asked = Arc::new(Mutex::new(Vec::new()));
    let pieces = {
        let _core = cores.when_free();
        let mel_model = OneModel::load(mel).context("load Beat This!")?;
        let alone = Arc::new(rten::ThreadPool::with_num_threads(1));
        BeatThis::from_models(
            Stand::Real(Box::new(mel_model), alone, mel_said.clone()),
            Stand::Ask(asked.clone()),
        )
        .analyze_audio(&samples, rate)
        .context("track beats")?;
        std::mem::take(&mut *asked.lock().unwrap())
    };

    let model = OneModel::load(beat).context("load Beat This!")?;
    let next = AtomicUsize::new(0);
    let answers: Vec<Mutex<Option<Result<Answer>>>> =
        pieces.iter().map(|_| Mutex::new(None)).collect();
    thread::scope(|s| {
        for _ in 0..pieces.len().min(cores.limit()) {
            s.spawn(|| {
                let alone = Arc::new(rten::ThreadPool::with_num_threads(1));
                loop {
                    // A core for each piece, given back after it, so a song that becomes
                    // ready meanwhile gets its cores between pieces.
                    let _core = cores.when_free();
                    let at = next.fetch_add(1, Ordering::SeqCst);
                    let Some((input, piece)) = pieces.get(at) else {
                        break;
                    };
                    *answers[at].lock().unwrap() = Some(model.run(input, piece, &alone));
                }
            });
        }
    });
    let answers = answers
        .into_iter()
        .map(|a| a.into_inner().unwrap().context("a piece was not run")?)
        .collect::<Result<VecDeque<Answer>>>()
        .context("track beats")?;

    let _core = cores.when_free();
    let mel_said = std::mem::take(&mut *mel_said.lock().unwrap());
    BeatThis::from_models(Stand::Told(mel_said.into()), Stand::Told(answers))
        .analyze_owned(samples, rate)
        .context("track beats")
}

/// Tracks beats in any audio file the processor can decode, without storing anything.
pub fn beats_of_file(
    path: &Path,
    models_dir: &Path,
    size: Size,
    download: bool,
    cores: &Cores,
) -> Result<Beats> {
    let started = Instant::now();
    let pcm = audio::decode(path)?;
    let mut beats = beats_of(&pcm, models_dir, size, download, cores)?;
    beats.seconds_taken = started.elapsed().as_secs_f64();
    Ok(beats)
}

/// Makes `<download>.beats.json` from a song's download, before it has stems. The job board
/// tracks beats this way while the GPU separates, since the beat model listens to the whole
/// song and the processor has little else to do then (src/jobs.rs).
pub fn beats_for_download(
    input: &Path,
    models_dir: &Path,
    size: Size,
    cores: &Cores,
) -> Result<(Beats, PathBuf)> {
    let started = Instant::now();
    model_paths(models_dir, size, true)?;
    let pcm = {
        let _core = cores.when_free();
        audio::decode(input)?
    };
    let mut beats = beats_of(&pcm, models_dir, size, false, cores)?;
    beats.seconds_taken = started.elapsed().as_secs_f64();
    let out = input.with_extension("beats.json");
    let tmp = input.with_extension("beats.json.tmp");
    fs::write(&tmp, serde_json::to_vec(&beats)?)?;
    fs::rename(&tmp, &out)?;
    Ok((beats, out))
}

/// Makes (or reads back) `beats.json` for a stem package folder from the sum of its stems.
/// Cached by its tag, like the melody and loudness.
pub fn beats_for_package(
    dir: &Path,
    models_dir: &Path,
    size: Size,
    force: bool,
    cores: &Cores,
    mut progress: impl FnMut(&str, Value),
) -> Result<(Beats, PathBuf)> {
    let out = dir.join("beats.json");
    let tag = beats_tag(size);
    if !force
        && out.exists()
        && let Ok(b) = serde_json::from_str::<Beats>(&fs::read_to_string(&out)?)
        && b.beats_tag == tag
    {
        progress("cached", json!({ "path": out }));
        return Ok((b, out));
    }
    let started = Instant::now();
    let meta = dir.join("package.json");
    let pkg: Package = serde_json::from_str(
        &fs::read_to_string(&meta).with_context(|| format!("read {}", meta.display()))?,
    )?;
    if pkg.stems.is_empty() {
        bail!("package {} has no stems", dir.display());
    }
    progress("models", json!({ "tag": tag }));
    model_paths(models_dir, size, true)?;
    progress("beats", json!({ "stems": pkg.stems.len() }));
    // One stem in memory at a time, added straight into a mono sum (a stem is about 85 MB for a
    // 4-minute song).
    let mut sum: Vec<f32> = Vec::new();
    let mut rate = 0;
    let reading = cores.when_free();
    for file in pkg.stems.values() {
        let stem = audio::read_wav(&dir.join(file))?;
        if sum.is_empty() {
            rate = stem.rate;
            sum = vec![0.0; stem.frames()];
        }
        if stem.rate != rate || stem.frames() != sum.len() {
            bail!("stem {file} differs in rate or length from the others");
        }
        for (out, add) in sum.iter_mut().zip(mono(&stem)) {
            *out += add;
        }
    }
    drop(reading);
    let mut beats = beats_of_mono(sum, rate, models_dir, size, false, cores)?;
    beats.seconds_taken = started.elapsed().as_secs_f64();
    let tmp = dir.join("beats.json.tmp");
    fs::write(&tmp, serde_json::to_vec(&beats)?)?;
    fs::rename(&tmp, &out)?;
    Ok((beats, out))
}

#[cfg(test)]
mod tests {
    use super::*;

    #[test]
    fn bpm_is_the_median_step() {
        let beats: Vec<f64> = (0..20).map(|i| f64::from(i) * 0.5).collect();
        assert!((bpm_of(&beats).unwrap() - 120.0).abs() < 1e-9);
        // One missed beat does not move the median.
        let mut gappy = beats.clone();
        gappy.remove(7);
        assert!((bpm_of(&gappy).unwrap() - 120.0).abs() < 1e-9);
        assert_eq!(bpm_of(&[0.0, 0.5]), None);
    }

    #[test]
    fn mono_averages_channels() {
        let pcm = Pcm {
            rate: 22_050,
            channels: vec![vec![1.0, 0.0], vec![0.0, 0.0]],
        };
        assert_eq!(mono(&pcm), vec![0.5, 0.0]);
    }

    #[test]
    fn sizes_and_tags() {
        assert_eq!(Size::parse("full").unwrap(), Size::Full);
        assert!(Size::parse("huge").is_err());
        assert_eq!(beats_tag(Size::Small), "beat-this-1.1.0-small1");
        assert_ne!(
            beat_model(Size::Full).sha256,
            beat_model(Size::Small).sha256
        );
    }
}
