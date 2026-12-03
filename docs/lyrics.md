# Lyrics: choosing and measuring word timing

How Songbird gets a song's words and times each word against the recording it plays, what was
tried, and what was measured. Written 2026-12-03 for the "Sync lyrics word by word" work. Code:
`lyrics/` (Rust) and `box/lyrics.ts`; commands in `lyrics/README.md`.

## What it has to do

- Words have to follow **our** recording. In video mode the audio comes from the music video's
  upload, which can start earlier or later than the album track (docs/architecture.md, "Video
  mode"). So line times from a lyrics database are only hints.
- Everything runs on the host computer (Trevor, 2026-12-03). Only the song's title, artist,
  album and length go to the lyrics database.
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
upload. They can be added later behind `LyricsSource`.

## Choosing the aligner

| Option | Verdict |
| --- | --- |
| audio.cpp `qwen3_forced_aligner` (Qwen3-ForcedAligner 0.6B, Apache-2.0) | **Chosen.** Same prebuilt engine and version as separation (audio.cpp v0.9.7), word times JSON out, 11 languages (audio.cpp README model table; `docs/models/qwen3_forced_aligner.md`). |
| audio.cpp `qwen3_asr` (Qwen3-ASR 0.6B, Apache-2.0) | Kept as an option to pin lines when there are no line times. |
| audio.cpp `mms_forced_aligner`, `crisperwhisper` | Not chosen: non-commercial model licences (CC-BY-NC-4.0; nyra health research licence), per audio.cpp `docs/model_licenses.md`. MMS also covers only Dutch and English there. |
| candle Whisper + our own WhisperX-style aligner | Not chosen: candle's Whisper has no word timestamps, so we would have to write the cross-attention DTW step ourselves (method: OpenAI Whisper `timing.py`; CrisperWhisper paper, arxiv.org/abs/2408.16589, on why its timings are fragile). More of our own code for an untested result. |

Limits found while testing (our own measurements on audio.cpp v0.9.7):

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
   - *Transcript (optional).* Qwen3-ASR transcribes the stem; matched words pin lines, in the
     spirit of WhisperX (Bain et al., Interspeech 2023, arxiv.org/abs/2303.00747).
   - *Spread (no line times).* Lines share the singing time by their length.
2. **Cut** the song at quiet gaps into spans of at most 30 s and align each span's lines.
3. **Refine.** Measure where each line actually started, recompute the shift (or take the found
   starts), and align each line again in its own window with 1 s of slack.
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

RESULTS_TABLE

What this shows (our reading of the table):

READING

**Speed.** On the 4-core CPU, alignment with refining took 1 to 5 minutes per song (72 s to
278 s for 3 to 4 minute songs, with other jobs sharing the CPU). Separation of the same songs
took 7.5 to 12 minutes, so lyrics add well under half to song preparation. A GPU build of
audio.cpp should be much faster but was not measured here. Running `audiocpp_server` would
avoid reloading the model for each line; that is the next speed step.

**Caveats.** Five songs is a small sample. The line times used here are hand-marked, so real
LRCLIB entries may be rougher than the "rough" column; the shift finder and the refining pass
are what absorb that. One fix came from this test set (the shift finder picked a 63 s shift on
"Baila"); the earlier runs for the other four songs gave the same shift with and without it.

## Options for later

- A transcript to pin lines when there are no line times (built: `--transcribe`; measured on
  one song only, where it misplaced repeated choruses: median 1.5 s off).
- Snap word starts to sung note onsets from `melody.json` (the pitch thread's suggestion).
- A word-synced Lyricsfile from LRCLIB as extra hints, when an entry has one.
- `audiocpp_server` to keep the model loaded.
- A host "nudge lyrics" control (needs a mockup first).
