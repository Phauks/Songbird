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

The GitHub Action `.github/workflows/relay-deploy.yml` tests and deploys the relay on every push to `main` that changes one of its files, so nobody runs `wrangler deploy` by hand. It can also be run from the Actions tab ("Deploy relay", Run workflow).

- It needs two repository secrets, set once under Settings, Secrets and variables, Actions: `CLOUDFLARE_API_TOKEN` (a token made from the "Edit Cloudflare Workers" template, https://developers.cloudflare.com/fundamentals/api/get-started/create-token/) and `CLOUDFLARE_ACCOUNT_ID`. Without them it skips the deploy and says so. Wrangler reads both from the environment (https://developers.cloudflare.com/workers/wrangler/system-environment-variables/).
- Its `paths` list is the relay's own folder plus the files it imports from outside `relay/`. A new import from elsewhere needs its path added there too.
- Cloudflare's own Workers Builds can't be used: its clone step fails on this repository, which uses SHA-256 object names. We found this on 2026-12-04, when every build stopped at "Fetching repository failed" while SHA-1 repositories on the same account built fine.

The app never holds a Cloudflare account token; a laptop only ever holds the secret for its own room, for one night.
