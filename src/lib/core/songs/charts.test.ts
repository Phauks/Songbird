import { describe, expect, it } from 'vitest';
import {
	CHART_PLAYLISTS,
	CHARTS,
	chartForLanguage,
	chartFromDeezer,
	chartPlace,
	isChart,
	listensFromPopularity,
	recordingsFromIsrc,
	recordingsFromSearch
} from './charts.ts';

const A = 'a502f559-f70c-4e0d-a5e5-e0cc319d0bd7';
const B = '0ea4b1f6-4766-4dd1-8b3b-9ed8bba9ea5a';
const track = (id: number, title: string, artist: string) => ({ id, title, duration: 200, artist: { name: artist }, album: { title: 'X' } });

describe('charts', () => {
	it('lists the world first and knows only its own charts', () => {
		expect(CHARTS[0]).toBe('world');
		expect(CHARTS).toHaveLength(Object.keys(CHART_PLAYLISTS).length);
		expect(isChart('US')).toBe(true);
		expect(isChart('XX')).toBe(false);
		expect(isChart('toString')).toBe(false);
	});

	it("starts on the device's region when there is a chart for it", () => {
		expect(chartForLanguage('en-US')).toBe('US');
		expect(chartForLanguage('pt-BR')).toBe('BR');
		expect(chartForLanguage('sv')).toBe('SE');
		expect(chartForLanguage('en-AQ')).toBe('world');
		expect(chartForLanguage('not a tag')).toBe('world');
		expect(chartForLanguage(undefined)).toBe('world');
	});

	it('reads a Deezer playlist into songs in order, skipping odd entries and copies', () => {
		const chart = chartFromDeezer('US', { data: [track(1, 'One', 'A'), { id: 2 }, track(3, 'Two', 'B'), track(4, 'One', 'A')] });
		expect(chart.id).toBe('US');
		expect(chart.songs.map((song) => song.title)).toEqual(['One', 'Two']);
		expect(chartFromDeezer('US', null).songs).toEqual([]);
	});

	it("finds a song's place by id, ISRC, or title and artist", () => {
		const chart = chartFromDeezer('US', { data: [track(1, 'One', 'A'), track(3, 'Dancing Queen', 'ABBA')] });
		expect(chartPlace(chart, { id: 'deezer:1', title: '', artist: '' })).toBe(1);
		expect(chartPlace(chart, { id: 'deezer:9', title: 'dancing queen', artist: 'Abba' })).toBe(2);
		expect(chartPlace(chart, { id: 'deezer:9', title: 'Waterloo', artist: 'ABBA' })).toBeNull();
		expect(chartPlace(null, { id: 'deezer:1', title: 'One', artist: 'A' })).toBeNull();
	});
});

describe('listen counts', () => {
	it('reads recording ids from an ISRC lookup', () => {
		expect(recordingsFromIsrc({ recordings: [{ id: A }, { id: 'bad' }, null] })).toEqual([A]);
		expect(recordingsFromIsrc({})).toEqual([]);
	});

	it('keeps only search hits with the same title and artist', () => {
		const answer = {
			recordings: [
				{ id: A, title: 'Dancing Queen', 'artist-credit': [{ name: 'ABBA' }] },
				{ id: B, title: 'Dancing Queen', 'artist-credit': [{ name: 'Glee Cast' }] }
			]
		};
		expect(recordingsFromSearch(answer, 'dancing queen', 'Abba')).toEqual([A]);
		expect(recordingsFromSearch(answer, 'Waterloo', 'ABBA')).toEqual([]);
	});

	it('takes the recording with the most listens, not a sum', () => {
		const answer = [
			{ recording_mbid: A, total_listen_count: 867676, total_user_count: 116200 },
			{ recording_mbid: B, total_listen_count: 1200, total_user_count: 300 },
			{ recording_mbid: B, total_listen_count: null, total_user_count: null }
		];
		expect(listensFromPopularity(answer)).toEqual({ listens: 867676, listeners: 116200 });
		expect(listensFromPopularity([{ recording_mbid: A, total_listen_count: null }])).toBeNull();
		expect(listensFromPopularity('odd')).toBeNull();
	});
});
