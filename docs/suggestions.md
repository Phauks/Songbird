# Song suggestions

Songbird suggests songs in two separate ways (Trevor, 2026-12-03: they "could be separate things"):

- **You'd sing this well:** voice fit, worked out locally from Songbird's own data.
- **You might like this:** taste, from favorites, history, what the room sang tonight, and outside similarity and popularity data (Trevor, 2026-12-03: "we will likely need outside sources for similarity and popularity").

The research and reasoning are in the proposal doc: https://claude.ai/artifact/NZHcojcnEoLv9WAaAh1jSe . This file describes what is built: the core in `src/lib/core/suggest/`, the room's part in `relay/src/suggestions.ts` and `relay/src/suggest-sources.ts`, and the screens from the mockups Trevor approved on 2026-12-03 (https://claude.ai/artifact/D3zCYpz8CUBsxkfd3ic4qG).

## Voice fit

All three parts are pure TypeScript with Vitest tests. The rules and numbers are our own first guesses, kept in `VOICE_RULES` and `FIT_RULES` so they can be tuned after real nights.

1. **Song profile** (`song-profile.ts`). `songProfile(melody, parts?)` turns a song's `melody.json` notes into seconds of singing per whole MIDI note (A = 440 Hz, the song's tuning applied), seconds of long notes per note, the 5th to 95th percentile range, and the tessitura (duration-weighted median and middle 80%). Looking at where singing time piles up, not only the extremes, follows Titze's work on tessitura (https://www.vocology.utah.edu/_resources/documents/quantifying_tessitura_titze.pdf). With duet `parts` (time spans from the timed lyrics' `part`), it adds a line per part; lines for both count in both.
2. **Singer voice** (`singer-profile.ts`). `addPerformance(voice, performance)` books every note of a scored song: seconds asked and seconds sung in tune, at the octave the singer actually used (scoring folds octaves, the frames don't). A skipped note counts as asked and not hit, at the octave used most in the song. Evidence fades with a half-life of 182 days. `hitRates` smooths each note toward the singer's overall rate, fills gaps between heard notes, and lowers the rate by 0.6 per semitone beyond the highest or lowest note heard. `voiceFromRangeCheck` seeds a new singer from an optional range check.
3. **Fit** (`fit.ts`). `fitSong(voices, song)` predicts the share of the song sung in tune: each note's seconds times the singer's hit rate there. It tries every key shift up to `FIT_RULES.maxKeyShift` (4 for now, until the key and tempo work settles the limit), each with the singer an octave down, as written or an octave up, since scoring already counts octaves as in tune. Long notes above the singer's comfort band and each semitone of key change cost a little. For a duet both singers share one key (one backing track), each has their own octave, and the fit is the weaker singer's. The result carries the key to pre-set when the song is queued and a label: fits (0.6 or more), stretch (0.35 or more) or out of reach.

Songs nobody has processed get a labelled guess: `profileFromArtist` averages processed songs by the same artist, and `profileFromVoiceType` places a Wikidata voice type (P412, https://www.wikidata.org/wiki/Property:P412) in the middle of its typical range from Wikipedia's "Vocal range" (https://en.wikipedia.org/wiki/Vocal_range).

## Learning voices

When a scored song ends, `LiveScoring.finish` keeps each singer's frames (`takePerformances`), and the room adds them to that singer's voice (`voices.ts`, saved in the host's object, `relay/src/host.ts`). Singers are kept by name, folded like search text, so "Ana" and "ana " are one person. The optional range check on the phone (`range-check.ts`: a note counts once held steady for two seconds) seeds a voice before the first song; real singing is added on top. The host picks "This session only" (voices not heard for the library's session gap, six hours, are dropped) or "Between sessions", and can forget any singer. "Not for me" hides a song from that singer.

Song ranges are read from each prepared song's `melody.json` (`songProfile`), never made just for suggestions. They are kept in memory, since they are quick to work out again.

## The lists

`rank.ts` makes two lists that never share a song:

- **You'd sing these well**: songs whose fit is "fits", then "stretch", best fit first. A guessed range counts 0.9 of a measured one, so measured songs come first.
- **You might like**: ordered by taste only, with the fit as a badge. Reasons, strongest shown: hearted it (3), an artist they hearted or sang (2.5), similar to one of their artists (up to 2), sung in this session (1, plus 0.5 each time after), sang it before (1), popular this month (up to 1, by listeners on a log scale). The other reasons add a quarter of their weight. These weights are our own first guesses.

**Duet** uses both voices at one key (`fitSong` with two voices); each singer gets their own octave and is judged on their own part. The parts are the song's saved or default duet parts (`parts.ts`, the same split the stage and scoring use), turned into time spans with `spansFromRanges`; a song without timed lyrics is judged whole for both. Learning a voice in a duet only books the notes in that singer's part, so the other part never counts as missed. **The room** puts first the songs that fit the most of tonight's singers, each judged alone, and lists tonight's and popular songs.

Candidates are every song in favorites and history, tonight's queue, and outside songs: songs by artists similar to the singer's (or tonight's) top three artists, and this month's popular songs. Outside songs are found in the catalogue (Deezer, then MusicBrainz) before they are offered, so they can be queued and prepared like any other. Unprepared songs get a guessed range from prepared songs by the same artist, else from the artist's voice type on Wikidata, else "Range not known yet". A song's real range is known once it has been prepared for the queue; nothing is prepared only for suggestions ("Prepare ahead" was removed, Trevor 2026-12-10).

A song added from a suggestion can carry a key change (`QueueEntry.key`): the room's key moves to it when the song starts, and the next song without one goes back to as written. The largest key change offered defaults to 4 semitones (the host can pick none, 2, 4 or 6), and is never more than the room's Key and tempo settings allow (`key-tempo.ts`): with key change off there, songs are suggested as written, and a saved key is clamped the same way when the song starts.

## Outside sources

Behind the ports in `src/lib/core/ports.ts`; answers read in `sources.ts` (tested without the network), fetched in `relay/src/suggest-sources.ts`. Every host gets at most one request a second, answers are kept for a day, and only artist names, MusicBrainz IDs and song names are sent. Checked 2026-12-03:

| Port | Adapter | Source |
| --- | --- | --- |
| `SimilarityProvider` | `ListenBrainzSimilarity` | Artist MBID from MusicBrainz search (https://musicbrainz.org/doc/MusicBrainz_API/Search), similar artists from the ListenBrainz labs API (https://labs.api.listenbrainz.org/similar-artists, the same data LB Radio uses), top songs from ListenBrainz popularity (https://listenbrainz.readthedocs.io/en/latest/users/api/popularity.html). No token needed. LB Radio itself now answers 401 without a token, so it is not used. |
| `PopularityProvider` | `ListenBrainzPopularity` | Sitewide top recordings this month (https://listenbrainz.readthedocs.io/en/latest/users/api/statistics.html), read 100 at a time with `offset` and only as far as the longest list asked for needs, at most two per artist in each 100. The list answered nothing from offset 1,000 on (our own check, 2026-12-10). |
| `VoicePriorProvider` | `WikidataVoiceType` | Voice type, P412 (https://www.wikidata.org/wiki/Property:P412), found by MusicBrainz artist ID, P434, through the query service (https://query.wikidata.org/). With several types the middle one is used. |

Last.fm is not used: its API now needs a paid key and Trevor has none (Trevor, 2026-12-05: "remove last.fm api key, we don't have it"). Deezer's related artists are not used (its terms of 27 Oct 2026). All User-Agents name Songbird; `SONGBIRD_CONTACT` adds contact details, as MusicBrainz asks.

## Screens

- Phone **For you** tab (beside Search, Favorites and Sung before): Just me, Duet and The room; the two lists with fit badges; the range check offer for singers with no voice yet. Lists update by themselves as outside lookups finish or a song ends.
- Host **Discover**: "Suggested for the room" shows six songs, for everyone or for one singer; Show more opens the whole list on its own page. That page asks for 30 more songs per list each time its end comes near the screen (`SUGGEST_COUNTS`, `count` on the `suggest` message; Trevor, 2026-12-09: the list stopped at 15 and should load more at the bottom) and keeps the rows it already shows in place while it grows (`steadyOrder`, `src/lib/core/suggest/order.ts`). The answer says whether a longer list would hold more (`more`) and whether songs are still being looked up (`finding`), so the page shows rows to come only while some are.
- **How it fits you**: the singer's range, the song as written and at the suggested key or octave as bars, why it is suggested, and Add at the key, Add as written, Not for me.
- **Find your range**: the optional two-step range check. Pitch is found on the phone; only the two notes are sent.
- Admin **Suggestions** card: lists on or off, range check offer, largest key change, how long voices are kept, outside sources, and singers' voices with Forget. It is a card on the admin page like the others, rather than a page of its own as in the mockup, since the admin screen has no separate pages.

## Not built yet

- Groups of three or more on the Duet list (fit handles two voices).
