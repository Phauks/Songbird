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
  on the rented GPU, and the desktop app is gone). Our own reading: a program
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
- **BS-RoFormer SW**, one of the two six-part models the host can choose in Settings > Song parts
  (the default), states no licence: audio.cpp's
  [model licence table](https://github.com/0xShug0/audio.cpp/blob/v0.9.8/docs/model_licenses.md)
  lists it as "Not stated", with commercial use "Unclear", and a copy others point to says it was
  rehosted "without a stated license" ([elicwhite/bs-roformer-sw-6stem-onnx](https://huggingface.co/elicwhite/bs-roformer-sw-6stem-onnx)).
  Trevor chose to offer it anyway on 2026-12-11 ("Offer both in Settings"). Songbird does not ship
  it: the rented GPU machine downloads the GGUF from Hugging Face, and audio.cpp's separate program
  runs it. HT-Demucs stays as the other choice. processor/engine.toml records it as "None stated".
- **BS-RoFormer ep368** is off. audio.cpp marks its checkpoint "Unclear" because "the source of the
  ep368 checkpoint is not documented"
  ([model licence table](https://github.com/0xShug0/audio.cpp/blob/v0.9.8/docs/model_licenses.md)).
  Keep it off until that changes.
- **Unison singer labels** (lyrics/src/unison.rs). The rented GPU machine reads who sings each
  line from [Unison](https://unison.betterlyrics.org)'s free API; no lyrics text from it is kept.
  Its data is under the Unison Community License: people, non-profits and open-source projects may
  use the API, companies may not, and apps that show its data must credit Unison and the submitter,
  linked, by 7 February 2027 ([Unison README](https://github.com/better-lyrics/unison#who-can-use-unison),
  [LICENSE-DATA.md](https://github.com/better-lyrics/unison/blob/master/LICENSE-DATA.md)). Songbird is
  an MIT OR Apache-2.0 project, and `lyrics.json` carries the credit (`singersFrom`) for the screens
  to show.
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
in the pages the relay serves.

| Program | Version | Licence | Source |
| --- | --- | --- | --- |
| audio.cpp release, its model converter only (`audiocpp_gguf` and its ggml CPU libraries, `tools/audio.cpp`) | v0.9.8 | Apache-2.0 | [LICENSE](https://github.com/0xShug0/audio.cpp/blob/v0.9.8/LICENSE), "Copyright 2026 ShugoAI LLC" |
| audio.cpp CUDA build (`audiocpp_cli` and its ggml libraries, `tools/audio.cpp-cuda`) | 423d43f-cuda12 (v0.9.8), from two layers of audio.cpp's image `ghcr.io/0xshug0/audio.cpp:full-cuda12-20261208-423d43f`, pinned by digest | Apache-2.0; ggml inside is MIT | [LICENSE](https://github.com/0xShug0/audio.cpp/blob/v0.9.8/LICENSE), "Copyright 2026 ShugoAI LLC"; [ggml LICENSE](https://github.com/ggml-org/ggml/blob/master/LICENSE), "Copyright (c) 2023-2026 The ggml authors". NVIDIA's CUDA libraries are not passed on: the rented image has them. |
| Deno | v2.9.8 | MIT | [LICENSE.md](https://github.com/denoland/deno/blob/v2.9.8/LICENSE.md), "Copyright 2018-2026 the Deno authors" |
| yt-dlp (standalone builds) | nightly | GPL-3.0-or-later as built; source Unlicense | [README, Licensing](https://github.com/yt-dlp/yt-dlp#licensing) |
| llama.cpp (`llama-server`, Ubuntu Vulkan build), for story facts with a text model, off by default (`worker.textModel` empty); fetched on the rented machine once it is ready, never in the bundle | b13002 | MIT | [LICENSE](https://github.com/ggml-org/llama.cpp/blob/b13002/LICENSE), "Copyright (c) 2023-2026 The ggml authors" |

### Only on the test machine

CI downloads a browser to check the Soundstage's frames (`bun run frames`, docs/motion.md). It never
reaches the relay or anyone's device.

| Program | Version | Licence | Source |
| --- | --- | --- | --- |
| Chrome Headless Shell (Chromium), through `playwright-core install --only-shell chromium` | 161.0.8219.4, the one playwright-core 1.66.1 pins (`browsers.json`) | BSD-3-Clause, with the licences of its third-party parts | [LICENSE](https://chromium.googlesource.com/chromium/src/+/main/LICENSE), "Copyright 2015 The Chromium Authors" |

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
| HT-Demucs 6-stem (`htdemucs-6stems-q8_0.gguf`, the other Separation model) and 4-stem (`htdemucs-q8_0.gguf`) | Vocal removal and the mixer's parts | MIT | [audio.cpp table](https://github.com/0xShug0/audio.cpp/blob/v0.9.8/docs/model_licenses.md) ("Yes" for commercial use); [Demucs LICENSE](https://github.com/facebookresearch/demucs/blob/main/LICENSE), "Copyright (c) Meta Platforms, Inc. and affiliates" |
| BS-RoFormer karaoke by anvuew (`karaoke_bs_roformer_anvuew.ckpt`, made into `karaoke-bs-roformer-anvuew-q8_0.gguf` on the machine) | Lead vocals, so the rest's vocals become backing vocals | GPL-3.0 | [model card](https://huggingface.co/anvuew/karaoke_bs_roformer); fetched and converted on the rented machine only, never passed on |
| BS-RoFormer SW (`bs-roformer-sw-q8_0.gguf`, the default Separation model) | The mixer's six parts, chosen in Settings > Song parts | None stated | [audio.cpp table](https://github.com/0xShug0/audio.cpp/blob/v0.9.8/docs/model_licenses.md) ("Not stated", commercial use "Unclear"); [GGUF](https://huggingface.co/audio-cpp/audio.cpp-gguf/tree/d10b30545a7488e023baf7e34833c26a431734d7/BS-RoFormer-SW-GGUF); fetched on the rented machine only, never passed on |
| Cohere Transcribe 2.0 Nano (`cohere-transcribe-2.0-nano-q8_0.gguf`) | Word timing, and finding where plain lyrics are sung | Apache-2.0 | [audio.cpp table](https://github.com/0xShug0/audio.cpp/blob/v0.9.8/docs/model_licenses.md) (row `cohere_asr2`); [model card](https://huggingface.co/CohereLabs/cohere-transcribe-2.0-nano) (`license: apache-2.0`); [GGUF](https://huggingface.co/audio-cpp/audio.cpp-gguf/tree/60fa79690f0d53f363793ed34559f61ce9c8a2c9/Cohere-Transcribe-2-GGUF) |
| Beat This! (small and large, mel front end) | Beats and bars | MIT | "The code and the published model weights are released under the MIT license" ([CPJKU/beat_this](https://github.com/CPJKU/beat_this#license)); Rust port [danigb/beat-this-rs](https://github.com/danigb/beat-this-rs) is MIT |
| Gemma 4 E4B, 4-bit GGUF by Unsloth (`gemma-4-E4B-it-Q4_K_M.gguf`) | Picking story facts from a song's Wikipedia article (docs/facts.md); off by default, fetched only when `worker.textModel` names it | Apache-2.0 | [Google model card](https://huggingface.co/google/gemma-4-E4B-it); [GGUF](https://huggingface.co/unsloth/gemma-4-E4B-it-GGUF) (`license: apache-2.0`) |
| IPADIC for lindera 7.3.0 | Japanese readings | NAIST and ICOT notice (permissive, keep the "NO WARRANTY" section with it) | NOTICE.txt inside [lindera-ipadic-7.3.0.zip](https://github.com/lindera/lindera/releases/tag/v7.3.0), from mecab-ipadic-2.7.0-20070801 |
| Mel-RoFormer (off) | Vocal removal | MIT | [audio.cpp table](https://github.com/0xShug0/audio.cpp/blob/v0.9.8/docs/model_licenses.md) |
| BS-RoFormer ep368 (off) | Vocal removal | Apache-2.0 per the GGUF repo, source unclear | [audio.cpp table](https://github.com/0xShug0/audio.cpp/blob/v0.9.8/docs/model_licenses.md) |

## Looks, fonts and pictures in the app

| Part | Licence | Source |
| --- | --- | --- |
| Lucide icons (`@lucide/svelte` in the app; `lucide` in the relay, for the room-code page's icons) | ISC | its package.json |
| Atkinson Hyperlegible, Lexend, Noto Music (the treble clef on the notes lane's staff), Pacifico, Space Grotesk (`@fontsource/*`; Atkinson Hyperlegible and Pacifico are also served by the relay's room-code page, `relay/src/fonts.ts`) | OFL-1.1 | their package.json |
| Country flags for the charts (`flag-icons`, only the countries with a chart) | MIT | its package.json |
| uqr (QR codes) | MIT | its package.json |
| Room code words (`src/lib/core/joining/room-words.ts`), picked by hand from the 12dicts "3esl" list by Alan Beale (12dicts 6.0.2) | Public domain; the author asks for acknowledgment, given here | http://wordlist.aspell.net/12dicts-readme/ |
| signalsmith-stretch (key and tempo), with a Songbird patch that only exports its WASM factory (`patches/signalsmith-stretch@1.3.2.patch`) | MIT | its package.json |

## npm packages the app ships

The app's `dependencies` and everything they pull in, grouped by licence. Regenerate with
`bun run licenses --notice`.

<!-- npm:start -->
- **OFL-1.1** (5): @fontsource/atkinson-hyperlegible, @fontsource/lexend, @fontsource/noto-music, @fontsource/pacifico, @fontsource/space-grotesk
- **MIT** (4): @inlang/paraglide-js-svelte, flag-icons, signalsmith-stretch, uqr
- **ISC** (1): @lucide/svelte
<!-- npm:end -->

## Rust crates

Every crate in Cargo.lock, for all platforms, grouped by licence. Regenerate with
`bun run licenses --notice`.

<!-- cargo:start -->
- **MIT OR Apache-2.0** (152): annotate-snippets, anstream, anstyle, anstyle-parse, anstyle-query, anstyle-wincon, anyhow, audio-core, audioadapter, audioadapter-buffers, audioadapter-sample, base64, bitflags, block-buffer, bumpalo, cc, cfg-if, chacha20, clap, clap_builder, clap_derive, clap_lex, cmake, colorchoice, cookie, cookie_store, cpufeatures, crawdad, crc32fast, crossbeam-deque, crossbeam-epoch, crossbeam-utils, crypto-common, daachorse, dasp_frame, dasp_sample, deranged, digest, displaydoc, document-features, either, encoding_rs_io, errno, find-msvc-tools, flate2, form_urlencoded, futures-core, futures-task, futures-util, getrandom, glob, granit-parser, hashbrown, heck, hermit-abi, hex, http, httparse, hybrid-array, idna, is_terminal_polyfill, itoa, jobserver, js-sys, lazy_static, libc, litrs, log, num-complex, num-conv, num-integer, num-traits, num_cpus, once_cell, once_cell_polyfill, percent-encoding, pkg-config, powerfmt, primal-check, proc-macro2, quote, rand, rand_core, rayon, rayon-core, regex-lite, rten, rten-base, rten-gemm, rten-model-file, rten-onnx, rten-shape-inference, rten-simd, rten-tensor, rten-vecmath, rustc_version, rustfft, rustls-pki-types, rustversion, scopeguard, semver, serde, serde-saphyr, serde_core, serde_derive, serde_json, serde_spanned, sha1, sha2, shlex, simdutf8, smallvec, stable_deref_trait, strength_reduce, syn, tar, tempfile, thiserror, thiserror-impl, time, time-core, time-macros, toml, toml_datetime, toml_parser, toml_writer, transpose, tungstenite, typed-path, typeid, typenum, unicode-width, ureq, ureq-proto, url, utf8-zero, wasm-bindgen, wasm-bindgen-macro, wasm-bindgen-macro-support, wasm-bindgen-shared, windows-link, windows-sys, windows-targets, windows_aarch64_gnullvm, windows_aarch64_msvc, windows_i686_gnu, windows_i686_gnullvm, windows_i686_msvc, windows_x86_64_gnu, windows_x86_64_gnullvm, windows_x86_64_msvc, xattr
- **MIT** (34): beat-this, bytecheck, bytecheck_derive, bytes, cfg_aliases, data-encoding, ebur128, extended, lindera, lindera-dictionary, lindera-segmenter, munge, munge_macro, nix, pinyin, ptr_meta, ptr_meta_derive, rancor, realfft, rend, rkyv, rkyv_derive, rubato, simd-adler32, slab, strsim, strum, strum_macros, synstructure, wana_kana, windowfunctions, winnow, zip, zmij
- **Unicode-3.0** (18): icu_collections, icu_locale_core, icu_normalizer, icu_normalizer_data, icu_properties, icu_properties_data, icu_provider, litemap, potential_utf, tinystr, writeable, yoke, yoke-derive, zerofrom, zerofrom-derive, zerotrie, zerovec, zerovec-derive
- **Apache-2.0 OR MIT** (16): autocfg, const-oid, equivalent, fastrand, idna_adapter, indexmap, multiversion_no_op, nohash-hasher, pin-project-lite, rustc-hash, utf8_iter, utf8parse, utf_types, uuid, zeroize, zeroize_derive
- **MPL-2.0** (16): symphonia, symphonia-bundle-flac, symphonia-bundle-mp3, symphonia-codec-aac, symphonia-codec-adpcm, symphonia-codec-alac, symphonia-codec-pcm, symphonia-codec-vorbis, symphonia-common, symphonia-core, symphonia-format-caf, symphonia-format-isomp4, symphonia-format-mkv, symphonia-format-ogg, symphonia-format-riff, symphonia-metadata
- **MIT/Apache-2.0** (6): arraydeque, bitflags, core_detect, filetime, itertools, version_check
- **Apache-2.0** (3): flatbuffers, hound, zopfli
- **Apache-2.0 WITH LLVM-exception OR Apache-2.0 OR MIT** (3): linux-raw-sys, rustix, wasi
- **BSD-3-Clause** (3): ogg, opus-rs, subtle
- **ISC** (3): any_ascii, rustls-webpki, untrusted
- **CC0-1.0 OR MIT-0 OR Apache-2.0** (2): constant_time_eq, dunce
- **Unlicense OR MIT** (2): byteorder, memchr
- **Unlicense/MIT** (2): csv, csv-core
- **Zlib OR Apache-2.0 OR MIT** (2): bytemuck, tinyvec
- **(Apache-2.0 OR MIT) AND BSD-3-Clause** (1): encoding_rs
- **(MIT OR Apache-2.0) AND Unicode-3.0** (1): unicode-ident
- **0BSD OR MIT OR Apache-2.0** (1): adler2
- **Apache-2.0 / MIT** (1): fnv
- **Apache-2.0 AND ISC** (1): ring
- **Apache-2.0 OR BSL-1.0** (1): ryu
- **Apache-2.0 OR ISC OR MIT** (1): rustls
- **CDLA-Permissive-2.0** (1): webpki-roots
- **ISC AND (Apache-2.0 OR ISC)** (1): aws-lc-rs
- **ISC AND (Apache-2.0 OR ISC) AND Apache-2.0 AND MIT AND BSD-3-Clause AND (Apache-2.0 OR ISC OR MIT) AND (Apache-2.0 OR ISC OR MIT-0)** (1): aws-lc-sys
- **MIT OR Apache-2.0 OR LGPL-2.1-or-later** (1): r-efi
- **MIT OR Zlib OR Apache-2.0** (1): miniz_oxide
- **Zlib** (1): zlib-rs
- **Zlib OR MIT OR Apache-2.0** (1): visibility
<!-- cargo:end -->
