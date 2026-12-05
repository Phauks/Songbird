# Song files on disk

What each prepared song leaves in the room's storage, how big it is, and when it goes. The room keeps every song file in its Durable Object's SQLite storage (`relay/src/song-files.ts`); the rule for which songs go first is `songsToClear` in `src/lib/core/prep/storage.ts`, used by `RoomPrep.free` (`relay/src/prep.ts`).

## What a song leaves

Sizes for a 4-minute song. "Measured" means a file was made and its size read; "worked out" means calculated from the format.

| File | Where | Size | How we know |
| --- | --- | --- | --- |
| Seven stems (lead vocals, backing vocals, drums, bass, guitar, piano, other; six with backing vocals off) | `stems/<sha256>/<model>/*.opus` | about 3.8 MB each, 27 MB together at 128 kbps | Worked out from the bitrate, our own arithmetic: the rented GPU encodes each stem as Ogg Opus at the host's stem bitrate, 128 kbps by default (`processor/src/opus_out.rs`, `DEFAULT_KBPS` in `src/lib/core/prep/gpu-jobs.ts`), so 16,000 bytes a second per stem. Opus varies its rate a little around the target, so real files differ slightly. 64 kbps halves it, 160 kbps adds a quarter. Songs prepared on the host's computer before total rental have 32-bit float WAV stems instead (`*.wav`, 84.7 MB each, 339 MB together, measured on a 240 s package); they are counted from their real size and cleared like any other song. |
| Downloaded recording | `downloads/<video id>.m4a`, kept only when vocal removal is off (then it is what plays) | about 3.9 MB | Measured on a 240 s AAC file at 128 kbps, the rate of YouTube's AAC audio stream (itag 140 in community format lists, for example https://gist.github.com/AgentOak/34d47c65b1d28829bb17c24c04a0096f). |
| Music video (video mode only) | `downloads/<video id>.video.mp4` | roughly 30 to 75 MB | Worked out, our own estimate: 720p H.264 (the job asks for at most 720p, `VIDEO_HEIGHT` in `src/lib/core/prep/gpu-jobs.ts`) at about 1 to 2.5 Mbit/s for a 240 s video, around 60% of the 2 to 4 Mbit/s that community format lists give for 1080p (itag 137). Not measured. |
| Melody | `melody.json` beside the stems | 132 KB | Measured (`songbird-processor melody` on the 240 s package, 7 s). |
| Stage visuals | `envelopes.json` | 114 KB | Measured (`songbird-processor envelopes`, 2 s). |
| Even volume | `loudness.json` | under 1 KB | Measured (`songbird-processor loudness`, 2 s). |
| Lyric timings, romanization | `lyrics.json`, `roman.json` | tens of KB | Worked out from the format, not measured (the aligner model was not installed). Alignment takes 1 to 5 minutes a song (docs/lyrics.md, "Speed"). |
| Package, facts | `package.json` beside the stems; facts in the host's object | a few KB | Small JSON. Facts stay with the host. |

So a song is about 16 MB without video and 75 to 135 MB with it; without video nearly all of it is the stems, with video nearly all of it is the video. A room of 30 songs is about 0.5 GB without videos (our own arithmetic from the table). The separation and lyric models live on the rented GPU, not in the room.

## When files go

Files last only as long as the room: when the room closes, its storage is deleted, and the next room prepares its songs again (`relay/README.md`). While the room is open, song files may use up to `ROOM_SONG_FILES_MB` (`relay/wrangler.jsonc`; 800 MB when unset). Past it, the songs prepared longest ago that are not on stage or queued are deleted first (`songsToClear` with `keepUntil: 'limit'`). A Durable Object holds 1 GB on Workers Free and 10 GB on Workers Paid (https://developers.cloudflare.com/durable-objects/platform/limits/).

Clearing also forgets the song's prepared state, so a cleared song that comes back is sent to the rented GPU again, which sends back fresh stems and small files. What re-singing a cleared song costs: one more job on the rented GPU, which measured 11 to 28 seconds to separate a 3.5 to 6 minute song on an RTX 3060 (docs/rented-gpu.md, "Engine"), plus fetching the stems.
