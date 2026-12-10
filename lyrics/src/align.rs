//! Forced alignment with audio.cpp: hand the aligner a stretch of the vocal stem and the exact
//! words sung in it, and read back when each word starts and ends.
//!
//! A song takes 40 to 90 aligner calls (spans, then one per line). Each `audiocpp_cli` run starts
//! a fresh program and loads the model again, which was most of the time on a GPU (our
//! measurement, docs/lyrics.md "Third round"). So the first call starts audio.cpp's own
//! `audiocpp_server` next to the CLI, which keeps the model loaded, and every call after that is
//! one request to it (`POST /v1/audio/alignments`, audio.cpp app/server/api.md). If the
//! server is missing or will not start, calls go to `audiocpp_cli` as before.
//!
//! Model: the one pinned in `aligner.toml`, Cohere Transcribe 2.0 Nano (Apache-2.0), run by
//! audio.cpp's `cohere_asr2` family from v0.9.8 (audio.cpp docs/models/cohere_asr2.md). Its word
//! times come from a CTC head and a boundary head with 10 ms steps (the same doc). It can align a
//! whole song's words in one call, but one call has nothing to pull it back when it loses its
//! place, so we still give it one span or one line at a time (docs/lyrics.md, "Tenth round").

use std::cell::RefCell;
use std::path::{Path, PathBuf};
use std::process::{Child, Command, Stdio};
use std::time::{Duration, Instant};

use anyhow::{Context, Result, bail};
use serde::Deserialize;

use songbird_processor::audio::{Pcm, write_wav};
use songbird_processor::engine::run_cli;

use crate::text::{aligner_text, matching_key};

/// Sample rate we hand the aligner: 16 kHz mono, the rate every measurement in docs/lyrics.md
/// used. audio.cpp resamples other rates itself (docs/models/cohere_asr2.md, "Output sample
/// positions use the input audio's sample rate, including resampled inputs").
pub const ALIGN_RATE: u32 = 16_000;

/// One entry of audio.cpp's `--words-out` JSON (sample positions in the input file's rate).
#[derive(Debug, Deserialize)]
struct EngineWord {
    start_sample: i64,
    end_sample: i64,
    word: String,
}

/// A word the aligner returned, in seconds on the song's timeline.
#[derive(Debug, Clone, PartialEq)]
pub struct AlignedWord {
    pub text: String,
    pub start: f64,
    pub end: f64,
}

pub struct Aligner {
    pub cli: PathBuf,
    pub model: PathBuf,
    /// audio.cpp's `--family` for the model (`aligner.toml`).
    pub family: String,
    pub backend: String,
    /// Folder for the temporary WAV and JSON of each call.
    pub work_dir: PathBuf,
    server: RefCell<Slot>,
}

/// The kept-loaded aligner: not tried yet, running, or not available (use the CLI).
enum Slot {
    Untried,
    Running(Server),
    Off,
}

impl Aligner {
    pub fn new(
        cli: PathBuf,
        model: PathBuf,
        family: String,
        backend: String,
        work_dir: PathBuf,
    ) -> Self {
        // Test runs only: SONGBIRD_ALIGN_SERVER=off keeps the old one-program-per-call way, to
        // compare the two. The app never sets it.
        let off = std::env::var("SONGBIRD_ALIGN_SERVER").is_ok_and(|v| v == "off");
        Aligner {
            cli,
            model,
            family,
            backend,
            work_dir,
            server: RefCell::new(if off { Slot::Off } else { Slot::Untried }),
        }
    }

