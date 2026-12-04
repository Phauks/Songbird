# Spike: the room server in Rust

A spike (2026-12-04), not merged: the room server inside the desktop app instead of the Bun
sidecar (`box/`). The shell (`src/lib.rs`: pages, `/api/socket`, live updates, saving the room)
is shared; the rules sit behind the `Rules` trait in two versions:

- **Spike A, `native`** (default): the rules ported to Rust (`src/native`). Ported: joining,
  adding, removing and moving songs, cheers, clock pings. Every other part of the room rides along
  untouched as JSON. `ts-rs` writes TypeScript types for the ported shapes to `bindings/`.
- **Spike B, `js`**: the TypeScript rules from `src/lib/core`, bundled by Bun
  (`js/entry.ts` into `js/room-rules.js`) and run in QuickJS through `rquickjs` (MIT).

```
cargo test -p songbird-room                                         # Spike A
cargo test -p songbird-room --no-default-features --features js     # Spike B
cargo run -p songbird-room            # serves ./build on :8080, host key dev-key
cargo build -p songbird-desktop --features rust-room                # inside the app
```

## Measured (Linux x86-64, 2026-12-04)

Release build with `lto = true`, `codegen-units = 1`, `opt-level = "s"`, `strip = true`:

| | Size |
| --- | --- |
| Bun room server today (`bun build --compile`) | 109.6 MB (from the "Shrink the app" thread) |
| Spike A room server on its own | 1.53 MB |
| Spike B room server on its own | 2.29 MB |
| Desktop app, no room | 11.09 MB |
| Desktop app with Spike A inside | 11.96 MB (+0.87 MB) |
| Desktop app with Spike B inside | 12.72 MB (+1.63 MB) |

- The real guest and host pages (`bun run build`) work against both: a phone joins, adds a song,
  and the host page shows it (Playwright, Pixel 7 profile). The host page shows "Message not
  understood" for its library and suggestion messages, which the spike does not handle.
- Spike A builds for `aarch64-linux-android` as is. `rquickjs` ships no prebuilt bindings for
  Android or iOS, so Spike B there needs its `bindgen` feature and libclang at build time.
- QuickJS has no `Intl`, `URL`, `URLSearchParams`, `fetch`, `crypto`, `TextEncoder`,
  `structuredClone` or `setTimeout`. `js/shim.ts` stands in for `Intl.Segmenter` (by code point,
  not grapheme) and `URL`; everything else would need a Rust host function.
- One message with 40 songs waiting (`cargo run --release --example speed`): Spike A ping 1.2 µs,
  enqueue 55 µs; Spike B ping 98 µs, enqueue 538 µs (the whole room crosses into the engine as JSON
  each time); Bun today ping 1.6 µs, enqueue 36 µs. All well under a millisecond.

## Size of a full port (counted on main at 786e998)

- `box/`: 5,083 lines of code (no comments or imports), 1,508 lines of tests. Both spikes rewrite
  all of it in Rust, since QuickJS has no network, files or sockets.
- `src/lib/core` files the server uses: 73 files, 10,497 lines of code, 8,183 lines of tests.
  Spike A ports them too; 55 of them are also used by the screens.
