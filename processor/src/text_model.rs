//! The small text model that picks fun facts about a song from its Wikipedia article, on the
//! rented GPU (docs/facts.md; Trevor, 2026-12-04: "I want to run whatever it is on the GPU in
//! Vast"). llama.cpp's prebuilt `llama-server` runs it; which model is `worker.textModel` in
//! worker/profile.json, one of engine.toml's `[text_models]` (Trevor, 2026-12-05: "make the ai
//! interchangeable").
//!
//! The model only takes the GPU between songs: song prep comes first. Once the machine is ready
//! for songs, llama.cpp and the model are fetched in the background. A fact request then waits
//! until no song is separating, starts the server if it is not running, and asks. When a song
//! starts separating the server is stopped, so the model's memory (3.6 GB for Gemma 4 E4B) is
//! free for the separation; reloading it took 3 s on an RTX 5060 Ti (2026-12-05).
//!
//! The worker passes the room's request through: the room writes the prompt and the answer's
//! JSON schema, and checks every fact against the article itself (src/lib/core/songs).

use std::fs;
use std::io::Read;
use std::path::{Path, PathBuf};
use std::process::{Child, Command, Stdio};
use std::sync::{Arc, Condvar, Mutex, OnceLock};
use std::thread;
use std::time::{Duration, Instant};

use anyhow::{Context, Result, anyhow, bail};
use serde::Deserialize;
use serde_json::{Map, Value, json};

use crate::engine::{Manifest, TextModelInfo, download_checked};
use crate::tools;

/// The port llama-server listens on, on the machine only.
const PORT: u16 = 8471;
/// Longest a fact request waits for the GPU to be free of songs before the room is told to ask
/// again later.
pub const GPU_WAIT: Duration = Duration::from_secs(240);
/// Longest the server may take to load the model.
const LOAD_TIMEOUT: Duration = Duration::from_secs(180);
/// Most tokens an answer may have.
const MAX_ANSWER_TOKENS: u32 = 1500;
/// Disk left for songs after the model is fetched (our own margin): the model is skipped
/// rather than fill a machine's disk.
const DISK_MARGIN: u64 = 4_000_000_000;

// ---------------------------------------------------------------------------------------------
// Taking turns on the GPU.

/// Who has the GPU: songs being separated, or the text model. Songs never wait more than one
/// fact request (a few seconds); the text model waits for a gap between songs.
#[derive(Default)]
pub struct GpuTurns {
    state: Mutex<Turns>,
    changed: Condvar,
    /// Frees the text model's GPU memory; set once the model exists.
    unload: OnceLock<Box<dyn Fn() + Send + Sync>>,
}

#[derive(Default)]
struct Turns {
    songs: usize,
    text: bool,
}

/// Held while a song separates.
pub struct SongTurn<'a>(&'a GpuTurns);
/// Held while the text model answers.
pub struct TextTurn<'a>(&'a GpuTurns);

impl GpuTurns {
    /// A song's turn: waits for a fact request that is running to end, then frees the model's
    /// memory for the separation.
    pub fn song(&self) -> SongTurn<'_> {
        let mut turns = self
            .changed
            .wait_while(self.state.lock().unwrap(), |t| t.text)
            .unwrap();
        turns.songs += 1;
        drop(turns);
        if let Some(unload) = self.unload.get() {
            unload();
        }
        SongTurn(self)
    }

    /// The text model's turn, once no song is separating; None if that takes longer than `wait`.
    pub fn text(&self, wait: Duration) -> Option<TextTurn<'_>> {
        let (mut turns, timeout) = self
            .changed
            .wait_timeout_while(self.state.lock().unwrap(), wait, |t| t.songs > 0 || t.text)
            .unwrap();
        if timeout.timed_out() && (turns.songs > 0 || turns.text) {
            return None;
        }
        turns.text = true;
        Some(TextTurn(self))
    }

    fn set_unload(&self, unload: Box<dyn Fn() + Send + Sync>) {
        let _ = self.unload.set(unload);
    }
}

impl Drop for SongTurn<'_> {
    fn drop(&mut self) {
        self.0.state.lock().unwrap().songs -= 1;
        self.0.changed.notify_all();
    }
}

impl Drop for TextTurn<'_> {
    fn drop(&mut self) {
        self.0.state.lock().unwrap().text = false;
        self.0.changed.notify_all();
    }
}

// ---------------------------------------------------------------------------------------------
// The model.

/// What the room sends: the prompt, the shape of the answer, and how long it may be.
#[derive(Debug, Deserialize)]
pub struct Ask {
    pub system: String,
    pub user: String,
    /// JSON schema the answer must follow; llama.cpp turns it into a grammar.
    pub schema: Value,
    #[serde(rename = "maxTokens", default = "default_tokens")]
    pub max_tokens: u32,
}

