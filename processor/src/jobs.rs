//! Whole songs on the rented GPU (thread "Move song prep to rented GPU"): the room sends
//! a YouTube id and gets back everything a song needs, as files it can fetch the moment each one
//! exists. Several songs move through at once (Trevor, 2026-12-04: "why not make it fully that
//! multiple videos/audio can be processed at the same time?"):
//!
//!   queued --download pool--> downloaded --GPU slots--> separating --> finishing --> done
//!
//! - Downloads start as soon as a song is queued, a few at a time: most of a YouTube download is
//!   waiting on YouTube, and three at once took 10.6 s against 9 s for one (measured 2026-12-04,
//!   docs/rented-gpu.md).
//! - The song with the lowest `priority` goes first at every step ("next song first"); ties go
//!   in the order the songs were sent.
//! - `songs_at_once` songs separate on the GPU at the same time. A song leaves its GPU slot as
//!   soon as its stems exist, so the next song separates while this one finishes.
//! - Beats are tracked from the download while the GPU separates: the beat model listens to the
//!   whole song, and the processor has little else to do then.
//! - Finishing starts every other step at once: each stem's Opus encode (libopus-style coding is
//!   CPU only), the loudness, word timing (on the GPU), melody and the visuals' envelopes.
//!   No more steps run than the machine lends cores (cores.rs): the encodes, the loudness and
//!   the word timing, which a song needs before it starts, are first in line, and the others
//!   take the cores left over. Measured on rented machines, 2026-12-11: docs/rented-gpu.md,
//!   "The steps after separation". The lyrics
//!   are looked up on LRCLIB while the song downloads.
//!
//! The heavy work is behind [`Work`], so the scheduling rules are tested with a fake.

use std::collections::{BTreeMap, BTreeSet};
use std::fs;
use std::path::{Path, PathBuf};
use std::process::Command;
use std::sync::{Arc, Condvar, Mutex, OnceLock};
use std::thread;
use std::time::{Duration, Instant};

use anyhow::{Context, Result, anyhow, bail};
use serde::Deserialize;
use serde_json::{Value, json};

use crate::cores::Cores;
use crate::engine::Manifest;
use crate::gpu_use::{GpuSampler, separation_parts};
use crate::{
    audio, beats, engine, envelope, loudness, melody, opus_out, package, roman, tools, youtube,
};

/// Longest a status request may wait for a change.
pub const MAX_WAIT: Duration = Duration::from_secs(25);

// ---------------------------------------------------------------------------------------------
// What the room asks for.

/// Where a song's words come from: looked up on LRCLIB here, or sent by the room.
#[derive(Debug, Clone, Deserialize, PartialEq)]
#[serde(untagged, deny_unknown_fields)]
pub enum LyricsSpec {
    /// Lines as `songbird-lyrics fetch` prints them: `[{"text", "start"?, "end"?}]`.
    Text {
        lines: Vec<Value>,
        #[serde(default)]
        language: Option<String>,
    },
    Lookup {
        title: String,
        artist: String,
        #[serde(default)]
        album: Option<String>,
        /// The catalogue length in seconds, which LRCLIB matches on.
        #[serde(default)]
        seconds: Option<f64>,
    },
}

/// One song to prepare.
#[derive(Debug, Clone, Deserialize, PartialEq)]
#[serde(deny_unknown_fields)]
pub struct JobSpec {
    /// The room's name for this job: letters, digits, `-` and `_`.
    pub id: String,
    /// The YouTube video id to download.
    pub youtube: String,
    /// Lower goes first. Sending the same id again changes only this.
    #[serde(default)]
    pub priority: i64,
    #[serde(default = "default_model")]
    pub model: String,
    /// Opus bitrate per stem, in kbps (opus_out::BITRATES_KBPS).
    #[serde(default = "default_kbps")]
    pub kbps: u32,
    #[serde(default)]
    pub lyrics: Option<LyricsSpec>,
    /// Beat This! model: "full" or "small" (src/lib/core/prep/gpu-jobs.ts sends "full").
    #[serde(default = "default_beats")]
    pub beats: String,
    /// Also fetch the upload's music video, at most this many lines tall, for the stage's video
    /// mode. It comes after everything else and is never needed to play.
    #[serde(default)]
    pub video: Option<u32>,
}

/// The song's lyrics timed with each other Word timing choice, which `songbird-lyrics align
/// --every-choice` writes beside `lyrics.json` (the default choice) so the host can change the
/// choice for songs already prepared (src/lib/core/lyrics/word-timing.ts).
pub const OTHER_TIMINGS: [&str; 3] = [
    "lyrics-songbird.json",
    "lyrics-lrclib-first.json",
    "lyrics-lrclib-only.json",
];

fn default_model() -> String {
    package::DEFAULT_MODEL.to_string()
}
fn default_kbps() -> u32 {
    opus_out::DEFAULT_KBPS
}
fn default_beats() -> String {
    "full".into()
}

pub fn valid_job_id(id: &str) -> bool {
    !id.is_empty()
        && id.len() <= 64
        && id
            .chars()
            .all(|c| c.is_ascii_alphanumeric() || c == '-' || c == '_')
}

/// Read and check a job sent by the room. The model is checked against the manifest by
/// the caller.
pub fn parse_spec(body: &[u8]) -> Result<JobSpec> {
    let spec: JobSpec = serde_json::from_slice(body).context("job is not valid JSON")?;
    if !valid_job_id(&spec.id) {
        bail!("job id must be 1 to 64 letters, digits, - or _");
    }
    if !youtube::is_video_id(&spec.youtube) {
        bail!("{:?} is not a YouTube video id", spec.youtube);
    }
    if !opus_out::valid_kbps(spec.kbps) {
        bail!(
            "{} kbps is not one of {:?}",
            spec.kbps,
            opus_out::BITRATES_KBPS
        );
    }
    beats::Size::parse(&spec.beats)?;
    if let Some(height) = spec.video
        && !(144..=youtube::MAX_VIDEO_HEIGHT).contains(&height)
    {
        bail!(
            "video height {height} is not between 144 and {}",
            youtube::MAX_VIDEO_HEIGHT
        );
    }
    Ok(spec)
}

// ---------------------------------------------------------------------------------------------
// The work itself.

/// A finished download.
#[derive(Debug, Clone)]
pub struct Downloaded {
    pub path: PathBuf,
    /// What YouTube said about it: title, channel, duration, codec, bitrate.
    pub info: Value,
}

/// A separated song: its stem package folder.
#[derive(Debug, Clone)]
pub struct Separated {
    pub dir: PathBuf,
    /// Stem name to WAV file name in `dir`.
    pub stems: BTreeMap<String, String>,
    pub seconds: f64,
    /// package.json as the room gets it: stems point at the Opus files.
    pub package: Value,
    /// Extra lines for the job's timings: each part of the separation in seconds, and how busy
    /// the GPU was (gpu_use.rs), for the host's console.
    pub timings: BTreeMap<&'static str, f64>,
}

/// One piece of finishing work.
#[derive(Debug, Clone, PartialEq, Eq, PartialOrd, Ord)]
pub enum Task {
    /// One stem's Opus file.
    Stem(String),
    Loudness,
    /// Word timing; carries the words (`fetch`'s `done` line, or the sent lines).
    Lyrics,
    Beats,
    Melody,
    Envelopes,
    /// The music video of the same upload, for video mode.
    Video,
}

impl Task {
    /// The key a task is tracked by in a job's status.
    pub fn key(&self) -> String {
        match self {
            Task::Stem(name) => format!("stem:{name}"),
            Task::Loudness => "loudness".into(),
            Task::Lyrics => "lyrics".into(),
            Task::Beats => "beats".into(),
            Task::Melody => "melody".into(),
            Task::Envelopes => "envelopes".into(),
            Task::Video => "video".into(),
        }
    }

    /// The warning a room shows when this task fails (src/lib/core/prep/prep.ts PrepWarning).
    /// Stems have none: without them there is no song.
    pub fn warning(&self) -> Option<&'static str> {
        match self {
            Task::Stem(_) => None,
            Task::Loudness => Some("no-loudness"),
            Task::Lyrics => Some("no-timed-lyrics"),
            Task::Beats => Some("no-beats"),
            Task::Melody => Some("no-melody"),
            Task::Envelopes => Some("no-visuals"),
            Task::Video => Some("no-video"),
        }
    }

    /// Whether a song can play before this task is settled (done or failed).
    pub fn needed_to_play(&self) -> bool {
        matches!(self, Task::Stem(_) | Task::Loudness)
    }
}

