# songbird-processor

Songbird's song prep worker, in Rust. It runs only on a rented GPU machine
(`songbird-processor gpu-worker`, docs/rented-gpu.md): it downloads a song, splits it into stems
with [audio.cpp](https://github.com/0xShug0/audio.cpp) (Apache-2.0), times the lyrics, and encodes
Opus stems. There is no song prep on the host's own device (Trevor, 2026-12-04: "we have moved to
total rental"). The commands below still run on any Linux machine, which is how the worker is
developed and tested.

## Setup

1. Build it: `cargo build --release` (from this folder).
2. Get audio.cpp **v0.9.8** for your machine from its
   [releases page](https://github.com/0xShug0/audio.cpp/releases/tag/v0.9.8). Pick the CUDA,
   Vulkan or Metal build if you have a GPU, otherwise CPU. Put `audiocpp_cli` on the PATH,
   set `SONGBIRD_AUDIOCPP` to it, or pass `--engine`. (The release archives are not hash-pinned
   yet: GitHub release downloads were blocked from the machine this was written on.)
3. Download the model (about 62 MB, hash-checked):
   `target/release/songbird-processor install --models-dir models`

## Commands

Each prints JSON lines: `progress` events, then one `done` or `error`.

```sh
songbird-processor models   --models-dir DIR
songbird-processor install  --models-dir DIR [--model htdemucs6] [--engine PATH]
songbird-processor separate --input song.m4a --cache DIR --models-dir DIR \
                            [--model htdemucs6] [--lead karaoke] [--backend best] [--engine PATH] [--force]
songbird-processor beats    (--package DIR | --input FILE) --models-dir DIR [--size full|small] [--force]
songbird-processor search   --title T --artist A [--video] [--ytdlp PATH] [--deno PATH]
songbird-processor fetch    --id VIDEO_ID --out DIR [--video] [--ytdlp PATH] [--deno PATH]
```

`search` lists YouTube uploads for a song (flat results: id, title, channel, length), from the
queries "artist title" and "artist - Topic title" (plus "official music video" with `--video`).
The room decides which one is the original (`src/lib/core/songs/audio-match.ts`). `fetch`
downloads the audio stream exactly as served: YouTube's Opus stream to `<out>/<id>.webm`, or its AAC
stream to `<out>/<id>.m4a` when an upload has no Opus (`pick_audio` in src/youtube.rs has the
ranking and the measurements behind it). With `--video` it also downloads
the H.264 video (up to 1080p) to `<out>/<id>.video.mp4`; files already there are reused.
Both run the standalone [yt-dlp](https://github.com/yt-dlp/yt-dlp/releases) program
themselves (src/youtube.rs), with [Deno](https://deno.com), which yt-dlp needs for YouTube
since 2025.11.12 (https://github.com/yt-dlp/yt-dlp/wiki/EJS). ffmpeg is not needed.

`separate` writes `<cache>/<sha256 of the input file>/<model>/` with one float WAV per stem
(`vocals`, `drums`, `bass`, `guitar`, `piano`, `other`) and a `package.json`. With `--lead karaoke`
the karaoke model first splits the lead singer from the rest, the main model splits the rest, and
its vocals are saved as `backing`; the folder is then `<model>-karaoke`. The karaoke model has no
published GGUF, so `install --model karaoke` downloads its checkpoint and converts it with
`audiocpp_gguf`, which must sit beside the `audiocpp_cli` given with `--engine`; the result is
checked against the hash in engine.toml. The GPU worker installs it itself when it starts.

With a `backing` stem, `melody.json` also carries `backing_notes`: the backing vocals' notes, tracked
the same way as the lead's, for the second note track where two singers sing at once
(`processor/src/melody.rs`).

`beats` finds beats and bar starts with Beat This! (the pure-Rust [`beat-this`](https://crates.io/crates/beat-this)
crate) on the sum of a package's stems and keeps them as `beats.json`, or prints them for one file.
The worker tracks them from a song's download while the GPU separates (`beats_for_download`).
Its two model files (MIT) are downloaded hash-checked into the models folder the first time.
Speed and accuracy are in [docs/beats.md](../docs/beats.md).

## What it guarantees

- **Same timeline as the original.** Stems start at the input's first sample and are exactly the
  input's length at 44.1 kHz, so they stay in sync with the untouched music video. M4A edit lists
  (AAC priming) are honoured, the resampler is zero-phase, and a stem more than 50 ms off the
  input length is refused rather than stored. Tests: `cargo test`.
- **Pinned engine and model.** `engine.toml` pins audio.cpp v0.9.8 and the HT-Demucs GGUF by
  Hugging Face revision and sha256. Changing a pin there is how the worker gets a new model; each
  package's `model_tag` then differs.
- **Cached.** The same file and model are separated once.

## Measured

On a 4-core cloud CPU with no GPU (2026-12-03, audio.cpp v0.9.7 built CPU-only):

- A 4 min 3 s song took 7 min 28 s (about 1.85 times the song's length). A 30 s clip took 56 s.
  A GPU build should be far faster, but that has not been measured here.
- The stems agreed with the Python Demucs reference at 17 to 21 dB SDR per stem. The gap includes
  the 8-bit model weights and the reference's two-shift averaging.
- Sync: for a 48 kHz AAC M4A (the format YouTube serves), the sum of the stems lined up
  with ffmpeg's decode of the same file at 0 frames of lag. The mix minus the stems was 29 dB
  below the mix. Before the edit-list fix, the stems were 21 ms late.

## The GPU worker

The room rents a GPU machine and the machine's start script runs the worker ([docs/rented-gpu.md](../docs/rented-gpu.md), the script is `startScript` in `relay/src/vast.ts`):

```sh
# The room's address and the machine's one-off token, from the environment so the token is not in the process list.
SONGBIRD_ROOM_URL=wss://<relay>/_relay/machine/<CODE> SONGBIRD_ROOM_TOKEN=<token> \
songbird-processor gpu-worker --work /tmp/songbird/work --models-dir /tmp/songbird/models \
  --backend cuda --engine /opt/songbird/tools/audio.cpp-cuda/audiocpp_cli --max-seconds 14700 --idle-seconds 1500
```

- The worker connects out to the room over a WebSocket and listens on no port (`src/tunnel.rs`). The room sends its requests down it (`/health`, `/jobs`, a song's files, `/search`; `src/worker.rs`, `src/http.rs`).
- Whole songs are prepared by `src/jobs.rs`. Packages are labelled with the machine's engine build (`audio.cpp@423d43f-cuda12/htdemucs@...`), and the model part must match the pinned model.
- The worker ends itself after `--max-seconds`, or `--idle-seconds` without a song.

## Not handled yet

- Surround Opus (channel mapping families other than 0): `src/opus_in.rs` reads mono and stereo.
- `separate` by hand writes float WAV, about 85 MB per stem for a 4-minute song; the worker
  encodes Opus (`src/opus_out.rs`).
