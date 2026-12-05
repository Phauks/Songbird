# Third-party notices

Songbird's own code is licensed under MIT OR Apache-2.0, at your option
([LICENSE-MIT](LICENSE-MIT), [LICENSE-APACHE](LICENSE-APACHE)). It uses the
work of many other projects, listed here with their licences and where each licence is stated.
The policy and the checks that keep this true are in [docs/licenses.md](docs/licenses.md).

Last audited 2026-12-04 (worker bundle licence texts added the same day).

## Resolved

- **The `yt-dlp` Rust crate was GPL-3.0-only** ([crates.io](https://crates.io/crates/yt-dlp),
  [LICENSE.md](https://github.com/boul2gom/yt-dlp/blob/develop/LICENSE.md)), and it was compiled into
  `songbird-processor` and `songbird-lyrics`, which the desktop app shipped then (they now run only
  on the rented GPU). Our own reading: a program
  that links GPL-3.0 code may only be passed on under GPL-3.0. Trevor chose to replace it
  (2026-12-04): processor/src/youtube.rs now runs the yt-dlp program itself, so no GPL code is
  linked and deny.toml has no exceptions.

## Checked and fine

- **No AGPL** licence anywhere: not in the Rust crates, the npm packages, the downloaded tools or
  the models (cargo-deny and `bun run licenses` output, 2026-12-04).
- **yt-dlp's own program** is GPL-3.0-or-later as Songbird gets it. yt-dlp's source is Unlicense,
  but "the PyInstaller-bundled executables include GPLv3+ licensed code, and as such the combined
  work is licensed under GPLv3+" ([yt-dlp README, Licensing](https://github.com/yt-dlp/yt-dlp#licensing)).
  The `yt-dlp_linux`, `yt-dlp.exe` and `yt-dlp_macos` files are those standalone builds. Songbird
  does not ship it: the rented GPU machine downloads it from yt-dlp's own releases when it starts and
  runs it as a separate program (processor/src/tools.rs). Our reading: that is not a combined work with
  Songbird, so nothing changes, but processor/engine.toml now records the right licence.
- **The karaoke model** (anvuew's BS-RoFormer karaoke, which splits the lead singer from the
  backing vocals) is GPL-3.0, stated on its
  [model card](https://huggingface.co/anvuew/karaoke_bs_roformer) (`license: gpl-3.0`). Trevor picked
  it on 2026-12-04 ("GPL model, best quality") over models with no licence stated. Like yt-dlp,
  Songbird does not ship it: the rented GPU machine downloads the checkpoint from Hugging Face when it
  starts, turns it into a GGUF there with audio.cpp's own `audiocpp_gguf`, and audio.cpp's separate
  `audiocpp_cli` program runs it (processor/src/engine.rs). Our reading: Songbird's own programs only
  start that program and read the audio it writes, so that is not a combined work with Songbird, and
  neither the checkpoint nor the GGUF is ever passed on. processor/engine.toml records the licence.
- **BS-RoFormer** is off. audio.cpp marks its checkpoint "Unclear" because "the source of the
  ep368 checkpoint is not documented"
  ([model licence table](https://github.com/0xShug0/audio.cpp/blob/v0.9.7/docs/model_licenses.md)).
  Keep it off until that changes.
- **libvips** (LGPL-3.0-or-later) is installed only as a wrangler tool for working on relay/ and
  never deployed; allowed as a named exception in scripts/licenses.ts.
- **MPL-2.0** (symphonia, cssparser, lightningcss) asks only that changes to its own files stay
  open. We use them unchanged.
- **Vite+** (`vite-plus`, the build, test and lint tool) is MIT
  ([LICENSE](https://github.com/voidzero-dev/vite-plus/blob/main/LICENSE)). VoidZero first planned a
  paid licence for companies, then dropped it and released Vite+ under MIT
  ([Vite+ Alpha](https://voidzero.dev/posts/announcing-vite-plus-alpha)); Vite+ 1.0 is "free, open
  source under MIT" ([Vite+ 1.0](https://voidzero.dev/posts/announcing-vite-plus-1-0)). What it
  installs is MIT (its Vite core, Oxlint, Oxfmt, Vitest) or Apache-2.0 (tsrs), per each package's
  npm `license` field (checked 2026-12-04). It is a development tool only; nothing of it ships in
  the app.

## Programs Songbird downloads

Deno and audio.cpp are passed on in Songbird's worker bundle for the rented GPU machine (a release
asset, `.github/workflows/worker-bundle.yml`), each checked against a pinned SHA-256
(processor/engine.toml) and packed with its own licence text: `tools/audio.cpp/LICENSE` from
audio.cpp's archive and `tools/deno/LICENSE.md` from Deno's repository at the pinned tag. yt-dlp is
not in the bundle; the machine fetches it from yt-dlp's own releases when it starts. None of them is
in the desktop app.

| Program | Version | Licence | Source |
| --- | --- | --- | --- |
| audio.cpp (`audiocpp_cli`) | v0.9.7 | Apache-2.0 | [LICENSE](https://github.com/0xShug0/audio.cpp/blob/v0.9.7/LICENSE), "Copyright 2026 ShugoAI LLC" |
| Deno | v2.9.8 | MIT | [LICENSE.md](https://github.com/denoland/deno/blob/v2.9.8/LICENSE.md), "Copyright 2018-2026 the Deno authors" |
| yt-dlp (standalone builds) | nightly | GPL-3.0-or-later as built; source Unlicense | [README, Licensing](https://github.com/yt-dlp/yt-dlp#licensing) |
| llama.cpp (`llama-server`, Ubuntu Vulkan build), for story facts; fetched on the rented machine once it is ready, not in the bundle | b13002 | MIT | [LICENSE](https://github.com/ggml-org/llama.cpp/blob/b13002/LICENSE), "Copyright (c) 2023-2026 The ggml authors" |

### On a rented GPU machine

The optional rented GPU (docs/rented-gpu.md) runs an image that is not Songbird's and fetches the
programs above onto it. Songbird does not publish or pass on the image.

| Image | Licence | Source |
| --- | --- | --- |
| Vast.ai base image (`vastai/base-image:cuda-12.8.1-auto`), rented as it is on Vast.ai | Vast.ai Elastic License (allows running it on Vast.ai) | [LICENSE.md](https://github.com/vast-ai/base-image/blob/main/LICENSE.md) |

## Models Songbird downloads

Fetched hash-checked into the rented GPU machine's models folder when it starts; none is passed
on by Songbird. The GGUF files, all but the karaoke model's, come from
[audio-cpp/audio.cpp-gguf](https://huggingface.co/audio-cpp/audio.cpp-gguf), whose model card
says its licence names "follow audio.cpp's model license reference".

| Model | Used for | Licence | Source |
| --- | --- | --- | --- |
| HT-Demucs 6-stem (`htdemucs-6stems-q8_0.gguf`, the default) and 4-stem (`htdemucs-q8_0.gguf`) | Vocal removal and the mixer's parts | MIT | [audio.cpp table](https://github.com/0xShug0/audio.cpp/blob/v0.9.7/docs/model_licenses.md) ("Yes" for commercial use); [Demucs LICENSE](https://github.com/facebookresearch/demucs/blob/main/LICENSE), "Copyright (c) Meta Platforms, Inc. and affiliates" |
| BS-RoFormer karaoke by anvuew (`karaoke_bs_roformer_anvuew.ckpt`, made into `karaoke-bs-roformer-anvuew-q8_0.gguf` on the machine) | Lead vocals, so the rest's vocals become backing vocals | GPL-3.0 | [model card](https://huggingface.co/anvuew/karaoke_bs_roformer); fetched and converted on the rented machine only, never passed on |
| Qwen3-ForcedAligner 0.6B | Word timing | Apache-2.0 | [audio.cpp table](https://github.com/0xShug0/audio.cpp/blob/v0.9.7/docs/model_licenses.md); [model card](https://huggingface.co/Qwen/Qwen3-ForcedAligner-0.6B) |
| Qwen3-ASR 0.6B | Finding where plain lyrics are sung | Apache-2.0 | [audio.cpp table](https://github.com/0xShug0/audio.cpp/blob/v0.9.7/docs/model_licenses.md); [model card](https://huggingface.co/Qwen/Qwen3-ASR-0.6B) (`license: apache-2.0`) |
| Beat This! (small and large, mel front end) | Beats and bars | MIT | "The code and the published model weights are released under the MIT license" ([CPJKU/beat_this](https://github.com/CPJKU/beat_this#license)); Rust port [danigb/beat-this-rs](https://github.com/danigb/beat-this-rs) is MIT |
| Gemma 4 E4B, 4-bit GGUF by Unsloth (`gemma-4-E4B-it-Q4_K_M.gguf`) | Picking story facts from a song's Wikipedia article (docs/facts.md) | Apache-2.0 | [Google model card](https://huggingface.co/google/gemma-4-E4B-it); [GGUF](https://huggingface.co/unsloth/gemma-4-E4B-it-GGUF) (`license: apache-2.0`) |
| IPADIC for lindera 7.3.0 | Japanese readings | NAIST and ICOT notice (permissive, keep the "NO WARRANTY" section with it) | NOTICE.txt inside [lindera-ipadic-7.3.0.zip](https://github.com/lindera/lindera/releases/tag/v7.3.0), from mecab-ipadic-2.7.0-20070801 |
| Mel-RoFormer (off) | Vocal removal | MIT | [audio.cpp table](https://github.com/0xShug0/audio.cpp/blob/v0.9.7/docs/model_licenses.md) |
| BS-RoFormer ep368 (off) | Vocal removal | Apache-2.0 per the GGUF repo, source unclear | [audio.cpp table](https://github.com/0xShug0/audio.cpp/blob/v0.9.7/docs/model_licenses.md) |

## Looks, fonts and pictures in the app

| Part | Licence | Source |
| --- | --- | --- |
| Lucide icons (`@lucide/svelte` in the app; `lucide` in the relay, for the room-code page's icons) | ISC | its package.json |
| Atkinson Hyperlegible, Lexend, Pacifico, Space Grotesk (`@fontsource/*`; Atkinson Hyperlegible and Pacifico are also served by the relay's room-code page, `relay/src/fonts.ts`) | OFL-1.1 | their package.json |
| uqr (QR codes) | MIT | its package.json |
| signalsmith-stretch (key and tempo) | MIT | its package.json |
| Tauri (`tauri`, `@tauri-apps/api`) | Apache-2.0 OR MIT | crates.io and package.json |

## npm packages the app ships

The app's `dependencies` and everything they pull in, grouped by licence. Regenerate with
`bun run licenses --notice`.

<!-- npm:start -->
- **OFL-1.1** (4): @fontsource/atkinson-hyperlegible, @fontsource/lexend, @fontsource/pacifico, @fontsource/space-grotesk
- **MIT** (3): @inlang/paraglide-js-svelte, signalsmith-stretch, uqr
- **Apache-2.0 OR MIT** (1): @tauri-apps/api
- **ISC** (1): @lucide/svelte
<!-- npm:end -->

## Rust crates

Every crate in Cargo.lock, for all platforms, grouped by licence. Regenerate with
`bun run licenses --notice`.

<!-- cargo:start -->
- **MIT OR Apache-2.0** (259): android_system_properties, anstream, anstyle, anstyle-parse, anstyle-query, anstyle-wincon, anyhow, asn1-rs, asn1-rs-derive, async-broadcast, async-recursion, async-trait, audio-core, audioadapter, audioadapter-buffers, audioadapter-sample, base64, bitflags, block-buffer, bumpalo, camino, cargo-platform, cc, cfg-expr, cfg-if, chacha20, chrono, clap, clap_builder, clap_derive, clap_lex, colorchoice, cookie, cookie_store, core-foundation, core-foundation-sys, core-graphics, core-graphics-types, cpufeatures, crawdad, crc32fast, crossbeam-channel, crossbeam-deque, crossbeam-epoch, crossbeam-utils, crypto-common, daachorse, dasp_frame, dasp_sample, der-parser, deranged, digest, dirs, dirs-sys, displaydoc, document-features, dtoa, dyn-clone, either, embed_plist, encoding_rs_io, enumflags2, enumflags2_derive, erased-serde, errno, fdeflate, field-offset, find-msvc-tools, flate2, form_urlencoded, futures-channel, futures-core, futures-executor, futures-io, futures-macro, futures-sink, futures-task, futures-util, getrandom, glob, hashbrown, heck, hermit-abi, hex, html5ever, http, httparse, hybrid-array, iana-time-zone, iana-time-zone-haiku, idna, ipnet, is_terminal_polyfill, itoa, jni, jni-macros, jni-sys, jni-sys-macros, js-sys, jsonptr, keyboard-types, lazy_static, libc, litrs, lock_api, log, markup5ever, mime, ndk, ndk-context, ndk-sys, num-bigint, num-complex, num-conv, num-derive, num-integer, num-traits, num_cpus, oid-registry, once_cell, once_cell_polyfill, openssl-probe, ordered-stream, osakit, parking_lot, parking_lot_core, percent-encoding, piper, pkg-config, png, powerfmt, primal-check, proc-macro-crate, proc-macro2, quote, rand, rand_core, rayon, rayon-core, rcgen, ref-cast, ref-cast-impl, regex, regex-automata, regex-lite, regex-syntax, reqwest, rten, rten-base, rten-gemm, rten-model-file, rten-onnx, rten-shape-inference, rten-simd, rten-tensor, rten-vecmath, rtrb, rustc_version, rustfft, rustls-pki-types, rustls-platform-verifier, rustls-platform-verifier-android, rustversion, scopeguard, security-framework, security-framework-sys, semver, serde, serde-untagged, serde_core, serde_derive, serde_derive_internals, serde_json, serde_repr, serde_spanned, serde_with, serde_with_macros, serialize-to-javascript, serialize-to-javascript-impl, servo_arc, sha1, sha2, shlex, signal-hook-registry, simdutf8, siphasher, smallvec, socket2, softbuffer, stable_deref_trait, strength_reduce, string_cache, string_cache_codegen, swift-rs, syn, system-configuration, system-configuration-sys, system-deps, tao-macros, tar, tempfile, tendril, thiserror, thiserror-impl, time, time-core, time-macros, tokio-rustls, toml, toml_datetime, toml_edit, toml_parser, toml_writer, transpose, tray-icon, tungstenite, typed-path, typeid, typenum, unicode-segmentation, ureq, ureq-proto, url, utf8-zero, wasm-bindgen, wasm-bindgen-futures, wasm-bindgen-macro, wasm-bindgen-macro-support, wasm-bindgen-shared, wasm-streams, web-sys, web-time, web_atoms, windows, windows-collections, windows-core, windows-future, windows-implement, windows-interface, windows-link, windows-numerics, windows-registry, windows-result, windows-strings, windows-sys, windows-targets, windows-threading, windows-version, windows_aarch64_gnullvm, windows_aarch64_msvc, windows_i686_gnu, windows_i686_gnullvm, windows_i686_msvc, windows_x86_64_gnu, windows_x86_64_gnullvm, windows_x86_64_msvc, x509-parser, xattr, yasna
- **MIT** (141): alsa-sys, atk, atk-sys, beat-this, block2, bytecheck, bytecheck_derive, bytes, cairo-rs, cairo-sys-rs, cargo_metadata, cfb, cfg_aliases, combine, darling, darling_core, darling_macro, data-encoding, derive_more, derive_more-impl, dlopen2, dlopen2_derive, dom_query, ebur128, embed-resource, endi, extended, gdk, gdk-pixbuf, gdk-pixbuf-sys, gdk-sys, gdkwayland-sys, gdkx11, gdkx11-sys, gio, gio-sys, glib, glib-macros, glib-sys, gobject-sys, gtk, gtk-sys, gtk3-macros, http-body, http-body-util, hyper, hyper-util, ico, infer, is-docker, is-wsl, javascriptcore-rs, javascriptcore-rs-sys, libredox, lindera, lindera-dictionary, lindera-segmenter, memoffset, minisign-verify, mio, munge, munge_macro, new_debug_unreachable, nix, nom, objc2, objc2-encode, objc2-foundation, open, os_pipe, pango, pango-sys, pem, phf, phf_codegen, phf_generator, phf_macros, phf_shared, pinyin, plist, precomputed-hash, ptr_meta, ptr_meta_derive, quick-xml, rancor, realfft, redox_syscall, redox_users, rend, rkyv, rkyv_derive, rubato, schannel, schemars, schemars_derive, shared_child, simd-adler32, slab, soup3, soup3-sys, strsim, strum, strum_macros, synstructure, tauri-winres, tokio, tokio-util, tower, tower-http, tower-layer, tower-service, tracing, tracing-attributes, tracing-core, try-lock, uds_windows, urlpattern, version-compare, vswhom, vswhom-sys, wana_kana, want, webkit2gtk, webkit2gtk-sys, webview2-com, webview2-com-macros, webview2-com-sys, windowfunctions, winnow, winreg, x11, x11-dl, zbus, zbus_macros, zbus_names, zcheapstr, zip, zmij, zvariant, zvariant_derive, zvariant_utils
- **Apache-2.0 OR MIT** (54): async-channel, async-executor, async-io, async-lock, async-process, async-signal, async-task, atomic-waker, autocfg, bit-set, bit-vec, blocking, cargo_toml, concurrent-queue, const-oid, ctor, equivalent, event-listener, event-listener-strategy, fastrand, futures-lite, idna_adapter, indexmap, libappindicator, libappindicator-sys, link-section, muda, multiversion_no_op, parking, pin-project-lite, polling, portable-atomic, portable-atomic-util, rustc-hash, simd_cesu8, tauri, tauri-build, tauri-codegen, tauri-macros, tauri-plugin, tauri-plugin-opener, tauri-plugin-shell, tauri-plugin-updater, tauri-runtime, tauri-runtime-wry, tauri-utils, utf8_iter, utf8parse, utf_types, uuid, window-vibrancy, wry, zeroize, zeroize_derive
- **Zlib OR Apache-2.0 OR MIT** (22): bytemuck, dispatch2, objc2-app-kit, objc2-audio-toolbox, objc2-avf-audio, objc2-cloud-kit, objc2-core-audio, objc2-core-audio-types, objc2-core-data, objc2-core-foundation, objc2-core-graphics, objc2-core-image, objc2-core-location, objc2-core-text, objc2-exception-helper, objc2-io-surface, objc2-osa-kit, objc2-quartz-core, objc2-ui-kit, objc2-user-notifications, objc2-web-kit, tinyvec
- **MPL-2.0** (21): cssparser, cssparser-macros, dtoa-short, option-ext, selectors, symphonia, symphonia-bundle-flac, symphonia-bundle-mp3, symphonia-codec-aac, symphonia-codec-adpcm, symphonia-codec-alac, symphonia-codec-pcm, symphonia-codec-vorbis, symphonia-common, symphonia-core, symphonia-format-caf, symphonia-format-isomp4, symphonia-format-mkv, symphonia-format-ogg, symphonia-format-riff, symphonia-metadata
- **MIT/Apache-2.0** (19): asn1-rs-impl, bitflags, bs58, core_detect, coreaudio-rs, filetime, foreign-types, foreign-types-macros, foreign-types-shared, ident_case, itertools, jni, json-patch, minimal-lexical, rusticata-macros, version_check, winapi, winapi-i686-pc-windows-gnu, winapi-x86_64-pc-windows-gnu
- **Unicode-3.0** (18): icu_collections, icu_locale_core, icu_normalizer, icu_normalizer_data, icu_properties, icu_properties_data, icu_provider, litemap, potential_utf, tinystr, writeable, yoke, yoke-derive, zerofrom, zerofrom-derive, zerotrie, zerovec, zerovec-derive
- **Unlicense OR MIT** (9): aho-corasick, byteorder, jiff, jiff-core, jiff-static, jiff-tzdb, jiff-tzdb-platform, memchr, winapi-util
- **Apache-2.0** (6): cpal, flatbuffers, hound, sync_wrapper, tao, zopfli
- **Apache-2.0 WITH LLVM-exception OR Apache-2.0 OR MIT** (5): linux-raw-sys, rustix, wasi, wasip2, wit-bindgen
- **BSD-3-Clause** (5): alloc-no-stdlib, alloc-stdlib, ogg, opus-rs, subtle
- **Apache-2.0/MIT** (4): alsa, cesu8, dbus, libdbus-sys
- **ISC** (4): any_ascii, libloading, rustls-webpki, untrusted
- **Unlicense/MIT** (4): csv, csv-core, same-file, walkdir
- **Apache-2.0 OR ISC OR MIT** (3): hyper-rustls, rustls, rustls-native-certs
- **BSD-3-Clause OR MIT OR Apache-2.0** (2): num_enum, num_enum_derive
- **CC0-1.0 OR MIT-0 OR Apache-2.0** (2): constant_time_eq, dunce
- **CDLA-Permissive-2.0** (2): webpki-root-certs, webpki-roots
- **MIT OR Apache-2.0 OR Zlib** (2): raw-window-handle, static_vcruntime
- **Zlib** (2): foldhash, zlib-rs
- **(Apache-2.0 OR MIT) AND BSD-3-Clause** (1): encoding_rs
- **(MIT OR Apache-2.0) AND Unicode-3.0** (1): unicode-ident
- **0BSD OR MIT OR Apache-2.0** (1): adler2
- **Apache-2.0 / MIT** (1): fnv
- **Apache-2.0 AND ISC** (1): ring
- **Apache-2.0 AND MIT** (1): dpi
- **Apache-2.0 OR BSL-1.0** (1): ryu
- **Apache-2.0 WITH LLVM-exception** (1): target-lexicon
- **BSD-2-Clause OR MIT OR Apache-2.0** (1): mach2
- **BSD-3-Clause AND MIT** (1): brotli
- **BSD-3-Clause/MIT** (1): brotli-decompressor
- **MIT OR Apache-2.0 OR LGPL-2.1-or-later** (1): r-efi
- **MIT OR Zlib OR Apache-2.0** (1): miniz_oxide
- **Zlib OR MIT OR Apache-2.0** (1): visibility
<!-- cargo:end -->