fn default_tokens() -> u32 {
    700
}

/// A request as long as a song's article, to prepare the GPU.
fn warm_up() -> Ask {
    Ask {
        system: "Answer with JSON.".into(),
        user: "Karaoke songs are fun to sing. ".repeat(400),
        schema: json!({ "type": "object", "properties": { "ok": { "type": "boolean" } } }),
        max_tokens: 8,
    }
}

/// Why a request was not answered.
#[derive(Debug)]
pub enum AskError {
    /// The model is still being fetched, or could not be: ask again later.
    NotReady(String),
    /// Songs kept the GPU busy: ask again later.
    Busy,
    Failed(anyhow::Error),
}

pub struct TextModel {
    pub id: String,
    info: TextModelInfo,
    tools_dir: PathBuf,
    models_dir: PathBuf,
    /// llama-server's output, for the log.
    log: PathBuf,
    gpu: Arc<GpuTurns>,
    /// "waiting" (for the machine to be ready), "fetching", "warming", "ready" or "failed: <why>".
    status: Mutex<String>,
    paths: Mutex<Option<(PathBuf, PathBuf)>>,
    server: Mutex<Option<Child>>,
}

impl TextModel {
    /// Sets the model up and starts fetching it once `ready` says the machine is ready for songs
    /// (so a machine's start-up is no slower than before). `ready` gives None while that is not
    /// known, then true or false.
    pub fn start(
        manifest: &Manifest,
        id: &str,
        tools_dir: PathBuf,
        models_dir: PathBuf,
        work: &Path,
        gpu: Arc<GpuTurns>,
        ready: impl Fn() -> Option<bool> + Send + 'static,
    ) -> Result<Arc<Self>> {
        let info = manifest.text_model(id)?.clone();
        let model = Arc::new(TextModel {
            id: id.to_string(),
            info,
            tools_dir,
            models_dir,
            log: work.join("llama-server.log"),
            gpu: gpu.clone(),
            status: Mutex::new("waiting".into()),
            paths: Mutex::new(None),
            server: Mutex::new(None),
        });
        let weak = Arc::downgrade(&model);
        gpu.set_unload(Box::new(move || {
            if let Some(model) = weak.upgrade() {
                model.stop_server();
            }
        }));
        let program = tools::paths(&model.tools_dir, &manifest.tools).llamacpp;
        let fetch = {
            let model = model.clone();
            let llamacpp_dir = model.tools_dir.clone();
            let pins = manifest.tools.clone();
            move || -> Result<(PathBuf, PathBuf)> {
                tools::install_llamacpp(&llamacpp_dir, &pins, &mut |_, _, _| {})?;
                let path = model.models_dir.join(&model.info.file);
                if !path.is_file() {
                    fs::create_dir_all(&model.models_dir)?;
                    let size = remote_size(&model.info.url).unwrap_or(0);
                    if let Some(free) = free_bytes(&model.models_dir)
                        && free < size + DISK_MARGIN
                    {
                        bail!(
                            "not enough disk: {} GB free, the model needs {} GB",
                            free / 1_000_000_000,
                            size / 1_000_000_000
                        );
                    }
                    download_checked(&model.info.url, &model.info.sha256, &path, |_, _| {})?;
                }
                Ok((program, path))
            }
        };
        let me = model.clone();
        thread::spawn(move || {
            loop {
                match ready() {
                    Some(true) => break,
                    Some(false) => {
                        me.set_status("failed: the machine is not ready for songs".into());
                        return;
                    }
                    None => thread::sleep(Duration::from_secs(2)),
                }
            }
            me.set_status("fetching".into());
            match fetch() {
                Ok(paths) => {
                    *me.paths.lock().unwrap() = Some(paths);
                    // The first request on a machine spent 48 s preparing the GPU, later ones,
                    // even after a restart, under 1 s (RTX 5060 Ti, 2026-12-05), so that is
                    // done now, in a gap between songs, rather than on a song's facts.
                    me.set_status("warming".into());
                    if let Err(e) = me.ask(&warm_up()) {
                        me.set_status(format!("warm-up: {e:?}"));
                    }
                    me.set_status("ready".into());
                }
                Err(e) => me.set_status(format!("failed: {e:#}")),
            }
        });
        Ok(model)
    }

    fn set_status(&self, status: String) {
        *self.status.lock().unwrap() = status.chars().take(300).collect();
    }

    pub fn status(&self) -> String {
        self.status.lock().unwrap().clone()
    }

