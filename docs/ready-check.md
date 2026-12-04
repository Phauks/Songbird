# Ready to host?

A short check, opened from Help, of the device the host uses and the host's account before guests arrive. It replaces Device check, which measured a desktop computer's processor, memory and disk for song prep. All song prep now runs on a rented GPU (Trevor, 2026-12-04: "we have moved to total rental") and Songbird runs in the browser (Trevor, 2026-12-04: "Yes, browser only"), so the host's own hardware no longer decides whether a room works. The layout is the mockup Trevor approved on 2026-12-04 (https://claude.ai/artifact/Cnc3HW81NJ4zMgAhaxXDTp).

## The four parts

- **Sound from this device.** Plays the built-in test tune (`src/lib/core/checks/test-clip.ts`, made in code so no recording needs a licence) again and again until the host answers "I hear it" or "No sound". Songs play from the Soundstage, so the ready text asks the host to check the sound there too.
- **Microphone.** Asks the browser for a mic, then shows the input in use (the host can pick another), a level bar and "It moves" or "It doesn't move". The level is the RMS in decibels, -60 dBFS to 0 (`micLevel`). Guests can sing into their own devices, so a device with no mic is "Not set up", not a problem.
- **Connection to the room.** Asks the room three times through the relay (`GET /api/problems`) and shows the fastest answer. Above 800 ms (our own choice) the host is told songs and taps can lag.
- **Rented GPU.** Reads `GET /api/gpu` (signed in, the key accepted, credit) and `GET /api/gpu/offers` (machines for rent at the host's price). Credit under $1 (our own choice) is shown as something to fix. "Open Rented GPU" opens the Rented GPU card.

Nothing is saved and nothing is rented; the check spends no money.

## Where things are

- Rules: `src/lib/core/checks/ready.ts` (tested in `ready.test.ts`).
- The page's side (sound, mic, timing, account): `src/lib/client/ready-check.svelte.ts`.
- The screen: `src/lib/ui/ReadyCheck.svelte`, opened from `HelpView.svelte`.

"Diagnostics" stays the name of the Help export (`/api/diagnostics`).
