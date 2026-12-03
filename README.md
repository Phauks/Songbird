# Songbird

A home karaoke app. A desktop app on the host's computer shows the stage on the TV and the host's controls, prepares songs on that computer, and phones join over Wi-Fi by scanning a QR code. See [docs/architecture.md](docs/architecture.md).

Status: the room, the phone, admin and stage screens, and the desktop shell are in place. Songs are sample entries until the audio source and lyrics are wired in; the processor can already split a recording into stems (`processor/README.md`).

## Commands

```sh
bun install
bun run test         # Vitest, for src/lib/core
bun run check        # svelte-check and the room server's types
cargo test           # Rust: the desktop app and the processor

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

## Layout

```
src/lib/core/    pure TypeScript: queue, room rules, protocol, ports, versions, matching
src/lib/client/  browser side of a room connection
src/lib/ui/      shared Svelte pieces
src/routes/      screens: / (phone), /admin, /stage
box/             room server (Bun), tunnel and separator adapters
src-tauri/       desktop app (Rust, Tauri 2)
processor/       audio processor (Rust): decoding, audio.cpp separation, stem cache
docs/            architecture and decisions
```
