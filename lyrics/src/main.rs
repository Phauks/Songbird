//! songbird-lyrics: fetch a song's lyrics and time every word against its vocal stem.
//!
//! Like songbird-processor, every command prints JSON lines on stdout: `progress` events, then
//! one `done` or `error`. Audio is only read from disk here; only song metadata goes to LRCLIB.

use std::path::PathBuf;

use anyhow::{Context, Result, anyhow};
use clap::{Parser, Subcommand};
use serde_json::json;

use songbird_lyrics::align::AlignedWord;
use songbird_lyrics::align::{ALIGN_RATE, Aligner};
use songbird_lyrics::anchor;
use songbird_lyrics::model::AlignModel;
use songbird_lyrics::pipeline::{
    BackingFrom, Options, Placement, Timed, WORD_SOURCES, WordSource, time_every_choice,
    time_lyrics, time_without_aligner,
};
use songbird_lyrics::text::{SourceLine, SourceLyrics, parse_lrc, parse_plain};
use songbird_lyrics::unison;
use songbird_lyrics::{language, lrclib, voice};
use songbird_processor::{audio, engine};

/// When `align` transcribes the stem to place lines.
#[derive(Debug, Clone, Copy, PartialEq, Eq, clap::ValueEnum)]
enum Transcribe {
    Auto,
    Always,
    Never,
}

#[derive(Parser)]
#[command(
    name = "songbird-lyrics",
    version,
    about = "Songbird's lyric fetch and word timing"
)]
struct Cli {
    #[command(subcommand)]
    command: Cmd,
}

#[derive(Subcommand)]
enum Cmd {
    /// Say which word-timing model is pinned and whether it is installed.
    Models {
        #[arg(long)]
        models_dir: PathBuf,
    },
    /// Download the pinned word-timing model (hash-checked). The one file aligns words and
    /// transcribes singing.
    Install {
        #[arg(long)]
        models_dir: PathBuf,
    },
    /// Look the song up on LRCLIB and print its lines (with line times when it has them).
    Fetch {
        #[arg(long)]
        title: String,
        #[arg(long)]
        artist: String,
        #[arg(long)]
        album: Option<String>,
        /// The catalogue (album track) length in seconds, not a music video's.
        #[arg(long)]
        duration: Option<f64>,
        #[arg(long, default_value = lrclib::BASE_URL)]
        base_url: String,
        /// Where to ask who sings each line (duets and groups); "off" skips it.
        #[arg(long, default_value = unison::BASE_URL)]
        unison_url: String,
    },
    /// Only estimate how far the lyrics' line times are from the recording (quick, no model).
    Offset {
        #[arg(long)]
        vocals: PathBuf,
        #[arg(long)]
        lyrics: PathBuf,
    },
    /// Time every word of a lyrics file against a vocal stem.
    Align {
        /// The separated vocal stem (any rate; WAV from songbird-processor).
        #[arg(long)]
        vocals: PathBuf,
        /// The backing vocal stem, for words in parentheses.
        #[arg(long)]
        backing: Option<PathBuf>,
        /// Which stem words in parentheses are timed on.
        #[arg(long, value_enum, default_value = "together")]
        backing_from: BackingFrom,
        /// Seconds a phrase in parentheses may run past the next line's start.
        #[arg(long, default_value_t = 0.25)]
        backing_late: f64,
        /// Lyrics: `fetch`'s JSON lines, an .lrc file (line-synced), an LRCLIB Lyricsfile (.yaml,
        /// word starts included), or plain text, one line per line.
        #[arg(long)]
        lyrics: PathBuf,
        /// Language code or name; guessed from the words when not given.
        #[arg(long)]
        language: Option<String>,
        #[arg(long)]
        models_dir: PathBuf,
        /// Longest audio span per aligner call, in seconds (the engine refuses about 120 s).
        #[arg(long, default_value_t = 30.0)]
        max_span: f64,
        /// How lines are placed before word alignment.
        #[arg(long, value_enum, default_value = "auto")]
        placement: Placement,
        /// Skip the second, refining pass (faster, less accurate).
        #[arg(long)]
        no_refine: bool,
        /// In the refining pass, keep long spans instead of one window per line.
        #[arg(long)]
        span_windows: bool,
        /// Seconds of slack around each line window. Tighter windows time words better when the
        /// line times are close (docs/lyrics.md, "Second round").
        #[arg(long, default_value_t = 0.25)]
        line_pad: f64,
        /// Lines on each side pooled into each line's own shift, for a recording whose timing
        /// moves away from the database's part way through (0: one shift for the song;
        /// docs/lyrics.md, "Fourth round").
        #[arg(long, default_value_t = 3)]
        local_lines: usize,
        /// Use a line's own shift only when it differs from the song's by at least this many seconds.
        #[arg(long, default_value_t = 1.0)]
        local_min: f64,
        /// Where word starts come from: `songbird-lrclib` (our aligner, with the lyrics' own word
        /// starts on lines it bunched), `songbird`, `lrclib-first` or `lrclib-only`
        /// (pipeline.rs `WordSource`; docs/lyrics.md, "Fifth round" to "Ninth round").
        #[arg(long, value_enum, default_value = "songbird-lrclib")]
        words: WordSource,
        /// Also write the song timed with every other `--words` choice beside `--out`, as
        /// `<out name>-<choice>.json` (such as `lyrics-lrclib-first.json`). The aligner runs once
        /// for all of them, so the host can change the choice for songs already prepared.
        #[arg(long)]
        every_choice: bool,
        /// Transcribe the stem with the model to find where lines are sung: `auto` when the
        /// lyrics have no line times, `always`, or `never`. Slow on a CPU (about the song's
        /// length).
        #[arg(long, value_enum, default_value = "auto")]
        transcribe: Transcribe,
        /// Keep the transcript in this JSON file and reuse it when it exists.
        #[arg(long)]
        transcript: Option<PathBuf>,
        #[arg(long, default_value = "best")]
        backend: String,
        /// Path to audiocpp_cli (else $SONGBIRD_AUDIOCPP, else PATH).
        #[arg(long)]
        engine: Option<PathBuf>,
        /// Where to write the timed lyrics JSON.
        #[arg(long)]
        out: PathBuf,
    },
}