    /// Answers one request, waiting for a gap between songs.
    pub fn ask(&self, ask: &Ask) -> Result<Value, AskError> {
        let Some((program, model)) = self.paths.lock().unwrap().clone() else {
            return Err(AskError::NotReady(self.status()));
        };
        let Some(_turn) = self.gpu.text(GPU_WAIT) else {
            return Err(AskError::Busy);
        };
        let started = Instant::now();
        self.ensure_server(&program, &model)
            .map_err(AskError::Failed)?;
        let body = request_body(&self.info, ask);
        let answer = post_json(
            &format!("http://127.0.0.1:{PORT}/v1/chat/completions"),
            &body,
        )
        .map_err(AskError::Failed)?;
        let content = answer_text(&answer).map_err(AskError::Failed)?;
        Ok(json!({
            "content": content,
            "model": self.id,
            "seconds": (started.elapsed().as_secs_f64() * 10.0).round() / 10.0,
        }))
    }

    /// Starts llama-server if it is not running, and waits until it has loaded the model.
    fn ensure_server(&self, program: &Path, model: &Path) -> Result<()> {
        let mut server = self.server.lock().unwrap();
        if let Some(child) = server.as_mut() {
            if child.try_wait()?.is_none() {
                return Ok(());
            }
            *server = None;
        }
        let log = fs::OpenOptions::new()
            .create(true)
            .append(true)
            .open(&self.log)?;
        let folder = program.parent().context("llama.cpp folder")?;
        let mut child = Command::new(program)
            .args(server_args(&self.info, model))
            // The prebuilt libraries sit beside the program.
            .env("LD_LIBRARY_PATH", folder)
            .stdin(Stdio::null())
            .stdout(log.try_clone()?)
            .stderr(log)
            .spawn()
            .with_context(|| format!("start {}", program.display()))?;
        let started = Instant::now();
        loop {
            if let Some(status) = child.try_wait()? {
                bail!("llama-server stopped while loading ({status}); see llama-server.log");
            }
            if healthy() {
                break;
            }
            if started.elapsed() > LOAD_TIMEOUT {
                let _ = child.kill();
                let _ = child.wait();
                bail!("llama-server did not load the model in time");
            }
            thread::sleep(Duration::from_millis(250));
        }
        *server = Some(child);
        Ok(())
    }

    /// Stops the server, freeing its GPU memory.
    fn stop_server(&self) {
        if let Some(mut child) = self.server.lock().unwrap().take() {
            let _ = child.kill();
            let _ = child.wait();
        }
    }
}

impl Drop for TextModel {
    fn drop(&mut self) {
        self.stop_server();
    }
}

/// llama-server's command line: all layers on the GPU, one request at a time, no web page.
pub fn server_args(info: &TextModelInfo, model: &Path) -> Vec<String> {
    vec![
        "--model".into(),
        model.display().to_string(),
        "--host".into(),
        "127.0.0.1".into(),
        "--port".into(),
        PORT.to_string(),
        "--ctx-size".into(),
        info.context.to_string(),
        "--n-gpu-layers".into(),
        "99".into(),
        "--parallel".into(),
        "1".into(),
        "--no-webui".into(),
    ]
}

/// The chat request: the model's own settings, then the room's prompt and answer schema.
pub fn request_body(info: &TextModelInfo, ask: &Ask) -> Value {
    let mut body: Map<String, Value> = info.request.clone();
    body.insert(
        "messages".into(),
        json!([
            { "role": "system", "content": ask.system },
            { "role": "user", "content": ask.user },
        ]),
    );
    body.insert(
        "response_format".into(),
        json!({ "type": "json_schema", "json_schema": { "name": "answer", "schema": ask.schema } }),
    );
    body.insert(
        "max_tokens".into(),
        json!(ask.max_tokens.clamp(1, MAX_ANSWER_TOKENS)),
    );
    body.insert("stream".into(), json!(false));
    Value::Object(body)
}

/// The answer's text from an OpenAI-style chat response.
pub fn answer_text(answer: &Value) -> Result<String> {
    answer["choices"][0]["message"]["content"]
        .as_str()
        .map(str::to_string)
        .ok_or_else(|| anyhow!("the model gave no answer"))
}

/// The download's size, from a HEAD request (Hugging Face answers with the file's length).
fn remote_size(url: &str) -> Result<u64> {
    let resp = ureq::head(url)
        .call()
        .with_context(|| format!("look up {url}"))?;
    let len = resp
        .headers()
        .get("content-length")
        .and_then(|v| v.to_str().ok())
        .and_then(|v| v.parse().ok());
    Ok(len.unwrap_or(0))
}

/// Free disk space where `dir` is, from `df` (the machine is Linux); None if it cannot tell.
fn free_bytes(dir: &Path) -> Option<u64> {
    let out = Command::new("df")
        .args(["-k", "--output=avail"])
        .arg(dir)
        .output()
        .ok()?;
    parse_df(&String::from_utf8_lossy(&out.stdout))
}