    /// Ask the kept-loaded server, starting it on first use. `None` means use the CLI for this
    /// call: the server is not available, or it refused this one (the CLI then gives the same
    /// answer or error it always did).
    fn ask_server(&self, wav: &[u8], text: &str, language: &str) -> Option<String> {
        let mut slot = self.server.borrow_mut();
        if matches!(*slot, Slot::Untried) {
            *slot = match Server::start(
                &self.cli,
                &self.model,
                &self.family,
                &self.backend,
                &self.work_dir,
            ) {
                Ok(s) => Slot::Running(s),
                Err(e) => {
                    eprintln!("aligner server not used, one program per call instead: {e:#}");
                    Slot::Off
                }
            };
        }
        let Slot::Running(server) = &mut *slot else {
            return None;
        };
        match server.align(wav, text, language) {
            Ok(words) => Some(words),
            Err(e) => {
                if server.exited() {
                    eprintln!("aligner server stopped, one program per call from now: {e:#}");
                    *slot = Slot::Off;
                } else {
                    eprintln!("aligner server refused a call, using the CLI for it: {e:#}");
                }
                None
            }
        }
    }

    /// Align `words` (display words of the lines sung here) to `audio[from..to]` seconds.
    /// `audio` must be mono at [`ALIGN_RATE`].
    pub fn align_span(
        &self,
        audio: &[f32],
        from: f64,
        to: f64,
        words: &[String],
        language: &str,
    ) -> Result<Vec<AlignedWord>> {
        let rate = ALIGN_RATE as f64;
        let a = ((from.max(0.0) * rate) as usize).min(audio.len());
        let b = ((to * rate).ceil() as usize).min(audio.len());
        if b <= a {
            bail!("empty span {from:.2}..{to:.2} s");
        }
        let text = aligner_text(words);
        if text.is_empty() {
            return Ok(Vec::new());
        }
        let offset = a as f64 / rate;
        // Test runs only: with SONGBIRD_ALIGN_CACHE set, identical calls (same audio, words,
        // language and model) are answered from that folder, so comparing settings on a test set
        // does not repeat the aligner's work. The app never sets it.
        let cached = std::env::var_os("SONGBIRD_ALIGN_CACHE").map(|dir| {
            use std::hash::{Hash, Hasher};
            let mut h = std::collections::hash_map::DefaultHasher::new();
            for x in &audio[a..b] {
                x.to_bits().hash(&mut h);
            }
            (&text, language, self.model.display().to_string()).hash(&mut h);
            PathBuf::from(dir).join(format!("{:016x}.json", h.finish()))
        });
        if let Some(p) = cached.as_ref().filter(|p| p.exists()) {
            return read_words(p, ALIGN_RATE, offset);
        }
        std::fs::create_dir_all(&self.work_dir)?;
        let wav = self.work_dir.join("span.wav");
        let json = self.work_dir.join("words.json");
        let _ = std::fs::remove_file(&json);
        write_wav(
            &wav,
            &Pcm {
                rate: ALIGN_RATE,
                channels: vec![audio[a..b].to_vec()],
            },
        )?;
        let off = matches!(*self.server.borrow(), Slot::Off);
        let served = match off {
            true => None,
            false => self.ask_server(&std::fs::read(&wav)?, &text, language),
        };
        match served {
            Some(words) => std::fs::write(&json, words)?,
            None => {
                let args: Vec<String> = vec![
                    "--task".into(),
                    "align".into(),
                    "--family".into(),
                    self.family.clone(),
                    "--model".into(),
                    self.model.display().to_string(),
                    "--backend".into(),
                    self.backend.clone(),
                    "--audio".into(),
                    wav.display().to_string(),
                    "--text".into(),
                    text,
                    "--language".into(),
                    language.into(),
                    "--words-out".into(),
                    json.display().to_string(),
                ];
                run_cli(&self.cli, &args)?;
            }
        }
        if let Some(p) = &cached {
            if let Some(dir) = p.parent() {
                std::fs::create_dir_all(dir)?;
            }
            std::fs::copy(&json, p)?;
        }
        read_words(&json, ALIGN_RATE, offset)
    }
}

