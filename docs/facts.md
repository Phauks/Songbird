# Song facts

Facts about the song on the TV and on phones, like a music TV channel's pop-up facts. Phase 1 of the plan Trevor approved on 2026-12-03 (proposal and mockups in the project thread "Research song facts ticker").

## Where facts show

| Place | What it shows | Setting |
| --- | --- | --- |
| Stage fact strip | One fact at a time under the lyrics, with its source and a position marker | `facts.strip`: off, song intros (first 30 seconds), whole song |
| Between songs | Three fact cards for the next song under "you're up next" | `facts.betweenSongs` |
| Facts channel | Facts from songs already saved, when the queue is empty | `facts.idleChannel` |
| Phone, "About this song" | Every fact for the song playing, with links to each source and its license | `facts.phone` |
| Admin, "Song facts" | All of the above, the interval, the sources, and Hide for any wrong fact | admin only |

"Song intros" means the first 30 seconds (`INTRO_SECONDS`) until lyric timing can find instrumental breaks. A new fact shows every 30, 60, 90 (default) or 120 seconds; `factAt` picks it from the clock, so screens agree without extra messages.

## Sources (phase 1)

All three need no key. They run in this order, each passing on the ids it found (`SongIds`), behind the `FactsProvider` port in `src/lib/core/ports.ts`.

| Source | What it gives | Limits we keep | License |
| --- | --- | --- | --- |
| MusicBrainz | Finds the recording (ISRC, then length match), the work, writers, first release, and the work's Wikidata link | 1 request a second, with a User-Agent naming the app and a contact ([MusicBrainz rate limiting](https://musicbrainz.org/doc/MusicBrainz_API/Rate_Limiting)) | Core data CC0 ([MusicBrainz license](https://musicbrainz.org/doc/About/Data_License)) |
| Wikipedia | The opening sentences of the song's article | Gap of 400 ms; one retry on 429 or 503, honouring Retry-After ([Wikimedia REST API](https://en.wikipedia.org/api/rest_v1/), [User-Agent policy](https://foundation.wikimedia.org/wiki/Policy:Wikimedia_Foundation_User-Agent_Policy)) | CC BY-SA 4.0, shown beside each fact and on the phone ([Wikipedia copyrights](https://en.wikipedia.org/wiki/Wikipedia:Copyrights)) |
| Wikidata | Release date, writers, producers, chart peaks, awards and nominations, where it was recorded | Same as Wikipedia | CC0 ([Wikidata licensing](https://www.wikidata.org/wiki/Wikidata:Licensing)) |

A Wikipedia article is used only when its summary names the artist, so a song that shares a title with something else is skipped (our own rule, in `summaryIsAbout`). Facts are trimmed to 160 characters at a sentence end, at most 12 per song, and the same release date, writers or producers line from two sources shows once.

### Dull facts are left out

Trevor, 2026-12-04: "some facts are lame, like who wrote a song for example, if it is just a list". So (our own rules, `interestingFact` and `dullSentence` in `src/lib/core/songs/facts.ts`):

- Producer lines are dropped.
- A writer line shows only when it names one or two people and the singer is not one of them, for example "Written by Prince." on a Sinéad O'Connor song.
- Wikipedia sentences that only list writers or producers, or only say what the song is ("X is a song by the band Y"), are dropped. A sentence with a number, a chart, an award, a cover or the original recording stays.

The rules run when facts are collected and again when saved facts are read, so facts kept before them are cleaned too.

Wikidata properties read: P577 release date, P86 composer, P676 lyricist, P162 producer, P166 award received, P1411 nominated for, P483 recorded at, P2291 charted in with P1352 ranking and P585 date. Songs are found by P4404 (MusicBrainz recording) or P1243 (ISRC), as well as the work's Wikidata link. Property meanings are from the Wikidata property pages (for example [P2291](https://www.wikidata.org/wiki/Property:P2291)).

Genius (lyric notes) and TheAudioDB are later phases and need keys. Last.fm is not used: its API now needs a paid key (Trevor, 2026-12-05).

## Saving and offline use

The room on the relay collects facts (`relay/src/facts.ts`, rules in `src/lib/core/songs/fact-collect.ts`) and keeps them per song in the host's own object (`relay/src/host.ts`), so they last from room to room and fill the facts channel. Kept facts are never fetched again unless the host taps Refresh. If a source failed, the facts are noted as incomplete and the relay tries again in the background after 10 minutes. After each change to the room, it collects facts for the song on stage and the next five in the queue.

## Relay addresses (`relay/src/facts.ts`)

- `GET /api/facts?song=<id>`: facts for a song now playing, queued or already sung in this room. Other songs get 404, so a guest device cannot make the relay look anything up.
- `POST /api/facts/refresh?song=<id>`: host only (`x-songbird-key`), asks the sources again.
- `GET /api/facts/library?count=N`: shuffled facts from saved songs, for the facts channel.

Settings (`factSettings`) and hidden facts (`hideFact`) are admin-only room messages and live in `RoomState`, so every screen follows them.
