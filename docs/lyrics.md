# Lyrics: choosing and measuring word timing

How Songbird gets a song's words and times each word against the recording it plays, what was
tried, and what was measured. Written 2026-12-03 for the "Sync lyrics word by word" work. Code:
`lyrics/` (Rust), run on the rented GPU worker (`processor/src/jobs.rs`); commands in `lyrics/README.md`.

## What it has to do

- Words have to follow **our** recording. In video mode the audio comes from the music video's
  upload, which can start earlier or later than the album track (docs/architecture.md, "Video
  mode"). So line times from a lyrics database are only hints.
- Word timing runs on the rented GPU worker (Trevor, 2026-12-04: "we have moved to total
  rental"). Only the song's title, artist, album and length go to the lyrics database.
- Rust, TypeScript or Svelte only. Prebuilt engines are fine (CLAUDE.md).

## Where the words come from

**LRCLIB** (https://lrclib.net): free, no key, open source server
(github.com/tranxuanthang/lrclib). `GET /api/get` matches track, artist and album, and a length
within 2 seconds (`core/src/repositories/track_repository.rs`, commit ffdfed4, 2026-11-11).
Answers carry `plainLyrics`, LRC `syncedLyrics` (line times) and, since late 2026, an optional
`lyricsfile` (YAML) that can hold word times (`core/src/lyricsfile.rs`, `hasWordSync`). In a
spot check on 2026-12-03 (our own: 10 well-known songs in English, Spanish and German, looked
up by title and artist only), all 10 had line-synced lyrics.

Other sources were not chosen: Musixmatch's word-synced "Rich Sync" needs its paid Enterprise
plan, and Apple Music's TTML lyrics are supplied by labels for Apple's own app, with only
unofficial access (developer.musixmatch.com plans; help.apple.com/itc/videoaudioassetguide,
"Overview of TTML for Lyrics"). Any of them would still be timed to the album track, not our
upload. Any of them would be added to the GPU worker's `songbird-lyrics fetch`.

**Unison** (https://unison.betterlyrics.org) is asked after LRCLIB, only for who sings each line
(`lyrics/src/unison.rs`). Its TTML names each singer (`ttm:agent`), which LRCLIB never does; its
lines are matched onto LRCLIB's in order, and its own text is not kept. Reading needs no key; its
terms allow people and open-source projects, and ask apps to credit Unison and the submitter,
linked (github.com/better-lyrics/unison, README, read 2026-12-05).

Unison's lines carry their own start and end (`<p begin end>`). Where a line by one singer overlaps
the line before it, sung by other singers with other words, for at least 0.3 s and a quarter of the
shorter line, the LRCLIB line gets `together: true` in `lyrics.json` (`sung_over` in
`lyrics/src/unison.rs`). Word timing then keeps that line's window running to the line after it,
not to the next line's start. Screens show such lines as one group, and the notes lane draws a
second note track from the backing vocals there (approved mockup "Two singers at once",
2026-12-06; `src/lib/core/singing/two-voices.ts`). In Unison's dump, 482 of 1,259 duets (38%) have
such moments, and 5.1% of their lines (our own count, project files `singer-labels/RESULTS.md`,
trial 2).

## Choosing the aligner

| Option | Verdict |
| --- | --- |
| audio.cpp `cohere_asr2` (Cohere Transcribe 2.0 Nano, Apache-2.0) | **Chosen since 2026-12-10** ("Tenth round"). Same prebuilt engine as separation (audio.cpp v0.9.8), word times JSON out, 14 languages, and the same model transcribes, so one 544 MB file does both jobs (audio.cpp `docs/models/cohere_asr2.md` and `docs/model_licenses.md` at v0.9.8). |
| audio.cpp `qwen3_forced_aligner` (Qwen3-ForcedAligner 0.6B, Apache-2.0) | Chosen first, 2026-12-03 to 2026-12-10: word times JSON out, 11 languages (audio.cpp README model table; `docs/models/qwen3_forced_aligner.md`). Replaced by Cohere, which timed more words right on both test sets ("Tenth round"). The rounds below up to the ninth were measured with it. |
| audio.cpp `qwen3_asr` (Qwen3-ASR 0.6B, Apache-2.0) | Pinned lines when there were no line times, until 2026-12-10. Cohere's own transcript does that now. |
| Echora Kara 300M and 700M (hcxlabs) | Not chosen: the weights are CC BY-NC 4.0 and the code is AGPL-3.0 and Python (model cards, huggingface.co/hcxlabs; github.com/hcx-labs/echora-kara). Measured in the "Tenth round" as the mark to reach. |
| audio.cpp `mms_forced_aligner`, `crisperwhisper` | Not chosen: non-commercial model licences (CC-BY-NC-4.0; nyra health research licence), per audio.cpp `docs/model_licenses.md`. MMS also covers only Dutch and English there. |
| candle Whisper + our own WhisperX-style aligner | Not chosen: candle's Whisper has no word timestamps, so we would have to write the cross-attention DTW step ourselves (method: OpenAI Whisper `timing.py`; CrisperWhisper paper, arxiv.org/abs/2408.16589, on why its timings are fragile). More of our own code for an untested result. |

Limits found while testing the Qwen aligner (our own measurements on audio.cpp v0.9.7). They are
why the method below places lines first, and the method stayed when the aligner changed, because
it also helps Cohere ("Tenth round"):

- One aligner call takes at most about 2 minutes of audio. 115 s worked; 120 s failed with
  "Qwen3 audio encoder token count exceeds max_source_positions" (the config default is 1500
  positions, `src/models/qwen3_asr/assets.cpp`). Qwen's model card mentions 5 minutes, but this
  build refuses more than about 2.
- Each call loads the 1.1 GB model again, about 3 s on a CPU.
- Given the right stretch of audio, it times sung words well. Given too much audio, it places
  whole lines in the wrong place. On the first song, one 110 s span per call put the typical
  word 12.6 s off; 30 s spans placed from line times put it 0.33 s off.

So most of the work is **placing each line in the right short window** before word alignment.

## The method

Our own design, in `lyrics/src/pipeline.rs`:

1. **Place lines.**
   - *Line times (normal case).* Shift LRCLIB's line times onto our recording. The shift is the
     one where "lines being sung" best matches when the vocal stem is loud (`voice.rs`). Singing
     placed outside the recording counts against a shift, and among near-equal peaks the
     smallest shift wins, because songs repeat.
   - *Transcript (no line times).* The word-timing model transcribes the stem; matched words pin
     lines, in the spirit of WhisperX (Bain et al., Interspeech 2023, arxiv.org/abs/2303.00747).
     Done automatically when the lyrics have no line times; `--transcribe always|never`
     overrides it.
   - *Spread (no line times, `--transcribe never`).* Lines share the singing time by their length.
2. **Cut** the song at quiet gaps into spans of at most 30 s and align each span's lines.
3. **Refine.** Measure where each line actually started and recompute the shift, repeating the
   span pass until the shift moves less than 0.25 s (at most 3 more times); without line times,
   take the found starts. Then align each line again in its own window with 0.25 s of slack.
4. **Map back** the aligner's words to the words shown, by character, so punctuation and word
   splits differ safely. Words it missed share the gap between their neighbours.

## Measurements

**Test set.** 5 songs from JamendoLyrics MultiLang (Durand, Stoller and Ewert, ICASSP 2023,
arxiv.org/abs/2306.07744; huggingface.co/datasets/jamendolyrics/jamendolyrics), where every
word's start is marked by hand: HILA "Give Me the Same" (pop), Avercage "Embers" (rock),
Jason Miller "Crowd Pleaser" (hip-hop), Kinematic "Peyote" (rock, backing vocals), Alfonso Lugo
"Baila" (Spanish pop). Vocals were separated with the pinned HT-Demucs (`processor/`).

**Stand-in for LRCLIB.** The dataset's hand-marked line starts, moved 7.3 s earlier, as if our
recording had a 7.3 s longer intro than the album track. "Rough line times" also moves each line
by up to 0.3 s in a fixed pattern, because hand-made LRC is rarely exact (our assumption; the
0.3 s figure is ours).

**Scores.** Error of each word's start against the hand marks: median, mean, and the share of
words within 0.3 s (the dataset paper's tolerance) and within 1 s. Scorer:
`lyrics/examples/jamendo.rs`. All runs on a 4-core cloud CPU, no GPU.

Median error / share within 0.3 s / share within 1 s, per song. "All" pools every word.

| Song (words) | Line times | Rough line times | Plain lyrics only | Line times, full mix (no separation) |
| --- | --- | --- | --- | --- |
| Give Me the Same (322) | 0.056 s · 85% · 94% | 0.057 s · 83% · 94% | 0.085 s · 69% · 77% | 0.091 s · 68% · 80% |
| Embers (189) | 0.227 s · 53% · 74% | 0.208 s · 55% · 74% | 5.9 s · 19% · 27% | not run |
| Crowd Pleaser (521) | 0.049 s · 88% · 99% | 0.046 s · 88% · 99% | 0.051 s · 84% · 95% | 0.045 s · 90% · 100% |
| Peyote (147) | 0.065 s · 92% · 96% | 0.058 s · 93% · 95% | 0.088 s · 76% · 83% | not run |
| Baila (282) | 0.068 s · 87% · 96% | 0.060 s · 88% · 97% | 6.6 s · 33% · 37% | not run |
| **All (1461)** | **83% within 0.3 s** | **83% within 0.3 s** | **61% within 0.3 s** | |

Mean errors with line times: 0.20, 1.40, 0.12, 0.15 and 0.16 s (Embers' mean is pulled up by a
few lines the aligner placed seconds late).

What this shows (our reading of the table):

- **With line times, 4 of 5 songs are good**: half the words start within 0.07 s of the hand
  marks, and 85 to 92% within 0.3 s. The 7.3 s shift was found on every song, to within 0.2 s
  after refining. For comparison only, the dataset paper reports an average error under 0.2 s for
  its own system (arxiv.org/abs/2306.07744). That system gets no line times, so the numbers are
  not like for like.
- **Rough line times cost almost nothing** (83% either way), because refining measures the shift
  from the aligned words, not from the line times themselves.
- **Plain lyrics only works on some songs.** Fine on hip-hop and pop with steady singing; on
  "Embers" and "Baila" whole sections land in the wrong place. Songs without LRCLIB line times
  need the transcript option or a host nudge.
- **The rock song "Embers" is the weak one** even with line times: the aligner squeezes some lines
  into a few hundred milliseconds, seconds away from where they are sung. Qwen describes it as an
  aligner for speech (huggingface.co/Qwen/Qwen3-ForcedAligner-0.6B), and loud, held, distorted
  singing is far from speech (our reading).
- **Separation helps where the band is loud.** On "Give Me the Same", the full mix put 68% of
  words within 0.3 s against 85% on the vocal stem. On the sparse hip-hop track it made no
  difference.

**Speed.** On the 4-core CPU, alignment with refining took 1 to 5 minutes per song (72 s to
278 s for 3 to 4 minute songs, with other jobs sharing the CPU). Separation of the same songs
took 7.5 to 12 minutes, so lyrics add well under half to song preparation. A GPU build of
audio.cpp should be much faster but was not measured here. Running `audiocpp_server` would
avoid reloading the model for each line; that is the next speed step.

**Caveats.** Five songs is a small sample. The line times used here are hand-marked, so real
LRCLIB entries may be rougher than the "rough" column; the shift finder and the refining pass
are what absorb that. One fix came from this test set (the shift finder picked a 63 s shift on
"Baila"); the earlier runs for the other four songs gave the same shift with and without it.

## Second round (2026-12-04)

Trevor asked for better lyric timing ("look into tighter trims"). Same 5 songs, same scorer, plus
3 songs from the same dataset that played no part in choosing the changes, to check they hold:
Color Out "Falling Star" (rock), The Rinn "Voices" (metal) and Freifliegen "durch dick und
dünn" (German rock). Everything was re-run from scratch on audio.cpp v0.9.7's prebuilt Linux
CPU release; the old numbers came out the same (83% and 62% within 0.3 s). "Very rough line
times" moves each line by up to 0.6 s instead of 0.3 s (our choice, to test the tighter windows
against worse LRC).

**What was found** (our own tests on "Embers", aligning single lines with `audiocpp_cli`):

- A window that holds a second of the *previous* line's singing makes the aligner put this
  line's first words on that singing. With 1 s of slack, many "Embers" lines started exactly at
  the window's edge, 0.84 s early. So the slack before a line matters most: 2 s of slack scored
  32% within 0.3 s, 1 s 53%, 0.5 s 60%, 0.25 s 65%. The slack after a line hardly mattered.
- A window that cuts a line in half squeezes the words before the cut. Aligning each line
  together with its neighbours as context (so no singing in the window is unexplained) did not
  help: 47% on "Embers", because longer windows give the aligner more room to squeeze. Dropped.
- With very rough line times on "Baila" (fast lines about 2 s apart), the first shift was 8.7 s
  off and one refining pass only brought it to 2.5 s, so every line was a line early. Measuring
  the shift again until it settles fixed it.
- The transcript option did not run with the released audio.cpp: with word times it asks for a
  Silero VAD model the release does not ship. Asking for fixed-length chunks
  (`--audio-chunk-mode fixed`, audio.cpp `docs/models/qwen3_asr.md`) works.

**Changes:** 0.25 s of slack around each line (was 1 s), the shift re-measured until it settles,
transcripts used automatically for plain lyrics, and the VAD fix. The timing tag gains
`/timing-2`, so songs prepared before are timed again.

Share of words within 0.3 s, before → after (median error after). "All" pools every word.

| Song (words) | Line times | Rough line times | Very rough line times | Plain lyrics only |
| --- | --- | --- | --- | --- |
| Give Me the Same (322) | 84% → 92% (0.054 s) | 84% → 90% | 84% → 86% | 69% → 83% |
| Embers (189) | 53% → 64% (0.175 s) | 55% → 58% | 58% → **50%** | 19% → 56% |
| Crowd Pleaser (521) | 88% → 100% (0.045 s) | 88% → 97% | 87% → 95% | 84% → 98% |
| Peyote (147) | 93% → 93% (0.068 s) | 93% → 92% | 91% → 94% | 76% → 93% |
| Baila (282) | 87% → 94% (0.057 s) | 88% → 94% | 27% → 94% | 34% → 85% |
| **All 5 (1461)** | **83% → 92%** | **83% → 89%** | **72% → 87%** | **62% → 86%** |
| Falling Star (224) | 80% → 87% | | 81% → 83% | 59% → 78% |
| Voices (203) | 72% → 85% | | 75% → 80% | 20% → 80% |
| durch dick und dünn (135) | 84% → 90% | | 83% → 81% | 52% → 87% |
| **All 3 new (562)** | **78% → 87%** | | **80% → 81%** | **43% → 81%** |

Within 1 s, line times: 94% → 96% on the 5 songs, 92% → 94% on the 3 new ones. Plain lyrics:
70% → 91% and 51% → 90%.

What this shows (our reading):

- **Tighter windows help most when the line times are close.** With very rough line times the
  gain mostly goes, and "Embers" gets worse (58% → 50%): a line whose time is 0.6 s late loses its
  first word to the tight window. 0.5 s of slack did better there (56%) but worse elsewhere (88%
  against 92% on the 5 songs, 82% against 87% on the 3 new ones), so 0.25 s is the default and
  `--line-pad` can change it. How rough real LRCLIB entries are was not measured.
- **Songs without line times are now close to songs with them** (86% against 92%) when the
  speech recogniser is installed. It costs a 1.2 GB download and the transcription time below.
- **Loud rock is still the weak spot** ("Embers" 64%), but the 3 new rock and metal songs reach
  85 to 90%, so it is this song more than rock in general.

**Speed** (4-core cloud CPU, no GPU, nothing else running, "Give Me the Same", 3 min 54 s):
with line times 2 min 37 s (the old method: 2 min 50 s); plain lyrics with the transcript
4 min 17 s, so the transcript adds about 1.5 minutes to a 4 minute song. One run each.

## Third round: keeping the model loaded (2026-12-04)

Song preparation moved to a rented GPU (docs/rented-gpu.md), and there word timing took far
longer than vocal removal: 38 s to 77 s a song against 3 s to 16 s. The reason was start-up, not
aligning. A song takes 40 to 90 aligner calls (spans while the line shift settles, then one per
line; 69 for "Give Me the Same"), and each `audiocpp_cli` run started a new program, set up the
GPU and loaded the 1.1 GB model again (our measurement and reading of it).

Now the first call starts audio.cpp's own server, `audiocpp_server`, which ships next to the CLI
in audio.cpp's releases and images, with the aligner loaded, and every call after that is one
local request to it (`POST /v1/audio/alignments`, audio.cpp app/server/api.md at v0.9.7). The
server lives only as long as the song's `songbird-lyrics align` run. If it is missing or will not
start, calls go to the CLI as before.

**Same results.** Word times came out byte for byte the same both ways, on the 4-core CPU (full
mix) and on an RTX 3060 (vocal stem). On the 3060, the 8 test songs with line times scored 89.7%
of words within 0.3 s, the same as the first GPU run with one program per call.

**Speed**, "Give Me the Same" (3 min 54 s), line times, Mel-RoFormer vocal stem, one run each
unless noted (rented Vast.ai machines, 2026-12-04):

| GPU (host) | One program per call | Model kept loaded | Vocal removal (Mel-RoFormer) |
| --- | --- | --- | --- |
| RTX 2080 Ti (Maryland or Washington) | 104.5 s | 13.2 s, 13.0 s | 16.3 s |
| RTX 3060 (Utah) | 73.6 s | 11.9 s, 11.6 s | 20.7 s |
| RTX 4090 (California) | 64.3 s | 4.4 s, 4.1 s | 7.1 s |
| RTX 5090 (Texas or Michigan) | 39.2 s | 3.3 s, 3.2 s | 4.9 s |

The words scored the same both ways on every card (90.7% within 0.3 s; 90.4% on the 4090, whose
numbers differ very slightly from the other cards but match between its own two ways). A GTX
1080 Ti, only offered in South Korea that day, stalled downloading the models and was deleted
before it measured anything.

On the CPU the gain is smaller (237 s to 131 s), because there the aligning itself is most of
the time.

## Fourth round: following a shift part way through (2026-12-05)

Trevor's live test of a song prepared on the rented GPU: "Lyric sync was sometimes off". The
timing so far measured one shift for the whole song between the database's line times and our
recording. Then each line is aligned in a tight window (0.25 s of slack) around its shifted time.
A recording whose timing moves away from the database's part way through, such as a music video
with an added interlude or an edit with a longer bridge, puts every later line outside its window
(our reading of the method; how often real LRCLIB entries do this was not measured).

**Test.** The same 8 songs, scorer and audio.cpp v0.9.7 CPU release, vocals separated again with the
pinned HT-Demucs (q8) on a 4-core cloud CPU. A new stand-in: "part shifted" is the rough line
times (0.3 s) with every line from the middle of the song on moved 2 s more, as if the recording
had 2 s added half way. The stand-in LRC is made by our own script, with the same wobble pattern
as `lyrics/examples/jamendo.rs`.

**What was tried** (share of words within 0.3 s, all 8 songs pooled, before → after):

- Placing each line where the span pass found it when that is within 1 s of its shifted time:
  part shifted 58% → 60%, but line times 91% → 89%. Dropped.
- Each line takes the median shift of itself and the 3 lines on each side: part shifted 58% → 88%,
  but very rough line times on "Embers" 57% → 50%, because noisy found starts move lines that were
  in the right place. Kept, with a guard:
- **The same, used only where a line's own shift differs from the song's by 1 s or more.**
  (0.75 s scored the same except "Embers" with line times, 66% against 67%.)

**Change:** `--local-lines 3 --local-min 1.0` are the defaults (`pipeline.rs` `place_locally`);
`--local-lines 0` gives the old behaviour. The timing tag gains `/timing-3`, so songs prepared
before are timed again.

Share of words within 0.3 s, before → after:

| Song (words) | Line times | Very rough line times | Part shifted |
| --- | --- | --- | --- |
| Give Me the Same (322) | 92% → 91% | 86% → 86% | 76% → 90% |
| Embers (189) | 67% → 67% | 57% → 57% | 29% → 58% |
| Crowd Pleaser (521) | 100% → 100% | 95% → 95% | 52% → 92% |
| Peyote (147) | 93% → 93% | 94% → 94% | 59% → 92% |
| Baila (282) | 94% → 94% | 94% → 94% | 73% → 93% |
| **All 5 (1461)** | **92% → 92%** | **88% → 88%** | **59% → 87%** |
| Falling Star (224) | 87% → 87% | 83% → 83% | 63% → 80% |
| Voices (203) | 85% → 85% | 80% → 80% | 54% → 76% |
| durch dick und dünn (135) | 90% → 90% | 82% → 82% | 44% → 87% |
| **All 3 new (562)** | **87% → 87%** | **82% → 82%** | **55% → 80%** |

Within 1 s, part shifted: 68% → 95% on the 5 songs and 71% → 92% on the 3 new ones; line times
96% → 96% and 95% → 94%.

What this shows (our reading): where the recording agrees with the database nothing changes, to
within a point on two songs ("Give Me the Same" and "Voices" with line times, where a few lines'
found starts were 1 s off). Where part of the recording sits 2 s off, the old method lost about
a third of the words and the new one gets back to within a few points of the unshifted song.
"Very rough" numbers this round match the second round's within a few points (for example
"Embers" 57% against 50%), from re-separating the vocals; both columns here used the same stems.

## Fifth round: LRCLIB's word timing as a second opinion (2026-12-05)

Trevor asked whether LRCLIB's "word synced" lyrics could help. LRCLIB now serves a Lyricsfile
(YAML) beside the LRC text; when someone timed it word by word, each line lists its words with
a start time (`lines[].words[].start_ms`, no word ends), and results carry `hasWordSync`
([LRCLIB ARCHITECTURE.md](https://raw.githubusercontent.com/tranxuanthang/lrclib/master/ARCHITECTURE.md),
[core/src/lyricsfile.rs](https://raw.githubusercontent.com/tranxuanthang/lrclib/master/core/src/lyricsfile.rs)).
People make them by hand in LRCGET 2.0's word editor
([LRCGET 2.0.0 release notes](https://newreleases.io/project/github/tranxuanthang/lrcget/release/2.0.0)).
Full write-up: https://claude.ai/artifact/YM76u5cygnceWAiZCoARwt.

**How many songs have it.** 526 songs (the Deezer global chart and three large Deezer karaoke
playlists, 2026-12-05), looked up the way `lrclib.rs` does: 520 found, 503 line-synced, 277 (53%)
word-synced with today's pick, 303 (58%) when a word-synced copy within 10 s is preferred. Of the
277 picked files, 47 (17%) have more than 10% of their words bunched (our own check below); the
rap verse of one song had almost every word of each line within 0.3 s.

**Our aligner's weak spot.** On JamendoLyrics with exact line times, 131 of 2,023 words (6.5%) sit
in a bunched run, three or more word starts under 0.1 s apart. Those are within 0.3 s of the hand
marks only 56% of the time, against 93% for the rest. On 14 pop songs (30 s Deezer previews of the
album tracks, placed in the song with Qwen3-ASR, timed from LRCLIB's line times only) 16% of
words were bunched. In the bunched lines checked by eye, LRCLIB's word starts followed the tune
and ours squeezed several sung words into a second. Elsewhere the two agreed within 0.3 s on 74%
of words; no ground truth exists for these songs, so which is right where they disagree was not
measured.

**Change** (`pipeline.rs` `repair_bunched`, `lyricsfile.rs`): `fetch` prefers a word-timed copy of
the same length (within 2 s, `/api/get`'s own tolerance) and passes each line's word starts on.
After timing, a line our aligner bunched takes LRCLIB's word starts, moved by the line's measured
shift, when LRCLIB's own words in that line are not bunched and at least two of our unbunched
words, and a third of them, sit within 0.3 s of LRCLIB's (their median difference fine-tunes the
shift). It first shipped behind `--word-sync`, off until LRCLIB's real word timing was measured
against ours on popular songs (the stand-in test below cannot show that); the listening test in
the sixth round turned it on by default (`--words songbird` turns it off; ninth round). The timing tag gains
`/timing-4` for the new lyrics pick, so songs prepared before are timed again.

**Test.** JamendoLyrics songs have no word timing on LRCLIB, so stand-in Lyricsfiles were made
from the hand marks (moved by the same -7.3 s as the stand-in LRC): "good" with 50 ms of random
error per word, "sloppy" with 150 ms, and "bunched" with every word 40 ms after the line start,
like a badly made file. Exact line times, share of words within 0.3 s (within 1 s):

| Stand-in word timing | Lines repaired | All 8 songs (2,023 words) | Embers (189) |
| --- | --- | --- | --- |
| None (before) | 0 | 90.4% (95.2%) | 67.2% (79.4%) |
| Good | 25 | 92.0% (96.3%) | 78.8% (87.8%) |
| Sloppy | 21 | 91.8% (96.4%) | 77.2% (87.8%) |
| Bunched | 0 | 90.4% (95.2%) | 67.2% (79.4%) |

No song got worse within 0.3 s; "Give Me the Same" lost one word within 1 s with the good file.
On the 14 pop previews with LRCLIB's real files, 14 of 89 word-timed lines were repaired and
bunched words fell from 16% to 7%. What this shows (our reading): the repair only touches lines
our aligner already gets wrong, a badly made file is left out by its own bunching, and the gain
depends on how good LRCLIB's words are, which the stand-ins assume and the pop songs could not
prove. The sixth round below measured that.

## Sixth round: a blind listening test on popular songs (2026-12-06)

No hand-marked word starts exist for popular songs with LRCLIB word timing (the MUSDB18 test
songs, which have them, are not on LRCLIB), so Trevor judged by ear. A local test page played 50
lines from 27 popular songs (Deezer's 30 s previews), each twice with the words lighting up from
our aligner's starts and from LRCLIB's, in a hidden random order, and he picked the better one,
"Same" or "Neither". The lines were picked at random, at most two a song, from the 121 of 180
matched lines where the two timings differ by more than 0.3 s on some word (the other 59 agree).
LRCLIB's words were moved by each clip's median difference, so only timing inside lines was
compared. Answers (our own tally):

| Lines | Ours better | LRCLIB better | Same | Neither |
| --- | --- | --- | --- | --- |
| All 50 | 15 | 23 | 3 | 9 |
| Our words bunched (18) | 0 | 11 | 0 | 7 |
| Our words not bunched (32) | 15 | 12 | 3 | 2 |
| Of the bunched, lines the repair's checks pass (8) | 0 | 7 | 0 | 1 |
| Of the bunched, lines the checks leave alone (10) | 0 | 3 | 0 | 4 |

Reading (our own): where our aligner bunches words, LRCLIB is better every time it is not
"Neither" (11 to 0; a two-sided sign test gives p of about 0.001), and the repair's checks never
picked a line where ours was better. Elsewhere the two are even (15 to 12, p of about 0.7), so
replacing our timing wholesale is not supported. Most "Neither" lines came from two clips whose
placement on the preview was off by 1 to 2.4 s, from a line whose LRCLIB text holds more words
than are sung, and from a "do do do" passage with no lyric. So the repair is now on by default
(`/timing-5`). Trevor's notes also point at lines whose middle words run too fast or start late
in both timings, which neither source fixes.

## Seventh round: the MUSDB18 test songs (2026-12-06)

A second set of hand-marked songs, to check that the JamendoLyrics numbers hold elsewhere: the
42 MUSDB18 test songs with at least 40 marked words (word starts by Huang and Benetos 2025,
zenodo 15547046, MIT; audio from MUSDB18, Rafii et al. 2017, zenodo 1117372, research use only;
11,696 words). Lines were made by grouping the marked words with the section times of the MUSDB18
lyrics extension (Schulze-Forster et al. 2021, zenodo 3989267), starting a new line at a new
section, a gap over 3 s or 14 words. As in the earlier rounds, the line times were moved by
-7.3 s, and the "rough" case also jitters each line by up to 0.6 s. The aligner ran on the true
vocal stem (no separation), on the CPU build, `--transcribe never`. Results (our own tally):

| Line times | Words within 0.3 s | Within 1 s | Median song, within 0.3 s | Our starts minus the marks, median |
| --- | --- | --- | --- | --- |
| Exact | 82.3% | 94.7% | 82.3% | -0.22 s |
| Rough (±0.6 s) | 79.9% | 91.9% | 81.5% | -0.22 s |

Reading (our own): our starts land a steady 0.22 s before the marks on 41 of the 42 songs
(each song's median between -0.20 and -0.24 s), while on JamendoLyrics the same aligner's
median was +0.05 to +0.09 s. A gap that even across every song looks like a difference in how
or on what audio the marks were made, not in our timing, but we have not checked it by ear.
With that constant taken away, 89.7% (exact) and 84.5% (rough) of words land within 0.3 s,
close to JamendoLyrics (90 to 92%). Only one song failed: "For I Am The Moon" (23% within
0.3 s, median 3.6 s early), where the lines were placed in the wrong part of the song. Rough
line times hurt two more songs ("Stitch Up" 26%, "Pony" 60%), which is the case the transcript
check is meant to catch. So no change to the method from this round.

## Eighth round: why word timing finished last (2026-12-07)

Trevor (2026-12-07): "Can we run lyric timing any earlier? It is always the last part. do we
need to run it on the extracted audio?"

**The aligner was reloaded for every call again.** Since the move to audio.cpp's CUDA build
(2026-12-05), the worker bundle took only `audiocpp_cli` from the CUDA image
(`.github/workflows/worker-bundle.yml`), and the release's `audiocpp_server` was left out with
the Vulkan engine (`processor/engine.toml` `skip`). `lyrics/src/align.rs` looks for the server
next to the CLI and, when it is missing, starts one program per call, which loads the 1.1 GB
model 40 to 90 times a song (third round above). The image's programs layer
(`sha256:187df1ba…`, listed 2026-12-07) holds `audiocpp_server` beside `audiocpp_cli`, built from
the same commit and needing the same libraries (`readelf -d`), and its alignment API is the same
as v0.9.7's (`app/server/api.md` and `README.md` at 5cfb72a against v0.9.7). The bundle now
takes it too (about 41 MB more, gzip).

Measured earlier on one rented RTX 5060 Ti (host 884656, 2026-12-05, the same 3:33 song and
369 words; raw logs kept outside this repository, `vast-study/speed/run3` to `run5`; our own reading of
them): with the CUDA program run from the full image folder, which has the server, word timing
took 29.5 s and 30.4 s; with the published bundle's folder, which has no server, 107.1 s,
107.5 s and 114.4 s. Vocal removal of that song took 32 to 36 s, so word timing was taking about
three times as long as vocal removal. The earlier note that the 107 s was "host-dependent" was
wrong: it was the same host.

**Aligning on the full mix instead of the vocals.** Not adopted. In the first round, the full mix
put 68% of words within 0.3 s on "Give Me the Same" against 85% on the vocal stem; on the sparse
hip-hop song it made no difference (90% against 88%). Qwen describes the aligner as one for
speech (huggingface.co/Qwen/Qwen3-ForcedAligner-0.6B), so a loud band hurts it (our reading).

**Starting on the lead vocal.** With backing vocals on (the default), the karaoke model splits
the lead singer from the rest first, and that lead vocal is the `vocals` stem the aligner reads
(`processor/src/package.rs`, `LEAD_MODEL`). Word timing could start then, while the 6-part model
runs on the rest. Not built yet: how much it saves depends on how the two share one GPU, which
has not been measured.

## Ninth round: a Word timing setting (2026-12-07)

Trevor (2026-12-07): "Can we add a setting to allow user to choose what lyric aligner to use.
They can choose songbird, lrclib, or other potentially useful settings". The listening test above
supports more than one choice: on lines our aligner squeezed, LRCLIB was better on all 11 decided
lines, but elsewhere the two were about even (15 lines ours, 12 LRCLIB), so neither source wins
everywhere. Settings > Lyrics now offers four (mockup "Lyric timing source setting", approved by Trevor without its Recommended tag,
https://claude.ai/artifact/PnoPjDUzsQTVzLdydN5tWn), `songbird-lyrics align --words` (`pipeline.rs`
`WordSource`):

| Choice | Word starts |
| --- | --- |
| Songbird and LRCLIB (default) | Our aligner; LRCLIB's on lines it squeezed that pass the fifth round's checks. |
| Songbird | Our aligner alone. |
| LRCLIB first | LRCLIB's on every line that has them, unless LRCLIB's own words in that line are squeezed (a badly made file); our aligner on the rest. Where two or more of our words sit within 0.3 s of LRCLIB's, their median difference fine-tunes the line's shift, as in the repair. |
| LRCLIB only | No aligner. LRCLIB's line and word times moved by the shift found from where the vocal stem is singing (`voice::line_offset`, the first guess the aligner path starts from). A line without word starts shares the time from its start to the end of the singing before the next line, by word length. Lyrics without line times still go through the aligner. |

Every choice moves LRCLIB's times onto our recording, so they still fit an upload that starts
earlier or later than the album track. Only 53 to 58% of popular songs have LRCLIB word timing
(fifth round), so with "LRCLIB only" about half the songs light up line by line. How "LRCLIB
first" and "LRCLIB only" score against hand-marked words was not measured: JamendoLyrics and
MUSDB18 songs have no LRCLIB word timing (fifth and seventh rounds). `report.words_from` records
the choice used, and Lyrics details shows it.

**All four at once.** Trevor (2026-12-07): "can't we just have them all generate at the same time,
so they can be changed on demand?" They can, at almost no cost (our own reading of `pipeline.rs`):
the three choices that use the aligner differ only in which word starts they keep after it has
run (`repair_bunched`, `use_source_words` or neither), and "LRCLIB only" needs no aligner at all.
So the aligner runs once, as before, and `align --every-choice` writes the default to
`lyrics.json` and the other three beside it as `lyrics-songbird.json`, `lyrics-lrclib-first.json`
and `lyrics-lrclib-only.json`, a few kilobytes each. The rented GPU always asks for every choice
and the room serves the host's (`relay/src/song-data.ts`), so a change reaches every song
prepared since, from the next song that starts. The setting has no note under it (Trevor, 2026-12-07: "just drop the note"). Timing method 6 (`model.rs`).

## Tenth round: Cohere Transcribe 2.0 Nano as the aligner (2026-12-10)

Trevor (2026-12-08) said word sync "still feels weak" and asked about Cohere Transcribe 2.
audio.cpp v0.9.8 (released 2026-12-08) added it as family `cohere_asr2`, with forced alignment
and word times (audio.cpp `docs/models/cohere_asr2.md` at v0.9.8). We compared it with our
pipeline and with Echora Kara, the one model here built for sung lyrics
([write-up](https://claude.ai/artifact/5hB3U2GUCESXWvHXZKFnx1)), and Trevor chose it
(2026-12-10: "begin the process of getting cohere nano inside of our program").

**What changed.** Only the model inside the method above. `lyrics/aligner.toml` pins Cohere
Transcribe 2.0 Nano (544 MB, Apache-2.0) in place of Qwen3-ForcedAligner (1.1 GB), and the same
model writes the transcript that places plain lyrics, so Qwen3-ASR (1.2 GB) is gone too. The
engine moved to audio.cpp v0.9.8 (`processor/engine.toml`). Cohere takes language codes and
14 languages (`lyrics/src/language.rs`).

**Why the method stayed (our own measurements, 43 MUSDB18 songs, a rented RTX 5080).** Cohere can
time a whole song in one call from plain lines, with no line placing. That is simpler, but it
scored lower than Cohere inside our method, and it fails hard when it loses its place. Share of
word starts within 0.3 s of the hand marks, with each system's steady offset taken away
(seventh round):

| System | Within 0.3 s | Songs under 80% | Weakest song |
| --- | --- | --- | --- |
| Our method with Qwen (exact line times, real vocal track) | 89.6% | 7 | 26.5% |
| **Our method with Cohere Nano (same inputs)** | **96.4%** | **0** | 81.0% |
| Cohere Nano alone, whole song, plain lines, full mix | 92.4% | 4 | 25.5% |
| Cohere Nano alone, whole song, plain lines, vocal track | 87.6% | 9 | 0.0% |
| Echora Kara 300M, plain lines, full mix | 93.1% | 5 | 52.4% |
| Echora Kara 700M, plain lines, full mix | 93.4% | 5 | 65.4% |

Echora Kara's weights are CC BY-NC 4.0 and its code AGPL-3.0 (its model cards and repository),
so it could not be used whatever it scored. On the 8 JamendoLyrics songs, which its cards say it
was tuned on, Echora Kara 700M reached 96.6% and Cohere Nano alone 95.4% (plain lines, full mix).
The larger Cohere model (2B, 2.4 GB) scored the same 95.4% there, so the small one is used.

**The built code, old against new (2026-12-10).** Main (Qwen aligner, Qwen3-ASR) and this change,
both built on a rented RTX 5080 and both running on audio.cpp v0.9.8's CUDA build, laid out as
the worker bundle is. The 43 MUSDB18 test songs with at least 40 marked words (11,738 words; the
seventh round counted 42), true vocal stem, `--language en`. Rough line times move each line by
up to 0.6 s. Plain lyrics have no times, so the transcript places them.

| Lyrics given | Aligner | Within 0.3 s, as marked | Within 0.3 s, offset removed | Within 1 s | Songs under 80% (offset removed) |
| --- | --- | --- | --- | --- | --- |
| Exact line times | Qwen | 82.5% | 89.8% | 94.8% | 6 |
| Exact line times | Cohere Nano | 89.2% | 96.3% | 98.2% | 0 |
| Rough line times | Qwen | 81.3% | 86.5% | 94.0% | 10 |
| Rough line times | Cohere Nano | 87.5% | 93.9% | 97.3% | 1 |
| Plain lyrics | Qwen, with Qwen3-ASR | 77.6% | 84.4% | 90.1% | 15 |
| Plain lyrics | Cohere Nano | 87.8% | 94.8% | 97.1% | 2 |

Song by song, Cohere was better on 36 songs and worse on 7 with exact line times, 37 and 6 with
rough ones, and 39 and 4 with plain lyrics. "For I Am The Moon", the seventh round's one
failure, went from 26.5% to 86.7%. Two songs to know about: "Oh No" (PR) stays the weakest
(81.0% exact, 71.4% rough) and both aligners lose it with plain lyrics (4.8% and 0.0%), and
"Borderline" (Secretariat) got worse (96.4% to 84.6% exact). The 43 songs took 225 s with Cohere
and 228 s with Qwen (exact), 165 s and 184 s (rough), 235 s and 332 s (plain), with the two runs
sharing the card.

The 8 JamendoLyrics songs, this time through the bundle's own vocal removal (the lead vocal
model, then HT-Demucs 6-stem), with the hand line starts moved by -7.3 s as line times:

| Lyrics given | Qwen | Cohere Nano |
| --- | --- | --- |
| Line times | 85.7% within 0.3 s (92.5% within 1 s) | 94.8% (97.9%) |
| Plain lyrics | 78.1% (86.4%) | 93.1% (95.9%) |

"Embers", the rock song every round has struggled with, went from 49.7% to 79.9% with line times
and from 33.9% to 82.5% with plain lyrics. Qwen's 85.7% is lower than the fifth round's 90.4%,
which was measured before the lead vocal model and on audio.cpp v0.9.7; we did not look for
which of the two changed it.

**Real songs through the bundle (2026-12-10, a rented RTX 5070 Ti).** The bundle's own YouTube
search and download, vocal removal, LRCLIB lookup and `align --every-choice`. These songs have
no hand marks, so this shows that each language runs and gives words in time order, not how
accurate it is. The last column times the same words again as plain lyrics and counts the word
starts within 0.3 s of the first result.

| Song | Language | Lines, words | Shift found | Time to align | Plain lyrics agree |
| --- | --- | --- | --- | --- | --- |
| Rick Astley, "Never Gonna Give You Up" | English | 60, 369 | -0.28 s | 4 s | 92.1% |
| Luis Fonsi, "Despacito" | Spanish | 77, 467 | +21.77 s | 5 s | 92.3% |
| YOASOBI, "アイドル" | Japanese | 32, 114 | -4.48 s | 4 s | 1.8% |
| PSY, "Gangnam Style" | Korean | 59, 212 | +3.57 s | 4 s | 90.1% |
| 周杰倫, "告白氣球" | Chinese | 34, 65 | -0.09 s | 4 s | 89.2% |

Word starts came in time order on every song (99.5% of neighbouring words in the English song,
100% in the others). Vocal removal took 18 to 23 s a song. The worker's start-up checks passed
on both rented machines: the lead vocal model was downloaded and converted 5.3 and 7.8 s after
the worker started, and the word-timing model was ready at 10.5 and 10.9 s.

**Limits.**

- *Russian and Cantonese.* Cohere does not take them, and Qwen did. Lyrics in Cyrillic letters
  used to be timed as Russian. Now lyrics in a language the model does not take keep their line
  times, moved onto our recording as "LRCLIB only" does, and each line's words share its sung
  time (`time_without_aligner`). Without line times they cannot be timed and the song gets the
  "lyrics couldn't be timed" warning. A Russian song (Кино, "Группа крови") went through search,
  download and vocal removal on the rented machine; the line-times path was then checked here
  with the built program, not on that machine. Cantonese lyrics are written in Chinese
  characters, so they are sent as Chinese, as before; how well that times Cantonese singing was
  not measured.
- *Japanese plain lyrics.* With no line times the Japanese song was placed wrongly (1.8% above).
  The transcript check matches whole words, and Japanese lyrics have few spaces. Not compared
  with Qwen, and LRCLIB had line times for this song.
- *Chinese and Japanese word times.* audio.cpp says these "return tokenizer-piece timestamps
  rather than space-delimited words" (`docs/models/cohere_asr2.md`). Our map-back step puts them
  on the shown words by character, so a line with no spaces lights up as one or two words.
- *Speech model.* Cohere's card reports word timing on speech only and says the transcript
  "should cover all of its speech" (huggingface.co/CohereLabs/cohere-transcribe-2.0-nano,
  "Limitations"). The figures above are the evidence that it holds on singing.
- *No confidence.* Every word comes back with `confidence: 0`, so nothing in the method may
  depend on it.

**Two things the engine update changed, both found by the rented test.**

- v0.9.8's `audiocpp_gguf` makes a different GGUF from the same lead vocal checkpoint, so the
  pinned hash changed.
- v0.9.8 writes the instrumental only when a one-stem model's stem is named exactly `vocals`
  (`src/models/roformer/session.cpp` at v0.9.8). The checkpoint's own config says `Vocals`, and
  with it every song failed with "audio.cpp wrote no file for stem instrumental". The pinned
  config now says `vocals`.

Scripts, logs and every result file are kept outside this repository, in the project files
under `lyric-asr-test/spike-2026-12-10/`.

## Options for later

- Snap word starts to sung note onsets from `melody.json` (the pitch thread's suggestion).
- Use LRCLIB's word starts beyond bunched lines (for example as anchors for the aligner): the
  listening test found them no better than ours there (15 to 12 for ours), so only as anchors.
- Loosen the repair's checks: 3 of the 10 bunched lines they left alone were better with LRCLIB
  (none were worse), too few to tune on yet.
- A host "nudge lyrics" control (needs a mockup first).
- Listen to a few MUSDB18 lines to learn whether its marks or our starts hold the steady 0.22 s gap.
- Try the recogniser's transcript as a check on songs with line times too, to catch a wrong shift.
- Place Japanese and Chinese plain lyrics by characters, not whole words ("Tenth round").
- Find out why "Oh No" and "Borderline" on MUSDB18 time worse than the rest with Cohere ("Tenth round").