/// How long the server may take to answer its health check after starting.
const SERVER_START: Duration = Duration::from_secs(60);
/// How long one call may take, model load on the first call included.
const SERVER_CALL: Duration = Duration::from_secs(300);
/// Separates the parts of a request; long and odd enough not to turn up inside one.
const BOUNDARY: &str = "songbird-align-7d1f0c9e3b5a4e21";
/// Model id we give the aligner inside the server.
const SERVER_MODEL_ID: &str = "align";

/// `audiocpp_server` with the aligner loaded, on a local port only this process uses. Stopped
/// when dropped.
struct Server {
    child: Child,
    base: String,
    agent: ureq::Agent,
}

/// The part of the server's answer we read: the same word entries `--words-out` writes, plus
/// times in seconds we do not need (audio.cpp app/server/server_protocol.cpp,
/// `alignment_result_json`).
#[derive(Deserialize)]
struct ServerAnswer {
    words: serde_json::Value,
}

impl Server {
    fn start(
        cli: &Path,
        model: &Path,
        family: &str,
        backend: &str,
        work_dir: &Path,
    ) -> Result<Server> {
        let exe = server_path(cli);
        if !exe.is_file() {
            bail!("{} not found", exe.display());
        }
        std::fs::create_dir_all(work_dir)?;
        // Ask the system for a free port, then hand it to the server.
        let port = std::net::TcpListener::bind(("127.0.0.1", 0))?
            .local_addr()?
            .port();
        let log_path = work_dir.join("aligner-server.log");
        let log = std::fs::File::create(&log_path)?;
        // Flags from audio.cpp app/server/README.md, "Model startup without a config file":
        // `--task align` is required for this family, and `--no-ui` serves the API only.
        let child = Command::new(&exe)
            .args(["--no-ui", "--host", "127.0.0.1", "--port"])
            .arg(port.to_string())
            .args(["--backend", backend])
            // The server's default is one thread; audiocpp_cli uses every core.
            .arg("--threads")
            .arg(
                std::thread::available_parallelism()
                    .map_or(4, |n| n.get())
                    .to_string(),
            )
            .args(["--task", "align", "--mode", "offline"])
            .args(["--family", family, "--model-id", SERVER_MODEL_ID])
            .arg("--model")
            .arg(model)
            .stdin(Stdio::null())
            .stdout(log.try_clone()?)
            .stderr(log)
            .spawn()
            .with_context(|| format!("start {}", exe.display()))?;
        let agent: ureq::Agent = ureq::Agent::config_builder()
            .proxy(None)
            .http_status_as_error(false)
            .timeout_global(Some(SERVER_CALL))
            .build()
            .into();
        let mut server = Server {
            child,
            base: format!("http://127.0.0.1:{port}"),
            agent,
        };
        let began = Instant::now();
        loop {
            if let Some(status) = server.child.try_wait()? {
                bail!(
                    "{} exited ({status}): {}",
                    exe.display(),
                    log_tail(&log_path)
                );
            }
            let health = server
                .agent
                .get(format!("{}/health", server.base))
                .config()
                .timeout_global(Some(Duration::from_secs(2)))
                .build()
                .call();
            if health.is_ok_and(|r| r.status().is_success()) {
                return Ok(server);
            }
            if began.elapsed() > SERVER_START {
                bail!("no answer from {} after {SERVER_START:?}", exe.display());
            }
            std::thread::sleep(Duration::from_millis(100));
        }
    }

