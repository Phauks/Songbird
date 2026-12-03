# songbird-processor

Songbird's local audio worker, in Rust. The Box server starts it to split a recording into
stems with [audio.cpp](https://github.com/0xShug0/audio.cpp) (Apache-2.0). Everything runs on
this machine; no audio is sent anywhere (Trevor, 2026-12-03).

## Setup

1. Build it: `cargo build --release` (from this folder).
2. Get audio.cpp **v0.9.7** for your machine from its
   [releases page](https://github.com/0xShug0/audio.cpp/releases/tag/v0.9.7). Pick the CUDA,
   Vulkan or Metal build if you have a GPU, otherwise CPU. Put `audiocpp_cli` on the PATH,
   set `SONGBIRD_AUDIOCPP` to it, or pass `--engine`. (The release archives are not hash-pinned
   yet: GitHub release downloads were blocked from the machine this was written on.)
3. Download the model (about 62 MB, hash-checked):
   `target/release/songbird-processor install --models-dir ../.box-data/models`

## Commands

Each prints JSON lines: `progress` events, then one `done` or `error`.

```sh
songbird-processor models   --models-dir DIR
songbird-processor install  --models-dir DIR [--model htdemucs]
songbird-processor separate --input song.m4a --cache DIR --models-dir DIR \
                            [--model htdemucs] [--backend best] [--engine PATH] [--force]
```

`separate` writes `<cache>/<sha256 of the input file>/<model>/` with one float WAV per stem
(`vocals`, `drums`, `bass`, `other`) and a `package.json`.

## What it guarantees

- **Same timeline as the original.** Stems start at the input's first sample and are exactly the
  input's length at 44.1 kHz, so they stay in sync with the untouched music video. M4A edit lists
  (AAC priming) are honoured, the resampler is zero-phase, and a stem more than 50 ms off the
  input length is refused rather than stored. Tests: `cargo test`.
- **Pinned engine and model.** `engine.toml` pins audio.cpp v0.9.7 and the HT-Demucs GGUF by
  Hugging Face revision and sha256. Changing a pin there is how a Box gets a new model; each
  package's `model_tag` then differs, so `staleSongs` (src/lib/core/version.ts) can find songs to
  redo.
- **Cached.** The same file and model are separated once.

## Measured

On a 4-core cloud CPU (no GPU), audio.cpp's HT-Demucs took 56 s for a 30 s clip. Its stems
agreed with the Python Demucs reference at 17 to 21 dB SDR per stem; the gap includes the 8-bit
model weights and the reference's two-shift averaging.

## Not handled yet

- Opus files (symphonia 0.6 has no Opus decoder): ask yt-dlp for M4A (`-f bestaudio[ext=m4a]`).
- Stems are float WAV, about 85 MB per stem for a 4-minute song. Compressing them for phones is
  a later step.
