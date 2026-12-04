import { describe, expect, it } from 'vitest';
import { RoomSongData } from '../src/song-data.ts';
import { DEMO_SONGS, type Song } from '../../src/lib/core/songs/songs.ts';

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

function data(files: Record<string, string>, folder: string | null = FOLDER) {
	let reads = 0;
	const songData = new RoomSongData({
		folder: (songId) => (songId === SONG.id ? folder : null),
		text: (path) => {
			reads++;
			return files[path] ?? null;
		}
	});
	return { songData, reads: () => reads };
}

describe("a song's files in the room", () => {
	it('reads the timed lyrics song prep kept beside the stems', () => {
		const { songData } = data({
			[`${FOLDER}lyrics.json`]: JSON.stringify(LYRICS)
		});
		expect(songData.lyrics(SONG)?.lines.map((line) => line.text)).toEqual(['first line', 'second line']);
		expect(songData.partLines(SONG)).toHaveLength(2);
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
