# songbird-lyrics

Songbird's lyric pipeline, in Rust. It finds a song's words, then times every word against
that song's own separated vocal stem, so the highlight follows the exact upload being played,
including a music video's intro. It runs on the rented GPU machine with the rest of song prep
(docs/rented-gpu.md). The lyrics lookup sends the song's title, artist, album and length to
LRCLIB, and the audio never leaves that machine.

The timing runs on [audio.cpp](https://github.com/0xShug0/audio.cpp) v0.9.8, the same prebuilt
`audiocpp_cli` the processor uses, with one model:

| Model | Job | Licence | Pinned in |
| --- | --- | --- | --- |
| [Cohere Transcribe 2.0 Nano](https://huggingface.co/CohereLabs/cohere-transcribe-2.0-nano), q8 GGUF, 544 MB | Times given words in given audio. It also transcribes the stem to place lines when the lyrics have no line times | Apache-2.0 | `aligner.toml` `[model]` |

The licence is from audio.cpp's `docs/model_licenses.md` (row `cohere_asr2`) and the model card
(`license: apache-2.0`). The GGUF comes from huggingface.co/audio-cpp/audio.cpp-gguf at a pinned
revision and is hash-checked. It times 14 languages: Arabic, Chinese, Dutch, English, French,
German, Greek, Italian, Japanese, Korean, Polish, Portuguese, Spanish and Vietnamese (audio.cpp
`docs/models/cohere_asr2.md`). Lyrics in another language, such as Russian, keep their line
times and get no word timing: each line's words share its sung time (`src/language.rs`,
`time_without_aligner` in `src/pipeline.rs`). Without line times they cannot be timed.

## Setup

1. Build it from the repo root: `cargo build --release -p songbird-lyrics`.
2. Have `audiocpp_cli` v0.9.8 ready, as in `processor/README.md`.
3. Download the model: `target/release/songbird-lyrics install --models-dir models`.

## Commands

Each prints JSON lines: `progress` events, then one `done` or `error`.

```sh
songbird-lyrics models  --models-dir DIR
songbird-lyrics install --models-dir DIR
songbird-lyrics fetch   --title T --artist A [--album B] [--duration SECONDS]
songbird-lyrics align   --vocals vocals.wav --lyrics FILE --models-dir DIR --out lyrics.json \
                        [--language en] [--placement auto|line-times|transcript|spread] \
                        [--transcribe auto|always|never] [--transcript FILE] [--no-refine] \
                        [--span-windows] [--max-span 30] [--line-pad 0.25] [--local-lines 3] \
                        [--local-min 1.0] [--words songbird-lrclib] [--every-choice] \
                        [--backend best] [--engine PATH]
```

`--lyrics` takes an `.lrc` file, plain text (one line per line, `[Chorus]` labels kept as
sections), an LRCLIB Lyricsfile (`.yaml`, with its word starts) or the JSON lines `fetch` prints.
`fetch` prefers a copy with word timing of the same length (within 2 s) and passes each line's
word starts on as `words`. `--duration` is the catalogue's (album) length,
never a music video's, because LRCLIB entries are keyed to the album track.

`lyrics.json` has the shape of `TimedLyrics` in `src/lib/core/ports.ts`: one entry per source
line, in the source's order, each with its `text`, optional `section`, and `words` with `start`
and `end` in seconds on the stems' timeline. It also records `aligner`, the model tag that
becomes `ModelSet.alignment`.

## How it works

See `src/pipeline.rs` for the steps and `docs/lyrics.md` for the measurements and sources.
In short: place each line on the recording (shifted line times, transcript pins or a spread over
the singing), cut the song at quiet gaps into spans of at most 30 s, align each span, then
re-place the lines from where they were actually found (re-measuring the shift until it settles,
and following a part of the song that sits a second or more off the rest line by line) and
align each line again in its own tight window. Last, a line whose words the aligner bunched
(three or more starts under 0.1 s apart) takes LRCLIB's own word starts when the song has word
timing and the line passes its checks (`docs/lyrics.md`, "Fifth round" and "Sixth round").

`--words` picks where word starts come from, the host's Word timing setting (`docs/lyrics.md`,
"Ninth round"): `songbird-lrclib` (the default, as above), `songbird` (the aligner alone),
`lrclib-first` (LRCLIB's word starts on every line that has them and does not bunch its own
words, the aligner on the rest) or `lrclib-only` (no aligner: LRCLIB's times moved by the shift
found from the singing, and a line without word starts spread over its sung time; lyrics
without line times still go through the aligner). `report.words_from` in `lyrics.json` records
the choice used. `--every-choice` also writes the other three beside `--out`, as
`<out name>-<choice>.json` (such as `lyrics-lrclib-first.json`), from the same aligner run; the
rented GPU worker always asks for them, so the host can change the choice for songs already
prepared.

`SONGBIRD_ALIGN_CACHE=DIR` keeps each aligner call's answer in DIR, so trying settings on a test
set does not repeat identical calls. Only for test runs; the app never sets it.

## Tests

`cargo test -p songbird-lyrics` runs the unit tests (parsing, word mapping, placement, cutting,
offset finding). `examples/jamendo.rs` scores timings against JamendoLyrics, whose songs have
every word's start marked by hand; the dataset is not stored here.