/// The bytes free in `df -k --output=avail` output.
fn parse_df(text: &str) -> Option<u64> {
    text.lines()
        .nth(1)?
        .trim()
        .parse::<u64>()
        .ok()
        .map(|kb| kb * 1024)
}

fn healthy() -> bool {
    ureq::get(&format!("http://127.0.0.1:{PORT}/health"))
        .call()
        .is_ok()
}

fn post_json(url: &str, body: &Value) -> Result<Value> {
    let resp = ureq::post(url)
        .header("content-type", "application/json")
        .send(body.to_string())
        .with_context(|| format!("ask {url}"))?;
    let mut text = String::new();
    resp.into_body().into_reader().read_to_string(&mut text)?;
    serde_json::from_str(&text).context("the model's answer is not JSON")
}

#[cfg(test)]
mod tests {
    use super::*;

    fn info() -> TextModelInfo {
        Manifest::parse(crate::engine::BUILTIN_MANIFEST)
            .unwrap()
            .text_model("gemma4-e4b")
            .unwrap()
            .clone()
    }

    #[test]
    fn the_pinned_text_model_is_checked() {
        let m = info();
        assert!(m.url.starts_with("https://huggingface.co/"));
        assert!(m.url.contains(&m.file));
        assert_eq!(m.license, "Apache-2.0");
        // Gemma 4 spends its answer thinking unless told not to (docs/facts.md).
        assert_eq!(m.request["chat_template_kwargs"]["enable_thinking"], false);
    }

    #[test]
    fn the_worker_profile_names_a_pinned_text_model() {
        // The room passes worker/profile.json's textModel as --text-model (rented-gpu.ts).
        let profile: Value =
            serde_json::from_str(include_str!("../../worker/profile.json")).unwrap();
        let id = profile["worker"]["textModel"].as_str().unwrap();
        if !id.is_empty() {
            let manifest = Manifest::parse(crate::engine::BUILTIN_MANIFEST).unwrap();
            assert!(
                manifest.text_model(id).is_ok(),
                "{id} is not in engine.toml"
            );
        }
    }

    #[test]
    fn a_request_carries_the_model_settings_and_the_rooms_prompt() {
        let ask = Ask {
            system: "Pick facts.".into(),
            user: "Article text".into(),
            schema: json!({ "type": "object" }),
            max_tokens: 99_999,
        };
        let body = request_body(&info(), &ask);
        assert_eq!(body["temperature"], 0.3);
        assert_eq!(body["chat_template_kwargs"]["enable_thinking"], false);
        assert_eq!(body["messages"][0]["role"], "system");
        assert_eq!(body["messages"][1]["content"], "Article text");
        assert_eq!(
            body["response_format"]["json_schema"]["schema"]["type"],
            "object"
        );
        assert_eq!(body["max_tokens"], MAX_ANSWER_TOKENS);
        assert_eq!(body["stream"], false);
    }

    #[test]
    fn reads_free_disk_space() {
        assert_eq!(parse_df(" Avail\n 2048\n"), Some(2048 * 1024));
        assert_eq!(parse_df("Avail\n"), None);
    }

    #[test]
    fn reads_the_answer_text() {
        let answer = json!({ "choices": [{ "message": { "content": "{\"facts\":[]}" } }] });
        assert_eq!(answer_text(&answer).unwrap(), "{\"facts\":[]}");
        assert!(answer_text(&json!({ "choices": [] })).is_err());
    }

    #[test]
    fn the_server_runs_on_the_gpu_on_this_machine_only() {
        let args = server_args(&info(), Path::new("/m/model.gguf"));
        let joined = args.join(" ");
        assert!(joined.contains("--host 127.0.0.1"));
        assert!(joined.contains("--n-gpu-layers 99"));
        assert!(joined.contains("--ctx-size 8192"));
    }

    #[test]
    fn songs_come_first_on_the_gpu() {
        let gpu = Arc::new(GpuTurns::default());
        let unloads = Arc::new(Mutex::new(0));
        {
            let unloads = unloads.clone();
            gpu.set_unload(Box::new(move || *unloads.lock().unwrap() += 1));
        }
        let song = gpu.song();
        assert_eq!(
            *unloads.lock().unwrap(),
            1,
            "a song frees the model's memory"
        );
        assert!(gpu.text(Duration::from_millis(20)).is_none());
        drop(song);
        let text = gpu
            .text(Duration::from_millis(20))
            .expect("free between songs");
        // A song waits for the running request, then takes the GPU.
        let waiting = {
            let gpu = gpu.clone();
            thread::spawn(move || {
                let started = Instant::now();
                let _turn = gpu.song();
                started.elapsed()
            })
        };
        thread::sleep(Duration::from_millis(50));
        drop(text);
        assert!(waiting.join().unwrap() >= Duration::from_millis(40));
        assert!(gpu.text(Duration::from_millis(20)).is_some());
    }
}
