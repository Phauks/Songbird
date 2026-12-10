/**
 * What the screens read about a song beyond its stems, from the files song prep keeps in the room
 * (src/prep.ts saves them beside the stems as the rented GPU worker makes them):
 *
 *   GET /api/songs/<song id>/melody      melody.json (notes lane, live scores); 404 while finding the tune is off
 *   GET /api/songs/<song id>/lyrics      the timed lyrics, as the host's Word timing choice timed them
 *                                         (lyrics.json or lyrics-<choice>.json, core/lyrics/word-timing.ts)
 *   GET /api/songs/<song id>/lyrics-details  host only: where the words and times came from (core/lyrics/details.ts,
 *                                         core/lyrics/found.ts), for any song: one not in the room names
 *                                         itself with ?title=…&artist=…&album=…&duration=… (room-songs.ts)
 *   GET /api/songs/<song id>/songmap     songmap.json, or sung lines joined with beats.json
 *   GET /api/songs/<song id>/envelopes   envelopes.json (each stem's loudness 30 times a second)
 *   GET /api/songs/<song id>/roman       roman.json (Latin letters for non-Latin lyrics)
 *   GET /api/songs/<song id>/parts       the lyric lines and the host's saved parts
 *   PUT/DELETE /api/songs/<song id>/parts   host only: save or forget the parts
 *
 * The same answers as the old desktop room server's, which these replaced. The sample songs get invented ones, so every screen can
 * be tried before any song is prepared. Reading a file here is a SQLite read in the room's own
 * object (src/song-files.ts), so the room rules can ask for a song map without waiting.
 */
import { lyricsDetails, type LyricsDetails } from '../../src/lib/core/lyrics/details.ts';
import { foundFromFetch, type FoundLyrics } from '../../src/lib/core/lyrics/found.ts';
import { parseTimedLyrics } from '../../src/lib/core/lyrics/lyrics.ts';
import { DEFAULT_WORD_TIMING, timingFile, type WordTiming } from '../../src/lib/core/lyrics/word-timing.ts';
import type { TimedLyrics } from '../../src/lib/core/ports.ts';
import { lineSingers, partLines, singerRanges, type SongParts } from '../../src/lib/core/lyrics/parts.ts';
import { melodyDifficulty } from '../../src/lib/core/party/fair-score.ts';
import { heldLines, linesFromLyrics, linesFromNotes, parseBeats, parseSongMap, plainMap, songMapOf, type SongMap } from '../../src/lib/core/playback/trim.ts';
import { sameSinger, singersOf, type QueueEntry, type RoomState } from '../../src/lib/core/room/queue.ts';
import { demoMelody } from '../../src/lib/core/singing/demo-melody.ts';
import { parseMelody, type Melody } from '../../src/lib/core/singing/melody.ts';
import { melodyFor, twoVoices } from '../../src/lib/core/singing/two-voices.ts';
import type { Song } from '../../src/lib/core/songs/songs.ts';
import { demoEnvelopes, demoLyrics, demoRoman, isDemoSong } from '../../src/lib/core/stage/demo-stage.ts';
import { parseRawEnvelopes, parseRoman, type RawEnvelopes, type RomanLine, type StemEnvelopes } from '../../src/lib/core/stage/look.ts';

export const SONG_DATA_PATH = /^\/api\/songs\/([A-Za-z0-9:._%-]{1,200})\/(melody|lyrics|lyrics-details|songmap|envelopes|roman|parts)$/;

export interface SongDataSource {
	/** The stored folder (`stems/<package>/`, with the slash) of a prepared song's files, or null. */
	folder(songId: string): string | null;
	/** Whether a stored file is here, without reading it. */
	has(path: string): boolean;
	/** A stored file as text, or null when it is not there. */
	text(path: string): string | null;
	/** A number that changes whenever any stored file is kept or removed (SongFiles.revision). */
	revision(): number;
	/** The host's Word timing choice; the default when not given. */
	wordTiming?(): WordTiming;
}

