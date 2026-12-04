# Songbird

A home karaoke app. A desktop app on the host's computer shows the stage on the TV and the host's controls, prepares songs on that computer, and phones join through the Songbird relay by scanning a QR code. See [docs/architecture.md](docs/architecture.md).

Status: the room, the phone, admin and stage screens, and the desktop shell are in place. Songs are sample entries until the audio source and lyrics are wired in; the processor can already split a recording into stems (`processor/README.md`).

## Commands

```sh
bun install
bun run test         # Vitest through Vite+ (vp test), for src/lib/core
bun run check        # svelte-check and the room server's types
bun run lint         # Oxlint through Vite+ (vp lint), rules in scripts/lint-options.ts
cargo test           # Rust: the desktop app and the processor
cargo fmt --all      # Rust formatting; CI runs `cargo fmt --all --check`
cargo clippy --workspace --all-targets -- -D warnings   # Rust lint, as CI runs it

# Run the room server alone (a Songbird Box, or for development)
bun run build && bun run box   # prints the stage and admin addresses and the phone address

# Develop the screens with hot reload: room server in one terminal, Vite in another
bun run dev:box
bun run dev                    # then open the stage and admin addresses the room server printed, on Vite's port

# The desktop app
bun run tauri dev              # builds the pages and the room server, then opens the windows
bun run tauri build            # installers for this computer
```

The desktop build needs Tauri's system packages (https://v2.tauri.app/start/prerequisites/).

## Guests joining

Every phone joins through the Songbird relay on songbird.trevorgoldsmith.dev (`relay/`), by scanning the QR code on the TV or opening `songbird.trevorgoldsmith.dev/join/<CODE>`. The room server opens the room there when it starts, with a new code each night, so the host computer needs the internet for guests to join. `SONGBIRD_RELAY` points at another relay, such as `wrangler dev` (see `relay/README.md`).

## Layout

```
src/lib/core/    pure TypeScript: queue, room rules, protocol, ports, versions, matching
src/lib/client/  browser side of a room connection
src/lib/ui/      shared Svelte pieces
src/routes/      screens: / (phone), /admin, /stage
box/             room server (Bun), relay and separator adapters
src-tauri/       desktop app (Rust, Tauri 2)
processor/       audio processor (Rust): decoding, audio.cpp separation, stem cache
docs/            architecture and decisions
```

## Licence

Songbird is licensed under either of [MIT](LICENSE-MIT) or [Apache-2.0](LICENSE-APACHE), at your
option. Contributions are taken under the same terms. The projects Songbird uses, and the
programs and models it downloads, are listed with their licences in
[THIRD_PARTY_NOTICES.md](THIRD_PARTY_NOTICES.md).
