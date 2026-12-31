# Notes lane: words under the notes

The scrolling notes lane (the Music staff and Bars styles) shows a row of lyric words under the notes, each word under the notes it is sung on. The rules live in `src/lib/core/singing/lane.ts` (`LANE_VIEW`, `laneHasWords`, `placeLaneWords`, `laneWords`); `StaffLane.svelte` and `NotesLane.svelte` only draw what they return.

## Rules

- Each word starts exactly when it is sung. Nothing pushes a word to make room for the one before it.
- A word whose text needs more room than there is before the next word gets smaller, down to three quarters of the usual size (`LANE_WORD_MIN_SCALE`). If it still does not fit, its text is cut where the next word starts and fades out there. The full line is always in the lyrics below the lane.
- Every word stays on one row (Trevor, 2026-12-06: words moving between two rows felt strange).
- A wide lane shows 4 seconds (1.25 s before the playhead, 2.75 s after). A lane narrower than 720 px (on an upright Soundstage, 720 px as drawn on the screen) shows 5 seconds and has no row for words: the lyrics below it show them.

Trevor picked this design on 2026-12-11 and approved its mockup ([desktop and upright, today and new](https://claude.ai/artifact/RUhPfBSSWsvmVm3JTG9yPW)).

## Why (our own measurements, 2026-12-11)

Full report with method and sources: [Notes lane accuracy](https://claude.ai/artifact/TCNWPgz68xy2CqBjrTnsgo). In short, on 43 MUSDB18 songs with hand-marked word times (11,738 words; marks from Zenodo record 15547046), prepared by the worker-dev bundle on a rented RTX 3060:

- Our word times put 71.9% of words under their own note (the hand marks themselves: 83.6%). Word timing starts 0.04 s before the voice on average, so it is not late.
- The old row pushed each word right until the previous word's text ended, and the push carried on from line to line. As drawn, only 42.0% of words sat under their own note on a 1,300 px lane (a 1,920 px screen), 27.9% on a 975 px lane (a 1,440 px laptop) and 8.1% on a 360 px lane.
- Snapping words to the nearest note start made things worse (63.7% to 70.8%), so words keep their own times.
- With words at their own times, every lane width draws 71.9% of words under their own note. With 4 seconds on a 1,300 px lane, 80.6% of words show at full size, 8.0% smaller and 11.4% cut (a cut word shows a median of 67% of its text at the smallest size). On a 975 px lane at 4 seconds: 68.0% full size, 12.6% smaller, 19.4% cut.
- On a 360 px lane, 5 seconds leave 63 px a second, too little for words: today's row drew words a median of 6.3 seconds late there, which is why that lane has no words row.
