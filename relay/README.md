# Songbird relay

Lets several Songbird rooms take guests from anywhere at once, on one address: songbird.trevorgoldsmith.dev. Each laptop gets a code for the night when the host turns on "Let guests join from anywhere", opens one WebSocket out to its room, and phones reach the room at `songbird.trevorgoldsmith.dev/<CODE>`. The relay keeps no room state: the laptop stays the source of truth, and Songbird works fully without the relay (`src/lib/core/prep/placement.ts`). Design and costs: https://claude.ai/artifact/WARtJTdQzQMcV5ySUoZqKz (Trevor approved it on 2026-12-04).

| Part | File |
| --- | --- |
| Worker: new codes, joining by code, routing by cookie, edge cache for hashed files | `src/index.ts` |
| The room-code page phones see without a room (approved mockup; words from `messages/en.json`, colours from `src/lib/ui/kit/tokens.css`, logo from `src/lib/brand/mark.ts`) | `src/page.ts` |
| The page's fonts, Atkinson Hyperlegible and Pacifico, served at `/_relay/fonts/` | `src/fonts.ts` |
| Durable Object, one per code: checks the laptop's secret, passes requests and room sockets, ends the room after the night | `src/room.ts` |
| Rules shared with the laptop: codes, cookie, frame format, what phones may reach | `../src/lib/core/joining/relay.ts` |

What phones can reach is limited to pages and the guest side of the room (`relayAllows`); stems, downloads and host controls never pass, so audio never leaves the laptop through the relay.

## Test

```sh
cd relay
bun install
bun run check
bun run test    # runs in Cloudflare's local runtime (workerd); no account needed
```

To try it with a real room on this computer: `bunx wrangler dev --port 8787` here, then start the room server with `SONGBIRD_RELAY=http://127.0.0.1:8787` and turn on "Let guests join from anywhere". Phones (or a browser) open `http://127.0.0.1:8787/<CODE>`.

## Deploy (Trevor)

Needs the Workers Paid plan (Durable Objects pricing: https://developers.cloudflare.com/durable-objects/platform/pricing/).

1. In the Cloudflare dashboard, remove any DNS record for `songbird.trevorgoldsmith.dev` (the named tunnel's), since the relay becomes that hostname. A named tunnel can move to another name.
2. `cd relay && bun install && bunx wrangler login && bunx wrangler deploy`. On a computer whose Bun is older than the lockfile, `npm install` and `npx wrangler deploy` work too. This creates the Worker, the `Room` Durable Object class and the custom domain from `wrangler.jsonc`.
3. Optional but recommended: set a Durable Objects spending limit (https://developers.cloudflare.com/durable-objects/platform/spend-management/).

### Later deploys happen on their own

Since 2026-12-04 the `songbird-relay` Worker is connected to this repository with Cloudflare Workers Builds (https://developers.cloudflare.com/workers/ci-cd/builds/advanced-setups/), so nobody runs `wrangler deploy` by hand any more. Every push to `main` that changes one of the relay's files builds and deploys it. Settings, in the dashboard under Workers & Pages, songbird-relay, Settings, Build:

- Branch `main`, root directory `/relay`, no build command, deploy command `npx wrangler deploy`.
- Build watch paths (https://developers.cloudflare.com/workers/ci-cd/builds/build-watch-paths/): `relay/*`, `src/lib/core/joining/*`, `src/lib/brand/*`, `src/lib/ui/kit/tokens.css`, `messages/en.json`. These are the files the relay imports from outside `relay/`; a new import from elsewhere needs its path added here too.

Each build shows up as a check on the commit in GitHub.

The app never holds a Cloudflare account token; a laptop only ever holds the secret for its own room, for one night.