/// What a finishing task made.
pub enum Made {
    Files(Vec<(String, PathBuf)>),
    /// Nothing to make, with the warning to show (for example a song with no lyrics found).
    Nothing(&'static str),
}

/// The heavy work, so the scheduling is tested without YouTube or a GPU.
pub trait Work: Send + Sync + 'static {
    fn download(&self, spec: &JobSpec, progress: &(dyn Fn(f64) + Sync)) -> Result<Downloaded>;
    /// `part` is told each model pass as it starts: its number from 1, and how many there are.
    fn separate(
        &self,
        spec: &JobSpec,
        input: &Path,
        part: &(dyn Fn(u32, u32) + Sync),
    ) -> Result<Separated>;
    /// Look the words up; returns the `done` line of `songbird-lyrics fetch`.
    fn find_lyrics(&self, spec: &JobSpec) -> Result<Value>;
    /// Run one finishing task. `lyrics` is the looked-up or sent words, for `Task::Lyrics`.
    fn finish(
        &self,
        task: &Task,
        spec: &JobSpec,
        input: Option<&Downloaded>,
        song: Option<&Separated>,
        lyrics: Option<&Value>,
    ) -> Result<Made>;
    /// Remove a song's files once the room has them or gave up on them.
    fn clean_up(&self, _download: Option<&Downloaded>, _song: Option<&Separated>) {}
}

// ---------------------------------------------------------------------------------------------
// The board: every job and where it is.

#[derive(Debug, Clone, Copy, PartialEq, Eq)]
pub enum Phase {
    Queued,
    Downloading,
    Downloaded,
    Separating,
    Finishing,
    Done,
    Failed,
}

impl Phase {
    pub fn name(self) -> &'static str {
        match self {
            Phase::Queued => "queued",
            Phase::Downloading => "downloading",
            Phase::Downloaded => "downloaded",
            Phase::Separating => "separating",
            Phase::Finishing => "finishing",
            Phase::Done => "done",
            Phase::Failed => "failed",
        }
    }
    pub fn active(self) -> bool {
        !matches!(self, Phase::Done | Phase::Failed)
    }
}

struct Job {
    spec: JobSpec,
    seq: u64,
    phase: Phase,
    progress: Option<f64>,
    /// While separating: the model pass running now (from 1) and how many there are, so the
    /// host sees the step move (Trevor, 2026-12-05: "it looks stuck until it is finished").
    part: Option<(u32, u32)>,
    /// Served name to file.
    files: BTreeMap<String, PathBuf>,
    /// Every finishing task, settled or not, so the room can count them.
    tasks: Vec<Task>,
    /// Tasks not yet settled.
    pending: BTreeSet<Task>,
    /// Tasks that failed, with why (the room's log keeps it).
    failed: BTreeMap<String, String>,
    warnings: BTreeSet<&'static str>,
    error: Option<String>,
    timings: BTreeMap<&'static str, f64>,
    download: Option<Downloaded>,
    song: Option<Separated>,
    /// The words: None until looked up; Some(Err) when the lookup failed.
    lyrics: Option<Result<Value, String>>,
}

impl Job {
    fn playable(&self) -> bool {
        matches!(self.phase, Phase::Finishing | Phase::Done)
            && !self.pending.iter().any(Task::needed_to_play)
    }

    fn status(&self, dir_of: impl Fn(&Path) -> Option<u64>) -> Value {
        let files: BTreeMap<&String, u64> = self
            .files
            .iter()
            .filter_map(|(name, path)| dir_of(path).map(|size| (name, size)))
            .collect();
        json!({
            "id": self.spec.id,
            "youtube": self.spec.youtube,
            "priority": self.spec.priority,
            "phase": self.phase.name(),
            "progress": self.progress,
            "part": self.part.map(|(at, of)| json!({ "at": at, "of": of })),
            "playable": self.playable(),
            "files": files,
            "tasks": self.tasks.iter().map(Task::key).collect::<Vec<_>>(),
            "pending": self.pending.iter().map(Task::key).collect::<Vec<_>>(),
            "warnings": self.warnings,
            "failed": self.failed,
            "error": self.error,
            "seconds": self.song.as_ref().map(|s| s.seconds),
            "source": self.download.as_ref().map(|d| d.info.clone()),
            "timings": self.timings,
        })
    }
}

#[derive(Default)]
struct Board {
    jobs: BTreeMap<String, Job>,
    version: u64,
    next_seq: u64,
}

/// The job to start next from `phase`: lowest priority, then first sent.
fn next_in(jobs: &BTreeMap<String, Job>, phase: Phase) -> Option<String> {
    jobs.values()
        .filter(|j| j.phase == phase)
        .min_by_key(|j| (j.spec.priority, j.seq))
        .map(|j| j.spec.id.clone())
}

/// How a submit went.
#[derive(Debug, PartialEq, Eq)]
pub enum Submitted {
    New,
    /// The same id again: only its priority changed.
    Reordered,
}

pub struct Limits {
    pub songs_at_once: usize,
    pub downloads_at_once: usize,
}

pub struct Jobs<W: Work> {
    work: W,
    limits: Limits,
    board: Mutex<Board>,
    changed: Condvar,
    last_activity: Mutex<Instant>,
}

impl<W: Work> Jobs<W> {
    /// Start the pools. They live as long as the worker.
    pub fn start(work: W, limits: Limits) -> Arc<Self> {
        let limits = Limits {
            songs_at_once: limits.songs_at_once.max(1),
            downloads_at_once: limits.downloads_at_once.max(1),
        };
        let jobs = Arc::new(Jobs {
            work,
            limits,
            board: Mutex::new(Board::default()),
            changed: Condvar::new(),
            last_activity: Mutex::new(Instant::now()),
        });
        for _ in 0..jobs.limits.downloads_at_once {
            let jobs = jobs.clone();
            thread::spawn(move || jobs.download_loop());
        }
        for _ in 0..jobs.limits.songs_at_once {
            let jobs = jobs.clone();
            thread::spawn(move || jobs.separate_loop());
        }
        jobs
    }

    pub fn limits(&self) -> &Limits {
        &self.limits
    }

    /// Songs not yet done or failed.
    pub fn active(&self) -> usize {
        let board = self.board.lock().unwrap();
        board.jobs.values().filter(|j| j.phase.active()).count()
    }

    /// When a song last moved, for the worker's idle limit.
    pub fn last_activity(&self) -> Instant {
        *self.last_activity.lock().unwrap()
    }

    fn touch(&self, board: &mut Board) {
        board.version += 1;
        *self.last_activity.lock().unwrap() = Instant::now();
        self.changed.notify_all();
    }

    /// Queue a song, or change the priority of one already sent.
    pub fn submit(self: &Arc<Self>, spec: JobSpec) -> Result<Submitted> {
        let mut board = self.board.lock().unwrap();
        if let Some(job) = board.jobs.get_mut(&spec.id) {
            if job.spec.youtube != spec.youtube {
                bail!(
                    "job {} is already a different song ({})",
                    spec.id,
                    job.spec.youtube
                );
            }
            job.spec.priority = spec.priority;
            self.touch(&mut board);
            return Ok(Submitted::Reordered);
        }
        // Two jobs on one recording and model would share a stem folder.
        if let Some(other) = board.jobs.values().find(|j| {
            j.phase.active() && j.spec.youtube == spec.youtube && j.spec.model == spec.model
        }) {
            bail!(
                "job {} is already preparing {}",
                other.spec.id,
                spec.youtube
            );
        }
        let seq = board.next_seq;
        board.next_seq += 1;
        let lyrics = match &spec.lyrics {
            None => None,
            Some(LyricsSpec::Text { lines, language }) => Some(Ok(
                json!({ "found": true, "instrumental": false, "lines": lines, "language": language }),
            )),
            Some(LyricsSpec::Lookup { .. }) => None,
        };
        let look_up = matches!(spec.lyrics, Some(LyricsSpec::Lookup { .. }));
        let id = spec.id.clone();
        board.jobs.insert(
            id.clone(),
            Job {
                spec: spec.clone(),
                seq,
                phase: Phase::Queued,
                progress: None,
                part: None,
                files: BTreeMap::new(),
                tasks: Vec::new(),
                pending: BTreeSet::new(),
                failed: BTreeMap::new(),
                warnings: BTreeSet::new(),
                error: None,
                timings: BTreeMap::new(),
                download: None,
                song: None,
                lyrics,
            },
        );
        self.touch(&mut board);
        drop(board);
        // The words are looked up while the song downloads; they are small and quick.
        if look_up {
            let jobs = self.clone();
            thread::spawn(move || {
                let started = Instant::now();
                let found = jobs.work.find_lyrics(&spec).map_err(|e| format!("{e:#}"));
                let mut board = jobs.board.lock().unwrap();
                if let Some(job) = board.jobs.get_mut(&id) {
                    job.timings
                        .insert("lyricsLookup", started.elapsed().as_secs_f64());
                    job.lyrics = Some(found);
                    jobs.touch(&mut board);
                }
            });
        }
        Ok(Submitted::New)
    }

    /// Every job, after the board changes past `after` or `wait` passes.
    pub fn statuses(&self, after: Option<u64>, wait: Duration) -> Value {
        let mut board = self.board.lock().unwrap();
        if let Some(after) = after {
            let wait = wait.min(MAX_WAIT);
            board = self
                .changed
                .wait_timeout_while(board, wait, |b| b.version == after)
                .unwrap()
                .0;
        }
        let mut jobs: Vec<&Job> = board.jobs.values().collect();
        jobs.sort_by_key(|j| (j.spec.priority, j.seq));
        json!({
            "version": board.version,
            "songsAtOnce": self.limits.songs_at_once,
            "downloadsAtOnce": self.limits.downloads_at_once,
            "jobs": jobs.iter().map(|j| j.status(|p| fs::metadata(p).ok().map(|m| m.len()))).collect::<Vec<_>>(),
        })
    }

