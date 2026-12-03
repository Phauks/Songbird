# Working on Songbird

- Read `docs/architecture.md` first: two run modes (website, Songbird Box), ports, updates.
- Languages: Rust, TypeScript and Svelte only. No Python or C++ to write or maintain (Trevor, 2026-12-03). Prebuilt native libraries used through a Rust or TypeScript package are fine.
- All audio processing runs on a local device; audio never goes to a cloud service (Trevor, 2026-12-03).
- `src/lib/core` is pure TypeScript: no Svelte, DOM, Worker or Bun imports. Room rules live there and both servers call them. Every rule gets a Vitest test.
- Anything swappable goes behind a port in `src/lib/core/ports.ts`, never a direct call to a service (Trevor, 2026-12-03: "ports and seams so we can swap things in and out").
- UI: mockups are approved before any screen is built (Trevor, 2026-12-03).
- No em dash or pipe in text people see; use words or a middle dot.
- Touch first: tap targets of at least 44px (`var(--tap)` once styles exist).
- Claims in docs and research cite their source; reasoning of our own says so.
- Bun is the package manager and runs the Box server. The Worker runs on Cloudflare's runtime, not Bun.
