# Song prep comparison test

The comparison test runs songs through a rented GPU and reports time, cost and quality. It started as a comparison of this device against Vast.ai (Trevor, 2026-12-04: "test on the phone and see delta between local and vast running"). The same day all song prep moved to the rented GPU (Trevor, 2026-12-04: "we are not doing local separation. we have moved to total rental."), so the test no longer runs songs on the device itself; it compares rented runs with each other (GPU tiers, settings, app versions), and `--merge` still reads older reports that have a `local` place.

The design, the phone plan and the cost estimates are in the design doc "Songbird on a phone: design and local vs rented GPU test" (https://claude.ai/artifact/Ghmqk8osQLs3mibCBi2tXb).

## Running it

```
cargo build --release -p songbird-processor
bun run bench --quality <pitch-test dir> --timing <folder of songs> --device laptop
```

- `--quality` is a folder with `mixes/` and, optionally, `vocals/` holding WAV files of the same names. For a true vocal quality score, `vocals/` must hold the singer recorded on their own, such as the vocal stems of MUSDB18-HQ's test songs (https://zenodo.org/records/3338373; research use only, download it yourself). The 25 MIR-1K clips in project files (`songbird/pitch-test/`) are not that: their `vocals/` are HT-Demucs stems made by the pitch thread (we checked: our local run matches them at 136 dB), so with that set the score only shows the engine still gives the same result.
- `--timing` is a folder of full-length songs in any format the processor reads. Short clips mostly measure start-up, so times and costs come from this set only.
- The test rents one machine for the whole run through `RentedGpu` (box/rented-gpu.ts, the same limits and failsafes as the room server), times upload, separation and download from the processor's progress lines, and deletes the machine at the end, also on Ctrl+C. **It costs money**: a few cents for a handful of songs at the default limits (docs/rented-gpu.md). The Vast.ai key comes from the system keychain, `SONGBIRD_SECRET_VAST_API_KEY`, `VAST_AI_API_TOKEN` or `VAST_API_KEY`, and is never printed. A rented machine needs the worker program published for this app version (a GitHub release, or `SONGBIRD_GPU_WORKER_URL`; docs/rented-gpu.md), and the computer running the test must reach the machine's public address on a random port, which a cloud session's network proxy refuses (rented GPU thread, 2026-12-04): run it on your own computer.
- `--merge <file>` adds a report saved on another device, such as the phone lab, to the same table.
- `--limit N` takes the first N songs of each set, for a quick check.

Every song is separated into a fresh, empty cache, so nothing is served from an earlier run. Results go to `bench-results/` (ignored by git) as `bench-<device>-<time>.json` and a Markdown table.

## What it reports

One row per device and place (`summarize` in `src/lib/core/prep/bench.ts`), using medians so one slow song does not move a row:

| Column | Meaning |
| --- | --- |
| Time to stems | Wall clock from start to stems on the device, timing set |
| Speed factor | Seconds of work per second of song, the unit song prep uses to guess progress |
| Matches first place | The vocal stem against the first place's vocal stem for the same song, in dB, when a run has more than one place (older reports). Two places running the same model should match closely; identical stems show as 200 |
| Vocal SDR | Signal-to-distortion ratio of the vocal stem against the clean vocal, in dB, quality set. Plain SDR, 10·log10(Σs² / Σ(s − ŝ)²) (Vincent et al., IEEE TASLP 2006, without BSS Eval's allowed-distortion filter) |
| Machine start | Seconds from asking for a rented machine to its first job, once per night |
| $ per song | Rented busy seconds times the hourly price, plus bytes moved times the bandwidth price |
| $ per night | For 40 songs, rented only while preparing, or kept on for 4 hours (our own assumption for a party) |
| Slowdown | Speed factor of the last timing song over the first; above 1 means the device slowed down, usually from heat |

When merged reports hold both a `local` and a rented row for a device, a line below the table compares the two (`compare`): how many times faster renting is, the seconds saved per song, the vocal SDR difference and a night's cost. It also says when the two places used different models (quality is then not comparable) or different audio.cpp builds (expected while no GPU image exists for the pinned v0.9.7).

Cost follows Vast.ai's billing: compute per second while the machine is active, bandwidth for every byte (https://docs.vast.ai/guides/reference/billing).

## Measured

Kept as a record of local prep before the move to the rented GPU. Our own first run, 2026-12-04, on a 4-core Intel Xeon at 2.1 GHz cloud machine with no GPU, using audio.cpp v0.9.7's prebuilt Linux program and HT-Demucs q8 (`local` only; the rented GPU side waits for PR 53):

| Songs | Time to stems | Speed factor |
| --- | --- | --- |
| "Avercage" by Embers, 242.6 s (jam-alt) | 319.9 s | 1.32 |
| "Baila" by Alfonso Lugo, 210.5 s (jam-alt) | 275.8 s | 1.31 |
| 8 MIR-1K clips, 6 to 11 s | 15.9 to 17.9 s each | |

Two things this shows. The speed factor of 1.31 is lower than the 1.85 recorded earlier on a similar machine with a self-built audio.cpp (`processor/README.md`), so the engine build matters and the test should name it. And every clip took about 16 s whatever its length, so roughly 15 s of each song is start-up (loading the model), which a rented GPU pays as well unless it keeps the engine loaded between songs. The clips matched the stored pitch-test stems at 132 to 137 dB, so the engine still gives the same result.