    /// A finished file of a job, by its served name.
    pub fn file(&self, id: &str, name: &str) -> Option<PathBuf> {
        let board = self.board.lock().unwrap();
        board.jobs.get(id)?.files.get(name).cloned()
    }

    /// Forget a job and delete its files. Work still running on it stops at its next step.
    pub fn remove(&self, id: &str) -> bool {
        let mut board = self.board.lock().unwrap();
        let Some(job) = board.jobs.remove(id) else {
            return false;
        };
        self.touch(&mut board);
        drop(board);
        // A step still running cleans up after itself when it finds the job gone.
        if !matches!(
            job.phase,
            Phase::Downloading | Phase::Separating | Phase::Finishing
        ) {
            self.work.clean_up(job.download.as_ref(), job.song.as_ref());
        }
        true
    }

    /// Take the next job in `from` once the pool has room, and move it to `to`.
    fn take(&self, from: Phase, to: Phase) -> (JobSpec, Option<Downloaded>) {
        let mut board = self.board.lock().unwrap();
        loop {
            if let Some(id) = next_in(&board.jobs, from) {
                let job = board.jobs.get_mut(&id).unwrap();
                job.phase = to;
                job.progress = None;
                job.part = None;
                let taken = (job.spec.clone(), job.download.clone());
                self.touch(&mut board);
                return taken;
            }
            board = self.changed.wait(board).unwrap();
        }
    }

    /// Change a job if it is still there; false when it was removed meanwhile.
    fn update(&self, id: &str, change: impl FnOnce(&mut Job)) -> bool {
        let mut board = self.board.lock().unwrap();
        let Some(job) = board.jobs.get_mut(id) else {
            return false;
        };
        change(job);
        self.touch(&mut board);
        true
    }

    fn download_loop(self: Arc<Self>) {
        loop {
            let (spec, _) = self.take(Phase::Queued, Phase::Downloading);
            let started = Instant::now();
            let progress = |fraction: f64| {
                let mut board = self.board.lock().unwrap();
                if let Some(job) = board.jobs.get_mut(&spec.id) {
                    // Whole percents only, so a status request is not woken for every line.
                    let rounded = (fraction * 100.0).floor() / 100.0;
                    if job.progress != Some(rounded) {
                        job.progress = Some(rounded);
                        self.touch(&mut board);
                    }
                }
            };
            let result = self.work.download(&spec, &progress);
            let seconds = started.elapsed().as_secs_f64();
            match result {
                Ok(download) => {
                    let kept = self.update(&spec.id, |job| {
                        job.timings.insert("download", seconds);
                        job.download = Some(download.clone());
                        job.progress = None;
                        job.phase = Phase::Downloaded;
                    });
                    if !kept {
                        self.work.clean_up(Some(&download), None);
                    }
                }
                Err(e) => {
                    self.update(&spec.id, |job| {
                        job.timings.insert("download", seconds);
                        job.phase = Phase::Failed;
                        job.error = Some(format!("Download failed: {e:#}"));
                    });
                }
            }
        }
    }

    fn separate_loop(self: Arc<Self>) {
        loop {
            let (spec, download) = self.take(Phase::Downloaded, Phase::Separating);
            let download = download.expect("a downloaded job has its download");
            let started = Instant::now();
            let part = |at: u32, of: u32| {
                let mut board = self.board.lock().unwrap();
                if let Some(job) = board.jobs.get_mut(&spec.id)
                    && job.part != Some((at, of))
                {
                    job.part = Some((at, of));
                    self.touch(&mut board);
                }
            };
            // Beats are tracked from the download, so they are done while the GPU separates.
            self.update(&spec.id, |job| {
                job.tasks = vec![Task::Beats];
                job.pending = BTreeSet::from([Task::Beats]);
            });
            {
                let (jobs, spec, download) = (self.clone(), spec.clone(), download.clone());
                thread::spawn(move || jobs.run_task(&Task::Beats, &spec, Some(&download), None));
            }
            let result = self.work.separate(&spec, &download.path, &part);
            let seconds = started.elapsed().as_secs_f64();
            match result {
                Ok(song) => {
                    let mut tasks: Vec<Task> =
                        song.stems.keys().map(|n| Task::Stem(n.clone())).collect();
                    // Every step always runs (Trevor, 2026-12-05: "Remove 13, keep 5").
                    tasks.extend([Task::Loudness, Task::Lyrics, Task::Melody, Task::Envelopes]);
                    if spec.video.is_some() {
                        tasks.push(Task::Video);
                    }
                    let package = song.dir.join("package.served.json");
                    let written = fs::write(&package, song.package.to_string());
                    let kept = self.update(&spec.id, |job| {
                        job.timings.insert("separate", seconds);
                        job.timings
                            .extend(song.timings.iter().map(|(k, v)| (*k, *v)));
                        job.song = Some(song.clone());
                        job.phase = Phase::Finishing;
                        job.part = None;
                        if written.is_ok() {
                            job.files.insert("package.json".into(), package);
                        }
                    });
                    if kept {
                        self.clone().finish(spec, tasks);
                    } else {
                        self.work.clean_up(Some(&download), Some(&song));
                    }
                }
                Err(e) => {
                    self.update(&spec.id, |job| {
                        job.timings.insert("separate", seconds);
                        job.phase = Phase::Failed;
                        job.error = Some(format!("Separation failed: {e:#}"));
                    });
                    self.work.clean_up(Some(&download), None);
                }
            }
        }
    }

    /// Run a song's finishing tasks on a thread of their own, so its GPU slot is free at once.
    fn finish(self: Arc<Self>, spec: JobSpec, tasks: Vec<Task>) {
        self.update(&spec.id, |job| {
            // Beside the steps started before the stems existed (beats), done or not.
            job.tasks.extend(tasks.iter().cloned());
            job.pending.extend(tasks.iter().cloned());
        });
        thread::spawn(move || {
            let (download, song) = {
                let board = self.board.lock().unwrap();
                match board.jobs.get(&spec.id) {
                    Some(job) => (job.download.clone(), job.song.clone()),
                    None => return,
                }
            };
            let (first, video): (Vec<Task>, Vec<Task>) =
                tasks.into_iter().partition(|t| *t != Task::Video);
            thread::scope(|s| {
                // Every step at once. The work shares the machine's cores by its own rule
                // (cores.rs): what a song needs before it starts is first in line, the rest
                // takes the cores left over.
                let running: Vec<_> = first
                    .iter()
                    .map(|task| {
                        let (jobs, spec, download, song) = (&self, &spec, &download, &song);
                        s.spawn(move || jobs.run_task(task, spec, download.as_ref(), song.as_ref()))
                    })
                    .collect();
                // The music video is a download, and comes once the song can play.
                for (task, handle) in first.iter().zip(running) {
                    if task.needed_to_play() {
                        let _ = handle.join();
                    }
                }
                for task in &video {
                    let (jobs, spec, download, song) = (&self, &spec, &download, &song);
                    s.spawn(move || jobs.run_task(task, spec, download.as_ref(), song.as_ref()));
                }
            });
            // A step started before the stems existed may still be running.
            {
                let mut board = self.board.lock().unwrap();
                while board
                    .jobs
                    .get(&spec.id)
                    .is_some_and(|job| job.phase == Phase::Finishing && !job.pending.is_empty())
                {
                    board = self.changed.wait(board).unwrap();
                }
            }
            let still_here = self.update(&spec.id, |job| {
                if job.phase == Phase::Finishing {
                    job.phase = Phase::Done;
                }
            });
            if !still_here {
                self.work.clean_up(download.as_ref(), song.as_ref());
            }
        });
    }

    fn run_task(
        &self,
        task: &Task,
        spec: &JobSpec,
        download: Option<&Downloaded>,
        song: Option<&Separated>,
    ) {
        let lyrics = if *task == Task::Lyrics {
            match self.wait_for_lyrics(&spec.id) {
                Some(Ok(value)) => Some(value),
                Some(Err(e)) => {
                    self.settle(spec, task, Err(anyhow!("lyrics lookup failed: {e}")), 0.0);
                    return;
                }
                None => {
                    self.settle(spec, task, Ok(Made::Nothing("no-lyrics")), 0.0);
                    return;
                }
            }
        } else {
            None
        };
        let started = Instant::now();
        let result = self
            .work
            .finish(task, spec, download, song, lyrics.as_ref());
        self.settle(spec, task, result, started.elapsed().as_secs_f64());
    }

    /// The words for a job: waits for the lookup started when it was queued. None when the job
    /// has none coming (no lyrics asked for) or is gone.
    fn wait_for_lyrics(&self, id: &str) -> Option<Result<Value, String>> {
        let mut board = self.board.lock().unwrap();
        loop {
            let job = board.jobs.get(id)?;
            if let Some(found) = &job.lyrics {
                return Some(found.clone());
            }
            if !matches!(job.spec.lyrics, Some(LyricsSpec::Lookup { .. })) {
                return None;
            }
            board = self.changed.wait(board).unwrap();
        }
    }

