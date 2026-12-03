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

On a 4-core cloud CPU with no GPU (2026-12-03, audio.cpp v0.9.7 built CPU-only):

- A 4 min 3 s song took 7 min 28 s (about 1.85 times the song's length). A 30 s clip took 56 s.
  A GPU build should be far faster, but that has not been measured here.
- The stems agreed with the Python Demucs reference at 17 to 21 dB SDR per stem. The gap includes
  the 8-bit model weights and the reference's two-shift averaging.
- Sync: for a 48 kHz AAC M4A (the format YouTube serves), the sum of the four stems lined up
  with ffmpeg's decode of the same file at 0 frames of lag. The mix minus the stems was 29 dB
  below the mix. Before the edit-list fix, the stems were 21 ms late.

## Remote separation (optional, off by default)

`separate --remote <url>` sends the song to an `audiocpp_server` instead of running
`audiocpp_cli` here: a rented GPU, or a PC with a GPU on the home network (Trevor, 2026-12-03:
allowed as an optional adapter for cheap hardware). Everything else stays the same: the
processor still decodes, resamples, checks every stem's length and caches the package.

```sh
audiocpp_server --backend cuda --task sep --family htdemucs --model htdemucs-q8_0.gguf --port 8080
SONGBIRD_REMOTE_TOKEN=... songbird-processor separate --input song.m4a --cache .box-data/stems \
  --models-dir .box-data/models --remote https://gpu.example:8080
```

- The server must run the pinned audio.cpp commit; the processor checks `/health` and refuses
  another one, because the package would be labelled with the wrong engine. It cannot hash the
  server's model file, so the server must use the pinned GGUF.
- audio.cpp's server has no authentication (its `app/server/api.md`). Off the home network it
  must sit behind something that checks `SONGBIRD_REMOTE_TOKEN`, sent as a bearer token.
- Measured on 2026-12-03 with a CPU server on the same machine, 30 s clip: 14.1 MB sent (float
  WAV in Base64), 28.2 MB back (four 16-bit stems in Base64), stems within 79 to 84 dB of the
  local run and 0 frames off in length. A 4-minute song scales to about 113 MB up and 226 MB
  down, so a real deployment should send the original M4A and get compressed stems back.

## Not handled yet

- Opus files (symphonia 0.6 has no Opus decoder): ask yt-dlp for M4A (`-f bestaudio[ext=m4a]`).
- Stems are float WAV, about 85 MB per stem for a 4-minute song. Compressing them for phones is
  a later step.
