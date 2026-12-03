# Songbird

A home karaoke app: a stage on the TV, an admin view for the host and phones as remotes. It runs as a website on Cloudflare or as a Songbird Box on the home network. See [docs/architecture.md](docs/architecture.md).

Status: foundations only. Room logic, the Cloudflare Worker and the Box server are in place; screens wait for approved mockups, and the music source is still being decided.

## Commands

```sh
bun install
bun run test        # Vitest, for src/lib/core
bun run check       # svelte-check, Worker and Box type checks

# Website mode, locally
bun run build && bunx wrangler dev

# Songbird Box mode
bun run build && bun run box   # then open the printed address on any device on the Wi-Fi
```

## Layout

```
src/lib/core/    pure TypeScript: queue, room rules, protocol, ports, versions
src/lib/client/  browser side of a room connection
src/routes/      SvelteKit screens (after mockups)
worker/          Cloudflare Worker and the Room Durable Object
box/             Bun server for Songbird Box mode
docs/            architecture and decisions
```
