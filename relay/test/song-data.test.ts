import { describe, expect, it } from 'vitest';
import { RoomSongData } from '../src/song-data.ts';
import { DEMO_SONGS, type Song } from '../../src/lib/core/songs/songs.ts';
import type { WordTiming } from '../../src/lib/core/lyrics/word-timing.ts';

const SONG: Song = {
	id: 'deezer:1',
	title: 'A song',
	artist: 'Someone',
	duration: 60,
	colors: ['#000000', '#ffffff']
};
const FOLDER = 'stems/abc/htdemucs/';

const LYRICS = {
	source: 'lrclib',
	lines: [
		{
			text: 'first line',
			words: [
				{ text: 'first', start: 10, end: 11 },
				{ text: 'line', start: 11, end: 12 }
			]
		},
		{
			text: 'second line',
			words: [
				{ text: 'second', start: 30, end: 31 },
				{ text: 'line', start: 31, end: 32 }
			]
		}
	]
};
const BEATS = {
	beats: Array.from({ length: 120 }, (_, i) => i * 0.5),
	downbeats: Array.from({ length: 30 }, (_, i) => i * 2)
};

function data(files: Record<string, string>, folder: string | null = FOLDER, wordTiming: WordTiming = 'songbird-lrclib') {
	let reads = 0;
	let revision = 0;
	const songData = new RoomSongData({
		folder: (songId) => (songId === SONG.id ? folder : null),
		has: (path) => path in files,
		text: (path) => {
			reads++;
			return files[path] ?? null;
		},
		revision: () => revision,
		wordTiming: () => wordTiming
	});
	/** Keeps a file again, as song prep does when a song is prepared again. */
	const keep = (path: string, text: string) => {
		files[path] = text;
		revision++;
	};
	return { songData, reads: () => reads, keep };
}

describe("a song's files in the room", () => {
	it('reads the timed lyrics song prep kept beside the stems', () => {
		const { songData } = data({
			[`${FOLDER}lyrics.json`]: JSON.stringify(LYRICS)
		});
		expect(songData.lyrics(SONG)?.lines.map((line) => line.text)).toEqual(['first line', 'second line']);
		expect(songData.partLines(SONG)).toHaveLength(2);
	});

	it("serves the lyrics timed the host's way, and the default for a song without that file", () => {
		const theirs = { ...LYRICS, lines: [{ ...LYRICS.lines[0], text: 'lrclib first line' }, LYRICS.lines[1]] };
		const files = {
			[`${FOLDER}lyrics.json`]: JSON.stringify(LYRICS),
			[`${FOLDER}lyrics-lrclib-first.json`]: JSON.stringify(theirs)
		};
		expect(data(files, FOLDER, 'lrclib-first').songData.lyrics(SONG)?.lines[0].text).toBe('lrclib first line');
		expect(data(files, FOLDER, 'songbird-lrclib').songData.lyrics(SONG)?.lines[0].text).toBe('first line');
		expect(data(files, FOLDER, 'songbird').songData.lyrics(SONG)?.lines[0].text).toBe('first line');
	});

	it("gives the host the lyrics details from the timed lyrics and what was found, apart from the lyrics", () => {
		const { songData } = data({
			[`${FOLDER}lyrics.json`]: JSON.stringify({ ...LYRICS, report: { placement: 'line-times', line_offset: -0.5, word_timed_lines: 2, repaired_lines: 1 } }),
			[`${FOLDER}lyrics.found.json`]: JSON.stringify({ found: true, lrclibId: 42, lrclibDuration: 60, synced: true })
		});
		expect(songData.lyrics(SONG)?.lines).toHaveLength(2);
		expect(songData.lyricsDetails(SONG)).toMatchObject({ wordsFrom: 'lrclib', lrclibId: 42, lineShift: -0.5, repairedLines: 1, words: 4 });
		expect(songData.lyrics(SONG)?.lines).toHaveLength(2);
		expect(data({}).songData.lyricsDetails(SONG)).toBeNull();
	});

	it('has nothing for a song that is not prepared, or whose file is damaged', () => {
		expect(data({}, null).songData.lyrics(SONG)).toBeNull();
		expect(data({ [`${FOLDER}lyrics.json`]: '{"lines": [' }).songData.lyrics(SONG)).toBeNull();
		expect(data({}).songData.songMap(SONG)).toBeNull();
		expect(data({}).songData.melody(SONG)).toBeNull();
	});

	it('maps the song from its sung lines and bar starts, so skips land on bar lines', () => {
		const { songData } = data({
			[`${FOLDER}lyrics.json`]: JSON.stringify(LYRICS),
			[`${FOLDER}beats.json`]: JSON.stringify(BEATS)
		});
		const map = songData.songMap(SONG)!;
		expect(map.lines[0].from).toBe(10);
		expect(map.downbeats.length).toBeGreaterThan(1);
		// Without beats the map still has the sung lines.
		const plain = data({
			[`${FOLDER}lyrics.json`]: JSON.stringify(LYRICS)
		}).songData.songMap(SONG)!;
		expect(plain.lines[0].from).toBe(10);
		expect(plain.downbeats).toHaveLength(0);
	});

	it('a line runs on while its last word is held, so the gap after it is not a break', () => {
		const melody = { version: 1, pitch_tag: 'test', hop_seconds: 0.01, tuning_cents: 0, contour: [], notes: [{ start: 11.2, end: 14.5, midi: 60, long: true }] };
		const { songData } = data({
			[`${FOLDER}lyrics.json`]: JSON.stringify(LYRICS),
			[`${FOLDER}melody.json`]: JSON.stringify(melody)
		});
		expect(songData.songMap(SONG)!.lines[0]).toMatchObject({ from: 10, to: 14.5 });
	});

	it('takes a song map written by hand over one worked out', () => {
		const written = { duration: 60, lines: [{ from: 5, to: 8 }] };
		const map = data({
			[`${FOLDER}songmap.json`]: JSON.stringify(written),
			[`${FOLDER}lyrics.json`]: JSON.stringify(LYRICS)
		}).songData.songMap(SONG);
		expect(map?.lines[0].from).toBe(5);
	});

	it('reads a file once while it stays the same, so live scoring keeps the same melody', () => {
		const { songData, reads } = data({
			[`${FOLDER}lyrics.json`]: JSON.stringify(LYRICS)
		});
		const first = songData.lyrics(SONG);
		expect(songData.lyrics(SONG)).toBe(first);
		expect(reads()).toBe(1);
	});

	it('reads a file again once it is kept again, also at the same length', () => {
		const { songData, reads, keep } = data({
			[`${FOLDER}lyrics.json`]: JSON.stringify(LYRICS)
		});
		expect(songData.lyrics(SONG)?.lines[0].text).toBe('first line');
		// A changed recording: new words of the same length.
		keep(`${FOLDER}lyrics.json`, JSON.stringify(LYRICS).replace('first line', 'other line'));
		expect(songData.lyrics(SONG)?.lines[0].text).toBe('other line');
		expect(reads()).toBe(2);
	});

	it('invents lyrics, a melody and the rest for the sample songs', () => {
		const { songData } = data({});
		const sample = DEMO_SONGS[0];
		expect(songData.lyrics(sample)?.lines.length).toBeGreaterThan(0);
		expect(songData.melody(sample)).not.toBeNull();
		expect(songData.songMap(sample)).not.toBeNull();
		expect(songData.envelopes(sample)).not.toBeNull();
	});
});
