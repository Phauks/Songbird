# Motion

How Songbird animates, starting with the logo. Read this before adding or changing any animation.

## How animations are made

Animations are SVG shapes and CSS keyframes inside Svelte parts, with no animation library and
no video. Trevor chose this on 2026-12-12 over Rive, Lottie, GSAP and a video model on a rented GPU.
Our reasons:

- The logo is already SVG, so it stays sharp at every size and follows the colour tokens.
- Nothing new to install or licence. GSAP's licence is Webflow's own and can change at any time
  ([GSAP licence](https://gsap.com/community/standard-license/)), so it is not on our allow-list
  ([licenses.md](licenses.md)).
- Rive and Lottie animations are drawn by hand in their own editors and played by an added player
  ([Rive runtimes](https://rive.app/docs/runtimes), [dotLottie](https://github.com/LottieFiles/dotlottie-web)).
- Video models make pixel video, which blurs at bar size and cannot follow reduced motion.
- Every frame is text, so it can be checked by a test and reviewed in a pull request.

## Rules

1. **No flashing.** Brightness may fade up or down, but never back and forth more than once in any
   second, and the Songbird name only ever brightens. Nothing is timed to the beat. This is
   stricter than WCAG 2.3.1, which allows three flashes a second
   ([W3C](https://www.w3.org/WAI/WCAG22/Understanding/three-flashes-or-below-threshold.html)),
   because people stare at the Soundstage (Trevor, 2026-12-04). `src/lib/brand/motion.test.ts`
   reads the logo's keyframes and fails if one breaks this.
2. **Calm while people sing.** Nothing moves near the lyrics while a song plays. The logo animates
   when a screen opens or when the room is out of reach, never during a song.
3. **Once, then still.** Each look plays once and ends in a still pose. No loops.
4. **Reduced motion.** When the device asks for reduced motion, or the Soundstage's Motion setting
   says Reduce, each animation shows its last frame at once (`still` on `Logo`).
5. **Bars stay still.** The logo in the host and guest bars never moves. Only the Soundstage bar
   animates, once, when it opens.
6. **Wings grow from the stem.** The mic stem is the bird's body, so its wings open from the stem
   just under the gold ring, never from the head (Trevor, 2026-12-12). At rest the logo has no wing.
7. **Mockup first.** Every new animation is shown to Trevor as live previews on a desktop and a
   phone screen before it is built.

## The logo's looks

Trevor picked these on 2026-12-12 from the live previews at
https://claude.ai/artifact/SUdGesbowhKUXTfPuqkZKv. They are the `motion` values of
`src/lib/brand/Logo.svelte`; the extra shapes (wings, beak halves, notes) are `MARK_MOTION` in
`src/lib/brand/mark.ts`.

| Look | `motion` | Where | What happens | Length |
| --- | --- | --- | --- | --- |
| Fly in | `fly-in` | Soundstage logo bar, when it opens | The bird flies in on a gentle curve with both wings beating, lands and folds its wings, then "Song" and "bird" fade up to a full glow. | About 3.5 s |
| Hello | `hello` | Join page, above the name box | The head tips back, the beak sings twice, a wing beats twice from the stem and two notes float up and fade. | About 2.6 s |
| Rest | `rest` | Songbird isn't on right now, and Removed from the room | The head lowers and the eye closes, then the bird stays asleep. | About 1.7 s |

The neon flicker the Soundstage used before is gone: it blinked "bird" off and on twice within
half a second, every 11 seconds, which the test above now rejects.

## Lyric lines moving up

When the singer reaches the next line, the Soundstage's lyric lines move up one place with
"Even glide", which Trevor picked on 2026-12-13 from the live previews at
https://claude.ai/artifact/3J9uTVNk3KQcdSLRJaKRao. Every line moves together over 600 ms on one
curve that starts and ends gently (`cubic-bezier(0.4, 0, 0.2, 1)`), and the line leaving and the
line coming in rise the same step as the lines that stay, so the column moves as one. The rule is
`src/lib/core/stage/glide.ts`; `src/lib/ui/LyricsView.svelte` draws it.

It replaced a 450 ms curve that started fast (`cubic-bezier(0.33, 1, 0.68, 1)`): it moved a line
about a tenth of the way in the first frame and half the way in the first 90 ms, while the line
leaving rose 24 px in 270 ms and the new line rose 24 px. Our own analysis is that the parts moving
different distances at different speeds is what Trevor saw as not smooth ("animation when lyrics
shift up, it doesn't feel smooth", 2026-12-13).

Every move is a transform and opacity animation, which the browser can run without the page's
main thread (https://developer.chrome.com/docs/lighthouse/performance/non-composited-animations).
The line leaving and the line coming in are two-frame animations on the same curve, started in the
same frame as the others once their step is measured. Our own measurements (headless Chromium,
software compositing, Chrome's frame reports over five line changes on a demo song): no frame of
the glide dropped at normal speed or with the processor slowed 4 times, and 0.3 a second slowed 6
times (the 450 ms glide dropped 0.9 and 2.1). On a slowed processor some frames still show the
glide with the word colours a frame late; about half of those come from the colour fade of each
word as a line becomes current or is sung.

## Smooth frames everywhere

Trevor asked for one framework so frame drop fixes reach every part of the app (2026-12-13: "Is
there some centralized framework we can use so frame drop improvements occur in all parts of the
app?"). The pieces:

- **One frame loop.** Anything that moves or redraws each frame is a job in
  `src/lib/client/frame-loop.ts` (`everyFrame`, `nextFrame`), never its own
  `requestAnimationFrame`; `bun run lint` refuses a new one. Each frame runs every job's layout reads,
  then every job's writes, and Svelte updates the page once after them. Jobs marked `extra`
  (meters, waves, background looks) wait while frames run behind, at most 100 ms
  (`src/lib/core/stage/frame-budget.ts`).
- **Transforms and opacity only.** A move that changes width, height, top or left lays the page out
  again on every frame of the move, on the main thread; transforms and opacity can run without it
  (https://developer.chrome.com/docs/lighthouse/performance/non-composited-animations). Progress
  bars use the kit's `Fill` part, and other moves use `src/lib/ui/kit/motion.ts`. The one move
  left that changes a size is the side menu collapsing, since its contents really change width.
- **Steady values.** A value worked out from the song clock every frame is a new object each
  time, and Svelte runs again everything that reads it. `keeper()` in `src/lib/core/stage/steady.ts`
  hands back the old object, or its old parts, wherever nothing changed, so only real changes
  update the page. Work that only changes with the song (its gaps, its note runs) is worked out once.
- **Move a whole row, not each item.** The notes lane's notes, bar lines and words sit on one track
  at their places in song seconds, and the track moves by one transform a frame (StaffLane.svelte,
  and the bars style in NotesLane.svelte). The bars style's height range stops easing once it is
  within a hundredth of a semitone (`RANGE_SNAP` in lane.ts), so its notes stop moving up and down.
- **A frame test.** See "Checking frames" below.

## Nothing jumps while a page loads

Trevor saw a Cumulative Layout Shift of 0.12 in Chrome's DevTools (2026-12-14); web.dev counts 0.1
or less as good (https://web.dev/articles/cls). A layout shift is a part of the page that was
already drawn moving because something before it changed size. Our own measurements (headless
Chromium, the Layout Instability API, 2026-12-14) found these causes, now fixed:

- **A saved device choice read after the first frame.** The collapsed side menu was read in
  `onMount`, so the menu drew whole, then shrank and moved the whole page left: 0.35 on a 1600x900
  screen. The app runs only in the browser (`src/routes/+layout.ts`), so read such choices while the
  component is made, before the first frame (`HostMenu.svelte`, `hostPlace.load()`).
- **Parts that come with the room pushing down what drew first.** The guest page showed Discover
  while the room connected, then put the mic card and For you above it (0.15 on a 412x771 screen);
  now nothing shows under the search bar until the room answers. The screen pairing page (`/show`)
  drew its title in the middle, then the code pushed it up (0.16); now the code, its note and the QR
  are drawn unseen with a stand-in code until the real one comes.
- **Buttons that come later in a title row.** A row whose buttons come with the room keeps their
  height from the start (`min-height: var(--tap)`), as on the Queue and For you titles.

When something comes later, keep its place from the start (`visibility: hidden` with stand-in
content of the same size), or wait and draw it together with what it would push.

## Checking an animation

- `bun run test` runs `motion.test.ts`.
- To see frames, open the page in the Chromium that Playwright drives, pause every animation with
  `document.getAnimations()` and set each one's `currentTime`
  ([MDN](https://developer.mozilla.org/en-US/docs/Web/API/Document/getAnimations)), then take a
  screenshot. That gives exact frames at any time, for mockups and for review.

## Checking frames

`bun run frames` (scripts/frame-check.ts) plays the demo song on the Soundstage in headless
Chromium with the processor slowed 4x by Chrome's own throttling
([Emulation.setCPUThrottlingRate](https://chromedevtools.github.io/devtools-protocol/tot/Emulation/#method-setCPUThrottlingRate)),
records a Chrome trace for 30 seconds and counts every frame Chrome meant to show
(scripts/frame-report.ts reads its `PipelineReporter` events). It fails when more than 1 frame a
second is dropped while the lyric lines glide, or more than 4 a second at other times. CI runs it
on every pull request, after the pages are built.

Run it yourself after `bun run build` (it starts the relay with `wrangler dev` on port 8787), once
Chromium is installed with `bunx playwright-core install --only-shell chromium`. Settings:
`FRAMES_SLOW` (default 4), `FRAMES_SECONDS` (default 30), `FRAMES_BASE` to use a relay that is
already running, `CHROMIUM_PATH` for another Chromium, and `FRAMES_TRACE=file.json` to keep the
trace for the Performance panel in Chrome's developer tools.

Own measurements, three runs at 4x slower (2026-12-13): 0 dropped frames during the glide and 0.3
to 0.6 a second at other times. At 12x slower it read 1.7 and 15.8 a second and failed. A test
machine draws in software, not on a graphics chip, so these numbers only compare one version of
Songbird with another; a real device can do better or worse.

## Where the Soundstage's time goes

Own measurements, headless Chromium, CPU 4x slower, demo song, share of the main thread while a
song plays (2026-12-14). Each part was measured by hiding it.

| Change | Main thread busy |
| --- | --- |
| Before | 67 to 70% |
| Album glow drawn on an eighth-size canvas 4 times a second, not a quarter-size one 10 times | 54 to 56% |
| Steady values and per-song work done once | 52 to 55% |
| Staff lane moved as one track | 42 to 45% |

The bars lane style went from 73 to 76% to 55 to 65% (the track, and its height range settling).
It still costs more than the staff while its range eases after each new phrase, since every note
moves up or down then.

What is left: the lyrics take about 8 points, of which the word wipe is about 3 (the plain word
highlight costs that much less), and the page's own work from the song clock about 12. Messages
from the room are not a cost while a song plays: a few small ones, each handled in under 5 ms
even at 12x slower.

## Frame reports from real devices

The test machine draws in software, so only a real device shows how Songbird runs on it. Every
screen that joins a room (Soundstage, host screen, guest screen) counts its frames in the shared
frame loop and, in Chromium browsers, watches Long Animation Frames, which name the script behind
each frame longer than 50 ms
([Chrome docs](https://developer.chrome.com/docs/web-platform/long-animation-frames)). Once a minute,
if at least 1% of frames dropped or one frame took 100 ms or more, it sends a short report to the
room's log (`src/lib/core/stage/frame-health.ts`, `src/lib/client/frame-report.ts`). The host gets
it in the diagnostics file (Settings, Help, Export diagnostics), as `frames` lines such as:

    {"area":"frames","msg":"Soundstage","detail":"{\"seconds\":60,\"frames\":1332,\"dropped\":2205,\"refreshMs\":16.6,\"worstGapMs\":883,\"longFrames\":88,\"longestMs\":823,\"slowScript\":\"DOMWebSocket.onmessage (EB-oUEGd.js) 732 ms\"}"}

That line is from the test machine at 12x slower (own measurement, 2026-12-13). Nothing leaves the
room: the log is the room's own and is deleted with it (relay/src/room-log.ts).
