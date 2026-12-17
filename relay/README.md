# Songbird relay

Songbird runs in the browser (Trevor, 2026-12-04: "Yes, browser only"; plan https://claude.ai/artifact/2ERg9XPKdT5xdcpAhNU27r). This Worker on songbird.trevorgoldsmith.dev serves every screen as a web page, and each room runs here in a Durable Object named by its room code, using the same rules as before (`src/lib/core`). Several rooms can run at once.

A room starts when a host taps "Start a new room" on the code page (`POST /host`; the page is also at `/host` for a browser that is still in a room). The relay makes a code, keeps only a hash of a new host key, and sends the browser to `/admin#key=…`. The host page keeps the key in that browser, and the stage opens from the host page with it. Phones join at `/join/<CODE>`, which sets the room cookie. A room ends 12 hours after the last host screen was open (`RELAY_ROOM_TTL_MS`), and its code is free again.

| Part | File |
| --- | --- |
| Worker: starting rooms, joining by code, song search, the version, the built pages, passing room requests on by cookie | `src/index.ts` |
| Durable Object, one per code: the room itself (sockets with the Hibernation API, the rules in `src/lib/core/room/hub.ts`, storage, closing the room) | `src/room.ts` |
| Durable Object, one per host (an account, or a browser that is not signed in): liked songs, playlists, history, recap, suggestion settings and singers' voices, from room to room; for an account also its email, name and signed-in devices | `src/host.ts`, `src/account-data.ts` |
| Sign-in by email (`/signin`, `/signin/code`, `/signin/link`, `/signout`) and the account's own requests (`/api/account`, `/api/account/name`, `/api/account/signout`, `/api/account/devices/<id>`, `/api/account/likes`). A Durable Object per email address keeps the account's object name and the waiting code and link as hashes. Emails go out through Cloudflare Email Sending (`send_email` binding `EMAIL`, https://developers.cloudflare.com/email-service/) from `EMAIL_FROM` on trevorgoldsmith.dev, which Trevor onboarded on 2026-12-11 | `src/sign-in.ts`, `src/sign-in-page.ts` |
| Song suggestions for phones, and their outside sources (ListenBrainz, Wikidata) | `src/suggestions.ts`, `src/suggest-sources.ts` |
| Song search (Deezer, then MusicBrainz, then the sample list) | `src/catalog.ts` |
| The host's rented GPU account (Vast.ai key, settings, account check, offers, what was learned about machines), kept in the host's object | `src/gpu.ts` |
| The room's rented GPU machines: renting a race of machines with the host's key, keeping the first ready one, failsafes on the room's alarm, stopping them when the room closes | `src/machines.ts` |
| A machine's socket to its room: the machine connects out to `/_relay/machine/<CODE>` with a one-off token and the room sends the worker's requests down it | `src/machine-link.ts`, `../processor/src/tunnel.rs` |
| Song prep: finding each song, sending it to the worker, keeping its files, swapping a machine that stalls | `src/prep.ts` |
| The room's song files (stems, words, beats, music videos) in the room's SQLite storage, served to the stage at `/api/stems/…` and `/api/downloads/…` with byte ranges. Past 8 GB (`ROOM_SONG_FILES_MB` in `wrangler.jsonc`, 800 MB when unset; a room holds 1 GB on Workers Free, 10 GB on Workers Paid, per https://developers.cloudflare.com/durable-objects/platform/limits/) the songs prepared longest ago that are not queued are deleted | `src/song-files.ts`, `RoomPrep.free` |
| The room-code page phones see without a room (approved mockup; words from `messages/en.json`, colours from `src/lib/ui/kit/tokens.css`, logo from `src/lib/brand/mark.ts`). It fits the screen with no scrolling: its sizes follow the screen's height, a short script measures the page and makes it smaller until it fits, and the build stays at the bottom edge of the screen | `src/page.ts` |
| The build shown at the foot of the room-code page: version, build time and git commit, as in Settings, About. The build saves them as `build-info.json` among the pages (`vite.config.ts`) and the Worker reads that file once | `src/build-info.ts` |
| The page's fonts, Atkinson Hyperlegible and Pacifico, served at `/_relay/fonts/` | `src/fonts.ts` |
| The app manifest and icons, for every device, room or not (`docs/phones.md`). Guest, host and Soundstage are one installed app: it opens at `/?app`, which sends the browser that started the current room to `/admin` and everyone else to the guest page | `src/home-screen.ts`, `src/index.ts` |
| The Problems card's buttons, the diagnostics file and Report a problem (GitHub issue links), host only, with the room's own log | `src/help.ts`, `src/room-log.ts` |
| Song facts (MusicBrainz, Wikipedia, Wikidata) for songs in the room, collected ahead for the queue and kept in the host's object | `src/facts.ts` |
| Full song on song pages: the YouTube video to play in YouTube's own player, found with no API key ([docs/full-song.md](../docs/full-song.md)) | `src/full-song.ts` |
| Screens that show the Soundstage by themselves (a TV's or game console's browser): `/show` gives the screen a cookie and a 4-digit code, `/api/screen` answers it a code or its room, and one Durable Object per screen and per waiting code keeps them | `src/screen.ts`, `src/index.ts` |
| The host's Screens card (`/api/screens`, host only): add a screen by its code, rename or remove it; each screen gets a screen key that opens the Soundstage only, and comes back by itself in the host's next room. `POST /api/screens/sound` turns the song on or off on one device (a screen, a Soundstage or a host screen) | `src/screens.ts`, `src/host.ts`, `src/room-screens.ts` |
| Headers on every page: no framing by other sites, no type guessing, forms post only to the relay, links out are not told the page's address | `src/page-headers.ts` |
| Codes, the cookie and the host key hash, shared with the rest of the app | `../src/lib/core/joining/relay.ts` |

Request limits, each per address and per Cloudflare location (`ratelimits` in `wrangler.jsonc`, https://developers.cloudflare.com/workers/runtime-apis/bindings/rate-limit/): starting a room (5 a minute), sign-in emails and codes (10 a minute; each address also gets at most 5 emails an hour and 5 wrong codes per email), room codes that miss (20 a minute), song search, previews, art and browse pages (600 a minute, sized for a room of guest devices behind one address; our own estimate in `src/index.ts`), and wrong codes for a waiting screen (5 a minute, `src/screens.ts`). Tests never reach the network: `vitest.config.ts` answers every outside request with 503.

Liked songs, playlists, song history, the recap, song suggestions, song facts and the host's pictures and loops for the Soundstage belong to the host, not the room. The first room a browser starts gives it a host id in a long-lived cookie (`songbird_host`), and a Durable Object named by a hash of that id keeps them from room to room (`src/host.ts`). A host who opens `/host` in the same browser starts the next room with the same data. Another browser starts with none, unless it signs in: a signed-in browser (`songbird_session` cookie) starts its rooms with the account's object, so every device it signs in on has the same data. Signing in drops the `songbird_host` cookie: the browser's data is the account's from then on (`src/sign-in.ts`; how a second device's data is brought in: `docs/architecture.md`).

Any screen with a web browser can show the Soundstage without the host key (approved mockup, Trevor 2026-12-06: https://claude.ai/artifact/VLWfT6pyeUxzx12P2t55zp). It opens `/show`, which gives it a long-lived `songbird_screen` cookie and shows a 4-digit code for 10 minutes; the host types the code in Soundstage > Screens, or scans the screen's QR. The room then makes a screen key for that screen (it keeps only its hash, as with the host key), and the screen's next ask at `/api/screen` gets the key and the room's cookie and opens `/stage`. A screen key opens the Soundstage socket and nothing else. Its Soundstage does not keep the room open, so a screen left on does not keep a room going. The host's object remembers the screen, so the host's next room invites it again with a new key; a screen another host adds leaves the first host's list. Rules: `../src/lib/core/screens/screens.ts`.

Several devices at once: each Soundstage, and each host screen the host turned the song on for, sends its own audio output delay; the room keeps the largest of the ones that play as `stageDelay` (a device that is off holds nobody back and loads no song audio), and each one holds its sound back by the difference, so all of them are heard together (`largestStageDelay` and `stageHoldBack` in `../src/lib/core/room/queue.ts`). How closely they line up depends on what each browser reports as its output latency and on the clock sync with the room.

Each device that plays the song also sends a sound report when its sound changes and every 10 s while it is on: its audio context's state, how the song is decoded and played, where it is against the room's clock, the loudest sound it sent to its speakers and any engine error. The room writes each one to its log, as `[sound CODE]` lines in the Worker's logs too, at most 12 a minute per device (`../src/lib/core/sound/sound-report.ts`). It lets a screen across the room that plays nothing be checked without a way to read its own page.

The host can take a phone out of the room: the room sends the host screens a list of the phones in the room (`phones`), and `removeGuest` closes that phone's sockets and can drop its songs. A blocked phone's device id is kept until the room closes, so it is turned away if it comes back (rules in `../src/lib/core/room/phones.ts`). The device id is chosen by the device, so a block stops a guest device only until it clears its saved data (our own analysis: guests need no account, and the room does not ask whether one is signed in).

Every song is prepared on a rented GPU machine that the room rents with the host's Vast.ai key, kept in the host's object (Trevor, 2026-12-04: the key stays on the relay, so the room can rent while the host page is closed). The machine cannot be reached from a Worker, so it connects out to its room over a WebSocket (`/_relay/machine/<CODE>`, `Authorization: Bearer <token>`); the room keeps only a hash of each machine's token. The room asks the worker for songs over that socket and keeps every file in its own storage until the room closes (`docs/rented-gpu.md`). The room's alarm comes every 30 s while a machine is up or songs are being prepared, for the time and money failsafes. Each step of the alarm runs by itself (`src/alarm-steps.ts`): a step that fails is noted in the log, the other steps still run, and the alarm comes again in 30 s or later (see "Alarm pace" below). A machine the provider did not delete is kept on a list and deleted again on each alarm, until the provider says it is gone or the machine's own idle timer has passed. Files last only as long as the room: the next room prepares its songs again.

The Vast.ai key is sealed with AES-256-GCM before it is stored, under the Worker secret `GPU_KEY_SECRET` (`src/gpu-key-seal.ts`). Trevor sets it once in the Cloudflare dashboard (Workers and Pages, songbird-relay, Settings, Variables and Secrets, Add, type Secret, random text of at least 32 characters, such as 32 hexadecimal digits; https://developers.cloudflare.com/workers/configuration/secrets/). It is never in the repository or in chat. Until it is set, keys are kept as Cloudflare stores them; changing it later means each host enters their key again.

### Alarm pace

Every alarm a room sets goes through one place (`setAlarm` in `src/room.ts`) and the pace rules in `../src/lib/core/room/alarm-pace.ts`, and the alarm never throws, so Cloudflare never runs it again by itself. Whatever a step asks for, the next run is never sooner than 5 s after the last one; after a run where a step failed it waits 30 s, doubling with each failed run in a row up to an hour (five minutes while a host screen is open); and a room runs its alarm at most 400 times an hour. Why: on 2026-12-05 one room's alarm failed and ran again about once a second for ten hours, 59,000 runs that wrote 152.7 million storage rows and cost $103 (Cloudflare analytics and invoice, read 2026-12-17). With the pace, that room would have run fewer than 20 times in those ten hours (`alarm-pace.test.ts`). A room that uses up its hour notes "alarm ran too often this hour" in its log.

For development, two Worker variables change what is rented: `GPU_BUNDLE_URL` (an https address of another worker bundle) and `GPU_IMAGE`.

## Test

```sh
bun run build   # at the top of the repository: the pages the relay serves
cd relay
bun install
bun run check
bun run test    # runs in Cloudflare's local runtime (workerd); no account needed
```

To try it in a browser: `bunx wrangler dev --port 8787` here, open `http://127.0.0.1:8787/`, tap "Start a new room", then open `http://127.0.0.1:8787/join/<CODE>` in another browser (or a private window) as a phone.

## Deploy (Trevor)

Needs the Workers Paid plan (Durable Objects pricing: https://developers.cloudflare.com/durable-objects/platform/pricing/).

1. In the top folder of the repository (the one with `package.json` and `src/`), with main up to date: `bun install`, then `bun run build`. This puts the pages in `build/`.
2. In the `relay` folder (`cd relay` from the top folder): `bun install`, then `bunx wrangler deploy`. The first time on a computer, `bunx wrangler login` first. On a computer whose Bun is older than the lockfile, `npm install` and `npx wrangler deploy` work too. This uploads the Worker, the pages, the `Room`, `Host`, `Screen` and `SignIn` Durable Object classes (the `v3` migration adds `Screen`, `v4` adds `SignIn`), the `EMAIL` email binding and the custom domain from `wrangler.jsonc`.
3. Set a Durable Objects spending limit once (Billing, Spend Management, Durable Objects, Edit the spending limit; https://developers.cloudflare.com/billing/manage/spend-management/). It covers every Durable Object on the account, not only Songbird's, and at the limit Cloudflare refuses new Durable Object requests, SQL writes and new alarms until the next billing period or until the limit is raised (https://developers.cloudflare.com/durable-objects/platform/spend-management/). It is the backstop if the alarm pace ever misses a loop.

No browser ever holds a Cloudflare account token; a host's browser only holds the key for its own room, until the room closes.
