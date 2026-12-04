# Device check

Trevor, 2026-12-04: "a screen ... within the app that can run a diagnostic to see how the hardware on the device it's running on works, and stats relating to its processing for the various items, built in such a way that it's modular and we can expand over time ... in particular for our voice removal and audio stuff." The layout is the approved mockup (`songbird/screens/phone-lab/device-check.png` in the project files, approved 2026-12-04). "Diagnostics" stays the name of the Help export.

Open it from **Help › Device check** on the host screen.

## How it is built

- Each check is a module: a `DeviceCheck` in `src/lib/core/checks/` with an id, an area (song prep, stage, mics and guests, speed tests), a cost (`instant`, `quick`, `long`), the platforms it runs on, and `run()`. `run()` returns a verdict (`ready`, `slow`, `cloud`, `not-here`, `not-set-up`, `failed`) and facts as codes and numbers, never sentences, so the screen words them in its own language (`src/lib/client/device-check-words.ts`).
- `runChecks` runs them one at a time, because they share the processor and running them together would skew the times. A check that throws is `failed` with its message; Stop marks the rest as stopped.
- Checks reach the device only through the `DeviceProbe` port (`src/lib/core/ports.ts`). On a laptop or Box that is `BoxDeviceProbe` (`box/device-probe.ts`); on a phone it will be the phone app's Rust commands.
- Two checks test the screen itself and run in the page (`src/lib/ui/device-check/screen-checks.ts`): stage visuals (frames a second drawing a shader look) and key and tempo (the Signalsmith stretcher rendering a test clip up two semitones, offline). Their results are sent back and saved with the rest.
- The room server keeps the latest result of each check in `<data>/device-check.json` (`box/device-check-api.ts`). **Save results** downloads them with the hardware facts; nothing is sent anywhere.

### Adding a check

1. Write the module in `src/lib/core/checks/` and a Vitest test for its rules.
2. Add it to `ALL_CHECKS` in `checks/index.ts` (or to `SCREEN_CHECKS` and `SCREEN_CHECK_IDS` if it tests the page).
3. Add its name and the words for any new fact code to `messages/en.json` and `device-check-words.ts`.

## How prep steps are timed

Every prep check runs the same program song prep runs, on a test clip Songbird makes itself (`checks/test-clip.ts`: a chord, a bass line, a sung-like tone with vibrato and a kick, so no recording needs a licence). Our own reasoning: these models do the same amount of work per second of audio whatever it sounds like, so a made-up clip times them fairly. Word timing is the exception that may differ on real singing.

- A quick check times two clips, 8 and 16 seconds, and splits the time into a fixed start-up (loading the model) and work per second of audio: the line through both points (`fitTiming`, our own method). The time shown is start-up plus that work for a 4-minute song (`scaleToSong`).
- The **Vocal removal on a whole song** speed test separates one 4-minute clip in a single run, start-up included, so its time is measured, not scaled.
- A step is **Slow** when a song takes longer to prepare than to play, since a queue that keeps moving then outruns prep (our own rule).
- The clips are separated into `<tmp>/songbird-device-check/` and reused by the beats, melody and even volume checks, so only vocal removal is timed twice.
- After a run, the vocal removal speed is song prep's first guess for its progress bar, until a real song has been separated on this computer (`SongPrep.seedSpeed`).

Measured here (2026-12-04, a 4-core cloud Xeon, audio.cpp v0.9.7 on the CPU): the quick vocal removal check said about 11 s to start and 4 min 31 s for a 4-minute song; the whole-song speed test then took 6 min 25 s. So on this machine the quick check guessed about 30% low (our own reading: a long clip may run slower per second than two short ones, and a shared cloud CPU varies; the comparison test, docs/benchmark.md, measured 1.31 seconds of work per second on real songs here). Both say Slow. Treat the quick time as a floor until the phone and laptop runs show whether the gap holds; if it does, the quick check should scale by it. Melody took about 5 s and even volume about 2 s a song.

## What each check looks at

| Check | Area | Ready when |
| --- | --- | --- |
| Hardware | the device card | always: processor, cores, memory, free memory, free space, system, graphics chip and the backend audio.cpp would use |
| Vocal removal, word timing, beats and bars, melody, even volume | song prep | the step's program (and model) is installed; Slow when a 4-minute song takes over 4 minutes |
| Song downloads | song prep | the downloader (yt-dlp) answers `--version` |
| Rented GPU | song prep | turned on with a key kept (shown as Online) |
| Guests joining from anywhere | mics and guests | the Songbird relay answers (shown as Online); turned off shows Not set up |
| Stage visuals | stage | a shader look draws at 50 frames a second or more (our own line; the stage already drops to plainer looks when frames fall) |
| Key and tempo, live | stage | the stretcher runs at least 4 times faster than the song plays (our own margin: the stage runs two stretchers) |

Still to come: mics through the speakers (the native monitor's measured delay), a test song download, the here-or-rented-GPU comparison as a speed test (its screen's mockup is waiting for approval), and the phone version.
