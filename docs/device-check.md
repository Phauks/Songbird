# Device check

Trevor, 2026-12-04: "a screen ... within the app that can run a diagnostic to see how the hardware on the device it's running on works, and stats relating to its processing for the various items, built in such a way that it's modular and we can expand over time ... in particular for our voice removal and audio stuff." The layout is the approved mockup (`songbird/screens/phone-lab/device-check.png` in the project files, approved 2026-12-04). "Diagnostics" stays the name of the Help export.

Open it from **Help › Device check** on the host screen.

All song prep runs on a rented GPU (Trevor, 2026-12-04: "we are not doing local separation. we have moved to total rental."), so Device check no longer times prep steps on this computer. It checks what the rental needs instead: the account, machines for rent within the host's limits, and the program a machine runs. No check rents a machine or spends money.

## How it is built

- Each check is a module: a `DeviceCheck` in `src/lib/core/checks/` with an id, an area (song prep, stage, mics and guests, speed tests), a cost (`instant`, `quick`, `long`), the platforms it runs on, and `run()`. `run()` returns a verdict (`ready`, `slow`, `cloud`, `not-here`, `not-set-up`, `failed`) and facts as codes and numbers, never sentences, so the screen words them in its own language (`src/lib/client/device-check-words.ts`).
- `runChecks` runs them one at a time. A check that throws is `failed` with its message; Stop marks the rest as stopped.
- Checks reach the device only through the `DeviceProbe` port (`src/lib/core/ports.ts`): hardware, set-up (relay and rented GPU account), machines for rent, and whether the GPU program is published. On a laptop or Box that is `BoxDeviceProbe` (`box/device-probe.ts`); on a phone it will be the phone app's Rust commands.
- Two checks test the screen itself and run in the page (`src/lib/ui/device-check/screen-checks.ts`): stage visuals (frames a second drawing a shader look, and the graphics name the browser reports) and key and tempo (the Signalsmith stretcher rendering a test clip up two semitones, offline; the clip is made by `checks/test-clip.ts`, so no recording needs a licence). Their results are sent back and saved with the rest.
- The room server keeps the latest result of each check in `<data>/device-check.json` (`box/device-check-api.ts`); results of checks this version no longer has, such as the old local prep timings, are dropped when read. **Save results** downloads them with the hardware facts; nothing is sent anywhere.

### Adding a check

1. Write the module in `src/lib/core/checks/` and a Vitest test for its rules.
2. Add it to `ALL_CHECKS` in `checks/index.ts` (or to `SCREEN_CHECKS` and `SCREEN_CHECK_IDS` if it tests the page).
3. Add its name and the words for any new fact code to `messages/en.json` and `device-check-words.ts`.

## What each check looks at

| Check | Area | Shown as |
| --- | --- | --- |
| Hardware | the device card | always: processor, cores, memory, free memory, free space and system; the Graphics line comes from the stage visuals check |
| Rented GPU account | song prep | Online when a key is kept, with the balance when the provider reported it; Not set up with no key; Did not work when the provider refused the key |
| GPUs for rent within your limits | song prep | Online with the number of offers and the cheapest GPU and hourly price (storage included, `hourlyCost`); Did not work when none fit the price limit; Not set up without a key. Asking for offers costs nothing |
| Songbird's GPU program | song prep | Ready when the worker program for this app version is published (its release `.sha256` file answers, or `SONGBIRD_GPU_WORKER_URL` and `SONGBIRD_GPU_WORKER_SHA256` are set); Did not work otherwise, since a rented machine would have nothing to run |
| Guests joining from anywhere | mics and guests | Online when the Songbird relay answers; turned off shows Not set up |
| Stage visuals | stage | Ready when a shader look draws at 50 frames a second or more (our own line; the stage already drops to plainer looks when frames fall) |
| Key and tempo, live | stage | Ready when the stretcher runs at least 4 times faster than the song plays (our own margin: the stage runs two stretchers) |

## Speed tests

Empty for now. Our plan: once the GPU program prepares whole songs, a speed test rents a machine with the host's go-ahead and times one song from start to stems, as the comparison test does (docs/benchmark.md). Measured so far by the rented GPU thread (2026-12-04): an RTX 3060 Ti at $0.072 an hour was running 16 to 22 s after renting when the image was cached (3 min 19 s the first time), and first stems came back 79 s after renting.

Still to come: mics through the speakers (the native monitor's measured delay), the rented speed test above, and the phone version.
