# songbird-processor

Songbird's song prep worker, in Rust. It runs only on a rented GPU machine
(`songbird-processor gpu-worker`, docs/rented-gpu.md): it downloads a song, splits it into stems
with [audio.cpp](https://github.com/0xShug0/audio.cpp) (Apache-2.0), times the lyrics, and encodes
Opus stems. There is no song prep on the host's own device (Trevor, 2026-12-04: "we have moved to
total rental"). The commands below still run on any Linux machine, which is how the worker is
developed and tested.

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
songbird-processor install  --models-dir DIR [--model htdemucs6] [--engine PATH]
songbird-processor separate --input song.m4a --cache DIR --models-dir DIR \
                            [--model htdemucs6] [--lead karaoke] [--backend best] [--engine PATH] [--force]
songbird-processor beats    (--package DIR | --input FILE) --models-dir DIR [--size full|small] [--force]
songbird-processor search   --title T --artist A [--video] [--ytdlp PATH] [--deno PATH]
songbird-processor fetch    --id VIDEO_ID --out DIR [--video] [--ytdlp PATH] [--deno PATH]
```

`search` lists YouTube uploads for a song (flat results: id, title, channel, length), from the
queries "artist title" and "artist - Topic title" (plus "official music video" with `--video`).
The room server decides which one is the original (`src/lib/core/songs/audio-match.ts`). `fetch`
downloads the audio stream exactly as served (M4A, AAC) to `<out>/<id>.m4a`, and with `--video`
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

`beats` finds beats and bar starts with Beat This! (the pure-Rust [`beat-this`](https://crates.io/crates/beat-this)
crate) on the sum of a package's stems and keeps them as `beats.json`, or prints them for one file.
Its two model files (MIT) are downloaded hash-checked into the models folder the first time.
Speed and accuracy are in [docs/beats.md](../docs/beats.md).

## What it guarantees

- **Same timeline as the original.** Stems start at the input's first sample and are exactly the
  input's length at 44.1 kHz, so they stay in sync with the untouched music video. M4A edit lists
  (AAC priming) are honoured, the resampler is zero-phase, and a stem more than 50 ms off the
  input length is refused rather than stored. Tests: `cargo test`.
- **Pinned engine and model.** `engine.toml` pins audio.cpp v0.9.7 and the HT-Demucs GGUF by
  Hugging Face revision and sha256. Changing a pin there is how a Box gets a new model; each
  package's `model_tag` then differs, so `staleSongs` (src/lib/core/updates/version.ts) can find songs to
  redo.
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

## Separating on a rented GPU (optional, off by default)

The room server can rent a GPU machine and separate there instead ([docs/rented-gpu.md](../docs/rented-gpu.md)). This program is both ends:

```sh
# Here: keys for one machine. Writes ca.pem, client.pem and client.key into the link folder and
# prints the machine's certificate and key.
songbird-processor remote-keys --link .box-data/rented-gpu/link

# On the GPU machine: keys in SONGBIRD_LINK_CA, SONGBIRD_LINK_CERT, SONGBIRD_LINK_KEY (PEM text).
songbird-processor gpu-worker --port 8443 --work /tmp/songbird/work --models-dir /tmp/songbird/models \
  --backend vulkan --engine /opt/songbird/tools/audio.cpp/audiocpp_cli --max-seconds 14700 --idle-seconds 1500

# Here: is it up, and separate one song there.
songbird-processor remote-health --remote 203.0.113.7:33526 --link .box-data/rented-gpu/link
songbird-processor separate --input song.m4a --cache .box-data/stems --models-dir .box-data/models \
  --remote 203.0.113.7:33526 --link .box-data/rented-gpu/link
```

- The link is TLS where each end checks the other's certificate, both signed by an authority made for this one machine and then forgotten (`src/remote.rs`).
- The worker gets the original recording and runs the same `separate` as here; this end checks every stem is exactly the recording's length at 44.1 kHz by its own decode, then stores the package in the usual cache. Packages are labelled with the GPU machine's engine build (`audio.cpp@5cfb72a-cuda12/htdemucs@...`), and the model part must match the pinned model.
- The worker ends itself after `--max-seconds`, or `--idle-seconds` without a song.

## Not handled yet

- Opus files (symphonia 0.6 has no Opus decoder): ask yt-dlp for M4A (`-f bestaudio[ext=m4a]`).
- Stems are float WAV, about 85 MB per stem for a 4-minute song. Compressing them for phones is
  a later step.
