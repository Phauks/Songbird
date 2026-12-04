# Songbird relay

Songbird runs in the browser (Trevor, 2026-12-04: "Yes, browser only"; plan https://claude.ai/artifact/2ERg9XPKdT5xdcpAhNU27r). This Worker on songbird.trevorgoldsmith.dev serves every screen as a web page, and each night's room runs here in a Durable Object named by its room code, using the same rules as before (`src/lib/core`). Several rooms can run at once.

A night starts when a host taps "Start a new room" on the code page (`POST /host`; the page is also at `/host` for a browser that is still in a room). The relay makes a code, keeps only a hash of a new host key, and sends the browser to `/admin#key=…`. The host page keeps the key in that browser, and the stage opens from the host page with it. Phones join at `/join/<CODE>`, which sets the room cookie. A room ends 12 hours after the last host screen was open (`RELAY_ROOM_TTL_MS`), and its code is free again.

| Part | File |
| --- | --- |
| Worker: starting nights, joining by code, song search, the version, the built pages, passing room requests on by cookie | `src/index.ts` |
| Durable Object, one per code: the room itself (sockets with the Hibernation API, the rules in `src/lib/core/room/hub.ts`, storage, end of night) | `src/room.ts` |
| Durable Object, one per host: favorites, history, recap, suggestion settings and singers' voices, from night to night | `src/host.ts` |
| Song suggestions for phones, and their outside sources (ListenBrainz, Last.fm, Wikidata) | `src/suggestions.ts`, `src/suggest-sources.ts` |
| Song search (Deezer, then MusicBrainz, then the sample list) | `src/catalog.ts` |
| The host's rented GPU account (Vast.ai key, settings, account check, offers), kept in the host's object; renting machines comes with song prep | `src/gpu.ts` |
| The room-code page phones see without a room (approved mockup; words from `messages/en.json`, colours from `src/lib/ui/kit/tokens.css`, logo from `src/lib/brand/mark.ts`) | `src/page.ts` |
| The page's fonts, Atkinson Hyperlegible and Pacifico, served at `/_relay/fonts/` | `src/fonts.ts` |
| The home screen manifest and icons, for every phone, room or not (`docs/phones.md`) | `src/home-screen.ts` |
| Codes, the cookie and the host key hash, shared with the rest of the app | `../src/lib/core/joining/relay.ts` |

Favorites, song history, the recap and song suggestions belong to the host, not the night. The first night a browser starts gives it a host id in a long-lived cookie (`songbird_host`), and a Durable Object named by a hash of that id keeps them from night to night (`src/host.ts`). A host who opens `/host` in the same browser starts the next night with the same data. Another browser starts with none.

The host can take a phone out of the room: the room sends the host screens a list of the phones in the room (`phones`), and `removeGuest` closes that phone's sockets and can drop its songs. A blocked phone's device id is kept until the night ends, so it is turned away if it comes back (rules in `../src/lib/core/room/phones.ts`).

Not here yet (later steps of the plan): song prep on the rented GPU, song files (so suggestions use guesses, not measured song ranges), photos and pictures, lyrics and facts. The host page asks for some of these and gets "not found" for now.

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

No browser ever holds a Cloudflare account token; a host's browser only holds the key for its own room, for one night.
