# Architecture

Songbird runs the same app in two places, and every part that might change is behind a port.

## Two ways to run

| Mode | Server | Where rooms live | Who can join |
| --- | --- | --- | --- |
| Website | Cloudflare Worker (`worker/`) | A Durable Object per room, with WebSocket Hibernation | Anyone with the link or QR code |
| Songbird Box | Bun server (`box/server.ts`) on a Raspberry Pi 5 or any laptop | Memory, saved to a file after every change | Devices on the same Wi-Fi |

Both serve the same built pages and answer the same two routes:

- `/api/rooms/<CODE>/socket?role=stage|admin|guest&name=...` opens a room socket.
- `/api/version` says which mode, app version and protocol version the server runs.

Neither server holds room rules. Both call `handleSocketText` in `src/lib/core/hub.ts` and only store the state and send what it returns. A rule changes in one place and both modes get it.

Audio never goes through Cloudflare. On the website, a song's audio stays in the browser of the device playing it; on a Box, it stays on the Box.

## Ports

`src/lib/core` is pure TypeScript with no Svelte, DOM, Worker or Bun imports, so it runs everywhere and is tested with Vitest. Its ports are in `src/lib/core/ports.ts`:

| Port | Job | First adapter | Later adapters |
| --- | --- | --- | --- |
| `CatalogProvider` | Search and look up songs | `demoCatalog` (sample songs) | Spotify, local library |
| `AudioSource` | Find and fetch the original recording (`find` searches, `fetch` downloads to the hub's cache) | none yet | `LocalFolderSource` (watched folder of owned files), then `YouTubeAudioSource`: YouTube Music official "Topic" uploads, fetched by the Rust worker with the `yt-dlp` crate (Trevor, 2026-12-03) |
| `StemSeparator` | Split a recording into stems | `ProcessorSeparator` (`box/separator.ts`): the Rust processor runs audio.cpp's prebuilt `audiocpp_cli` with HT-Demucs, four stems | A RoFormer model for machines with a dedicated GPU (pinned but commented out in `processor/engine.toml`) |
| `LyricsProvider` | Timed lyrics | none yet | LRCLIB, own alignment |
| `FactsProvider` | Facts between songs | none yet | Genius, MusicBrainz, Wikipedia |
| `RoomStore` | Keep room state | Durable Object storage, Box file | |
| Room transport | Screens reach their room | WebSocket on the page's own host | |

Choosing the recording is pure logic in `src/lib/core/audio-match.ts`: sources are asked in order, an ISRC match wins, official audio beats music videos, and a length more than 3 seconds off or a live, remix, cover or karaoke version is rejected with a reason the admin screen can show.

Video mode (Trevor, 2026-12-03): the host can have the stage play the official music video behind the lyrics. The matcher then prefers music videos (`findOriginal(song, sources, 'video')`), falls back to the Topic upload when there is none, and allows the video to run up to 90 s longer or 10 s shorter than the catalogue track (our own estimate for intros and skits). The audio comes from that same upload, so the untouched video file (`RawAudio.videoPath`, `SongAudio.video`) and the stems share one timeline starting at 0 seconds. Two consequences: separation must keep the input's exact length and start, and lyric timings must come from our own alignment on that audio, since LRCLIB's synced lyrics are matched to the album track's duration (within about 2 s) and would be off by the length of a video's intro. Video files are far larger than audio, so the Box cache needs a size limit.

The room keeps its own copy of each queued song (`parseSong` in `protocol.ts`), so the queue never depends on which catalogue a song came from.

The Rust processing worker (stems, pitch, word timing) is `processor/` (binary `songbird-processor`): a separate binary behind `AudioSource` and `LyricsProvider`, started by the Box. Vocal separation inside it calls audio.cpp's prebuilt `audiocpp_cli` or `audiocpp_server` (Trevor, 2026-12-03), so Songbird's own code stays Rust and TypeScript.

Separation today (`processor/README.md` has the commands):

1. The Box hands the processor the cached recording. It decodes M4A, MP3, FLAC, WAV or Ogg Vorbis in Rust (symphonia), honours an M4A's edit list so AAC encoder priming is dropped exactly as a browser drops it, and resamples to the 44.1 kHz audio.cpp expects with a zero-phase resampler.
2. It runs the pinned `audiocpp_cli` (audio.cpp v0.9.7) with the pinned HT-Demucs GGUF (hash-checked) and reads the four stems back.
3. It checks every stem is exactly the input's length at 44.1 kHz (only end-padding of up to 50 ms is fixed; more is refused), then stores the package under `<cache>/<recording sha256>/<model>/` with a `package.json`. A second request for the same file and model comes straight from the cache.
4. `package.json` records `model_tag` (engine version, model and hash), which becomes `ModelSet.separation`, so an engine or model update shows up in `staleSongs`.

HT-Demucs is the only model shipped (Trevor, 2026-12-03: "HT-Demucs allows us to be local... we should be able to just include this one for now"). On a 4-core cloud CPU with no GPU it took 7 min 28 s for a 4 min 3 s song (`processor/README.md`, "Measured").

## Updates

Three things update, each with a version.

1. **The app (website).** Deploying the Worker updates every visitor. Screens poll `/api/version`; when `PROTOCOL_VERSION` differs from their own, they show "Update available" and reload, so a phone left open never talks an old protocol to a new room.
2. **The app (Songbird Box).** The Box checks a release manifest (planned: GitHub Releases on this repo) for a newer build, downloads it, checks its hash and swaps it in between songs, never during one. Phones on the Box reload the same way as on the website.
3. **Processing models.** Each song package records the `ModelSet` it was made with (`src/lib/core/version.ts`). When a new separation, pitch or alignment model is installed, `staleSongs` lists the packages made with older ones, and the Box can re-process them in the background, most-sung first.

## Conventions

See `CLAUDE.md`.