    /// One alignment: the WAV file's bytes and the words sung in it. Returns the `words` array
    /// as JSON text, in the same shape `--words-out` writes.
    fn align(&mut self, wav: &[u8], text: &str, language: &str) -> Result<String> {
        let body = multipart(
            BOUNDARY,
            &[
                ("model", SERVER_MODEL_ID.as_bytes(), None),
                ("language", language.as_bytes(), None),
                ("text", text.as_bytes(), None),
                ("file", wav, Some("span.wav")),
            ],
        );
        let mut resp = self
            .agent
            .post(format!("{}/v1/audio/alignments", self.base))
            .header(
                "Content-Type",
                format!("multipart/form-data; boundary={BOUNDARY}"),
            )
            .send(&body[..])
            .context("aligner server")?;
        let status = resp.status();
        let answer = resp
            .body_mut()
            .read_to_string()
            .context("read aligner server answer")?;
        if !status.is_success() {
            bail!("aligner server answered {status}: {answer}");
        }
        let parsed: ServerAnswer =
            serde_json::from_str(&answer).context("parse aligner server answer")?;
        Ok(parsed.words.to_string())
    }

    fn exited(&mut self) -> bool {
        !matches!(self.child.try_wait(), Ok(None))
    }
}

impl Drop for Server {
    fn drop(&mut self) {
        let _ = self.child.kill();
        let _ = self.child.wait();
    }
}

/// `audiocpp_server` sits next to `audiocpp_cli` in audio.cpp's release archives and images.
fn server_path(cli: &Path) -> PathBuf {
    let name = if cfg!(windows) {
        "audiocpp_server.exe"
    } else {
        "audiocpp_server"
    };
    cli.with_file_name(name)
}

/// The last lines of the server's log, for an error message.
fn log_tail(path: &Path) -> String {
    let text = std::fs::read_to_string(path).unwrap_or_default();
    let lines: Vec<&str> = text.lines().collect();
    lines[lines.len().saturating_sub(5)..].join("\n")
}

/// A `multipart/form-data` body (RFC 7578). Each part is a name, its bytes and, for a file, its
/// file name.
fn multipart(boundary: &str, parts: &[(&str, &[u8], Option<&str>)]) -> Vec<u8> {
    let mut out = Vec::new();
    for (name, data, file) in parts {
        out.extend_from_slice(format!("--{boundary}\r\n").as_bytes());
        match file {
            Some(f) => out.extend_from_slice(
                format!(
                    "Content-Disposition: form-data; name=\"{name}\"; filename=\"{f}\"\r\nContent-Type: audio/wav\r\n\r\n"
                )
                .as_bytes(),
            ),
            None => out.extend_from_slice(
                format!("Content-Disposition: form-data; name=\"{name}\"\r\n\r\n").as_bytes(),
            ),
        }
        out.extend_from_slice(data);
        out.extend_from_slice(b"\r\n");
    }
    out.extend_from_slice(format!("--{boundary}--\r\n").as_bytes());
    out
}

pub(crate) fn read_words(path: &Path, rate: u32, offset: f64) -> Result<Vec<AlignedWord>> {
    let text = std::fs::read_to_string(path).with_context(|| format!("read {}", path.display()))?;
    let words: Vec<EngineWord> = serde_json::from_str(&text).context("parse aligner words")?;
    Ok(words
        .into_iter()
        .map(|w| AlignedWord {
            text: w.word,
            start: offset + w.start_sample as f64 / rate as f64,
            end: offset + w.end_sample.max(w.start_sample) as f64 / rate as f64,
        })
        .collect())
}

/// Give each of our display words the times of the aligner words that spell it.
///
/// The aligner may split or join words differently from us (and does so for languages written
/// without spaces), so both sides are matched character by character on [`matching_key`], using
/// an edit-distance alignment (standard Needleman-Wunsch dynamic programming). A display word
/// takes the earliest start and latest end of the aligner words its characters matched. Words with
/// no matched characters get `None` and are filled in by [`fill_gaps`].
pub fn map_to_display(display: &[String], aligned: &[AlignedWord]) -> Vec<Option<(f64, f64)>> {
    let mut d_chars: Vec<(char, usize)> = Vec::new();
    for (i, w) in display.iter().enumerate() {
        d_chars.extend(matching_key(w).into_iter().map(|c| (c, i)));
    }
    let mut a_chars: Vec<(char, usize)> = Vec::new();
    for (i, w) in aligned.iter().enumerate() {
        a_chars.extend(matching_key(&w.text).into_iter().map(|c| (c, i)));
    }
    let pairs = char_pairs(&d_chars, &a_chars);
    let mut out: Vec<Option<(f64, f64)>> = vec![None; display.len()];
    for (di, ai) in pairs {
        let dw = d_chars[di].1;
        let aw = &aligned[a_chars[ai].1];
        out[dw] = Some(match out[dw] {
            None => (aw.start, aw.end),
            Some((s, e)) => (s.min(aw.start), e.max(aw.end)),
        });
    }
    out
}

