# Song prep comparison test

The comparison test runs the same songs through each place vocal removal can run (this device alone, or a rented GPU) and reports time, cost and quality side by side. It exists so the difference between local processing and Vast.ai is measured on real devices, first a laptop and then an Android phone (Trevor, 2026-12-04: "test on the phone and see delta between local and vast running").

The design, the phone plan and the cost estimates are in the design doc "Songbird on a phone: design and local vs rented GPU test" (https://claude.ai/artifact/Ghmqk8osQLs3mibCBi2tXb).

## Running it on a laptop

```
cargo build --release -p songbird-processor
target/release/songbird-processor install --models-dir .box-data/models
bun run bench --quality <pitch-test dir> --timing <folder of songs> --places local --device laptop
```

- `--quality` is a folder with `mixes/` and `vocals/` holding WAV files of the same names. The MIR-1K clips in project files (`songbird/pitch-test/`) are the default set: 25 karaoke clips, 7 to 11 s, each with the singer recorded on their own.
- `--timing` is a folder of full-length songs in any format the processor reads. Short clips mostly measure start-up, so times and costs come from this set only.
- `--places` is `local`, `remote-gpu` or both. `remote-gpu` runs once the rented GPU adapter (PR 53) is wired into `scripts/bench-prep.ts`.
- `--merge <file>` adds a report saved on another device, such as the phone lab, to the same table.
- `--limit N` takes the first N songs of each set, for a quick check.

Every song is separated into a fresh, empty cache, so nothing is served from an earlier run. Results go to `bench-results/` (ignored by git) as `bench-<device>-<time>.json` and a Markdown table.

## What it reports

One row per device and place (`summarize` in `src/lib/core/bench.ts`), using medians so one slow song does not move a row:

| Column | Meaning |
| --- | --- |
| Time to stems | Wall clock from start to stems on the device, timing set |
| Speed factor | Seconds of work per second of song, the unit song prep uses to guess progress |
| Vocal SDR | Signal-to-distortion ratio of the vocal stem against the clean vocal, in dB, quality set. Plain SDR, 10·log10(Σs² / Σ(s − ŝ)²) (Vincent et al., IEEE TASLP 2006, without BSS Eval's allowed-distortion filter) |
| Machine start | Seconds from asking for a rented machine to its first job, once per night |
| $ per song | Rented busy seconds times the hourly price, plus bytes moved times the bandwidth price |
| $ per night | For 40 songs, rented only while preparing, or kept on for 4 hours (our own assumption for a party) |
| Slowdown | Speed factor of the last timing song over the first; above 1 means the device slowed down, usually from heat |

Below the table, one line per device compares the two places (`compare`): how many times faster renting is, the seconds saved per song, the vocal SDR difference and a night's cost. It also says when the two places used different models (quality is then not comparable) or different audio.cpp builds (expected while no GPU image exists for the pinned v0.9.7).

Cost follows Vast.ai's billing: compute per second while the machine is active, bandwidth for every byte (https://docs.vast.ai/guides/reference/billing).