fn emit(v: serde_json::Value) {
    println!("{v}");
}

fn main() {
    if let Err(e) = run(Cli::parse()) {
        emit(json!({ "event": "error", "message": format!("{e:#}") }));
        std::process::exit(1);
    }
}

/// Lines as `fetch` prints them (and as the GPU worker saves them in `lyrics.json`): `{"lines":[{"text","start","end"}]}`.
#[derive(serde::Deserialize)]
struct JsonLyrics {
    lines: Vec<JsonLine>,
    /// Who to credit for the singers, when Unison gave them.
    #[serde(default, rename = "singersFrom")]
    singers_from: Option<unison::Credit>,
}

#[derive(serde::Deserialize)]
struct JsonLine {
    text: String,
    start: Option<f64>,
    end: Option<f64>,
    #[serde(default)]
    section: Option<String>,
    #[serde(default)]
    singers: Option<Vec<String>>,
    #[serde(default)]
    together: bool,
    /// Each word's start on the same timeline as `start`, when LRCLIB had word timing.
    #[serde(default)]
    words: Option<Vec<f64>>,
}

fn load_lyrics(path: &PathBuf) -> Result<SourceLyrics> {
    let text = std::fs::read_to_string(path).with_context(|| format!("read {}", path.display()))?;
    if text.trim_start().starts_with('{') {
        let j: JsonLyrics = serde_json::from_str(&text).context("parse lyrics JSON")?;
        return Ok(SourceLyrics {
            lines: j
                .lines
                .into_iter()
                .filter(|l| !l.text.trim().is_empty())
                .map(|l| SourceLine {
                    text: l.text,
                    start: l.start,
                    end: l.end,
                    section: l.section,
                    singers: l.singers,
                    together: l.together,
                    words: l.words,
                })
                .collect(),
            singers_from: j.singers_from,
        });
    }
    // An LRCLIB Lyricsfile: its line times as LRC, then its word starts.
    if !text.trim_start().starts_with('[')
        && let Some(lrc) = songbird_lyrics::lyricsfile::to_lrc(&text)
    {
        let mut lyrics = parse_lrc(&lrc);
        songbird_lyrics::lyricsfile::attach(&mut lyrics, &text);
        return Ok(lyrics);
    }
    let lrc = parse_lrc(&text);
    Ok(if lrc.lines.is_empty() {
        parse_plain(&text)
    } else {
        lrc
    })
}

