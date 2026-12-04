# Working on Songbird

- Read `docs/architecture.md` first: the desktop app (Tauri) runs the room server and processor on the host's computer; a Songbird Box is the same without windows. No Cloudflare website (Trevor, 2026-12-03). Every guest joins through the Songbird relay in `relay/` (Trevor, 2026-12-04: "I don't want a wi-fi only room, let's just have it all go through the durable object"); there is no Wi-Fi-only room, Quick Tunnel or named tunnel.
- Languages: Rust, TypeScript and Svelte only. No Python or C++ to write or maintain (Trevor, 2026-12-03). Prebuilt native libraries used through a Rust or TypeScript package are fine.
- Audio processing runs on the local device by default. A remote GPU separator (for example a rented GPU) is allowed as an optional adapter behind `StemSeparator`, for cheap hardware (Trevor, 2026-12-03: "I don't mind not being local if it allows for super cheap hardware options"). Nothing else sends audio out.
- `src/lib/core` is pure TypeScript: no Svelte, DOM or Bun imports. Room rules live there and the room server calls them. Every rule gets a Vitest test. It is grouped into feature folders (`room/`, `songs/`, `prep/` and so on, listed in `docs/architecture.md`); a new rule goes in its feature's folder.
- Anything swappable goes behind a port in `src/lib/core/ports.ts`, never a direct call to a service (Trevor, 2026-12-03: "ports and seams so we can swap things in and out").
- UI: mockups are approved before any new screen is built (Trevor, 2026-12-03). Stage, admin and phone were approved on 2026-12-03.
- No em dash or pipe in text people see; use words or a middle dot.
- Word screen text by `docs/writing.md` (Microsoft Writing Style Guide, sentence case). Titles, labels, choices and buttons never use who, what, when, where, why or how, and wording stays plain enough to translate into Spanish: no idioms, slang or phrasal verbs (Trevor, 2026-12-04).
- Text people see goes in `messages/en.json` and is used as `m.name()`; name and search boxes use the `typing()` attachment. Read `docs/languages.md` before adding text or a text box (Trevor, 2026-12-03: "multilanguage ... and support for different kinds of keyboards").
- Touch first: tap targets of at least 44px (`var(--tap)`).
- Looks come from `src/lib/ui/kit`: colors, sizes and fonts are tokens in `kit/tokens.css`, and shared parts (`CardTitle`, `Switch`, `Checkbox`, `Choices`, `Field`, `SwitchRow`, `Sheet`, `Slider`) are parts there. Use a token, never a typed hex color, and a kit part instead of copying one (Trevor, 2026-12-04: consolidated components so his visual changes are made in one place). See `kit/README.md`.
- Claims in docs and research cite their source; reasoning of our own says so.
- Bun is the package manager and runs the room server; `bun run box:compile` makes the sidecar the desktop app bundles.
- Rust code is one Cargo workspace (root `Cargo.toml`): `lyrics`, `processor`, `monitor` (live mic monitoring) and `src-tauri`.
- Before opening a PR, run `bun run lint`, `cargo fmt --all` and `cargo clippy --workspace --all-targets -- -D warnings`; CI fails on any of them.
- Every dependency, downloaded program and model needs a licence on the allow-list; CI runs `bun run licenses` and `cargo deny check licenses`. Read `docs/licenses.md` before adding one, and record new tools or models in `THIRD_PARTY_NOTICES.md`.
- The room server (`box/server.ts`) only wires parts together. A new area of `/api/*` goes in its own `box/` file as a `Handler` (`box/config.ts`) and is added to `handlers` in `server.ts`; room state changes go through `LiveRoom` (`box/live-room.ts`). New screen features go in a `src/lib/ui` part, not in a page file.
