# Architecture

Songbird runs in the browser (Trevor, 2026-12-04: "Yes, browser only"; plan https://claude.ai/artifact/2ERg9XPKdT5xdcpAhNU27r). Every screen (host, Soundstage and guest) is a web page from the Songbird relay (`relay/`, a Cloudflare Worker on songbird.trevorgoldsmith.dev), and each room runs there in a Durable Object named by its room code. Guests always join through the relay, from any Wi-Fi or mobile data (Trevor, 2026-12-04: "I don't want a wi-fi only room, let's just have it all go through the durable object"). Host, Soundstage and guest are one installed web app ([phones.md](phones.md)). Every part that might change is behind a port.

## How it runs

```
 Any browser                       Cloudflare (relay/)                         Vast.ai
 +----------------+                +-------------------------------+
 | Host page      |--+             | Worker: pages, codes, search  |
 | Soundstage     |--+-- sockets ->| Room (Durable Object, 1/code) |<-- WebSocket out -- rented GPU worker
 | Guest pages    |--+             | Host (Durable Object, 1/host) |    (songbird-processor gpu-worker,
 +----------------+                +-------------------------------+     Rust) --> audio.cpp
```

- **The Worker** (`relay/src/index.ts`) starts rooms, sends guests to a room by code, answers song search, previews and browsing, and serves the built pages. `relay/README.md` lists every part and how to deploy it.
- **The room** (`relay/src/room.ts`, one Durable Object per code) holds the room's state, its sockets (Hibernation API), the rented GPU machines and the song files. It answers:
  - `/api/socket?v=<protocol>&role=stage|admin|guest&name=…&device=…&key=…` opens a room socket. Stage and admin need the host key (`#key=` in their address, then kept in that browser). A screen built for another protocol is told to reload.
  - `/api/stems/<sha256>/<model>/<file>.opus` and `/api/downloads/<video id>.video.mp4` serve the song files from the rented GPU, with byte ranges (`relay/src/song-files.ts`).
  - `/api/songs/<song id>/(melody|lyrics|songmap|envelopes|roman|parts)` serves each song's data (`relay/src/song-data.ts`). The Soundstage asks for romanization only while it is on; saving parts is host only and bumps `RoomState.partsRev` so screens read them again.
  - `/api/full-song` (POST, a song) answers the YouTube video a song page's Full song button plays in YouTube's own player, found with no API key: song prep's match, MusicBrainz's links by ISRC, then the running machine's search ([full-song.md](full-song.md), `relay/src/full-song.ts`).
  - `/api/prep/settings`, `/api/prep/retry` and `/api/prep/swap` (host key) change prep settings, try a failed song again, or swap a machine that stalls. Prep status reaches every screen as a `prep` socket message.
  - `/api/gpu/*` is the host's rented GPU account, offers and card list (`relay/src/gpu.ts`).
  - `/api/problems`, `/api/diagnostics` and `/api/report` are the Problems card, the diagnostics file and Report a problem (`relay/src/help.ts`).
  - `/api/photos` takes guest photos from phones while the host's "Let guests send photos" switch is on, and lets the host show, decline, take down or delete them (`relay/src/photos.ts`, rules in `src/lib/core/stage/photos.ts`). Phones shrink and re-encode each photo before sending, which drops its location data; the server checks the file's first bytes, limits each phone to 3 waiting photos and one every 10 seconds, and keeps photos in the room's own storage only until the recap shows or a day passes. Only host screens can open a photo; a phone sees only the state of its own.
- **The Worker itself** also answers `/api/version` (app and protocol version), `/api/search?q=` (songs through the catalogue; an empty search gives Deezer's chart), and:
  - `/api/preview?id=&isrc=` sends a screen to a song's 30-second Deezer preview, looked up fresh each time because Deezer's links stop working after about 15 minutes (`relay/src/previews.ts`, `src/lib/core/songs/preview.ts`). Search results on the host screen and guest devices play it from the song art, one at a time, on that device only (`PreviewArt.svelte`, `src/lib/client/preview.svelte.ts`).
  - `/api/art?id=&isrc=` sends a screen to a song's album cover on Deezer (`relay/src/previews.ts`, `src/lib/core/songs/art.ts`). The library keeps no art (`library.ts`), so liked songs, history and playlists show their covers through it (`SongArt.svelte`).
  - `/api/browse?q=` gives artists and albums for a search, and `/api/browse/artist|album|song?id=` an artist's top songs and albums, an album's songs, or a song with its artist, album and more by the same artist, all from Deezer's public API (`relay/src/browse.ts`, `src/lib/core/songs/browse.ts`; Trevor, 2026-12-04: "should be able to search by album and artist, and open an album, artist, or song page"). `/api/browse/about?id=&name=&artist=` adds years, country and genres from MusicBrainz and Wikipedia's opening paragraph, credited under CC BY-SA 4.0 (`relay/src/about.ts`, `src/lib/core/songs/about.ts`). Screens show the pages from `BrowsePage.svelte` (`src/lib/client/browse.svelte.ts` keeps the stack of open pages): in the main area on the host screen, full screen on guest devices. Song rows (`SongRow.svelte`) add at once with + on the host screen (no singer yet, picked later in the queue) and Sing on guest devices; "..." (`SongMenu.svelte`, on the shared `kit/Menu.svelte`) adds to the front of the queue (host only, the `front` flag of `enqueue`), likes the song and opens its pages.
- **The host's object** (`relay/src/host.ts`, one Durable Object per host browser) keeps Liked songs, History, the recap, suggestion settings, song facts, the Vast.ai key and the host's pictures and loops (`/api/pictures`, `relay/src/pictures.ts`, rules in `src/lib/core/stage/pictures.ts`) from room to room.
- **Errors and the log** follow one model: every failure is a `Problem` (`src/lib/core/errors/problems.ts`) with shared wording, and the room keeps its own log (`relay/src/room-log.ts`). See [errors.md](errors.md).

Room rules live only in `src/lib/core`. The server calls `admit` and `handleSocketText` in `src/lib/core/room/hub.ts` and only stores the state and sends what they return. When the song on stage ends, the room itself moves on (`src/lib/core/room/song-end.ts`, run from the relay room's alarm): it starts the next song when the host has "Start the next song by itself" on in the Queue settings, or else lets the song go and waits. The Soundstage no longer sends `next` for this, so it works with no Soundstage open.

Songs are downloaded and prepared on a rented GPU machine (Trevor, 2026-12-04: "we have moved to total rental"). The machine connects out to its room over a WebSocket, the room sends it the songs, and the room keeps each song's files in its own storage until the room closes ([rented-gpu.md](rented-gpu.md)).

## Core folders

`src/lib/core` is grouped by feature, so the folder names say what Songbird does (Trevor, 2026-12-04: "group code by feature"; the idea is Robert C. Martin's "Screaming Architecture", https://blog.cleancoder.com/uncle-bob/2011/09/30/Screaming-Architecture.html). Each rule's test sits beside it.

| Folder | What it holds |
| --- | --- |
| `room/` | The room itself: state, the queue, the socket protocol and hub, and why a message was turned down |
| `songs/` | Songs, catalogues, choosing the recording, liked songs, history and playlists (`playlists.ts`), song facts |
| `prep/` | Getting songs ready: prep steps, separation, disk storage, the rented GPU, where each job runs, the prep comparison test |
| `playback/` | Trims and endings, key and tempo |
| `sound/` | Even volume, mics through the speakers, and the mixer's part meters |
| `singing/` | Melody, the notes lane, scoring, live pitch and mic timing |
| `lyrics/` | Lyrics and duet or group parts |
| `stage/` | The stage look, my pictures, guest photos, the demo stage |
| `joining/` | Guests joining through the relay and installing on a phone |
| `host/` | The host screen's places (Room, Songs, Sound, Soundstage, Games, Settings) and which card sits in each |
| `errors/` | Problems, help, the log, crash recovery and reports (GitHub issue links) |
| `languages/` | Languages and text helpers for every script |
| `updates/` | The versions devices compare, and reloading a screen built for another version |
| `suggest/` | Song suggestions |
| `checks/` | Ready to host?: the rules and the built-in test tune ([ready-check.md](ready-check.md)) |

`ports.ts` stays at the top, since every feature uses it. A new rule goes in the folder of the feature it serves; a new feature gets its own folder.

## Ports

`src/lib/core` is pure TypeScript with no Svelte, DOM, Worker or Bun imports, so it runs everywhere and is tested with Vitest. Its ports are in `src/lib/core/ports.ts`:

| Port | Job | First adapter | Later adapters |
| --- | --- | --- | --- |
| `CatalogProvider` | Search and look up songs | `DeezerCatalog` (`relay/src/catalog-deezer.ts`): Deezer's public API, no key, ISRC and art included (https://developers.deezer.com/api), then `MusicBrainzCatalog` (`relay/src/catalog-musicbrainz.ts`): open data, no key, results ordered by ListenBrainz listen counts so originals beat covers (https://musicbrainz.org/doc/MusicBrainz_API, https://listenbrainz.readthedocs.io/en/latest/users/api/popularity.html), then the sample songs, chained by `firstWorking`. MusicBrainz was added because Deezer's terms of 27 Oct 2026 reserve API access to developers Deezer approves (https://developers.deezer.com/termsofuse; Trevor, 2026-12-03: keep Deezer, add MusicBrainz) | YouTube Music search through yt-dlp as the fallback; a host-only Spotify playlist import later (Trevor, 2026-12-03: "skip spotify") |
| `SongPreviews` | A short part of a song to hear in search before picking it | `DeezerPreviews` (`relay/src/previews.ts`): Deezer's 30-second previews, by Deezer id or by ISRC (`/track/isrc:<ISRC>`), which Deezer's API gives without a sign-in (https://support.deezer.com/hc/en-gb/articles/360011538897-Deezer-FAQs-For-Developers; Trevor, 2026-12-04: "this does not need to be processed") | |
| `SongVideoFinder`, `VideoEmbedCheck` | A song's YouTube video for the Full song player, and whether it can play on another site | `PrepVideoFinder`, `MusicBrainzVideoFinder`, `MachineVideoFinder` and `YouTubeEmbedCheck` (oEmbed) in `relay/src/full-song.ts`, all without a key ([full-song.md](full-song.md)) | |
| `CatalogBrowser` | Artists, albums and a song's own page, for browsing | `DeezerBrowser` (`relay/src/browse.ts`): Deezer's `/search/artist`, `/search/album`, `/artist/:id/top`, `/artist/:id/albums`, `/album/:id` and `/track/:id` (https://developers.deezer.com/api, no sign-in) | |
| `AboutProvider` | More about an artist or album on its page | `OpenDataAbout` (`relay/src/about.ts`): MusicBrainz (CC0) found from the Deezer page link, its Wikidata link, then Wikipedia's page summary (CC BY-SA 4.0, credited and linked); one request a second per site | |
| `SongCharts` | Song charts by country and worldwide | `DeezerCharts` (`relay/src/charts.ts`): the "Top <country>" playlists of Deezer's own Deezer Charts account (https://developers.deezer.com/api/playlist, no sign-in). Billboard has no public API and Last.fm needs a paid key, so neither is used | |
| `SongLists` | Discover's lists: editor playlists for singing and genre charts | `DeezerLists` (`relay/src/discover.ts`): a hand-picked list of Deezer editor playlists (`src/lib/core/songs/discover.ts`) and Deezer's `/genre` and `/chart/<genre>/tracks` (https://developers.deezer.com/api, no sign-in). Search finds other Deezer playlists (`/search/playlist`, editors first) | |
| `ListenStats` | How often a song was listened to, on its page | `ListenBrainzStats` (`relay/src/charts.ts`): MusicBrainz recordings by ISRC (or exact title and artist), then ListenBrainz `/1/popularity/recording` (CC0, no key); counts only ListenBrainz users | |
| `AudioSource` | Find and fetch the original recording (`find` searches, `fetch` downloads) | `WorkerSearch` (`relay/src/prep.ts`): the rented GPU worker searches YouTube (`POST /search`) and downloads the chosen upload itself as part of the song's job, with the standalone yt-dlp program and Deno for YouTube's JavaScript challenges (https://github.com/yt-dlp/yt-dlp/wiki/EJS). Audio is downloaded as YouTube serves it (M4A), never re-encoded (Trevor, 2026-12-03) | `LocalFolderSource` (watched folder of owned files) |
| `StemTransport` | Play a song's stems in sync on the stage | `PlainTransport` (`src/lib/client/stem-player.ts`): one Web Audio buffer source per stem, all started on one clock time | A key and tempo adapter ("Research key and tempo change") |
| `FactsProvider` | Song facts on the Soundstage and guest devices | `MusicBrainzFacts`, `WikipediaFacts`, `WikidataFacts` (`relay/src/facts.ts`), no keys, chained and saved per song (docs/facts.md) | Genius lyric notes, TheAudioDB (keys needed, later phases) |
| `SimilarityProvider`, `PopularityProvider` | Similar artists, their best-known songs, and popular songs, for "You might like" | `ListenBrainzSimilarity`, `ListenBrainzPopularity` (relay/src/suggest-sources.ts, no key) | Others behind the same port |
| `VoicePriorProvider` | The lead singer's voice type, to guess a song's range before it is prepared | `WikidataVoiceType` (relay/src/suggest-sources.ts, P412) | |
| `SongMapper` | Beats and bar starts, so trims land on bar lines | The GPU worker runs Beat This! (MIT code and weights, https://github.com/CPJKU/beat_this#license) through the pure-Rust `beat-this` crate on the stem sum and sends `beats.json` (`parseBeats` reads it). The room joins it with the sung lines (timed lyrics, else the melody) into the song's map (`relay/src/song-data.ts`, docs/beats.md) | The smaller Beat This! model |
| `GpuRental` | Rent, watch and delete the GPU machine that prepares songs | `VastRental` (`relay/src/vast.ts`, Vast.ai's REST API), listed in `relay/src/gpu-providers.ts`; everything else about rented GPUs is provider-free ([rented-gpu.md](rented-gpu.md)) | |

Song prep has no TypeScript ports: separation (audio.cpp, a karaoke model for the lead singer, then HT-Demucs 6-stem), lyrics (LRCLIB through `songbird-lyrics fetch`), word timing (audio.cpp's Qwen3 forced aligner), melody, loudness and beats all run in the Rust GPU worker on a rented machine ([rented-gpu.md](rented-gpu.md)). Models, tools and steps are chosen in `worker/profile.json` and `processor/engine.toml`.

**Guests joining** (Trevor, 2026-12-04: "I don't want a wi-fi only room, let's just have it all go through the durable object"). The relay design is https://claude.ai/artifact/WARtJTdQzQMcV5ySUoZqKz; how it works and how to deploy it are in `relay/README.md`.

Party games (docs/party.md): an optional Party games card in admin turns on a leaderboard, crowd votes from phones and awards for the night. Rules are in `src/lib/core/party/`; the room keeps the settings in `RoomState.party` and the night's scored songs in `RoomState.tally`, and holds tempo and guide vocals steady while ranked so the contest is even.

Duets and groups (Trevor, 2026-12-03: "Duets or more"): a song has parts A, B, C and so on plus Everyone, saved per song by line index and line text so new lyric timings keep them (`src/lib/core/lyrics/parts.ts`). Each queue entry's `cast` says which parts each singer takes (by position in `singersOf`, following people when the host changes singers), and each singer is scored only on their own lines (`ScoringOptions.ranges`). The host's object keeps saved parts per song (`parts:<songId>`, kept between rooms) and the room serves them at `/api/songs/<id>/parts` (`relay/src/song-data.ts`; saving is host only and bumps `RoomState.partsRev` so screens read them again); live scoring gets each singer's stretches from `singerRanges`. The stage tags each line with who sings it, or puts a two-singer song on two sides (`DisplaySettings.partsView`); admin has a Part menu in Who's singing and a parts editor; phones let a singer pick their part and follow their own lines. LRCLIB does not mark parts (our own check, 2026-12-03). Unison (Better Lyrics) marks singers per line in TTML but covered only 1 of 5 duets we tried, so parts come mainly from saved edits, the rules, or the host and singers; a label source can be added later as a new port.

Choosing the recording is pure logic in `src/lib/core/songs/audio-match.ts`: sources are asked in order, an ISRC match wins, official audio beats music videos, an upload on the artist's own channel beats a re-upload, and a length more than 3 seconds off or a live, remix, cover, karaoke, down tuned, pitched, extended or looped version is rejected with a reason the admin screen can show. Official audio is an upload on "<Artist> - Topic", or, for an artist with an official artist channel, an upload on that channel titled with the song's bare name, since YouTube moves the Topic uploads there (`youtubeCandidates`, `src/lib/core/prep/prep.ts`). The worker searches "artist title", "artist - Topic title" and "artist title topic" at once (`queries`, `processor/src/youtube.rs`); on 2026-12-05 only the third found the album upload of "All I Want for Christmas Is You", and without it the room picked a video upload that starts 0.4 s later than the album (thread "Fix songs sounding wrong after prep").

Video mode (Trevor, 2026-12-03): the host can have the stage play the official music video behind the lyrics. The matcher then prefers music videos (`findOriginal(song, sources, 'video')`), falls back to the Topic upload when there is none, and allows the video to run up to 90 s longer or 10 s shorter than the catalogue track (our own estimate for intros and skits). On the rented GPU (Trevor, 2026-12-04: download the video there, not stream it from YouTube) the room's search asks for videos, and the job asks for one of at most 720p (`VIDEO_HEIGHT`, `src/lib/core/prep/gpu-jobs.ts`). The worker fetches it last, after everything the song needs to play (`Task::Video`, `processor/src/jobs.rs`), so it never holds the song back; the room saves it beside the downloads on the side (`relay/src/prep.ts`) and a failed video only adds the `no-video` warning. `/api/downloads/<video id>.video.mp4` serves it with byte ranges, so the stage can seek. The stage plays it muted, following the song time the stems play to (`src/lib/core/stage/video-sync.ts`, `src/lib/ui/StageVideo.svelte`): full screen behind the lyrics, or in a window at the top of the right column (`videoLayout`). The audio comes from that same upload, so the video file (`SongAudio.video`) and the stems share one timeline starting at 0 seconds. Two consequences: separation must keep the input's exact length and start, and lyric timings must come from our own alignment on that audio, since LRCLIB's synced lyrics are matched to the album track's duration (within about 2 s) and would be off by the length of a video's intro. Video files are far larger than audio; the storage size limit covers them ([storage.md](storage.md)).

The room keeps its own copy of each queued song (`parseSong` in `protocol.ts`), so the queue never depends on which catalogue a song came from.

## Getting songs ready

Every song is prepared on a rented GPU machine (Trevor, 2026-12-04: "we have moved to total rental"); the room rents the machine and keeps the files, and the Soundstage plays the stems. The flow, the link and the safety limits are in [rented-gpu.md](rented-gpu.md). `relay/src/prep.ts` sends the room's songs to the worker in order (the song on stage first, then the queue, then suggestions the host asked to prepare ahead; rules in `src/lib/core/prep/prep.ts` and `gpu-jobs.ts`):

1. Find the recording: the worker searches YouTube, then `findOriginal` picks the upload (or says why none fits).
2. Send the song as one job. The worker downloads it, separates the stems with audio.cpp (HT-Demucs), encodes them as Opus at the host's bitrate (128 kbps by default), measures loudness, then times the lyrics and finds beats, melody, visuals and romanization. Each step has a switch in the host's prep settings (`/api/prep/settings`, `PrepSettings`).
3. Save the stems, `package.json` and `loudness.json` in the room's storage as soon as they are ready (`relay/src/song-files.ts`). The song can play from here.
4. Save the other files as they arrive. Failures there are warnings; the song still plays.

Song files last as long as the room, within a size limit (sizes and the rule in [storage.md](storage.md)).

The song on stage is held (`Playback.held`) until its stems exist; the stage shows "Getting this song ready" and starts it with a fresh 8-second countdown when they do. The worker reports download progress but none while separating, so after a minute on hold the admin and stage say the song is taking a while.

The Rust worker is `processor/` (binary `songbird-processor`, `gpu-worker` on the rented machine). Vocal separation inside it calls audio.cpp's prebuilt `audiocpp_cli` or `audiocpp_server` (Trevor, 2026-12-03), so Songbird's own code stays Rust and TypeScript. Word timing is its own crate, `lyrics/` (binary `songbird-lyrics`); it reuses the processor's decoder, resampler and engine runner. Neither ships with the app any more; both are in the worker bundle.

Separation on the worker (`processor/README.md` has the commands):

1. The worker decodes the downloaded recording in Rust (symphonia), honours an M4A's edit list so AAC encoder priming is dropped exactly as a browser drops it, and resamples to the 44.1 kHz audio.cpp expects with a zero-phase resampler.
2. It runs the pinned `audiocpp_cli` (audio.cpp v0.9.7) with the pinned GGUFs (hash-checked). With backing vocals on (the default, Audio processing), anvuew's BS-RoFormer karaoke model first splits the lead singer from the rest; HT-Demucs 6-stem then splits that rest, and its vocals become the `backing` stem, so a song has seven stems: `vocals` (the lead), `backing`, drums, bass, guitar, piano and other (Trevor, 2026-12-04, picked this GPL-3.0 model for the best quality). No GGUF of the karaoke model is published, so the machine downloads its checkpoint when it starts and turns it into one with audio.cpp's own `audiocpp_gguf` (`processor/engine.toml`, `[models.karaoke.convert]`). With backing vocals off, HT-Demucs 6-stem runs on the whole mix and `vocals` holds every voice.
3. It checks every stem is exactly the input's length at 44.1 kHz (only end-padding of up to 50 ms is fixed; more is refused), encodes them as Opus, and writes `package.json`. The room checks the lengths again (`syncProblems`) before saving.
4. `package.json` records `model_tag` (engine version, model and hash).

Even volume (Trevor, 2026-12-03): the worker measures the sum of the stems with the `ebur128` crate (ITU-R BS.1770 / EBU R128 integrated loudness, loudness range and true peak) and sends `loudness.json` with them (or measures the original file when vocal removal is off; a failure only means the song plays at its own level). The measurement rides along in the song's prep status. The rule in `src/lib/core/sound/sound.ts` turns that into one gain for the whole song (default -18 LUFS, never pushing true peaks past -1 dBTP unless the host picks the limiter), applied by the stage's `StemPlayer.setSongLevel` after the stem faders, with `setLimiter` when needed. Every step can be switched off in the admin Sound card.

Mics through the speakers (Trevor, 2026-12-03, from the approved Sound controls mockups): the host can play the wired mics through the speakers with reverb, echo, evening out (a compressor), a rumble cut and a presence lift, all per mic and all switchable. The room keeps the settings (`sound.mics`, rules in `src/lib/core/sound/mic-fx.ts`), and the admin page turns them into a plan (`monitorPlan`) for the `MicMonitor` port. The adapter is `WebAudioMicMonitor` (`src/lib/client/mic-monitor.ts`), which builds the chain from Web Audio nodes. Phone mics are never played: they only send pitch numbers. Mic monitoring opens the inputs separately from the scoring capture (`mic-input.ts`), so effects never reach scoring. Any host screen on a secure page (the relay's https page, or localhost) can play the mics (Trevor, 2026-12-05), but only one at a time: turning the mics on saves that screen's device id as `sound.mics.player`, and every other host screen leaves its own mics closed (`playsHere`), so a second laptop or phone showing the host screen never opens its mics into its own speakers. The feedback guard (`howlGuard`) still turns down a mic that starts to squeal.

HT-Demucs is the only model shipped (Trevor, 2026-12-03). On rented GPUs a whole song took 4 to 15 s to separate (vast-study/REPORT.md in the project files).

Lyrics on the worker (`lyrics/README.md` has the commands, `docs/lyrics.md` the measurements):

1. `songbird-lyrics fetch` looks the song up on LRCLIB by the catalogue's title, artist, album and length. It keeps line times when the entry is line-synced, and section labels such as "Chorus".
2. `songbird-lyrics align` places each line on our recording: the line times shifted by the offset that best matches when the vocal stem is singing (a music video's intro moves everything), or, for plain lyrics, where a Qwen3-ASR transcript of the stem hears them (when that model is installed; otherwise spread over the singing time).
3. It cuts the song at quiet gaps into spans of at most 30 s (the aligner refuses about 120 s in one call), aligns each span's words with Qwen3-ForcedAligner, then measures where lines really started (repeating until the shift settles), re-places them and aligns each line again in its own tight window (0.25 s of slack; docs/lyrics.md, "Second round").
4. The worker sends `lyrics.json`, which the room saves next to the stems. It records the aligner's tag.

## Key and tempo

Key and tempo change on the stage, live, with Signalsmith Stretch (MIT, https://github.com/Signalsmith-Audio/signalsmith-stretch), behind the stage's stem transport. The rules are in `src/lib/core/playback/key-tempo.ts`; the research and listening tests are in the report "Key and tempo change for Songbird" (https://claude.ai/artifact/TNQfcbpWuY5gLC7eZSamHv).

- Vocals, bass and other are shifted; the drum stem is never pitch-shifted, only stretched when the tempo changes (our own test: drum transients kept at 35.0 of 39.3, against 17.7 when the whole mix is shifted).
- Nothing on disk is rescaled. `RoomState.playback.rate` runs the song clock at that many song seconds per real second, and `playedSecondsAt` is the one place that turns server time into played seconds (the trim plan then maps those to original song time). A tempo change moves `startedAt` so the song carries on from the same point (`changeRate`).
- `RoomState.keyTempo` holds the host's settings, and every step can be switched off (Trevor, 2026-12-03): the whole feature (plain playback, no stretcher), key, tempo, leaving drums unshifted, the engine (`live`, `live-light`), formant compensation, the ranges and the mix-bus limiter.
- On the stage, `StemPlayer` (`src/lib/client/stem-player.ts`) picks the transport from the settings: `SignalsmithTransport` (`signalsmith-transport.ts`, npm `signalsmith-stretch` 1.3.2) runs one stretcher for vocals, bass and other and plays the drums as they are at 1.00x, or through a second stretcher at 0 semitones at any other tempo. Changes are scheduled 0.2 s ahead, so the stretcher's 120 ms latency is covered and the drums line up. At the song's own key and tempo (0 semitones, 1.00x) every stem plays as it is, with both stretchers off: the stretcher is a phase vocoder, and even at 1.00x it rebuilt each stem's waveform (0.13 correlation with its input in Chromium, same level in every octave band), so the stems no longer added up to the recording (thread "Fix songs sounding wrong after prep", 2026-12-05). Shifting the stems ahead on the rented GPU was dropped (Trevor, 2026-12-04), since live change used about 7% of one core in our test (report above). If the worklet will not load, it plays with `PlainTransport`, which keeps the tempo with `playbackRate` (the pitch moves too) so lyrics and scoring stay in time.
- Scoring follows a key change mid-song: sung pitch is moved back by the change since the singer's session began (`live-score.ts`).
- Controls (approved mockup, Trevor 2026-12-03, https://claude.ai/artifact/E6Ekvj947F7R8HuZRKSZW1): Key and Tempo steppers with an Original reset in the admin Mix card (1 semitone, 0.05x a press, `stepKey` and `stepRate`), every switch, the engine and the ranges in Settings under Sound (`KeyTempoSettings.svelte` in `SoundSettingsPanel.svelte`), and Key and Tempo chips on the stage while either is changed.

## Stage looks and lyric reading

The stage draws a look behind everything (album glow, Canvas 2D stem visualizers, WebGL 2 shader scenes, or plain dark) and the lyrics with the host's reading settings. Rules are in `src/lib/core/stage/look.ts`; drawing is in `src/lib/client/visuals.ts`, `src/lib/ui/StageBackground.svelte` and `src/lib/ui/LyricsView.svelte`. All visualizers and shaders are our own. Visuals read precomputed stem envelopes instead of analysing audio live, so they stay in step with the lyrics and cost little. A `QualityGovernor` steps down (shader, canvas, still picture) when frames are slow, because a browser can fall back to software WebGL without an error, and `CalmReaction` keeps the stage from competing with the lyrics: brightness stays nearly steady (at most 8% a second, so never a WCAG 2.3.1 flash, https://www.w3.org/WAI/WCAG22/Understanding/three-flashes-or-below-threshold.html) and stem levels move the look over about a second, never on each beat (Trevor, 2026-12-04). A `FlashGuard` stays behind it as a backstop. The relay serves envelopes.json with every stem by its own name (`parseRawEnvelopes`); the stage folds them into its four, and the host's mixer reads each part's envelope at the song's playing time for the meter beside each fader (`src/lib/core/sound/meters.ts`, `client/part-meters.svelte.ts`; Trevor picked "A: meter beside each fader", 2026-12-05). A fader for a part the song has no stem for is empty and dashed.

Romanization is made in Rust (`processor/src/roman.rs`) from the timed lyrics, one entry per line and one romanized word per sung word, so it lights up with the lyrics. Japanese uses lindera (MIT, https://github.com/lindera/lindera) with the IPADIC dictionary for kanji readings and wana_kana (MIT, https://crates.io/crates/wana_kana) for Hepburn romaji; the dictionary (about 10 MB, NAIST and ICOT licences) is downloaded hash-checked into the models folder the first time a song has Japanese in it, and without it kana are still romanized. Chinese uses the pinyin crate (MIT, https://crates.io/crates/pinyin) with tone marks. Korean uses our own table for Revised Romanization (https://en.wikipedia.org/wiki/Revised_Romanization_of_Korean) with the final-consonant carry-over and ㄹㄹ rules only. Other scripts such as Cyrillic and Greek go through any_ascii (ISC, https://crates.io/crates/any_ascii).

## Updates

Two things update, each with a version.

1. **The pages.** Every screen is a page from the relay, so deploying the relay updates them all (`relay/README.md`, "Deploy"). Installed devices still get pages from the network first ([phones.md](phones.md)). A screen left open on an older build gets `reload` when it reconnects (`PROTOCOL_VERSION` in `src/lib/core/updates/version.ts`), so it never talks an old protocol to a new room.
2. **The GPU worker bundle.** Each release carries the worker bundle the room rents with ([releasing.md](releasing.md), [rented-gpu.md](rented-gpu.md)).

## Conventions

See `CLAUDE.md`.

## Adding songs from the host screen

The host screen's "Add a song" card (`src/lib/ui/HostSearch.svelte`, approved host search mockup, 2026-12-03: https://claude.ai/artifact/TDPUsCzeaLckqNA3NXXGji) uses the same `/api/search` as the phones. The host picks one singer or a group, sent as `enqueue` with `partners` (`src/lib/core/room/room.ts`), and the song goes to the end of the queue (or, with New singers first on in the Queue settings, ahead of singers with more songs). The host can hide the card on that device; the header then shows an "Add a song" button.