fn run(cli: Cli) -> Result<()> {
    match cli.command {
        Cmd::Models { models_dir } => {
            let m = AlignModel::builtin()?;
            emit(json!({
                "event": "done",
                "model": m.id,
                "tag": m.tag()?,
                "installed": m.installed(&models_dir)?.is_some(),
            }));
        }
        Cmd::Install { models_dir } => {
            let m = AlignModel::builtin()?;
            let mut last = 0u64;
            let path = m.install(&models_dir, |done, total| {
                if done - last >= 50 << 20 {
                    last = done;
                    emit(json!({ "event": "progress", "stage": "download", "model": m.id, "bytes": done, "total": total }));
                }
            })?;
            emit(json!({ "event": "progress", "stage": "installed", "model": m.id, "path": path }));
            emit(json!({ "event": "done", "tag": m.tag()? }));
        }
        Cmd::Fetch {
            title,
            artist,
            album,
            duration,
            base_url,
            unison_url,
        } => {
            let q = lrclib::Query {
                title,
                artist,
                album,
                duration,
            };
            match lrclib::find(&base_url, &q)? {
                None => emit(json!({ "event": "done", "found": false })),
                Some(lrclib::Found::Instrumental { id }) => emit(
                    json!({ "event": "done", "found": true, "instrumental": true, "lrclibId": id }),
                ),
                Some(lrclib::Found::Lyrics {
                    id,
                    duration,
                    mut lyrics,
                }) => {
                    // Who sings each line, from Unison. A failed lookup only means no labels.
                    if unison_url != "off" {
                        match unison::find(&unison_url, &q.title, &q.artist, q.duration) {
                            Ok(Some(found)) => {
                                if unison::attach(&mut lyrics, &found) > 0 {
                                    lyrics.singers_from = Some(found.credit);
                                }
                            }
                            Ok(None) => {}
                            Err(e) => emit(
                                json!({ "event": "progress", "stage": "unison", "error": format!("{e:#}") }),
                            ),
                        }
                    }
                    let lines: Vec<_> = lyrics
                        .lines
                        .iter()
                        .map(|l| json!({ "text": l.text, "start": l.start, "end": l.end, "section": l.section, "singers": l.singers, "together": l.together, "words": l.words }))
                        .collect();
                    let all: String = lyrics
                        .lines
                        .iter()
                        .map(|l| l.text.as_str())
                        .collect::<Vec<_>>()
                        .join("\n");
                    emit(json!({
                        "event": "done", "found": true, "instrumental": false, "lrclibId": id,
                        "lrclibDuration": duration, "synced": lyrics.is_synced(), "language": language::guess(&all), "lines": lines,
                        "singersFrom": lyrics.singers_from
                    }));
                }
            }
        }
        Cmd::Offset { vocals, lyrics } => {
            let src = load_lyrics(&lyrics)?;
            if !src.is_synced() {
                return Err(anyhow!("these lyrics have no line times"));
            }
            let mono = audio::resample(&downmix(&audio::decode(&vocals)?), ALIGN_RATE);
            let act = voice::activity(&voice::envelope_db(&mono.channels[0], ALIGN_RATE));
            let lines: Vec<(f64, Option<f64>, usize)> = src
                .lines
                .iter()
                .map(|l| {
                    (
                        l.start.unwrap(),
                        l.end,
                        songbird_lyrics::text::matching_key(&l.text).len(),
                    )
                })
                .collect();
            let (offset, confidence) = voice::line_offset(&act, &lines, 15.0, 95.0);
            emit(json!({ "event": "done", "offset": offset, "confidence": confidence }));
        }
        Cmd::Align {
            vocals,
            backing,
            backing_from,
            backing_late,
            lyrics,
            language: lang,
            models_dir,
            max_span,
            placement,
            no_refine,
            span_windows,
            line_pad,
            local_lines,
            local_min,
            words,
            every_choice,
            transcribe,
            transcript,
            backend,
            engine: engine_path,
            out,
        } => {
            let model = AlignModel::builtin()?;
            let model_path = model.installed(&models_dir)?.ok_or_else(|| {
                anyhow!(
                    "alignment model not installed; run `songbird-lyrics install --models-dir {}`",
                    models_dir.display()
                )
            })?;
            let cli = engine::find_cli(engine_path.as_deref())?;
            let src = load_lyrics(&lyrics)?;
            let all: String = src
                .lines
                .iter()
                .map(|l| l.text.as_str())
                .collect::<Vec<_>>()
                .join("\n");
            // None: a language the aligner does not take, or one we could not tell. Lyrics with
            // line times are then timed from those alone, below.
            let language = match &lang {
                Some(l) => language::normalize(l),
                None => language::guess(&all),
            };
            emit(json!({ "event": "progress", "stage": "decode" }));
            let pcm = audio::decode(&vocals)?;
            let mono = downmix(&pcm);
            let mono = audio::resample(&mono, ALIGN_RATE);
            let backing = match &backing {
                Some(p) => Some(
                    audio::resample(&downmix(&audio::decode(p)?), ALIGN_RATE)
                        .channels
                        .remove(0),
                ),
                None => None,
            };
            let work = tempdir_near(&out)?;
            let aligner =
                Aligner::new(cli, model_path, model.family.clone(), backend, work.clone());
            let opts = Options {
                language: language.unwrap_or_default().into(),
                max_span,
                placement,
                refine: !no_refine,
                line_windows: !span_windows,
                line_pad,
                local_lines,
                local_min,
                words,
                backing_from,
                backing_late,
            };
            let started = std::time::Instant::now();
            let timed = if let Some(language) = language {
                // Without line times, a transcript is what places lines: on the JamendoLyrics rock
                // song it moved words within 0.3 s from 19% to 55% (docs/lyrics.md).
                let wanted = match transcribe {
                    Transcribe::Always => true,
                    Transcribe::Never => false,
                    Transcribe::Auto => {
                        !src.is_synced()
                            && matches!(placement, Placement::Auto | Placement::Transcript)
                    }
                };
                let heard = match (&transcript, wanted) {
                    (Some(p), _) if p.exists() => Some(read_transcript(p)?),
                    (_, true) => {
                        emit(json!({ "event": "progress", "stage": "transcribe" }));
                        let h = anchor::transcribe(
                            &aligner.cli,
                            &aligner.model,
                            &aligner.family,
                            &aligner.backend,
                            &work,
                            &mono.channels[0],
                            language,
                        )?;
                        if let Some(p) = &transcript {
                            write_transcript(p, &h)?;
                        }
                        Some(h)
                    }
                    _ => None,
                };
                emit(json!({ "event": "progress", "stage": "align", "language": language }));
                if every_choice {
                    time_every_choice(
                        &aligner,
                        &mono.channels[0],
                        backing.as_deref(),
                        &src,
                        heard.as_deref(),
                        &opts,
                    )?
                } else {
                    let (lines, report) = time_lyrics(
                        &aligner,
                        &mono.channels[0],
                        backing.as_deref(),
                        &src,
                        heard.as_deref(),
                        &opts,
                    )?;
                    vec![Timed {
                        words,
                        lines,
                        report,
                    }]
                }
            } else {
                // The aligner cannot time these words, so every choice is the source's own line
                // times on our recording. The host's Word timing setting finds a file for each.
                emit(json!({ "event": "progress", "stage": "line-times-only" }));
                let t = time_without_aligner(&mono.channels[0], &src, &opts).ok_or_else(|| {
                    match &lang {
                        Some(l) => anyhow!(
                            "language {l} is not one the aligner supports, and the lyrics have no line times"
                        ),
                        None => anyhow!(
                            "could not tell the lyrics' language, and the lyrics have no line times; pass --language"
                        ),
                    }
                })?;
                let choices = if every_choice {
                    WORD_SOURCES.to_vec()
                } else {
                    vec![words]
                };
                choices
                    .into_iter()
                    .map(|choice| Timed {
                        words: choice,
                        ..t.clone()
                    })
                    .collect()
            };
            // Stops the kept-loaded aligner before its folder goes.
            drop(aligner);
            let _ = std::fs::remove_dir_all(&work);
            let aligner_tag = model.tag()?;
            let mut report = None;
            for t in &timed {
                let doc = json!({
                    "lines": t.lines,
                    "source": if t.report.words_from == WordSource::LrclibOnly { "lrclib" } else { "lrclib+songbird-align" },
                    "aligner": aligner_tag,
                    "language": language,
                    "report": t.report,
                    "singersFrom": src.singers_from,
                });
                let path = if t.words == words {
                    report = Some(&t.report);
                    out.clone()
                } else {
                    choice_path(&out, t.words)
                };
                std::fs::write(&path, serde_json::to_string_pretty(&doc)?)?;
            }
            let report = report.context("no timing for the --words choice")?;
            emit(
                json!({ "event": "done", "out": out, "seconds": started.elapsed().as_secs_f64(), "report": report }),
            );
        }
    }
    Ok(())
}

