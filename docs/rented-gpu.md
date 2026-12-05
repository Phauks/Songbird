# Song prep on a rented GPU

Every song is prepared on a rented GPU machine: the YouTube download, vocal removal, Opus encoding, loudness, word timing, beats and melody. Nothing is prepared on the host's computer (Trevor, 2026-12-04: "we have moved to total rental"), so the app needs no helper programs and runs on cheap hardware (Trevor, 2026-12-03: "I don't mind not being local if it allows for super cheap hardware options"). The first provider is [Vast.ai](https://vast.ai).

## How it works

```
 This computer (room server)                         Rented GPU machine (Vast.ai)
 +---------------------------------+                 +--------------------------------------+
 | song prep (box/prep.ts)         |                 | Vast's cached base image, plus       |
 |   worker() --> RentedGpu  ------+-- Vast.ai API -->  Songbird's bundle fetched at start   |
 |                                 |                 |  (songbird-processor gpu-worker)     |
 |   WorkerClient (gpu-link.ts) ===+== locked TLS ===>  POST /search, POST /jobs,            |
 |     saves each song's files     |   link, direct  |  GET /jobs, GET /jobs/{id}/files/... |
 +---------------------------------+                 +--------------------------------------+
```

1. The first song of the night rents machines (or the host presses Start). Songbird ranks the offers that fit the host's GPU tier, cheapest night first counting storage and data at each machine's prices, machines in the host's country first (`rankOffers`, `src/lib/core/prep/rented-gpu.ts`). It rents the top few at once (`machine.race` in `worker/profile.json`, 3), adds one more if none is ready after `machine.raceExtraAfterSeconds` (60), keeps the first whose worker is ready and deletes the rest. "Ready" means the worker has its models, has warmed up the engine and has read a YouTube video (`worker.youtubeCheck`); a machine that fails any of these is dropped. See "Choosing machines" below. A machine that fails, or is not ready by `machine.startDeadlineSeconds`, is deleted and the next offer rented. Before that, the start script's first act is a hello to the room with what `nvidia-smi` sees (Trevor, 2026-12-04: "a really, really simple thing ... to check if they would stall from the get-go"): a machine that sends no hello within `machine.helloSeconds` (90), or whose hello shows no GPU, a GPU other than the one rented, too little memory, or a GPU already in use, is deleted and its host skipped like any failure (`src/lib/core/prep/machine-report.ts`). The script then reports each start-up step (`bundle` with bytes received every 2 s, `tools`, `models`, `worker`) for the host's progress view. Vast.ai does not bill while a machine loads ("Not charged during loading", [managing instances](https://docs.vast.ai/guides/instances/manage-instances.md)), so racing costs only the few seconds the losers run.
2. The machine runs Vast.ai's base image as it is. Its start script fetches Songbird's bundle (see below), checks it against the digest the room server read when it rented, downloads the pinned models (hash-checked) and starts `songbird-processor gpu-worker`.
3. For each song the room server asks the worker to search YouTube (`POST /search`) and picks the recording with the usual rules (`src/lib/core/songs/audio-match.ts`). It then sends the whole song as a job (`POST /jobs`, built by `jobSpecFor` in `src/lib/core/prep/gpu-jobs.ts`): the YouTube id, a priority (tonight's queue in order, then favorites), the stem bitrate (128 kbps by default) and which steps the host's Audio processing switches allow. Several songs are on the machine at once.
4. The room server follows the jobs (`GET /jobs`, held open until something changes) and saves each file as it is ready: the Opus stems, `package.json` and `loudness.json` first, so the song can play, then the lyrics, beats, melody and visuals files. Only plain file names are saved (`isServedFile`). Then it tells the worker to forget the song (`DELETE /jobs/{id}`). With vocal removal off, the worker sends the original M4A instead of stems.
5. A machine is swapped for a fresh one (its host skipped for a while) when it stops answering three times in a row, when a song on it makes no progress for 4 minutes (`STALL_MS`, our own choice: a whole song measured 4 to 15 s to separate in vast-study/REPORT.md), or when YouTube refuses a song (once per song; then the song fails). The host can also ask for another machine (`POST /api/prep/swap`, `SongPrep.swapMachine`; its button waits on the mockup). Songs that were on the old machine are sent to the new one.
6. When no machine can be had (no key, over budget, turned off), songs fail with "No rented GPU for songs right now" and the Rented GPU card says why.

In the browser (Trevor, 2026-12-04: "Yes, browser only"), the night's room in the relay rents and follows the machines instead of the laptop (`relay/src/machines.ts`, `relay/src/prep.ts`). A Durable Object cannot open a connection to a machine or take part in the locked link below, so the machine connects out instead: the start script gives the worker `SONGBIRD_ROOM_URL` (`wss://…/_relay/machine/<CODE>`) and `SONGBIRD_ROOM_TOKEN`, a one-off token the room made when it rented the machine and keeps only as a hash. The worker then listens on no port and answers the room's requests over that WebSocket with the same routes (`processor/src/tunnel.rs`): each answer is a JSON head, then the body in binary messages of up to 1 MiB, then an end mark. The room keeps the files in its own storage for the night (`relay/src/song-files.ts`; a Durable Object takes WebSocket messages up to 32 MiB and keeps up to 10 GB, [limits](https://developers.cloudflare.com/durable-objects/platform/limits/)). The desktop room server still uses the locked link until it is removed.

### The worker image and profile

Everything about the machine is in one file, `worker/profile.json`, so a test that changes the picture is a one-file change (Trevor, 2026-12-04: "we can re-orient if something changes with the tests" and "design in a way that makes that easy"). The room server reads it through `src/lib/core/prep/worker-profile.ts`, which checks every field so a typo fails CI, and CI reads it to build the image.

- **Image.** The machine rents Vast.ai's own base image, `vastai/base-image:cuda-12.8.1-auto`, as it is. Hosts keep it cached, so a machine starts in about 30 seconds instead of minutes ([managing instances](https://docs.vast.ai/guides/instances/manage-instances.md): "Normal for 30 seconds with cached images"; [base image](https://github.com/vast-ai/base-image)). Measured 2026-12-04: audio.cpp's own CUDA image took 3 minutes 19 seconds to start; the cached base image 13 to 31 seconds with two machines racing. `SONGBIRD_GPU_IMAGE` rents another image instead, for development.
- **Bundle, not an image of our own.** The base image is under the [Vast.ai Elastic License](https://github.com/vast-ai/base-image/blob/main/LICENSE.md), which allows running it on Vast.ai but lets a modified copy be passed on only to Vast.ai users who accept the same terms. Publishing an image built on it would pass it on to anyone, so Songbird does not. Instead `.github/workflows/worker-bundle.yml` packs `songbird-processor`, `songbird-lyrics` and the pinned tools (Deno and audio.cpp's Vulkan build, from `songbird-processor tools install`) into one gzipped tar, `songbird-worker-linux-x64.tgz`, with a `.sha256` file beside it. The Release workflow attaches both to each release (Trevor, 2026-12-04: release assets rather than a container package). When renting, the room server reads the `.sha256` of its own version's release (`relay/src/worker-bundle.ts`), and the machine checks the archive against it before unpacking it into `/opt/songbird`. yt-dlp is not in the bundle: its standalone build is GPL-3.0 as built, so the machine fetches it from yt-dlp's own release at start with `songbird-processor tools install`, as the desktop app does.
- **Development bundle.** Each merge to main refreshes a `worker-dev` prerelease with the newest bundle (Trevor, 2026-12-04: "Yes, rolling worker-dev release"). A build whose version has no release yet uses it, so worker changes can be tried on real machines before a release. Being a prerelease, it is never the latest release the app updates from. `SONGBIRD_GPU_BUNDLE_URL` fetches another bundle instead, for development.
- **Engine.** audio.cpp's pinned Linux release runs on NVIDIA through Vulkan (`engine.backend`). Measured 2026-12-04: 11 to 28 seconds to separate a 3.5 to 6 minute song on an RTX 3060, and 8 seconds on an RTX 4090.
- **Machine.** Newest CUDA version, line speed (150 Mbps), processor cores (the stems are encoded on the processor while the GPU times the words; libopus has no GPU encoder, and NVIDIA's hardware encoders do only video: [NVIDIA Video Codec SDK](https://developer.nvidia.com/video-codec-sdk)), disk, race size, start deadline, data price cap, and the GPUs and hosts never rented (see "Choosing machines").
- **Tiers.** The host picks one with the `tier` setting. `budget` takes any GPU with 8 GB or more under $0.20 an hour; `fast` takes an RTX 4090 or 5090 under $1.20 an hour, for nights where people expect songs at once (Trevor, 2026-12-04: "users may expect a fast experience"). Vast.ai's offer search on 2026-12-04 (US, one GPU): RTX 4090 from $0.38 an hour (median $0.54, 30 offers), RTX 5090 from $0.51 (median $0.70, 28 offers). The tier's price cap replaces the host's own price setting. Each tier also says how many songs separate at once and which machines and hosts to try first (Trevor, 2026-12-04: "attempt with these" before going elsewhere).

### Whole songs on the machine (`/jobs`)

The worker can also prepare whole songs, so a host that cannot run yt-dlp or audio.cpp (a phone, Trevor, 2026-12-04) only plays the result. The room server sends a YouTube id and gets back every file a song needs, each one the moment it exists (`processor/src/jobs.rs`). The room server's side of this comes in the next change; `/separate` stays until then.

```
 queued --(downloads, 3 at once)--> downloaded --(GPU, songsAtOnce)--> separating --> finishing --> done
                                                                                       |
     Opus stems, loudness, word timing at once; then beats, melody, visuals --------+
```

- `POST /jobs` takes `{id, youtube, priority, kbps, model, steps, lyrics, beats}`. Lower `priority` goes first at every step ("next song first"); sending the same `id` again only changes its priority. `kbps` is the Opus bitrate per stem: 64, 96, 128 or 160, default 128 (Trevor, 2026-12-04: "allow users to decide the bitrate ... or at least aim for 128kb"). `lyrics` is either `{title, artist, album, seconds}`, looked up on LRCLIB while the song downloads, or the `lines` to time. `steps` turns off any of `separation`, `loudness`, `lyrics`, `roman`, `beats`, `melody` and `envelopes`, following the host's Audio processing card; with separation off the recording itself is sent as `original.m4a`.
- `GET /jobs?after=<version>&wait=<seconds>` answers at once, or waits up to 25 seconds for a change after `version`, so the room server hears of each file without polling. Each job lists its `phase`, `files` (name and size), `playable` (the stems and loudness are there), `warnings` (the same codes as `PrepWarning`), `timings`, and what YouTube said about the recording.
- `GET /jobs/<id>/files/<name>` sends a file. A `Range: bytes=N-` header sends the rest of a file after a cut line (RFC 9110 section 14), so a slow connection never starts over.
- `DELETE /jobs/<id>` deletes a song's files once the room server has them.
- `POST /search` with `{title, artist, video}` runs the YouTube search, so the room server can pick the recording with its usual rules (`findOriginal`). In video mode a job also carries `video: 720`; the worker then fetches the music video last (no taller than that, H.264) and lists it as `video.mp4`.
- `GET /health` also says how many songs are in hand, how many it does at once, and `warmed_seconds` once the warm-up below is done. `text_model` says whether the story facts model is `waiting` (for the machine to be ready), `fetching`, `ready` or `failed`; it is not a start-up check, so it never holds a machine back.
- `POST /facts` with `{system, user, schema, maxTokens}` asks the small text model that picks story facts (docs/facts.md, `processor/src/text_model.rs`). It waits for a gap between songs and answers `{content, model, seconds}`, or 503 when the model is not ready or songs kept the GPU busy for 4 minutes.

How much runs at once lives in `worker/profile.json`: `worker.downloadsAtOnce` (3) and each tier's `songsAtOnce` (2, our own starting value, not measured yet). A song leaves its GPU slot as soon as its stems exist, so the next song separates while this one is encoded and timed. The Opus encodes, the loudness and the word timing start together, since they decide when a song can play; beats, melody and the stage envelopes follow once the encodes have freed the processor. That order is our own choice.

- **Opus.** Stems are coded by [opus-rs](https://github.com/restsend/opus-rs) (BSD-3-Clause), a pure-Rust port of libopus that its authors test bit for bit against libopus, so nothing on either side builds C. Its README says much of it was written with an AI model; the bit-for-bit tests are why we rely on it. Files follow RFC 7845 (Ogg Opus): the head's pre-skip drops the encoder's lookahead and the last page's granule position trims the padding, so a stem decodes to exactly its own length and stays in time with the lyrics. Checked 2026-12-04 on a 4-minute stereo stem: ffmpeg's libopus decoder gave back exactly 11,520,000 samples at 48 kHz (240.000 s) and 129 kbps asked at 128; encoding took 2.6 s on one core of this container, including the resample from 44.1 kHz. With four stems and the loudness at once on 4 cores, the song was playable 3.9 s after its stems existed.
- **YouTube.** The worker asks YouTube's `visionos` player client first (`--extractor-args youtube:player_client=visionos`), which needs no JavaScript challenge and came with no pre-roll ad, so yt-dlp neither runs Deno nor waits out the ad: 1.4 to 3.9 s per song instead of 7.3 to 10.8 s on 12 of 13 rented machines (thread "Find what makes Vast hosts fast", 2026-12-04, `vast-study/round2`). When that client is refused ("Sign in to confirm you're not a bot" on 2 machines) or offers no AAC audio, yt-dlp's default clients are asked.
- **Warm-up.** On a fresh machine the first engine run spent 4 to 14 s warming up Vulkan and later runs about 0.5 to 1 s (same study), so the worker separates one second of silence as soon as it starts, while the first song downloads.
- **Engine crashes.** audio.cpp crashed (signal 11) after writing all four stems correctly on 3 of 13 machines (same study). A failed run whose stems are all there is now checked like any other; the usual length check refuses stems cut short.

### Choosing machines

From the host study (thread "Find what makes Vast hosts fast", 35 rentals on 2026-12-04, `vast-study/REPORT.md`):

- **No offer field predicts start-up** (Spearman |rho| at most 0.27 for line speed, cores, disk, reliability and price), but machines repeat their own: all 7 machines rented twice started fast again. So each tier has `preferredMachines` and `preferredHosts`, tried first in order when they are for rent, and this computer adds machines whose worker was ready within 90 s on its own rentals (`src/lib/core/prep/gpu-history.ts`, stored in `gpu-history.json`). The 90 s and the 30 days a learned machine is kept are our own choices.
- **Racing.** Resampling the measured start and model-fetch times (our own analysis): median time to the first ready machine 44 s racing 2, 38 s racing 3 and 34 s racing 4, and over 60 s for 25%, 12% and 6% of starts. Hence 3, and a 4th after 60 s. Loading is not billed, so a loser costs its seconds of running and its download traffic, about $0.01 to $0.05.
- **Data into the machine is billed** at the host's own price (Vast.ai `inet_down_cost`, $0.4 to $39 per TB in the study), and every racer fetches about 1.4 GB of models (1.2 GB, plus the 204 MB karaoke checkpoint since 2026-12-04). `machine.maxDataInDollarsPerGb` (0.025) caps it for the general search; preferred machines and hosts are searched on their own without the cap.
- **Never rented:** GPUs in `machine.excludeGpus` (the Tesla T4 has no Vulkan device for audio.cpp's build), hosts in `machine.avoidHosts` (never started, took over 400 s, had no route to Hugging Face or YouTube, were refused by YouTube, or downloaded at 69 to 111 Mbps), and hosts this computer saw fail, miss the start deadline or fail a start-up check in the last `machine.avoidHostDays` (7).
- **Line speed.** `machine.minDownMbps` is 150: the best fast machine lists 193 Mbps and fetched the 1.14 GB aligner in 14 s, and hosts at 69 to 111 Mbps took 223 to 275 s.
- **Bundle.** GitHub caps each download connection, so the start script fetches the bundle in 8 byte ranges at once and falls back to one stream if any range fails or passes 90 s (87.5 MB: 46 s instead of 125 s in the study; 140 MB in 2.3 s instead of 5.7 s from this container). Models from Hugging Face stay one stream, where ranges gained nothing.

### The locked link (desktop room server)

A Vast.ai machine is reached on a shared public IP address and a random public port (Vast.ai: [Networking and ports](https://docs.vast.ai/guides/instances/connect/networking), [Docker environment](https://docs.vast.ai/guides/instances/docker-environment)). Vast.ai's own HTTPS is a self-signed certificate for its Jupyter and instance portal ([instance portal](https://docs.vast.ai/guides/instances/connect/instance-portal), [base image](https://github.com/vast-ai/base-image)), and audio.cpp's server has no authentication of its own (its `app/server/api.md`), so Songbird brings its own:

- For each machine, the room server makes a throwaway certificate authority, a server certificate for the worker and a client certificate for itself (ECDSA P-256 through WebCrypto, `makeLinkKeys` in `box/gpu-link.ts`), then forgets the authority's key. The client end stays in memory only. Tested against the real worker's rustls: a client with other keys, or a worker from another authority, is refused.
- Both ends check each other (TLS with client certificates, rustls). Nobody else can send the worker songs or read its stems, even though it listens on the open internet.
- The worker's certificate and key reach the machine as environment values in Vast.ai's create call, which goes over HTTPS with the host's API key. The machine's owner can see them, as they could see the audio on their own machine anyway. Vast.ai's security FAQ says most hosts are individuals who "may have less formal security measures" ([Vast.ai FAQ](https://docs.vast.ai/guides/reference/faq/security)); the host should not use this option for audio they would not want a stranger to have. The only audio sent is the published recording from YouTube.

### Signing in

Each host signs in with their own Vast.ai account; Songbird ships with no account and no key (Trevor, 2026-12-04: "sign into vast.ai from the app, so it isn't attached to a single account"). Vast.ai has no sign-in for apps such as OAuth: "Every request to the Vast.ai API must include an API key" ([authentication](https://docs.vast.ai/api-reference/authentication)). So signing in, on the Rented GPU card (mockup approved 2026-12-04), goes like this:

1. **Sign in to Vast.ai** opens Vast.ai's [Keys page](https://cloud.vast.ai/manage-keys/) in the browser. The host signs in there (or makes an account), presses +New and copies the key.
2. The host pastes it into the card. Songbird asks Vast.ai whose account the key opens (`GET /api/v0/users/current`: [show user](https://docs.vast.ai/api-reference/accounts/show-user)). Checked against the live API on 2026-12-04: it answers the email, the prepaid credit as `credit` (`balance` was 0 on an account with $5 of credit), and the key's permissions as `rights` and keeps the key only if Vast.ai takes it. The card then shows the email, partly hidden, and the balance.
3. The key is checked again every 10 minutes. A key deleted on Vast.ai shows as "no longer takes this key", and no machine is rented with it.
4. **Sign out** stops any machine and removes the key from this computer. If the key is allowed to delete keys (the `user_write` permission: [permissions](https://docs.vast.ai/api-reference/permissions-and-authorization)), the host can also delete it on Vast.ai, so no copy of it works again ([delete key](https://docs.vast.ai/api-reference/accounts/delete-api-key)). A full-access key's `rights` came back as `{"api": {"user_write": {}, "instance_write": {}, ...}}` on 2026-12-04, so Songbird offers deleting only when they name `user_write` (`rightsAllowDelete` in `relay/src/vast.ts`). The key list (`GET /api/v0/auth/apikeys`) carries no permissions but does carry key fields, so Songbird never reads it. If Vast.ai will not delete it, the card says so and links to the Keys page.

The key is kept in the system keychain (Keychain on a Mac, Credential Manager on Windows, libsecret on Linux) through [Bun.secrets](https://bun.com/docs/runtime/secrets), never in Songbird's files, logs or diagnostics, and never sent back to a screen (`box/secrets.ts`). A Songbird Box with no keychain can set `SONGBIRD_SECRET_VAST_API_KEY` instead. A key that can only rent machines and read the account is enough; Vast.ai recommends scoping keys "to the minimum permissions they need" ([API keys](https://docs.vast.ai/guides/reference/api-keys)).

## Failsafes

Trevor, 2026-12-04: "need failsafes in vast.ai to kill machines if they go for too long". There are four separate ones, so no single crash leaves a machine running:

| Failsafe | Where | What stops the machine |
| --- | --- | --- |
| Host limits | This computer, every 30 s (`failsafe`) | The time limit (4 hours by default), no song for 20 minutes, tonight's budget ($2 by default) reached, a machine not up after 15 minutes, or the option turned off |
| Worker clocks | The machine (`gpu-worker --max-seconds --idle-seconds`) | The same limits plus 5 minutes, so they only matter when this computer is off, asleep or offline. When the worker ends for any reason, the start script deletes the machine |
| Hard limit | The machine's start script | A timer started before anything else deletes the machine at the time limit plus 15 minutes, whatever the worker is doing |
| Close and restart | This computer | Songbird deletes its machine when it closes, and at start deletes any machine of this install left from a crash (machines are labelled `songbird-<install id>`, so another computer's are never touched) |

The machine deletes itself with the key Vast.ai gives every instance, which "can only start, stop, or destroy that specific instance" ([Docker environment](https://docs.vast.ai/guides/instances/docker-environment); [API reference](https://docs.vast.ai/api-reference)).

Vast.ai itself has no per-machine spending limit that we could find. Its prepaid credit is the real cap: instances are stopped when the balance reaches zero ([Vast.ai billing](https://docs.vast.ai/guides/reference/billing)). **Keep a small balance on Vast.ai and leave auto-billing off.** Songbird's own budget is an estimate from list prices, so the Vast.ai balance is the one limit that cannot be wrong.

## What it costs

Vast.ai's public offer search, checked 2026-12-04 01:09 UTC, single-GPU verified on-demand machines, price per hour including Vast.ai's default storage (`dph_total`):

| GPU | Offers | Cheapest | Median |
| --- | --- | --- | --- |
| RTX 3060 (12 GB) | 27 | $0.056 | $0.086 |
| RTX 3070 | 12 | $0.084 | $0.136 |
| RTX 4060 | 2 | $0.081 | $0.083 |
| RTX 5060 | 3 | $0.090 | $0.135 |
| RTX 4090 | 63 | $0.365 | $0.513 |

Hosts also set their own data prices; the median for the RTX 3060 offers was about $9 per TB each way. Songbird's default ceiling is $0.25 an hour.

Our own estimate for a 4-hour night with 40 songs on a $0.07 RTX 3060: 4 × ($0.07 + 20 GB of disk at $0.20 per GB-month ≈ $0.006) ≈ $0.30 of machine time, plus 40 × about 165 MB ≈ 6.6 GB of data, about $0.06. **About $0.36 a night.** The story facts model (docs/facts.md) adds one 5 GB download per machine, at most $0.125 at the 0.025 $/GB data cap (preferred hosts are exempt from the cap); the worker skips it when the machine's disk would keep less than 4 GB free. The machine is billed while it runs, busy or not, which is why the idle limit matters.

Measured on rented machines on 2026-12-04 (our own test scripts): from the rent call to the first song's stems took 79 seconds on an RTX 3060, of which about 20 seconds was the machine starting. With a machine warm, a song took about 45 seconds on the GPU: about 10 seconds to download from YouTube, 20 to 28 seconds to separate, 3 to 10 seconds to time the words with the model kept loaded, and about 5 seconds to encode the four stems. Songs now have six stems (guitar and piano split out, 2026-12-04); HT-Demucs 6-stem measured 13 s against 12 s for the 4-stem model on an RTX 3060, and the two extra encodes run beside the others. Backing vocals (2026-12-04) add a karaoke pass before HT-Demucs: with the shipped Vulkan build and 2 passes it measured 7.4 to 8.3 s per 4-minute test song on an RTX 5090 and 28.7 to 31.6 s on an RTX 5060 Ti ([measurements](https://claude.ai/artifact/6VKxbt8EsJ2YsQfcMYiE1X); logs in the project files, `vast-study/karaoke/`). Each machine also downloads the 204 MB karaoke checkpoint when it starts and converts it, before it reports `lead-model` ready.

## Settings

Kept in `<data>/rented-gpu.json` (all but the key), changed through `/api/gpu` (host only, `box/gpu-api.ts`): on or off, provider, highest price an hour, tonight's budget, time limit, idle limit, how long a song waits for a starting machine, smallest GPU memory, lowest reliability. The host changes them on the admin screen's Rented GPU card (`src/lib/ui/RentedGpuPanel.svelte`, from the mockup Trevor approved on 2026-12-04): the switch, the key, the machine's state with Stop now, Start now or Raise budget, tonight's spending and the four limits. Its words for stop reasons and problems are in `src/lib/client/gpu-words.ts`, and its text in `messages/en.json` under `gpu_`.

## Not tested yet

- The `/jobs` scheduling is tested with a stand-in machine (`processor/src/jobs.rs` tests), and the Opus files with ffmpeg. The room server's side is tested against a stand-in worker (`box/prep.test.ts`). The whole-song path has not yet run end to end on a rented machine.
- Rented machines were tested with our own scripts (start-up, YouTube downloads, separation, word timing, encoding), and `ssh_proxy` runs `onstart` without an SSH key and maps the worker's port. The published bundle has not yet run on a rented machine: the first one should be tried with a short run.

## Taking it out

Trevor, 2026-12-04: "design port and seams so it can easily be removed if deemed ineffective".

- To drop Vast.ai only: delete `relay/src/vast.ts` and its line in `relay/src/gpu-providers.ts`.
- Rented GPUs cannot be dropped any more without bringing back local song prep: since 2026-12-04 they are the only place songs are prepared. Local prep was removed in the PR that moved the room server to `/jobs` (git history has `box/separator.ts`, `box/youtube-source.ts`, `box/lyrics.ts`, `box/melody.ts`, `box/loudness.ts`, `box/tools.ts` and `box/prep-setup.ts`).
