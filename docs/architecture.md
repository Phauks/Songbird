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
| `AudioSource` | Backing audio as stems | none yet | YouTube Music official uploads matched from Spotify picks, fetched with the standalone yt-dlp binary, then split by audio.cpp (Trevor, 2026-12-03); local files later |
| `LyricsProvider` | Timed lyrics | none yet | LRCLIB, own alignment |
| `FactsProvider` | Facts between songs | none yet | Genius, MusicBrainz, Wikipedia |
| `RoomStore` | Keep room state | Durable Object storage, Box file | |
| Room transport | Screens reach their room | WebSocket on the page's own host | |

The room keeps its own copy of each queued song (`parseSong` in `protocol.ts`), so the queue never depends on which catalogue a song came from.

The Rust processing worker (stems, pitch, word timing) will be another adapter: a separate binary behind `AudioSource` and `LyricsProvider`, started by the Box. Vocal separation inside it calls audio.cpp's prebuilt `audiocpp_cli` or `audiocpp_server` (Trevor, 2026-12-03), so Songbird's own code stays Rust and TypeScript.

## Updates

Three things update, each with a version.

1. **The app (website).** Deploying the Worker updates every visitor. Screens poll `/api/version`; when `PROTOCOL_VERSION` differs from their own, they show "Update available" and reload, so a phone left open never talks an old protocol to a new room.
2. **The app (Songbird Box).** The Box checks a release manifest (planned: GitHub Releases on this repo) for a newer build, downloads it, checks its hash and swaps it in between songs, never during one. Phones on the Box reload the same way as on the website.
3. **Processing models.** Each song package records the `ModelSet` it was made with (`src/lib/core/version.ts`). When a new separation, pitch or alignment model is installed, `staleSongs` lists the packages made with older ones, and the Box can re-process them in the background, most-sung first.

## Conventions

See `CLAUDE.md`.