/// Where `--every-choice` writes the song timed with `choice`: beside `out`, named
/// `<out name>-<choice>.json`.
fn choice_path(out: &std::path::Path, choice: WordSource) -> PathBuf {
    let stem = out
        .file_stem()
        .map_or_else(|| "lyrics".into(), |s| s.to_string_lossy().into_owned());
    let name = clap::ValueEnum::to_possible_value(&choice)
        .map_or_else(String::new, |v| v.get_name().to_string());
    out.with_file_name(format!("{stem}-{name}.json"))
}

fn downmix(pcm: &audio::Pcm) -> audio::Pcm {
    let n = pcm.frames();
    let c = pcm.channels.len().max(1) as f32;
    let mut mono = vec![0.0f32; n];
    for ch in &pcm.channels {
        for (m, x) in mono.iter_mut().zip(ch) {
            *m += x / c;
        }
    }
    audio::Pcm {
        rate: pcm.rate,
        channels: vec![mono],
    }
}

fn tempdir_near(out: &std::path::Path) -> Result<PathBuf> {
    let base = out
        .parent()
        .filter(|p| !p.as_os_str().is_empty())
        .unwrap_or(std::path::Path::new("."));
    let dir = base.join(format!(".songbird-lyrics-{}", std::process::id()));
    std::fs::create_dir_all(&dir)?;
    Ok(dir)
}

