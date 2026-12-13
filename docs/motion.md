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

## Checking an animation

- `bun run test` runs `motion.test.ts`.
- To see frames, open the page in the Chromium that Playwright drives, pause every animation with
  `document.getAnimations()` and set each one's `currentTime`
  ([MDN](https://developer.mozilla.org/en-US/docs/Web/API/Document/getAnimations)), then take a
  screenshot. That gives exact frames at any time, for mockups and for review.