    fn settle(&self, spec: &JobSpec, task: &Task, result: Result<Made>, seconds: f64) {
        self.update(&spec.id, |job| {
            job.pending.remove(task);
            if seconds > 0.0 {
                let name: &'static str = match task {
                    Task::Stem(_) => "opus",
                    Task::Loudness => "loudness",
                    Task::Lyrics => "lyrics",
                    Task::Beats => "beats",
                    Task::Melody => "melody",
                    Task::Envelopes => "envelopes",
                    Task::Video => "video",
                };
                // Stems run side by side: keep the longest.
                let slot = job.timings.entry(name).or_insert(0.0);
                *slot = slot.max(seconds);
            }
            match result {
                Ok(Made::Files(files)) => job.files.extend(files),
                Ok(Made::Nothing(warning)) => {
                    job.warnings.insert(warning);
                }
                Err(e) => {
                    job.failed.insert(task.key(), format!("{e:#}"));
                    match task.warning() {
                        Some(w) => {
                            job.warnings.insert(w);
                        }
                        None => {
                            job.phase = Phase::Failed;
                            job.error = Some(format!("{} failed: {e:#}", task.key()));
                        }
                    }
                }
            }
        });
    }
}

// ---------------------------------------------------------------------------------------------
// The real work on a GPU machine.

pub struct MachineWork {
    pub manifest: Arc<Manifest>,
    /// Downloads, stems and served files.
    pub work: PathBuf,
    pub models_dir: PathBuf,
    pub engine: Option<PathBuf>,
    pub backend: String,
    pub engine_version: Option<String>,
    pub tools: youtube::Tools,
    /// The songbird-lyrics program, for LRCLIB and word timing.
    pub lyrics_bin: PathBuf,
    /// Held while the word-timing models download at start, so a song's first use waits for them
    /// instead of racing the download; true once they are installed.
    pub lyrics_models: Arc<Mutex<bool>>,
    /// Held while the beat models download at start.
    pub beat_models: Arc<Mutex<()>>,
    /// Held while the lead vocal model downloads and converts at start (package::LEAD_MODEL).
    pub lead_model: Arc<Mutex<()>>,
    /// Held while a six-part model a song asks for is checked and, if missing, downloaded, so two
    /// songs never fetch the same file at once.
    pub part_models: Arc<Mutex<()>>,
    /// audio.cpp's library with the separation models kept loaded, once the worker has fetched
    /// and warmed it up (engine_lib.rs, worker.rs); until then songs go through audiocpp_cli.
    pub warm: Arc<OnceLock<Arc<crate::engine_lib::Warm>>>,
    /// Turns on the GPU with the text model that picks song facts (text_model.rs).
    pub gpu: Arc<crate::text_model::GpuTurns>,
    /// The machine's processor cores, shared by every song's steps after separation: what a
    /// song needs before it starts is first in line, the rest takes what is left (cores.rs).
    pub cores: Arc<Cores>,
}

