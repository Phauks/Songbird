# Song suggestions

Songbird suggests songs in two separate ways (Trevor, 2026-12-03: they "could be separate things"):

- **You'd sing this well:** voice fit, worked out locally from Songbird's own data.
- **You might like this:** taste, from favorites, history, what the room sang tonight, and outside similarity and popularity data (Trevor, 2026-12-03: "we will likely need outside sources for similarity and popularity").

The research and reasoning are in the proposal doc: https://claude.ai/artifact/NZHcojcnEoLv9WAaAh1jSe . This file describes what is built. So far that is the voice-fit core in `src/lib/core/suggest/`, with no screens (screens wait for approved mockups).

## Voice fit

All three parts are pure TypeScript with Vitest tests. The rules and numbers are our own first guesses, kept in `VOICE_RULES` and `FIT_RULES` so they can be tuned after real nights.

1. **Song profile** (`song-profile.ts`). `songProfile(melody, parts?)` turns a song's `melody.json` notes into seconds of singing per whole MIDI note (A = 440 Hz, the song's tuning applied), seconds of long notes per note, the 5th to 95th percentile range, and the tessitura (duration-weighted median and middle 80%). Looking at where singing time piles up, not only the extremes, follows Titze's work on tessitura (https://www.vocology.utah.edu/_resources/documents/quantifying_tessitura_titze.pdf). With duet `parts` (time spans from the timed lyrics' `part`), it adds a line per part; lines for both count in both.
2. **Singer voice** (`singer-profile.ts`). `addPerformance(voice, performance)` books every note of a scored song: seconds asked and seconds sung in tune, at the octave the singer actually used (scoring folds octaves, the frames don't). A skipped note counts as asked and not hit, at the octave used most in the song. Evidence fades with a half-life of 182 days. `hitRates` smooths each note toward the singer's overall rate, fills gaps between heard notes, and lowers the rate by 0.6 per semitone beyond the highest or lowest note heard. `voiceFromRangeCheck` seeds a new singer from an optional range check.
3. **Fit** (`fit.ts`). `fitSong(voices, song)` predicts the share of the song sung in tune: each note's seconds times the singer's hit rate there. It tries every key shift up to `FIT_RULES.maxKeyShift` (4 for now, until the key and tempo work settles the limit), each with the singer an octave down, as written or an octave up, since scoring already counts octaves as in tune. Long notes above the singer's comfort band and each semitone of key change cost a little. For a duet both singers share one key (one backing track), each has their own octave, and the fit is the weaker singer's. The result carries the key to pre-set when the song is queued and a label: fits (0.6 or more), stretch (0.35 or more) or out of reach.

Songs nobody has processed get a labelled guess: `profileFromArtist` averages processed songs by the same artist, and `profileFromVoiceType` places a Wikidata voice type (P412, https://www.wikidata.org/wiki/Property:P412) in the middle of its typical range from Wikipedia's "Vocal range" (https://en.wikipedia.org/wiki/Vocal_range).

## Ports

In `src/lib/core/ports.ts`: `SongSuggester` (shelves), `SimilarityProvider` and `PopularityProvider` (taste, ListenBrainz planned first: no key, one call a second, User-Agent required, https://listenbrainz.readthedocs.io/en/latest/users/api/), and `VoicePriorProvider` (guesses for unprocessed songs).

## Not built yet

- Saving voices and song profiles (`DATA_DIR/singers/{id}/voice.json`, `DATA_DIR/songs/{id}/vocal-profile.json`) and calling `addPerformance` when a scored song ends.
- The ranking and shelves, once favorites and history land.
- The ListenBrainz and Wikidata adapters.
- Screens, after mockups are approved.