/// Index pairs of matched characters. Identical streams (the usual case) skip the DP.
fn char_pairs(d: &[(char, usize)], a: &[(char, usize)]) -> Vec<(usize, usize)> {
    if d.len() == a.len() && d.iter().zip(a).all(|(x, y)| x.0 == y.0) {
        return (0..d.len()).map(|i| (i, i)).collect();
    }
    let (n, m) = (d.len(), a.len());
    let w = m + 1;
    let mut cost = vec![0u32; (n + 1) * w];
    for i in 0..=n {
        cost[i * w] = i as u32;
    }
    for (j, c) in cost.iter_mut().enumerate().take(m + 1) {
        *c = j as u32;
    }
    for i in 1..=n {
        for j in 1..=m {
            let sub = cost[(i - 1) * w + j - 1] + u32::from(d[i - 1].0 != a[j - 1].0);
            let del = cost[(i - 1) * w + j] + 1;
            let ins = cost[i * w + j - 1] + 1;
            cost[i * w + j] = sub.min(del).min(ins);
        }
    }
    let (mut i, mut j) = (n, m);
    let mut pairs = Vec::new();
    while i > 0 && j > 0 {
        let here = cost[i * w + j];
        let same = d[i - 1].0 == a[j - 1].0;
        if here == cost[(i - 1) * w + j - 1] + u32::from(!same) {
            if same {
                pairs.push((i - 1, j - 1));
            }
            i -= 1;
            j -= 1;
        } else if here == cost[(i - 1) * w + j] + 1 {
            i -= 1;
        } else {
            j -= 1;
        }
    }
    pairs.reverse();
    pairs
}

/// Make every word timed and in order: untimed words share the gap between their timed
/// neighbours in proportion to their length, and a start earlier than the word before is pulled
/// up to it. `bounds` is the span the words must stay inside.
pub fn fill_gaps(
    display: &[String],
    times: &[Option<(f64, f64)>],
    bounds: (f64, f64),
) -> Vec<(f64, f64)> {
    let n = display.len();
    let mut out: Vec<(f64, f64)> = Vec::with_capacity(n);
    let mut last_end = bounds.0;
    let mut i = 0;
    while i < n {
        if let Some((s, e)) = times[i] {
            let s = s.max(out.last().map_or(bounds.0, |p| p.0));
            let e = e.max(s);
            out.push((s, e));
            last_end = e;
            i += 1;
            continue;
        }
        // A run of untimed words i..j, between last_end and the next timed start.
        let mut j = i;
        while j < n && times[j].is_none() {
            j += 1;
        }
        let next_start = if j < n { times[j].unwrap().0 } else { bounds.1 };
        let span_end = next_start.max(last_end);
        let weights: Vec<f64> = (i..j)
            .map(|k| matching_key(&display[k]).len().max(1) as f64)
            .collect();
        let total: f64 = weights.iter().sum();
        let mut t = last_end;
        for w in weights {
            let len = (span_end - last_end) * w / total;
            out.push((t, t + len));
            t += len;
        }
        last_end = t;
        i = j;
    }
    out
}

#[cfg(test)]
mod tests {
    use super::*;

    fn s(v: &[&str]) -> Vec<String> {
        v.iter().map(|x| x.to_string()).collect()
    }

