# Songbird relay

Songbird runs in the browser (Trevor, 2026-12-04: "Yes, browser only"; plan https://claude.ai/artifact/2ERg9XPKdT5xdcpAhNU27r). This Worker on songbird.trevorgoldsmith.dev serves every screen as a web page, and each room runs here in a Durable Object named by its room code, using the same rules as before (`src/lib/core`). Several rooms can run at once.

A room starts when a host taps "Start a new room" on the code page (`POST /host`; the page is also at `/host` for a browser that is still in a room). The relay makes a code, keeps only a hash of a new host key, and sends the browser to `/admin#key=…`. The host page keeps the key in that browser, and the stage opens from the host page with it. Phones join at `/join/<CODE>`, which sets the room cookie. A room ends 12 hours after the last host screen was open (`RELAY_ROOM_TTL_MS`), and its code is free again.

| Part | File |
| --- | --- |
| Worker: starting rooms, joining by code, song search, the version, the built pages, passing room requests on by cookie | `src/index.ts` |
| Durable Object, one per code: the room itself (sockets with the Hibernation API, the rules in `src/lib/core/room/hub.ts`, storage, closing the room) | `src/room.ts` |
| Durable Object, one per host: favorites, history, recap, suggestion settings and singers' voices, from room to room | `src/host.ts` |
| Song suggestions for phones, and their outside sources (ListenBrainz, Wikidata) | `src/suggestions.ts`, `src/suggest-sources.ts` |
| Song search (Deezer, then MusicBrainz, then the sample list) | `src/catalog.ts` |
| The host's rented GPU account (Vast.ai key, settings, account check, offers, what was learned about machines), kept in the host's object | `src/gpu.ts` |
| The room's rented GPU machines: renting a race of machines with the host's key, keeping the first ready one, failsafes on the room's alarm, stopping them when the room closes | `src/machines.ts` |
| A machine's socket to its room: the machine connects out to `/_relay/machine/<CODE>` with a one-off token and the room sends the worker's requests down it | `src/machine-link.ts`, `../processor/src/tunnel.rs` |
| Song prep: finding each song, sending it to the worker, keeping its files, swapping a machine that stalls | `src/prep.ts` |
| The room's song files (stems, words, beats, music videos) in the room's SQLite storage, served to the stage at `/api/stems/…` and `/api/downloads/…` with byte ranges. Past 8 GB (`ROOM_SONG_FILES_MB` in `wrangler.jsonc`, 800 MB when unset; a room holds 1 GB on Workers Free, 10 GB on Workers Paid, per https://developers.cloudflare.com/durable-objects/platform/limits/) the songs prepared longest ago that are not queued are deleted | `src/song-files.ts`, `RoomPrep.free` |
| The room-code page phones see without a room (approved mockup; words from `messages/en.json`, colours from `src/lib/ui/kit/tokens.css`, logo from `src/lib/brand/mark.ts`) | `src/page.ts` |
| The page's fonts, Atkinson Hyperlegible and Pacifico, served at `/_relay/fonts/` | `src/fonts.ts` |
| The app manifest and icons, for every device, room or not (`docs/phones.md`). Guest, host and Soundstage are one installed app: it opens at `/?app`, which sends the browser that started the current room to `/admin` and everyone else to the guest page | `src/home-screen.ts`, `src/index.ts` |
| The Problems card's buttons, the diagnostics file and Report a problem (GitHub issue links), host only, with the room's own log | `src/help.ts`, `src/room-log.ts` |
| Song facts (MusicBrainz, Wikipedia, Wikidata) for songs in the room, collected ahead for the queue and kept in the host's object | `src/facts.ts` |
| Full song on song pages: the YouTube video to play in YouTube's own player, found with no API key ([docs/full-song.md](../docs/full-song.md)) | `src/full-song.ts` |
| Photos guests send for the Soundstage, kept in the room until the recap shows, a day passes or the room closes | `src/photos.ts` |
| Codes, the cookie and the host key hash, shared with the rest of the app | `../src/lib/core/joining/relay.ts` |

Favorites, song history, the recap, song suggestions, song facts and the host's pictures and loops for the Soundstage belong to the host, not the room. The first room a browser starts gives it a host id in a long-lived cookie (`songbird_host`), and a Durable Object named by a hash of that id keeps them from room to room (`src/host.ts`). A host who opens `/host` in the same browser starts the next room with the same data. Another browser starts with none.

The host can take a phone out of the room: the room sends the host screens a list of the phones in the room (`phones`), and `removeGuest` closes that phone's sockets and can drop its songs. A blocked phone's device id is kept until the room closes, so it is turned away if it comes back (rules in `../src/lib/core/room/phones.ts`).

Every song is prepared on a rented GPU machine that the room rents with the host's Vast.ai key, kept in the host's object (Trevor, 2026-12-04: the key stays on the relay, so the room can rent while the host page is closed). The machine cannot be reached from a Worker, so it connects out to its room over a WebSocket (`/_relay/machine/<CODE>`, `Authorization: Bearer <token>`); the room keeps only a hash of each machine's token. The room asks the worker for songs over that socket and keeps every file in its own storage until the room closes (`docs/rented-gpu.md`). The room's alarm comes every 30 s while a machine is up or songs are being prepared, for the time and money failsafes. Files last only as long as the room: the next room prepares its songs again.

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
2. In the `relay` folder (`cd relay` from the top folder): `bun install`, then `bunx wrangler deploy`. The first time on a computer, `bunx wrangler login` first. On a computer whose Bun is older than the lockfile, `npm install` and `npx wrangler deploy` work too. This uploads the Worker, the pages, the `Room` and `Host` Durable Object classes and the custom domain from `wrangler.jsonc`.
3. Optional but recommended: set a Durable Objects spending limit (https://developers.cloudflare.com/durable-objects/platform/spend-management/).

No browser ever holds a Cloudflare account token; a host's browser only holds the key for its own room, until the room closes.
