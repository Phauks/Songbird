# Song files in the room's storage

What each prepared song leaves in the room's storage, how big it is, and when it goes. The room keeps every song file in its Durable Object's SQLite storage (`relay/src/song-files.ts`); the rule for which songs go first is `songsToClear` in `src/lib/core/prep/storage.ts`, used by `RoomPrep.free` (`relay/src/prep.ts`).

## What a song leaves

Sizes for a 4-minute song. "Measured" means a file was made and its size read; "worked out" means calculated from the format.

| File | Where | Size | How we know |
| --- | --- | --- | --- |
| Seven stems (lead vocals, backing vocals, drums, bass, guitar, piano, other) | `stems/<sha256>/<model>/*.opus` | about 4.8 MB each, 34 MB together at 160 kbps | Worked out from the bitrate, our own arithmetic: the rented GPU encodes each stem as Ogg Opus at 160 kbps, the highest it offers, with no setting (Trevor, 2026-12-10; `processor/src/opus_out.rs`, `STEM_KBPS` in `src/lib/core/prep/gpu-jobs.ts`), so 20,000 bytes a second per stem. Opus varies its rate a little around the target, so real files differ slightly. Songs prepared on the host's computer before total rental have 32-bit float WAV stems instead (`*.wav`, 84.7 MB each, 339 MB together, measured on a 240 s package); they are counted from their real size and cleared like any other song. |
| Music video (video mode only) | `downloads/<video id>.video.mp4` | roughly 30 to 75 MB | Worked out, our own estimate: 720p H.264 (the job asks for at most 720p, `VIDEO_HEIGHT` in `src/lib/core/prep/gpu-jobs.ts`) at about 1 to 2.5 Mbit/s for a 240 s video, around 60% of the 2 to 4 Mbit/s that community format lists give for 1080p (itag 137). Not measured. |
| Melody | `melody.json` beside the stems | 132 KB | Measured (`songbird-processor melody` on the 240 s package, 7 s). |
| Stage visuals | `envelopes.json` | 114 KB | Measured (`songbird-processor envelopes`, 2 s). |
| Even volume | `loudness.json` | under 1 KB | Measured (`songbird-processor loudness`, 2 s). |
| Lyric timings, romanization | `lyrics.json`, `roman.json` | tens of KB | Worked out from the format, not measured. Word timing took 3 to 10 seconds a song on a rented GPU with the model kept loaded (docs/rented-gpu.md, measured 2026-12-04). |
| Package, facts | `package.json` beside the stems; facts in the host's object | a few KB | Small JSON. Facts stay with the host. |

So a song is about 34 MB without video and 64 to 109 MB with it; without video nearly all of it is the stems. A room of 30 songs is about 1 GB without videos, and the 8,000 MB a room keeps (below) holds about 235 songs without videos (our own arithmetic from the table). The separation and lyric models live on the rented GPU, not in the room.

## When files go

Files last only as long as the room: when the room closes, its storage is deleted, and the next room prepares its songs again (`relay/README.md`). While the room is open, song files may use up to `ROOM_SONG_FILES_MB`, which `relay/wrangler.jsonc` sets to 8,000 MB (800 MB is used only when the setting is missing, `songFilesLimit` in `relay/src/room.ts`). The relay runs on Workers Paid, so 8,000 MB leaves 2 GB of the room's 10 GB for everything else it keeps. Past it, the songs prepared longest ago that are not on stage or queued are deleted first (`songsToClear` with `keepUntil: 'limit'`). A Durable Object holds 1 GB on Workers Free and 10 GB on Workers Paid (https://developers.cloudflare.com/durable-objects/platform/limits/).

Clearing also forgets the song's prepared state, so a cleared song that comes back is sent to the rented GPU again, which sends back fresh stems and small files. What re-singing a cleared song costs: one more job on the rented GPU, which measured 11 to 28 seconds to separate a 3.5 to 6 minute song on an RTX 3060 (docs/rented-gpu.md, "Engine"), plus fetching the stems.
