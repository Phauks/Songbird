# Song files on disk

What each prepared song leaves on the host's disk, how big it is, and when it goes. Rules are in `src/lib/core/prep/storage.ts`, the disk work in `box/storage.ts`.

## What a song leaves

Sizes for a 4-minute song. "Measured" means a file was made and its size read; "worked out" means calculated from the format.

| File | Where | Size | How we know |
| --- | --- | --- | --- |
| Six stems (vocals, drums, bass, guitar, piano, other) | `<stems>/<sha256>/<model>/*.opus` | about 3.8 MB each, 23 MB together at 128 kbps | Worked out from the bitrate, our own arithmetic: the rented GPU encodes each stem as Ogg Opus at the host's stem bitrate, 128 kbps by default (`processor/src/opus_out.rs`, `DEFAULT_KBPS` in `src/lib/core/prep/gpu-jobs.ts`), so 16,000 bytes a second per stem. Opus varies its rate a little around the target, so real files differ slightly. 64 kbps halves it, 160 kbps adds a quarter. Songs prepared on the host's computer before total rental have 32-bit float WAV stems instead (`*.wav`, 84.7 MB each, 339 MB together, measured on a 240 s package); they are counted from their real size and cleared like any other song. |
| Downloaded recording | `DATA_DIR/downloads/<video id>.m4a` | about 3.9 MB | Measured on a 240 s AAC file at 128 kbps, the rate of YouTube's AAC audio stream (itag 140 in community format lists, for example https://gist.github.com/AgentOak/34d47c65b1d28829bb17c24c04a0096f). |
| Music video (video mode only) | `DATA_DIR/downloads/<video id>.video.mp4` | roughly 30 to 75 MB | Worked out, our own estimate: 720p H.264 (the job asks for at most 720p, `VIDEO_HEIGHT` in `src/lib/core/prep/gpu-jobs.ts`) at about 1 to 2.5 Mbit/s for a 240 s video, around 60% of the 2 to 4 Mbit/s that community format lists give for 1080p (itag 137). Not measured. |
| Melody | `melody.json` beside the stems | 132 KB | Measured (`songbird-processor melody` on the 240 s package, 7 s). |
| Stage visuals | `envelopes.json` | 114 KB | Measured (`songbird-processor envelopes`, 2 s). |
| Even volume | `loudness.json` | under 1 KB | Measured (`songbird-processor loudness`, 2 s). |
| Lyric timings, romanization | `lyrics.json`, `roman.json` | tens of KB | Worked out from the format, not measured (the aligner model was not installed). Alignment takes 1 to 5 minutes a song (docs/lyrics.md, "Speed"). |
| Pointer, facts | `DATA_DIR/songs/<song>/package.json`, `facts.json` | a few KB | Small JSON. Facts are never cleared. |

So a song is about 16 MB without video and 75 to 135 MB with it; without video nearly all of it is the stems, with video nearly all of it is the video. A night of 30 songs is about 0.5 GB without videos (our own arithmetic from the table). The separation and lyric models live on the rented GPU, not on the host's disk.

Before this change nothing per song was ever deleted; only guest photos (at the recap) and old log files were.

## When files go (host settings)

Trevor (2026-12-03): songs are deleted at the end of the night by default, and a small Songbird Box may need a size limit. Every choice is a setting, stored in `DATA_DIR/storage-settings.json` and changed through `GET` and `POST /api/storage` (host key):

| Setting | Default | What it does |
| --- | --- | --- |
| `keepUntil` | `night` | `night`: clear when the recap shows, or at start when the last song was sung over an hour ago and nothing is queued. `sung`: clear each song as soon as it leaves the stage (unless it is queued again), plus leftovers at the end of the night. `limit`: keep songs until the size limit needs room. |
| `limitGB` | none | Most gigabytes song files may use. Oldest first (last prepared or sung): songs nobody kept, then kept favorites. Tonight's songs, and the song being prepared, are never cleared. Favorites are only got ready ahead while the next one fits, so they never push each other out in a loop. |
| `keepFavorites` | off | Keep favorites' files. They also stay while "Get favorites ready ahead" is on, since that switch only makes sense if they are kept. |
| `keepTimings` | on | Clear only the big files and keep the small JSON files (about 250 KB a song). Singing the song again then needs the download and vocal removal again, but not the lyric alignment, melody or visuals. |
| `dropDownload` | on | Delete the download as soon as its stems exist. Never when vocal removal is off, since then the download is what plays. Saves about 4 MB a song; the music video stays until the song is cleared. |

The host changes these on the admin screen's "Songs on disk" card (`src/lib/ui/StoragePanel.svelte`, from the mockup Trevor approved on 2026-12-03, https://claude.ai/artifact/3osFDJCj5jTMAYW3maiGTg). It shows a meter with one bar per song (on stage or queued, favorites, others), the space used and free, and "Delete songs now", which asks first with the count and size, then clears every song not on stage, queued or kept (`POST /api/storage/clear`). Turning on the size limit or choosing "Only when space runs out" starts at 8 GB, about 500 four-minute songs, or about 75 with music videos (our own arithmetic).

Clearing also forgets the song's prepared state, so a cleared favorite shows as not ready and a cleared song that comes back is sent to the rented GPU again, which sends back fresh stems and small files. At start the room server also removes leftover `.work-*` folders and partial downloads more than an hour old, and once removes the folders the app used for preparing songs on the host's own computer before total rental (see "Old files from before total rental").

What re-singing a cleared song costs: one more job on the rented GPU, which measured 11 to 28 seconds to separate a 3.5 to 6 minute song on an RTX 3060 (docs/rented-gpu.md, "Engine"), plus fetching the stems.

## Smaller stems (not built)

Our own reckoning, for a small Box: the stems are 32-bit float, which avoids clipping while mixing but is four times CD size. Saving them as 16-bit FLAC would make each stem 42.3 MB before compression (176,400 bytes a second) and typically 50 to 70 percent of that after, since FLAC usually shrinks CD audio to 50 to 70 percent of its size (https://en.wikipedia.org/wiki/FLAC). That is about 85 to 120 MB for four stems instead of 339 MB; separated stems with long silences (vocals in breaks) may shrink further. It needs a FLAC writer in the processor, FLAC reading in the melody, lyrics and loudness steps (symphonia already decodes FLAC), a check that the stage's web views decode FLAC, and a guard against clipping when going from float to 16-bit. It would be its own setting.

## Old files from before total rental

Before song prep moved to the rented GPU (PR #96, 2026-12-04), the desktop app fetched programs and models into its data folder to prepare songs on the host's own computer. Nothing reads them now, so at start the room server deletes them once (`box/old-prep-files.ts`), in the background, and logs how much space it freed:

| Path in `DATA_DIR` | What it held | Size |
| --- | --- | --- |
| `tools/` | yt-dlp, Deno and audio.cpp | about 350 MB (`docs/releasing.md` before PR #96) |
| `models/` | the separation model, the lyric aligner and its transcriber, the beat model, the Japanese dictionary | about 1.2 to 2.5 GB, depending on what was installed (our own sum: the 62 MB separation model and 1.1 GB aligner this page listed before PR #96, plus the optional 1.2 GB transcriber in docs/lyrics.md) |
| `tool-settings.json`, `prep-speed.json` | downloader settings, this computer's measured separation speed | a few bytes |

Songs prepared before then keep their WAV stems; they play as before and go when the storage rules clear them.
