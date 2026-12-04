# Song files on disk

What each prepared song leaves on the host's disk, how big it is, and when it goes. Rules are in `src/lib/core/prep/storage.ts`, the disk work in `box/storage.ts`.

## What a song leaves

Sizes for a 4-minute song. "Measured" means a file was made and its size read; "worked out" means calculated from the format.

| File | Where | Size | How we know |
| --- | --- | --- | --- |
| Four stems (vocals, drums, bass, other) | `<stems>/<sha256>/<model>/*.wav` | 84.7 MB each, 339 MB together | Measured: a 240 s package of 32-bit float stereo WAV at 44.1 kHz, the format `write_wav` in `processor/src/audio.rs` writes (352,800 bytes a second per stem). `processor/README.md` also says "about 85 MB per stem". |
| Downloaded recording | `DATA_DIR/downloads/<video id>.m4a` | about 3.9 MB | Measured on a 240 s AAC file at 128 kbps, the rate of YouTube's AAC audio stream (itag 140 in community format lists, for example https://gist.github.com/AgentOak/34d47c65b1d28829bb17c24c04a0096f). |
| Music video (video mode only) | `DATA_DIR/downloads/<video id>.video.mp4` | roughly 30 to 75 MB | Worked out, our own estimate: 720p H.264 (the job asks for at most 720p, `VIDEO_HEIGHT` in `src/lib/core/prep/gpu-jobs.ts`) at about 1 to 2.5 Mbit/s for a 240 s video, around 60% of the 2 to 4 Mbit/s that community format lists give for 1080p (itag 137). Not measured. |
| Melody | `melody.json` beside the stems | 132 KB | Measured (`songbird-processor melody` on the 240 s package, 7 s). |
| Stage visuals | `envelopes.json` | 114 KB | Measured (`songbird-processor envelopes`, 2 s). |
| Even volume | `loudness.json` | under 1 KB | Measured (`songbird-processor loudness`, 2 s). |
| Lyric timings, romanization | `lyrics.json`, `roman.json` | tens of KB | Worked out from the format, not measured (the aligner model was not installed). Alignment takes 1 to 5 minutes a song (docs/lyrics.md, "Speed"). |
| Pointer, facts | `DATA_DIR/songs/<song>/package.json`, `facts.json` | a few KB | Small JSON. Facts are never cleared. |

So a song is about 345 MB without video and 400 to 460 MB with it; nearly all of it is the stems. A night of 30 songs is about 10 GB (our own arithmetic from the table). The separation model (62 MB) and the lyric aligner (1.1 GB) are downloaded once and are not per song.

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

The host changes these on the admin screen's "Songs on disk" card (`src/lib/ui/StoragePanel.svelte`, from the mockup Trevor approved on 2026-12-03, https://claude.ai/artifact/3osFDJCj5jTMAYW3maiGTg). It shows a meter with one bar per song (on stage or queued, favorites, others), the space used and free, and "Delete songs now", which asks first with the count and size, then clears every song not on stage, queued or kept (`POST /api/storage/clear`). Turning on the size limit or choosing "Only when space runs out" starts at 8 GB, about 23 four-minute songs.

Clearing also forgets the song's prepared state, so a cleared favorite shows as not ready and a cleared song that comes back is prepared again. When the stems are gone but the small files stay, `songbird-processor separate` makes the stems again into the same folder and keeps the JSON files, provided it is the same recording (same sha256) and the same model; otherwise everything is made fresh. At start the room server also removes processor work folders and partial downloads more than an hour old.

What re-singing a cleared song costs: the download again (seconds) and vocal removal again, which took 7.5 to 12 minutes per song on a 4-core CPU (docs/lyrics.md, "Speed"; `processor/README.md`, "Measured").

## Smaller stems (not built)

Our own reckoning, for a small Box: the stems are 32-bit float, which avoids clipping while mixing but is four times CD size. Saving them as 16-bit FLAC would make each stem 42.3 MB before compression (176,400 bytes a second) and typically 50 to 70 percent of that after, since FLAC usually shrinks CD audio to 50 to 70 percent of its size (https://en.wikipedia.org/wiki/FLAC). That is about 85 to 120 MB for four stems instead of 339 MB; separated stems with long silences (vocals in breaks) may shrink further. It needs a FLAC writer in the processor, FLAC reading in the melody, lyrics and loudness steps (symphonia already decodes FLAC), a check that the stage's web views decode FLAC, and a guard against clipping when going from float to 16-bit. It would be its own setting.
