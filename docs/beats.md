# Beats and bar lines

Skipping an intro, trimming a break, ending early and the faded ending all cut the song and join two places with a short crossfade (`src/lib/core/playback/trim.ts`). A cut sounds tight when both ends sit on bar lines, because the beat carries on through the joint. Without beats, a cut lands wherever the gap is and is covered by a 1.5 s fade.

## What runs

- `songbird-processor beats --package DIR` (`processor/src/beats.rs`) adds up the stems, mixes them to mono and runs **Beat This!** (Foscarin, Schlüter and Widmer, ISMIR 2024, https://arxiv.org/pdf/2407.21658) through its pure-Rust port, the `beat-this` crate 1.1.0 (MIT, https://crates.io/crates/beat-this). It runs on the `rten` runtime, so there is no C++, Python or system library. It writes `beats.json` (beats, bar starts, tempo) beside the stems. The output is cached by the tracker's tag, so a new model redoes it.
- The models are the paper's own weights (MIT, https://github.com/CPJKU/beat_this#license), converted to ONNX by the crate's author: `final0` (83 MB, default) and `small1` (10 MB, `--size small`), plus a 270 KB log-mel front end. They are pinned by URL and sha256 in `beats.rs` and downloaded into the models folder the first time.
- The worker runs it among the extras, after separation (`processor/src/jobs.rs`), for every song (no switch since Trevor's 2026-12-05 "Remove 13, keep 5"); a song with no steady beat gets plain fades. A failure is a warning and the song still plays.
- The room builds each song's map from its sung lines (the timed lyrics, else the melody) and `beats.json` (`songMapOf` in `trim.ts`, `relay/src/song-data.ts`). The map is read again once a song's prep finishes.
- The host can still turn bar lines off for cuts ("Land cuts on bar lines", `TrimSettings.snapToBars`). Then cuts use plain times, the same as a song with no beats.

## Measured

Our own measurement, 2026-12-04, on a 4-core Intel Xeon at 2.1 GHz cloud machine with no GPU. Release build. Run it again with `bun scripts/beat-eval.ts` (instructions at the top of the script).

**Test set.** 200 clips of 30 s from GTZAN (https://huggingface.co/datasets/marsyas/gtzan): the first 25 of each of pop, rock, country, disco, hip-hop, reggae, metal and blues. The beats and bar starts were marked by hand by Marchand and Peeters (https://github.com/TempoBeatDownbeat/gtzan_tempo_beat). Beat This! was trained on everything except GTZAN (https://github.com/CPJKU/beat_this#available-models), so these clips are new to it.

**Scores.** The F-measure with a ±70 ms window, the usual beat tracking score (mir_eval, https://craffel.github.io/mir_eval/#module-mir_eval.beat). "Bar lines found" is our own measure for trims: the share of marked bar starts that have a tracked bar start within 70 ms.

| Genre | Beats F (full) | Bars F (full) | Bar lines found (full) | Beats F (small) | Bars F (small) |
| --- | --- | --- | --- | --- | --- |
| Pop | 96.0% | 95.1% | 95.2% | 94.8% | 92.8% |
| Rock | 88.4% | 70.5% | 73.8% | 85.8% | 69.4% |
| Country | 94.5% | 93.2% | 96.0% | 93.5% | 91.6% |
| Disco | 96.3% | 90.5% | 90.8% | 96.6% | 92.5% |
| Hip-hop | 98.3% | 93.0% | 97.7% | 98.5% | 85.9% |
| Reggae | 94.1% | 53.2% | 56.7% | 94.0% | 55.7% |
| Metal | 71.5% | 61.5% | 70.3% | 71.9% | 56.6% |
| Blues | 81.4% | 49.0% | 66.5% | 78.4% | 43.6% |
| **All 200** | **90.1%** | **75.7%** | **80.9%** | **89.2%** | **73.5%** |

The overall figures match what others report for this model on all of GTZAN: 89.1% for beats and 78.3% for bar starts (as scored in the AlignBeat paper, https://arxiv.org/pdf/2510.14391).

**Speed and memory.**

| Run | Full model | Small model |
| --- | --- | --- |
| 4-minute file (decode included) | 11.2 s | 7.2 s |
| 4-minute stem package (4 stems read and added up) | 12.5 s | |
| One 30 s clip (process start and model load included) | 2.6 s | 1.5 s |
| Peak memory, 4-minute song | about 590 MB | about 520 MB |

Separating the same song takes about 7.5 minutes on this machine (`processor/README.md`), so beats add about 3% to song prep. The memory is mostly the model at work, not the song.

**Processor use, corrected 2026-12-11.** We first read a run with `RAYON_NUM_THREADS=1` (11.7 s) as "about one core". That was wrong: the model runs on rten, which keeps its own threads, one per physical core of the machine, and does not read that setting (`rten::thread_pool`, https://docs.rs/rten/0.24.0/rten/fn.thread_pool.html: "a thread count based on the number of physical rather than logical cores", changed with `RTEN_NUM_THREADS`). On a rented machine that lends 13.44 cores of a 28-core host, the same 4 min 23 s song took 47.9 s on 1 thread, 30.0 s on 2, 22.2 s on 4, 18.5 s on 8, 16.6 s on 16 and 17.2 s on the 28 it starts by default, where it used 160 seconds of processor time for work that needs 48 (our own measurement, 2026-12-11, RTX 3060 machine with a Xeon E5-2680 v4; raw logs kept outside this repository, `prep-parallel/run1/`). More threads inside one model run help little, so the worker now runs the song's 30-second pieces at once with one thread each (`analyze_pieces_at_once` in `processor/src/beats.rs`): 14.0 to 15.3 s became 6.6 to 8.9 s on two RTX 3060 machines, with the same beats. It also tracks a song's beats from its download while the GPU separates, not from the sum of the stems afterwards (`beats_for_download`); the timings and how the two compare are in [rented-gpu.md](rented-gpu.md), "The steps after separation".

## What the numbers mean for trims

This section is our own reasoning, not a measurement.

- **Pop, country, disco and hip-hop:** beats and bar lines are right more than 90% of the time. These are most karaoke songs, so cuts there should land on the beat and on the "one".
- **When the bar start is wrong, the cut still keeps the beat.** A cut leaves from one tracked bar start and lands on another. If the tracker puts every bar start on the wrong beat of the bar (most of the errors in reggae and blues, where people also disagree about the "one"), both ends are off by the same amount. The beat then carries on through the joint, and only the lead-in starts a beat or two early or late. A cut only sounds off when the beats themselves are wrong, about 1 time in 10 overall and more in metal.
- **Fallback:** a song with fewer than 2 bar starts or 3 beats gets none in its map (`songMapOf`), and cuts use plain times and a 1.5 s fade, as before.

## Options considered

| Option | Why not first |
| --- | --- |
| Beat This! through `beat-this` (chosen) | |
| Our own onset envelope with Ellis's dynamic-programming tracker (Ellis 2007, https://doi.org/10.1080/09298210701653344) | Finds beats but not bar starts, and cuts need bars. It could still help a song where Beat This! finds no bars. |
| madmom | Python, and its models are CC BY-NC-SA 4.0 (https://github.com/CPJKU/madmom#license) |
| aubio | C, GPL-3.0 (https://github.com/aubio/aubio), beats only |
| Essentia | C++, AGPL-3.0 (https://essentia.upf.edu/licensing_information.html) |
| beat_this_cpp | C++ port of the same model (https://github.com/mosynthkey/beat_this_cpp) |

## Shorter songs drop repeated choruses

A song set to Shorter, or to an "Up to" length, also drops a chorus or verse that is sung three or more times, keeping the first and the last time (`repeatsToDrop` and `repeatCuts` in `trim.ts`). This is our own rule, so the song still ends on its final chorus. The host can turn it off in the admin Trim settings card ("Shorter songs drop repeated choruses", `TrimSettings.dropRepeats`, default on).

- **Finding repeats** uses the timed lyrics only. Each line's words are simplified (lower case, letters and digits of any script), and two lines match when at least 80% of their words do. A run of at least 2 lines and 8 seconds that matches an earlier run is a repeat (`repeatsOf`). Lines with no words, as in a song timed from its melody, never match, so nothing is dropped there. The 80%, 2 lines and 8 s are our own starting guesses.
- **Cuts** leave from a bar line before the repeat's first line and land the same number of bars before the line after it. The bar and the beat therefore carry on through the joint, and the music under the lead-in matches. Fewer bars are used where a line ends too close. A repeat that cannot be cut cleanly is kept.
- **Checked on 10 well-known songs**, using LRCLIB's line-synced lyrics (https://lrclib.net) with line ends estimated from word counts (our own check, 2026-12-04). It dropped 1 or 2 repeats in 6 songs, saving 18 to 49 s each: Someone Like You, Shake It Off, Livin' On A Prayer, I Will Survive, Africa and I Wanna Dance with Somebody. It dropped nothing in the 4 songs with only two choruses (Don't Stop Believin', Mr. Brightside, Dancing Queen) or with none (Bohemian Rhapsody).

## Not done yet

- A switch on the admin screen for the `beats` prep step. It works through the prep settings API now; on screen it needs a mockup first.
- Songs in 3/4 or odd meters were not measured separately. GTZAN is mostly 4/4.