type Ranges = (singer: string) => [number, number][] | undefined;

export class RoomSongData {
	/**
	 * Parsed files by path, for one revision of the stored files. A room message reads the song
	 * on stage's files (room.ts followSong), so a file is read and parsed once, then again only
	 * after a file is kept or removed: a song prepared again, or its recording changed.
	 */
	readonly #parsed = new Map<string, unknown>();
	#revision = -1;

	constructor(private readonly source: SongDataSource) {}

	/** Empties what was parsed when the stored files changed since the last read. */
	#fresh(): Map<string, unknown> {
		const revision = this.source.revision();
		if (revision !== this.#revision) {
			this.#parsed.clear();
			this.#revision = revision;
		}
		return this.#parsed;
	}

	/**
	 * One of a prepared song's JSON files, parsed with `parse`; null when missing or damaged. `as`
	 * names a second reading of the same file, so the two are kept apart.
	 */
	#file<T>(songId: string, name: string, parse: (value: unknown) => T | null, as = ''): T | null {
		const folder = this.source.folder(songId);
		if (!folder) return null;
		const parsed = this.#fresh();
		const key = `${folder}${name}${as}`;
		if (parsed.has(key)) return parsed.get(key) as T | null;
		const text = this.source.text(`${folder}${name}`);
		let value: T | null = null;
		if (text !== null) {
			try {
				value = parse(JSON.parse(text));
			} catch (error) {
				console.log(`[songs] damaged ${name} for ${songId}`, error instanceof Error ? error.message : String(error));
			}
		}
		parsed.set(key, value);
		return value;
	}

	melody(song: Song): Melody | null {
		return this.#file(song.id, 'melody.json', parseMelody) ?? (isDemoSong(song.id) ? demoMelody(song.id, song.duration) : null);
	}

	/**
	 * The file with the song's lyrics timed the host's way. Song prep times every choice at once,
	 * so a change reaches songs already prepared; a song without that file (prepared before the
	 * choices were timed together) keeps the default.
	 */
	#lyricsFile(song: Song): string {
		const name = timingFile(this.source.wordTiming?.() ?? DEFAULT_WORD_TIMING);
		if (name === 'lyrics.json') return name;
		const folder = this.source.folder(song.id);
		return folder && this.source.has(`${folder}${name}`) ? name : 'lyrics.json';
	}

	lyrics(song: Song): TimedLyrics | null {
		return this.#file(song.id, this.#lyricsFile(song), parseTimedLyrics) ?? (isDemoSong(song.id) ? demoLyrics(song.id, song.duration) : null);
	}

	/** Where the song's words and times came from, for the host's Lyrics details; null before its lyrics are timed. */
	lyricsDetails(song: Song): LyricsDetails | null {
		const found = this.#file(song.id, 'lyrics.found.json', (value) => value);
		return this.#file(song.id, this.#lyricsFile(song), (value) => lyricsDetails(value, found), ':details');
	}

	/** What LRCLIB had for the song, as song prep kept it (lyrics.found.json); null before its words are timed. */
	found(song: Song): FoundLyrics | null {
		return this.#file(song.id, 'lyrics.found.json', (value) => foundFromFetch(value, song.duration), `:found:${song.duration}`);
	}

	/** Every stem by its own name: the stage folds them into its four (parseEnvelopes), the mixer meters each part. */
	envelopes(song: Song): RawEnvelopes | StemEnvelopes | null {
		return this.#file(song.id, 'envelopes.json', parseRawEnvelopes) ?? (isDemoSong(song.id) ? demoEnvelopes(song.id, song.duration) : null);
	}

	roman(song: Song): (RomanLine | null)[] | null {
		return this.#file(song.id, 'roman.json', parseRoman) ?? (isDemoSong(song.id) ? demoRoman(song.id, song.duration) : null);
	}

	/** How hard the song's melody looks (party/fair-score.ts), once it has one. */
	difficulty(song: Song): number | null {
		const melody = this.melody(song);
		return melody ? melodyDifficulty(melody) : null;
	}

	/**
	 * A song's map: songmap.json if one was written by hand, else its sung lines (from the timed
	 * lyrics, else the melody) joined with its beats and bar starts. Lines from the lyrics run on
	 * while the vocals do (trim.ts heldLines), so a held last word is not part of a break. Without
	 * beats, skips use plain fades. `song.duration` is the recording's own length once its stems are
	 * here.
	 */
	songMap(song: Song): SongMap | null {
		const written = this.#file(song.id, 'songmap.json', parseSongMap);
		if (written) return written;
		const fromLyrics = this.#file(song.id, this.#lyricsFile(song), parseTimedLyrics);
		const lyricLines = fromLyrics ? linesFromLyrics(fromLyrics.lines) : [];
		const melody = this.melody(song);
		if (lyricLines.length) {
			const sung = melody ? heldLines(lyricLines, [...melody.notes, ...(melody.backing ?? [])]) : lyricLines;
			return songMapOf(song.duration, sung, this.#file(song.id, 'beats.json', parseBeats));
		}
		if (melody) {
			const lines = linesFromNotes(melody.notes);
			return this.source.folder(song.id) ? songMapOf(song.duration, lines, this.#file(song.id, 'beats.json', parseBeats)) : plainMap(song.duration, lines);
		}
		return isDemoSong(song.id) ? plainMap(song.duration, linesFromLyrics(demoLyrics(song.id, song.duration).lines)) : null;
	}

	/** The parts editor's lines for a song: its timed lyric lines with their section labels. */
	partLines(song: Song) {
		return partLines(this.lyrics(song)?.lines ?? []);
	}

	/** For live scoring: the stretches each singer of this entry is scored on. */
	ranges(entry: QueueEntry | null, saved: SongParts | null): Ranges {
		if (!entry) return () => undefined;
		const singers = singersOf(entry);
		// A side by side battle: everyone sings the whole song (party/battle.ts).
		if (singers.length < 2 || entry.battle?.format === 'side') return () => undefined;
		return singerRanges(singers, entry.cast, this.lyrics(entry.song)?.lines ?? [], saved);
	}

	/**
	 * Each singer's own notes where two sing different words at once (approved mockup "Two singers
	 * at once", 2026-12-06): the backing vocals' notes for the singer of the line sung over.
	 */
	melodies(entry: QueueEntry | null, saved: SongParts | null): (singer: string) => Melody | undefined {
		if (!entry) return () => undefined;
		const singers = singersOf(entry);
		const melody = this.melody(entry.song);
		const lines = this.lyrics(entry.song)?.lines ?? [];
		if (singers.length < 2 || entry.battle?.format === 'side' || !melody?.backing || !lines.length) return () => undefined;
		const voices = twoVoices(melody, lines, lineSingers(singers, entry.cast, lines, saved));
		if (!voices.length) return () => undefined;
		const own = new Map(singers.map((name) => [name, melodyFor(melody, voices, name)] as const));
		return (singer) => {
			const name = singers.find((n) => sameSinger(n, singer));
			const mine = name === undefined ? undefined : own.get(name);
			return mine === melody ? undefined : mine;
		};
	}

	/** For duet suggestions: what each of two singers would sing. Null without timed lyrics. */
	duetRanges(song: Song, saved: SongParts | null): [[number, number][], [number, number][]] | null {
		const lines = this.lyrics(song)?.lines ?? [];
		if (!lines.length) return null;
		const ranges = singerRanges(['1', '2'], undefined, lines, saved);
		return [ranges('1') ?? [], ranges('2') ?? []];
	}
}

/** A song in the room (on stage, queued or sung), by id. */
export function songInRoom(room: RoomState, id: string): Song | undefined {
	return [room.nowPlaying, ...room.queue, ...room.history].find((entry) => entry?.song.id === id)?.song;
}