/// Hears how a start-up download or check ended, by name.
pub type Report = Arc<dyn Fn(&'static str, Result<(), String>) + Send + Sync>;

/// The word-timing model: one file that aligns words and, for lyrics with no line times,
/// transcribes the singing (lyrics/aligner.toml).
fn install_lyrics_models(bin: &Path, models_dir: &Path) -> Result<(), String> {
    let args = [
        "install".into(),
        "--models-dir".into(),
        models_dir.display().to_string(),
    ];
    run_tool(bin, &args)
        .map(|_| ())
        .map_err(|e| format!("{e:#}"))
}

impl MachineWork {
    /// Fetch the models the finishing steps use while the first song downloads. `report` hears
    /// how the start-up checks ended ("beat-models", "lead-model"), for the worker's readiness.
    /// `later` hears how the word-timing models ended ("lyrics-models"): they are fetched at the
    /// same time but are not a start-up check, because no song times its words before its stems
    /// exist. On a rented RTX 4080 Super they were the last check by 16 s (2026-12-05: the
    /// aligner and speech recogniser, 2.3 GB from Hugging Face, took 23.6 s against 7.4 s for
    /// every other check; docs/rented-gpu.md, "The word-timing models are not a start-up check"). Hugging Face is still checked at start, as the lead
    /// vocal model comes from there too.
    pub fn warm_up(&self, report: Report, later: Report) {
        let (bin, dir, lock) = (
            self.lyrics_bin.clone(),
            self.models_dir.clone(),
            self.lyrics_models.clone(),
        );
        let held = Arc::new(std::sync::atomic::AtomicUsize::new(0));
        let count = held.clone();
        thread::spawn(move || {
            let mut installed = lock.lock().unwrap();
            count.fetch_add(1, std::sync::atomic::Ordering::SeqCst);
            let result = install_lyrics_models(&bin, &dir);
            *installed = result.is_ok();
            later("lyrics-models", result);
        });
        let (dir, lock, manifest, engine) = (
            self.models_dir.clone(),
            self.lead_model.clone(),
            self.manifest.clone(),
            self.engine.clone(),
        );
        let count = held.clone();
        let say = report.clone();
        thread::spawn(move || {
            let _held = lock.lock().unwrap();
            count.fetch_add(1, std::sync::atomic::Ordering::SeqCst);
            let result = manifest
                .model(package::LEAD_MODEL)
                .and_then(|m| engine::install_model_with(&dir, m, engine.as_deref(), |_, _| {}))
                .map(|_| ())
                .map_err(|e| format!("{e:#}"));
            say("lead-model", result);
        });
        let (dir, lock) = (self.models_dir.clone(), self.beat_models.clone());
        let count = held.clone();
        thread::spawn(move || {
            let _held = lock.lock().unwrap();
            count.fetch_add(1, std::sync::atomic::Ordering::SeqCst);
            let result = [beats::Size::Full, beats::Size::Small]
                .into_iter()
                .try_for_each(|size| beats::model_paths(&dir, size, true).map(|_| ()))
                .map_err(|e| format!("{e:#}"));
            report("beat-models", result);
        });
        // The locks must be held before any song can ask for them.
        while held.load(std::sync::atomic::Ordering::SeqCst) < 3 {
            thread::sleep(Duration::from_millis(5));
        }
    }

    /// Once the machine is ready for songs (`ready` says Some(true)), fetches audio.cpp's library,
    /// loads every separation model on the machine and runs each once on a short clip, so the first
    /// song pays no loading and an RTX 50 card has compiled its GPU code (engine_lib.rs). Songs
    /// use it from then on; until then, and if anything here fails, they use audiocpp_cli.
    pub fn keep_models_loaded(
        &self,
        tools_dir: PathBuf,
        songs_at_once: usize,
        ready: impl Fn() -> Option<bool> + Send + 'static,
        later: Report,
    ) {
        let (manifest, dir, lead, slot, work) = (
            self.manifest.clone(),
            self.models_dir.clone(),
            self.lead_model.clone(),
            self.warm.clone(),
            self.work.join("engine-library"),
        );
        thread::spawn(move || {
            loop {
                match ready() {
                    Some(true) => break,
                    Some(false) => return later("engine-library", Err("machine not ready".into())),
                    None => thread::sleep(Duration::from_millis(500)),
                }
            }
            let result = (|| -> Result<()> {
                let path =
                    tools::install_audiocpp_lib(&tools_dir, &manifest.tools, &mut |_, _, _| {})?;
                let lib = crate::engine_lib::Library::open(&path)?;
                let threads = thread::available_parallelism().map_or(4, |n| n.get());
                let warm = crate::engine_lib::Warm::new(lib, songs_at_once, threads);
                // Waits for the karaoke model, which the worker converts at start.
                drop(lead.lock().unwrap());
                fs::create_dir_all(&work)?;
                let clip = work.join("clip.wav");
                audio::write_wav(&clip, &warm_up_clip(manifest.engine.sample_rate))?;
                for id in [
                    package::LEAD_MODEL,
                    package::DEFAULT_MODEL,
                    package::SW_MODEL,
                ] {
                    let model = manifest.model(id)?;
                    if let Some(file) = engine::installed_model(&dir, model)? {
                        warm.separate(model, &file, None, &clip, &work.join(id))?;
                    }
                }
                let _ = fs::remove_dir_all(&work);
                slot.set(Arc::new(warm))
                    .map_err(|_| anyhow!("the library was loaded twice"))
            })();
            later("engine-library", result.map_err(|e| format!("{e:#}")));
        });
    }

    fn served_package(pkg: &package::Package, kbps: u32) -> Value {
        let mut value = serde_json::to_value(pkg).unwrap_or(Value::Null);
        let stems: BTreeMap<&String, String> = pkg
            .stems
            .keys()
            .map(|name| (name, format!("{name}.opus")))
            .collect();
        value["stems"] = json!(stems);
        value["encoding"] = json!({ "codec": "opus", "container": "ogg", "kbps": kbps, "rate": opus_out::OPUS_RATE });
        value
    }
}

impl Work for MachineWork {
    fn download(&self, spec: &JobSpec, progress: &(dyn Fn(f64) + Sync)) -> Result<Downloaded> {
        let out = self.work.join("downloads");
        // yt-dlp's progress arrives on its own thread; it is passed on through a channel.
        let (tx, rx) = std::sync::mpsc::channel::<f64>();
        let tx = Mutex::new(tx);
        let fetched = thread::scope(|s| {
            let tools = &self.tools;
            let handle = s.spawn(move || {
                youtube::fetch(tools, &spec.youtube, &out, None, move |_, f| {
                    let _ = tx.lock().unwrap().send(f);
                })
            });
            for fraction in rx {
                progress(fraction);
            }
            handle
                .join()
                .map_err(|_| anyhow!("download thread panicked"))?
        })?;
        Ok(Downloaded {
            path: fetched.path.clone(),
            info: json!({
                "title": fetched.title, "channel": fetched.channel, "duration": fetched.duration,
                "codec": fetched.codec, "bitrateKbps": fetched.bitrate_kbps,
            }),
        })
    }

    fn separate(
        &self,
        spec: &JobSpec,
        input: &Path,
        part: &(dyn Fn(u32, u32) + Sync),
    ) -> Result<Separated> {
        let model = self.manifest.model(&spec.model)?;
        if !self.models_dir.join(&model.file).exists() {
            // The start script installs the host's chosen six-part model; this fetches the other
            // when the host changes it while the machine runs. package::separate checks the hash.
            let _one = self.part_models.lock().unwrap();
            engine::install_model_with(&self.models_dir, model, self.engine.as_deref(), |_, _| {})?;
        }
        // Every song gets a backing stem: the lead singer is split off first.
        let lead = package::LEAD_MODEL.to_string();
        {
            // Waits for the start-up download, and fetches the model again if that failed.
            let _ready = self.lead_model.lock().unwrap();
            engine::install_model_with(
                &self.models_dir,
                self.manifest.model(&lead)?,
                self.engine.as_deref(),
                |_, _| {},
            )?;
        }
        let req = package::Request {
            input: input.to_path_buf(),
            cache: self.work.join("stems"),
            models_dir: self.models_dir.clone(),
            model: spec.model.clone(),
            backend: self.backend.clone(),
            overlap: None,
            engine: self.engine.clone(),
            force: false,
            engine_version: self.engine_version.clone(),
            lead: Some(lead),
            warm: self.warm.get().cloned(),
        };
        let turn = self.gpu.song();
        // Room on the processor for the engine while it runs, so the GPU is not kept waiting.
        let _engine = self.cores.for_engine();
        // With a lead model the lead singer is split off first, then the rest: two passes.
        let passes = 1 + u32::from(req.lead.is_some());
        let started = Instant::now();
        let mut marks: Vec<(&'static str, f64)> = Vec::new();
        let sampler = GpuSampler::start();
        let pkg = package::separate(&self.manifest, &req, |event, _| {
            let at = started.elapsed().as_secs_f64();
            match event {
                "separate-lead" => {
                    part(1, passes);
                    marks.push(("separate-lead", at));
                }
                "separate" => {
                    part(passes, passes);
                    marks.push(("separate", at));
                }
                "check" => marks.push(("check", at)),
                _ => {}
            }
        });
        let used = sampler.finish();
        drop(turn);
        let pkg = pkg?;
        let dir = package::package_dir(&req.cache, &pkg.input_sha256, &req.model_key());
        let expected = model.stems.len() + usize::from(req.lead.is_some());
        if pkg.stems.len() != expected {
            bail!("expected stems {:?}, got {:?}", model.stems, pkg.stems);
        }
        let mut timings = separation_parts(&marks, started.elapsed().as_secs_f64());
        if let Some(used) = used {
            timings.insert("gpuBusyPercent", used.busy_percent);
            timings.insert("gpuPeakMb", used.peak_mb);
        }
        Ok(Separated {
            package: Self::served_package(&pkg, spec.kbps),
            stems: pkg.stems.clone(),
            seconds: pkg.seconds,
            dir,
            timings,
        })
    }

    fn find_lyrics(&self, spec: &JobSpec) -> Result<Value> {
        let Some(LyricsSpec::Lookup {
            title,
            artist,
            album,
            seconds,
        }) = &spec.lyrics
        else {
            bail!("no lookup asked for");
        };
        let mut args = vec![
            "fetch".to_string(),
            "--title".into(),
            title.clone(),
            "--artist".into(),
            artist.clone(),
        ];
        if let Some(album) = album {
            args.extend(["--album".into(), album.clone()]);
        }
        if let Some(seconds) = seconds.filter(|s| *s > 0.0) {
            args.extend(["--duration".into(), format!("{}", seconds.round())]);
        }
        run_tool(&self.lyrics_bin, &args)
    }

    fn finish(
        &self,
        task: &Task,
        spec: &JobSpec,
        input: Option<&Downloaded>,
        song: Option<&Separated>,
        lyrics: Option<&Value>,
    ) -> Result<Made> {
        let song_dir = || song.map(|s| s.dir.clone()).context("no stems");
        let one = |name: &str, path: PathBuf| Ok(Made::Files(vec![(name.to_string(), path)]));
        match task {
            Task::Stem(name) => {
                let _core = self.cores.first();
                let song = song.context("no stems")?;
                let wav = song
                    .stems
                    .get(name)
                    .with_context(|| format!("no stem {name}"))?;
                let out = song.dir.join(format!("{name}.opus"));
                opus_out::encode_file(&song.dir.join(wav), &out, spec.kbps)?;
                one(&format!("{name}.opus"), out)
            }
            Task::Loudness => match song {
                Some(song) => {
                    let _core = self.cores.first();
                    let (_, path) = loudness::loudness_for_package(&song.dir, false, |_, _| {})?;
                    one("loudness.json", path)
                }
                None => {
                    let input = input.context("no download")?;
                    let measured = loudness::loudness_of_file(&input.path)?;
                    let path = input.path.with_extension("loudness.json");
                    fs::write(&path, serde_json::to_vec(&measured)?)?;
                    one("loudness.json", path)
                }
            },
            Task::Video => {
                let height = spec.video.context("no video asked for")?;
                // The audio is already there, so only the video stream is downloaded.
                let fetched = youtube::fetch(
                    &self.tools,
                    &spec.youtube,
                    &self.work.join("downloads"),
                    Some(height),
                    |_, _| {},
                )?;
                one("video.mp4", fetched.video_path.context("no video file")?)
            }
            Task::Beats => {
                // Waits for the start-up download of the beat models, no longer.
                drop(self.beat_models.lock().unwrap());
                let size = beats::Size::parse(&spec.beats)?;
                let path = match song {
                    Some(song) => {
                        beats::beats_for_package(
                            &song.dir,
                            &self.models_dir,
                            size,
                            false,
                            &self.cores,
                            |_, _| {},
                        )?
                        .1
                    }
                    // Before the stems exist: from the download, which is the same song.
                    None => {
                        let input = input.context("no download")?;
                        beats::beats_for_download(&input.path, &self.models_dir, size, &self.cores)?
                            .1
                    }
                };
                one("beats.json", path)
            }
            Task::Melody => {
                let (_, path) =
                    melody::melody_for_package(&song_dir()?, false, &self.cores, |_, _| {})?;
                one("melody.json", path)
            }
            Task::Envelopes => {
                let _core = self.cores.when_free();
                let (_, path) = envelope::envelopes_for_package(&song_dir()?, false)?;
                one("envelopes.json", path)
            }
            Task::Lyrics => {
                let song = song.context("no stems")?;
                let found = lyrics.context("no words")?;
                let Some(source) = lyrics_source(found) else {
                    return Ok(Made::Nothing("no-lyrics"));
                };
                let vocals = song.stems.get("vocals").context("no vocal stem")?;
                let source_path = song.dir.join("lyrics.source.json");
                fs::write(&source_path, source.to_string())?;
                let found_path = song.dir.join("lyrics.found.json");
                fs::write(&found_path, found.to_string())?;
                let out = song.dir.join("lyrics.json");
                let mut args = vec![
                    "align".to_string(),
                    "--vocals".into(),
                    song.dir.join(vocals).display().to_string(),
                    "--lyrics".into(),
                    source_path.display().to_string(),
                    "--models-dir".into(),
                    self.models_dir.display().to_string(),
                    "--backend".into(),
                    self.backend.clone(),
                    "--out".into(),
                    out.display().to_string(),
                ];
                if let Some(language) = found.get("language").and_then(Value::as_str) {
                    args.extend(["--language".into(), language.to_string()]);
                }
                if let Some(engine) = &self.engine {
                    args.extend(["--engine".into(), engine.display().to_string()]);
                }
                args.push("--every-choice".into());
                {
                    // Waits for the start-up download, and fetches the models again if it failed.
                    let mut installed = self.lyrics_models.lock().unwrap();
                    if !*installed {
                        install_lyrics_models(&self.lyrics_bin, &self.models_dir)
                            .map_err(|e| anyhow!("word timing models: {e}"))?;
                        *installed = true;
                    }
                }
                {
                    // A song does not start before its words are timed, so this is first in
                    // line too. The tool is a program of its own; one core is our own estimate
                    // of what it uses beside the GPU.
                    let _core = self.cores.first();
                    run_tool(&self.lyrics_bin, &args)?;
                }
                let mut files = vec![
                    ("lyrics.json".to_string(), out),
                    ("lyrics.found.json".to_string(), found_path),
                ];
                for name in OTHER_TIMINGS {
                    let path = song.dir.join(name);
                    if path.is_file() {
                        files.push((name.to_string(), path));
                    }
                }
                // Latin letters for non-Latin words; small, and only a nicety if it fails.
                if let Ok((_, path)) =
                    roman::roman_for_package(&song.dir, Some(&self.models_dir), false)
                {
                    files.push(("roman.json".into(), path));
                }
                Ok(Made::Files(files))
            }
        }
    }

    fn clean_up(&self, download: Option<&Downloaded>, song: Option<&Separated>) {
        if let Some(d) = download {
            let _ = fs::remove_file(&d.path);
            let _ = fs::remove_file(d.path.with_extension("loudness.json"));
            let _ = fs::remove_file(d.path.with_extension("beats.json"));
            let _ = fs::remove_file(d.path.with_extension("video.mp4"));
        }
        if let Some(s) = song {
            let _ = fs::remove_dir_all(&s.dir);
        }
    }
}

/// The lines to time, as `songbird-lyrics align --lyrics` reads them, from `fetch`'s `done`
/// line or the lines the room sent. None when there are no words to time (not found,
/// instrumental, or only empty lines).
/// Who to credit for the lines' singers (`singersFrom`, from Unison) goes along with them.
pub fn lyrics_source(found: &Value) -> Option<Value> {
    if found.get("found") != Some(&Value::Bool(true))
        || found.get("instrumental") == Some(&Value::Bool(true))
    {
        return None;
    }
    let lines: Vec<Value> = found
        .get("lines")?
        .as_array()?
        .iter()
        .filter(|line| {
            line.get("text")
                .and_then(Value::as_str)
                .is_some_and(|t| !t.trim().is_empty())
        })
        .cloned()
        .collect();
    if lines.is_empty() {
        return None;
    }
    match found.get("singersFrom").filter(|c| c.is_object()) {
        Some(credit) => Some(json!({ "lines": lines, "singersFrom": credit })),
        None => Some(json!({ "lines": lines })),
    }
}

/// Run one of our programs that prints JSON lines, and return its `done` line.
pub fn run_tool(bin: &Path, args: &[String]) -> Result<Value> {
    let out = Command::new(bin)
        .args(args)
        .output()
        .with_context(|| format!("run {}", bin.display()))?;
    let stdout = String::from_utf8_lossy(&out.stdout);
    let mut done = None;
    let mut error = None;
    for line in stdout.lines() {
        let Ok(v) = serde_json::from_str::<Value>(line) else {
            continue;
        };
        match v.get("event").and_then(Value::as_str) {
            Some("done") => done = Some(v),
            Some("error") => error = v.get("message").and_then(Value::as_str).map(String::from),
            _ => {}
        }
    }
    if let Some(message) = error {
        bail!("{message}");
    }
    match (out.status.success(), done) {
        (true, Some(done)) => Ok(done),
        _ => {
            let stderr = String::from_utf8_lossy(&out.stderr);
            let tail: Vec<&str> = stderr.lines().rev().take(5).collect();
            bail!(
                "{} {} exited with {}: {}",
                bin.display(),
                args.first().map(String::as_str).unwrap_or(""),
                out.status,
                tail.into_iter().rev().collect::<Vec<_>>().join(" / ")
            )
        }
    }
}

/// Eight seconds of quiet noise for warming up the separation models: every model runs the same
/// GPU code on it as on a song.
fn warm_up_clip(rate: u32) -> audio::Pcm {
    let mut seed = 0x2545_f491_u32;
    let frames = rate as usize * 8;
    let mut channel = || {
        (0..frames)
            .map(|_| {
                seed ^= seed << 13;
                seed ^= seed >> 17;
                seed ^= seed << 5;
                (seed as f32 / u32::MAX as f32 - 0.5) * 0.05
            })
            .collect::<Vec<f32>>()
    };
    audio::Pcm {
        rate,
        channels: vec![channel(), channel()],
    }
}

#[cfg(test)]
mod tests {
    use super::*;
    use std::sync::atomic::{AtomicBool, AtomicUsize, Ordering};

    /// A fake machine: each step sleeps a little and records what ran at once.
    #[derive(Default)]
    struct Fake {
        log: Mutex<Vec<String>>,
        separating: AtomicUsize,
        most_separating: AtomicUsize,
        downloading: AtomicUsize,
        most_downloading: AtomicUsize,
        fail_download: Mutex<BTreeSet<String>>,
        fail_task: Mutex<BTreeSet<String>>,
        /// Held to stop downloads from finishing, so a test can queue songs first.
        gate: Mutex<()>,
        cleaned: AtomicUsize,
        /// Log lines ("melody a") that must be there before a stem or the loudness ends.
        hold_until_started: Mutex<Vec<String>>,
        /// Separation does not end until the song's beats have started.
        separate_waits_for_beats: AtomicBool,
    }

    fn bump(now: &AtomicUsize, most: &AtomicUsize) {
        let n = now.fetch_add(1, Ordering::SeqCst) + 1;
        most.fetch_max(n, Ordering::SeqCst);
    }

    impl Work for Arc<Fake> {
        fn download(&self, spec: &JobSpec, progress: &(dyn Fn(f64) + Sync)) -> Result<Downloaded> {
            bump(&self.downloading, &self.most_downloading);
            self.log
                .lock()
                .unwrap()
                .push(format!("download {}", spec.id));
            progress(0.5);
            thread::sleep(Duration::from_millis(20));
            drop(self.gate.lock().unwrap());
            self.downloading.fetch_sub(1, Ordering::SeqCst);
            if self.fail_download.lock().unwrap().contains(&spec.id) {
                bail!("HTTP Error 403");
            }
            Ok(Downloaded {
                path: PathBuf::from(format!("/x/{}.m4a", spec.youtube)),
                info: json!({ "title": spec.id }),
            })
        }
        fn separate(
            &self,
            spec: &JobSpec,
            _input: &Path,
            part: &(dyn Fn(u32, u32) + Sync),
        ) -> Result<Separated> {
            part(1, 1);
            bump(&self.separating, &self.most_separating);
            self.log
                .lock()
                .unwrap()
                .push(format!("separate {}", spec.id));
            thread::sleep(Duration::from_millis(40));
            let held = Instant::now();
            let beats = format!("beats {}", spec.id);
            while self.separate_waits_for_beats.load(Ordering::SeqCst)
                && !self.log.lock().unwrap().contains(&beats)
            {
                if held.elapsed() > Duration::from_secs(3) {
                    bail!("beats did not start while the song separated");
                }
                thread::sleep(Duration::from_millis(2));
            }
            self.separating.fetch_sub(1, Ordering::SeqCst);
            Ok(Separated {
                dir: PathBuf::from(format!("/x/{}", spec.id)),
                stems: [("vocals", "vocals.wav"), ("drums", "drums.wav")]
                    .into_iter()
                    .map(|(a, b)| (a.to_string(), b.to_string()))
                    .collect(),
                seconds: 200.0,
                package: json!({}),
                timings: BTreeMap::from([("separateRest", 0.04)]),
            })
        }
        fn find_lyrics(&self, _spec: &JobSpec) -> Result<Value> {
            thread::sleep(Duration::from_millis(10));
            Ok(json!({ "found": true, "lines": [{ "text": "la la" }] }))
        }
        fn finish(
            &self,
            task: &Task,
            spec: &JobSpec,
            _input: Option<&Downloaded>,
            _song: Option<&Separated>,
            lyrics: Option<&Value>,
        ) -> Result<Made> {
            self.log
                .lock()
                .unwrap()
                .push(format!("{} {}", task.key(), spec.id));
            if self.fail_task.lock().unwrap().contains(&task.key()) {
                bail!("broke");
            }
            if task.needed_to_play() {
                let wanted = self.hold_until_started.lock().unwrap().clone();
                let held = Instant::now();
                while !wanted.iter().all(|w| self.log.lock().unwrap().contains(w)) {
                    if held.elapsed() > Duration::from_secs(3) {
                        bail!("the other steps did not start while this one ran");
                    }
                    thread::sleep(Duration::from_millis(2));
                }
            }
            if *task == Task::Lyrics {
                assert!(lyrics.is_some());
            }
            thread::sleep(Duration::from_millis(5));
            Ok(Made::Files(vec![(
                format!("{}.out", task.key()),
                PathBuf::from("/dev/null"),
            )]))
        }
        fn clean_up(&self, _: Option<&Downloaded>, _: Option<&Separated>) {
            self.cleaned.fetch_add(1, Ordering::SeqCst);
        }
    }

    fn spec(id: &str, priority: i64) -> JobSpec {
        let mut youtube = format!("{id:_<11}");
        youtube.truncate(11);
        JobSpec {
            id: id.into(),
            youtube,
            priority,
            model: "htdemucs".into(),
            kbps: 128,
            lyrics: Some(LyricsSpec::Lookup {
                title: "t".into(),
                artist: "a".into(),
                album: None,
                seconds: Some(200.0),
            }),
            beats: "full".into(),
            video: None,
        }
    }

    fn wait_all_done<W: Work>(jobs: &Jobs<W>) -> Value {
        let started = Instant::now();
        loop {
            let s = jobs.statuses(None, Duration::ZERO);
            let all = s["jobs"].as_array().unwrap();
            if all
                .iter()
                .all(|j| j["phase"] == "done" || j["phase"] == "failed")
            {
                return s;
            }
            assert!(started.elapsed() < Duration::from_secs(10), "stuck: {s}");
            thread::sleep(Duration::from_millis(5));
        }
    }

    fn job<'a>(s: &'a Value, id: &str) -> &'a Value {
        s["jobs"]
            .as_array()
            .unwrap()
            .iter()
            .find(|j| j["id"] == id)
            .unwrap()
    }

    #[test]
    fn a_job_is_checked_before_it_is_queued() {
        let ok = br#"{"id":"song-1","youtube":"dQw4w9WgXcQ"}"#;
        let s = parse_spec(ok).unwrap();
        assert_eq!(s.kbps, 160);
        assert_eq!(s.model, "htdemucs6");
        for bad in [
            r#"{"id":"../x","youtube":"dQw4w9WgXcQ"}"#,
            r#"{"id":"a","youtube":"not-an-id"}"#,
            r#"{"id":"a","youtube":"dQw4w9WgXcQ","kbps":100}"#,
            r#"{"id":"a","youtube":"dQw4w9WgXcQ","beats":"huge"}"#,
            r#"{"id":"a","youtube":"dQw4w9WgXcQ","surprise":1}"#,
            // No step can be switched off, so the old switches are refused like any unknown field.
            r#"{"id":"a","youtube":"dQw4w9WgXcQ","steps":{"melody":false}}"#,
        ] {
            assert!(parse_spec(bad.as_bytes()).is_err(), "{bad}");
        }
        let text = br#"{"id":"a","youtube":"dQw4w9WgXcQ","lyrics":{"lines":[{"text":"hi"}],"language":"en"}}"#;
        let s = parse_spec(text).unwrap();
        assert!(matches!(s.lyrics, Some(LyricsSpec::Text { .. })));
        let lookup = br#"{"id":"a","youtube":"dQw4w9WgXcQ","lyrics":{"title":"T","artist":"A"}}"#;
        assert!(matches!(
            parse_spec(lookup).unwrap().lyrics,
            Some(LyricsSpec::Lookup { .. })
        ));
    }

    #[test]
    fn words_to_time_only_when_there_are_some() {
        assert!(lyrics_source(&json!({ "found": false })).is_none());
        assert!(lyrics_source(&json!({ "found": true, "instrumental": true })).is_none());
        assert!(lyrics_source(&json!({ "found": true, "lines": [{ "text": "  " }] })).is_none());
        let found =
            json!({ "found": true, "lines": [{ "text": "" }, { "text": "hi", "start": 1.0 }] });
        assert_eq!(
            lyrics_source(&found).unwrap(),
            json!({ "lines": [{ "text": "hi", "start": 1.0 }] })
        );
        let sung = json!({ "found": true, "lines": [{ "text": "hi", "singers": ["Ivy"] }], "singersFrom": { "name": "Unison" } });
        assert_eq!(
            lyrics_source(&sung).unwrap(),
            json!({ "lines": [{ "text": "hi", "singers": ["Ivy"] }], "singersFrom": { "name": "Unison" } })
        );
    }

    #[test]
    fn every_step_runs_and_the_song_is_ready() {
        let fake = Arc::new(Fake::default());
        let jobs = Jobs::start(
            fake.clone(),
            Limits {
                songs_at_once: 2,
                downloads_at_once: 3,
            },
        );
        assert_eq!(jobs.submit(spec("a", 0)).unwrap(), Submitted::New);
        let s = wait_all_done(&jobs);
        let a = job(&s, "a");
        assert_eq!(a["phase"], "done", "{a}");
        assert_eq!(a["playable"], true);
        assert_eq!(a["warnings"], json!([]));
        let files: Vec<&String> = a["files"].as_object().unwrap().keys().collect();
        for name in [
            "stem:vocals.out",
            "stem:drums.out",
            "loudness.out",
            "lyrics.out",
            "beats.out",
            "melody.out",
            "envelopes.out",
        ] {
            assert!(files.iter().any(|f| *f == name), "{name} in {files:?}");
        }
        for t in ["download", "separate", "opus", "lyrics", "lyricsLookup"] {
            assert!(a["timings"][t].is_number(), "{t} timing in {a}");
        }
        // Every finishing task stays listed, so the room can count what is done.
        let tasks = a["tasks"].as_array().unwrap();
        for key in ["stem:vocals", "stem:drums", "loudness", "lyrics", "melody"] {
            assert!(tasks.iter().any(|t| t == key), "{key} in {tasks:?}");
        }
        assert_eq!(a["pending"], json!([]));
        assert_eq!(a["part"], Value::Null);
        assert_eq!(jobs.active(), 0);
    }

    #[test]
    fn the_separation_pass_is_reported_while_it_runs() {
        let fake = Arc::new(Fake::default());
        let jobs = Jobs::start(
            fake,
            Limits {
                songs_at_once: 1,
                downloads_at_once: 1,
            },
        );
        jobs.submit(spec("a", 0)).unwrap();
        let started = Instant::now();
        loop {
            let s = jobs.statuses(None, Duration::ZERO);
            let a = job(&s, "a");
            if a["phase"] == "separating" && !a["part"].is_null() {
                assert_eq!(a["part"], json!({ "at": 1, "of": 1 }));
                break;
            }
            assert!(a["phase"] != "done", "never saw the pass: {a}");
            assert!(started.elapsed() < Duration::from_secs(10), "stuck: {a}");
            thread::sleep(Duration::from_millis(1));
        }
    }

    #[test]
    fn the_next_song_goes_first_and_songs_overlap() {
        let fake = Arc::new(Fake::default());
        let gate = fake.gate.lock().unwrap();
        let jobs = Jobs::start(
            fake.clone(),
            Limits {
                songs_at_once: 2,
                downloads_at_once: 3,
            },
        );
        // Sent in this order, but "first" is next on stage.
        for (id, p) in [("late", 5), ("mid", 3), ("first", 1), ("later", 9)] {
            jobs.submit(spec(id, p)).unwrap();
        }
        // Downloads start as soon as songs are queued, three at a time.
        let started = Instant::now();
        while fake.downloading.load(Ordering::SeqCst) < 3 {
            assert!(started.elapsed() < Duration::from_secs(5));
            thread::sleep(Duration::from_millis(1));
        }
        drop(gate);
        let s = wait_all_done(&jobs);
        assert_eq!(fake.most_downloading.load(Ordering::SeqCst), 3);
        assert_eq!(fake.most_separating.load(Ordering::SeqCst), 2);
        // The three lowest went first; "later" waited for a free download.
        let log = fake.log.lock().unwrap().clone();
        let downloads: Vec<&str> = log
            .iter()
            .filter_map(|l| l.strip_prefix("download "))
            .collect();
        assert_eq!(downloads[3], "later", "{log:?}");
        assert_eq!(
            s["jobs"]
                .as_array()
                .unwrap()
                .iter()
                .map(|j| j["id"].as_str().unwrap())
                .collect::<Vec<_>>(),
            ["first", "mid", "late", "later"],
            "statuses list in priority order"
        );
    }

    #[test]
    fn a_new_priority_moves_a_waiting_song_up() {
        let fake = Arc::new(Fake::default());
        let jobs = Jobs::start(
            fake.clone(),
            Limits {
                songs_at_once: 1,
                downloads_at_once: 1,
            },
        );
        let gate = fake.gate.lock().unwrap();
        jobs.submit(spec("a", 1)).unwrap();
        while fake.downloading.load(Ordering::SeqCst) < 1 {
            thread::sleep(Duration::from_millis(1));
        }
        jobs.submit(spec("b", 2)).unwrap();
        jobs.submit(spec("c", 3)).unwrap();
        // The host's queue changed: c is next now.
        assert_eq!(jobs.submit(spec("c", 0)).unwrap(), Submitted::Reordered);
        drop(gate);
        wait_all_done(&jobs);
        let log = fake.log.lock().unwrap().clone();
        let downloads: Vec<&str> = log
            .iter()
            .filter_map(|l| l.strip_prefix("download "))
            .collect();
        // "a" had already started; then c before b.
        assert_eq!(downloads, ["a", "c", "b"], "{log:?}");
        let mut other = spec("c", 0);
        other.youtube = "zzzzzzzzzzz".into();
        assert!(jobs.submit(other).is_err(), "an id is one song for good");
    }

    #[test]
    fn beats_are_tracked_while_the_song_separates() {
        // Separation does not end until the beats have started, so the song finishes only if
        // they do not wait for the stems.
        let fake = Arc::new(Fake::default());
        fake.separate_waits_for_beats.store(true, Ordering::SeqCst);
        let jobs = Jobs::start(
            fake.clone(),
            Limits {
                songs_at_once: 1,
                downloads_at_once: 1,
            },
        );
        jobs.submit(spec("a", 0)).unwrap();
        let s = wait_all_done(&jobs);
        let a = job(&s, "a");
        assert_eq!(a["phase"], "done", "{s}");
        // Tracked once, listed among the song's steps, and its file is there.
        let log = fake.log.lock().unwrap().clone();
        assert_eq!(log.iter().filter(|l| *l == "beats a").count(), 1, "{log:?}");
        assert!(a["tasks"].as_array().unwrap().contains(&json!("beats")));
        assert!(a["files"].get("beats.out").is_some(), "{a}");
        assert_eq!(a["pending"], json!([]));
    }

    #[test]
    fn every_step_after_separation_starts_at_once() {
        // The stems and the loudness do not end until melody and the envelopes have started,
        // so the song finishes only if those do not wait for the encodes.
        let fake = Arc::new(Fake::default());
        *fake.hold_until_started.lock().unwrap() = vec!["melody a".into(), "envelopes a".into()];
        let jobs = Jobs::start(
            fake.clone(),
            Limits {
                songs_at_once: 1,
                downloads_at_once: 1,
            },
        );
        jobs.submit(spec("a", 0)).unwrap();
        let s = wait_all_done(&jobs);
        assert_eq!(job(&s, "a")["phase"], "done", "{s}");
        assert_eq!(job(&s, "a")["playable"], true);
        // A song is playable without them: only its stems and its loudness are needed.
        for task in [Task::Beats, Task::Melody, Task::Envelopes, Task::Lyrics] {
            assert!(!task.needed_to_play());
        }
        assert!(Task::Stem("vocals".into()).needed_to_play() && Task::Loudness.needed_to_play());
    }

    #[test]
    fn a_failed_extra_is_a_warning_and_a_failed_stem_fails_the_song() {
        let fake = Arc::new(Fake::default());
        fake.fail_task.lock().unwrap().insert("melody".into());
        let jobs = Jobs::start(
            fake.clone(),
            Limits {
                songs_at_once: 1,
                downloads_at_once: 1,
            },
        );
        jobs.submit(spec("a", 0)).unwrap();
        let s = wait_all_done(&jobs);
        let a = job(&s, "a");
        assert_eq!(a["phase"], "done");
        assert_eq!(a["playable"], true);
        assert_eq!(a["warnings"], json!(["no-melody"]));
        assert_eq!(a["failed"]["melody"], "broke");

        fake.fail_task.lock().unwrap().insert("stem:drums".into());
        jobs.submit(spec("b", 0)).unwrap();
        let s = wait_all_done(&jobs);
        let b = job(&s, "b");
        assert_eq!(b["phase"], "failed");
        assert_eq!(b["playable"], false);
        assert!(b["error"].as_str().unwrap().contains("stem:drums"));
    }

    #[test]
    fn a_music_video_comes_last_and_never_holds_the_song_back() {
        let fake = Arc::new(Fake::default());
        fake.fail_task.lock().unwrap().insert("video".into());
        let jobs = Jobs::start(
            fake.clone(),
            Limits {
                songs_at_once: 1,
                downloads_at_once: 1,
            },
        );
        let mut with_video = spec("a", 0);
        with_video.video = Some(720);
        jobs.submit(with_video).unwrap();
        let s = wait_all_done(&jobs);
        let a = job(&s, "a");
        assert_eq!(a["phase"], "done");
        assert_eq!(a["playable"], true);
        assert_eq!(a["warnings"], json!(["no-video"]));
        let log = fake.log.lock().unwrap().clone();
        let at = |line: &str| log.iter().position(|l| l == line).unwrap();
        assert!(at("stem:vocals a") < at("video a"));
        assert!(!Task::Video.needed_to_play());

        // Without video mode the step does not run.
        fake.log.lock().unwrap().clear();
        jobs.submit(spec("b", 0)).unwrap();
        wait_all_done(&jobs);
        assert!(!fake.log.lock().unwrap().iter().any(|l| l == "video b"));
    }

    #[test]
    fn a_video_height_outside_144_to_1080_is_refused() {
        let ok = br#"{"id":"song-1","youtube":"dQw4w9WgXcQ","video":720}"#;
        assert_eq!(parse_spec(ok).unwrap().video, Some(720));
        for bad in [100, 2160] {
            let body = format!(r#"{{"id":"song-1","youtube":"dQw4w9WgXcQ","video":{bad}}}"#);
            assert!(parse_spec(body.as_bytes()).is_err());
        }
    }

    #[test]
    fn a_failed_download_fails_only_that_song() {
        let fake = Arc::new(Fake::default());
        fake.fail_download.lock().unwrap().insert("bad".into());
        let jobs = Jobs::start(
            fake.clone(),
            Limits {
                songs_at_once: 1,
                downloads_at_once: 2,
            },
        );
        jobs.submit(spec("bad", 0)).unwrap();
        jobs.submit(spec("good", 1)).unwrap();
        let s = wait_all_done(&jobs);
        assert_eq!(job(&s, "bad")["phase"], "failed");
        assert!(
            job(&s, "bad")["error"]
                .as_str()
                .unwrap()
                .starts_with("Download failed: HTTP Error 403")
        );
        assert_eq!(job(&s, "good")["phase"], "done");
    }

    #[test]
    fn sent_words_are_timed_without_a_lookup_and_no_words_is_a_warning() {
        let fake = Arc::new(Fake::default());
        let jobs = Jobs::start(
            fake.clone(),
            Limits {
                songs_at_once: 1,
                downloads_at_once: 1,
            },
        );
        let mut sent = spec("sent", 0);
        sent.lyrics = Some(LyricsSpec::Text {
            lines: vec![json!({ "text": "hi" })],
            language: None,
        });
        let mut none = spec("none", 1);
        none.lyrics = None;
        jobs.submit(sent).unwrap();
        jobs.submit(none).unwrap();
        let s = wait_all_done(&jobs);
        assert!(job(&s, "sent")["files"]["lyrics.out"].is_number());
        assert!(job(&s, "sent")["timings"]["lyricsLookup"].is_null());
        assert_eq!(job(&s, "none")["warnings"], json!(["no-lyrics"]));
    }

    #[test]
    fn a_status_request_waits_for_a_change() {
        let fake = Arc::new(Fake::default());
        let jobs = Jobs::start(
            fake.clone(),
            Limits {
                songs_at_once: 1,
                downloads_at_once: 1,
            },
        );
        let v = jobs.statuses(None, Duration::ZERO)["version"]
            .as_u64()
            .unwrap();
        let started = Instant::now();
        let same = jobs.statuses(Some(v), Duration::from_millis(50));
        assert_eq!(same["version"].as_u64(), Some(v));
        assert!(started.elapsed() >= Duration::from_millis(50));
        let waiter = {
            let jobs = jobs.clone();
            thread::spawn(move || jobs.statuses(Some(v), Duration::from_secs(5)))
        };
        thread::sleep(Duration::from_millis(20));
        jobs.submit(spec("a", 0)).unwrap();
        let changed = waiter.join().unwrap();
        assert!(changed["version"].as_u64().unwrap() > v);
        wait_all_done(&jobs);
    }

    #[test]
    fn a_removed_song_is_cleaned_up() {
        let fake = Arc::new(Fake::default());
        let jobs = Jobs::start(
            fake.clone(),
            Limits {
                songs_at_once: 1,
                downloads_at_once: 1,
            },
        );
        jobs.submit(spec("a", 0)).unwrap();
        wait_all_done(&jobs);
        assert!(jobs.file("a", "loudness.out").is_some());
        assert!(jobs.remove("a"));
        assert!(!jobs.remove("a"));
        assert!(jobs.file("a", "loudness.out").is_none());
        assert_eq!(fake.cleaned.load(Ordering::SeqCst), 1);
        // The same song may be sent again once the first is gone.
        jobs.submit(spec("a", 0)).unwrap();
        wait_all_done(&jobs);
        let mut twin = spec("a2", 0);
        twin.youtube = spec("a", 0).youtube;
        jobs.submit(twin).unwrap();
        wait_all_done(&jobs);
        let mut busy = spec("a3", 0);
        busy.youtube = spec("b", 0).youtube;
        let fake2 = Arc::new(Fake::default());
        let gate = fake2.gate.lock().unwrap();
        let jobs2 = Jobs::start(
            fake2.clone(),
            Limits {
                songs_at_once: 1,
                downloads_at_once: 1,
            },
        );
        jobs2.submit(spec("b", 0)).unwrap();
        assert!(jobs2.submit(busy).is_err(), "one job per song at a time");
        drop(gate);
        wait_all_done(&jobs2);
    }
}