    fn aw(t: &str, a: f64, b: f64) -> AlignedWord {
        AlignedWord {
            text: t.into(),
            start: a,
            end: b,
        }
    }

    #[test]
    fn maps_identical_words() {
        let d = s(&["Don't", "stop!"]);
        let a = vec![aw("don't", 1.0, 1.4), aw("stop", 1.4, 2.0)];
        assert_eq!(
            map_to_display(&d, &a),
            vec![Some((1.0, 1.4)), Some((1.4, 2.0))]
        );
    }

    #[test]
    fn maps_split_and_joined_words() {
        // Aligner split "goodbye" and joined "a lot" (as it does for unspaced scripts).
        let d = s(&["goodbye", "a", "lot"]);
        let a = vec![
            aw("good", 1.0, 1.2),
            aw("bye", 1.2, 1.5),
            aw("alot", 2.0, 2.5),
        ];
        assert_eq!(
            map_to_display(&d, &a),
            vec![Some((1.0, 1.5)), Some((2.0, 2.5)), Some((2.0, 2.5))]
        );
    }

    #[test]
    fn missing_word_is_none_then_filled() {
        let d = s(&["one", "two", "three"]);
        let a = vec![aw("one", 1.0, 1.5), aw("three", 3.0, 3.5)];
        let m = map_to_display(&d, &a);
        assert_eq!(m[1], None);
        let f = fill_gaps(&d, &m, (0.0, 10.0));
        assert_eq!(f[0], (1.0, 1.5));
        assert_eq!(f[1], (1.5, 3.0));
        assert_eq!(f[2], (3.0, 3.5));
    }

    #[test]
    fn fill_keeps_order() {
        let d = s(&["a", "b"]);
        let f = fill_gaps(&d, &[Some((2.0, 2.5)), Some((1.0, 1.2))], (0.0, 5.0));
        assert!(f[1].0 >= f[0].0);
    }

    #[test]
    fn multipart_body_has_each_part() {
        let body = multipart(
            "B",
            &[
                ("model", b"align", None),
                ("file", b"RIFF", Some("span.wav")),
            ],
        );
        let text = String::from_utf8(body).unwrap();
        assert_eq!(
            text,
            "--B\r\nContent-Disposition: form-data; name=\"model\"\r\n\r\nalign\r\n\
             --B\r\nContent-Disposition: form-data; name=\"file\"; filename=\"span.wav\"\r\n\
             Content-Type: audio/wav\r\n\r\nRIFF\r\n--B--\r\n"
        );
    }

    #[test]
    fn server_sits_next_to_cli() {
        let p = server_path(Path::new("/opt/audiocpp/audiocpp_cli"));
        assert_eq!(p.parent(), Some(Path::new("/opt/audiocpp")));
        assert!(
            p.file_name()
                .unwrap()
                .to_string_lossy()
                .starts_with("audiocpp_server")
        );
    }

    #[test]
    fn missing_server_falls_back_to_cli() {
        let dir = tempfile::tempdir().unwrap();
        let a = Aligner::new(
            dir.path().join("audiocpp_cli"),
            dir.path().join("m.gguf"),
            "cohere_asr2".into(),
            "cpu".into(),
            dir.path().to_path_buf(),
        );
        assert!(a.ask_server(b"RIFF", "hi", "en").is_none());
        assert!(matches!(*a.server.borrow(), Slot::Off));
    }

    #[test]
    fn reads_engine_json() {
        let dir = tempfile::tempdir().unwrap();
        let p = dir.path().join("w.json");
        std::fs::write(
            &p,
            r#"[{"start_sample":16000,"end_sample":24000,"word":"hi","confidence":0}]"#,
        )
        .unwrap();
        let w = read_words(&p, 16_000, 10.0).unwrap();
        assert_eq!(w, vec![aw("hi", 11.0, 11.5)]);
    }
}
