# Songbird

A home karaoke app that runs in the browser. Every screen (host, Soundstage and guest) is a web page from the Songbird relay (`relay/`, a Cloudflare Worker), each room runs there in a Durable Object, and guests join by scanning a QR code. Songs are prepared on a rented GPU machine (Vast.ai). See [docs/architecture.md](docs/architecture.md).

## Commands

```sh
bun install
bun run test         # Vitest through Vite+ (vp test), for src/lib/core
bun run check        # svelte-check and the service worker's types
bun run lint         # Oxlint through Vite+ (vp lint), rules in scripts/lint-options.ts
bun run build        # the pages the relay serves, into build/
cargo test           # Rust: the GPU worker (processor/) and word timing (lyrics/)
cargo fmt --all      # Rust formatting; CI runs `cargo fmt --all --check`
cargo clippy --workspace --all-targets -- -D warnings   # Rust lint, as CI runs it

# Run a room on this computer: the relay in one terminal, Vite in another
cd relay && bunx wrangler dev --port 8787
bun run dev          # Vite sends /api to the relay on port 8787
```

`relay/README.md` has the relay's tests and how to deploy it.

## Guests joining

Every guest joins through the Songbird relay on songbird.trevorgoldsmith.dev, by scanning the QR code on the Soundstage or opening `songbird.trevorgoldsmith.dev/join/<CODE>`. A room's code is made when the host starts the room.

## Layout

```
src/lib/core/    pure TypeScript: room rules, protocol, ports, versions, matching
src/lib/client/  browser side of a room connection
src/lib/ui/      shared Svelte pieces
src/routes/      screens: / (guest), /admin (host), /stage (Soundstage)
relay/           the Cloudflare Worker and Durable Objects every room runs in
processor/       the rented GPU worker (Rust): download, audio.cpp separation, Opus stems
lyrics/          word timing on the GPU worker (Rust)
worker/          the GPU worker's settings (profile.json)
docs/            architecture and decisions
```

## Licence

Songbird is licensed under either of [MIT](LICENSE-MIT) or [Apache-2.0](LICENSE-APACHE), at your
option. Contributions are taken under the same terms. The projects Songbird uses, and the
programs and models it downloads, are listed with their licences in
[THIRD_PARTY_NOTICES.md](THIRD_PARTY_NOTICES.md).