fn read_transcript(path: &std::path::Path) -> Result<Vec<AlignedWord>> {
    let v: Vec<(String, f64, f64)> = serde_json::from_str(&std::fs::read_to_string(path)?)?;
    Ok(v.into_iter()
        .map(|(text, start, end)| AlignedWord { text, start, end })
        .collect())
}

fn write_transcript(path: &std::path::Path, words: &[AlignedWord]) -> Result<()> {
    let v: Vec<(&str, f64, f64)> = words
        .iter()
        .map(|w| (w.text.as_str(), w.start, w.end))
        .collect();
    std::fs::write(path, serde_json::to_string(&v)?)?;
    Ok(())
}

#[cfg(test)]
mod tests {
    use super::*;

    #[test]
    fn reads_a_title_that_starts_with_a_dash_when_given_as_one_argument() {
        // How processor/src/jobs.rs find_lyrics passes them (second app review, finding 68).
        let cli = Cli::try_parse_from([
            "songbird-lyrics",
            "fetch",
            "--title=-Intro-",
            "--artist=--Artist",
            "--album=-",
        ])
        .unwrap();
        let Cmd::Fetch {
            title,
            artist,
            album,
            ..
        } = cli.command
        else {
            panic!("expected fetch");
        };
        assert_eq!((title.as_str(), artist.as_str()), ("-Intro-", "--Artist"));
        assert_eq!(album.as_deref(), Some("-"));
    }
}
