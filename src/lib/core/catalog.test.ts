import { describe, expect, it } from 'vitest';
import { colorsFor, dedupeSongs, firstWorking, songFromDeezer } from './catalog.ts';
import type { CatalogProvider } from './ports.ts';

const track = {
	id: 4091937401,
	title: 'Bohemian Rhapsody',
	isrc: 'GBUM71029604',
	duration: 354,
	artist: { name: 'Queen' },
	album: { title: 'A Night At The Opera', cover_medium: 'https://cdn-images.dzcdn.net/images/cover/x/250x250.jpg' }
};

describe('Deezer tracks', () => {
	it('become songs with ISRC, album and art', () => {
		expect(songFromDeezer(track)).toMatchObject({
			id: 'deezer:4091937401',
			title: 'Bohemian Rhapsody',
			artist: 'Queen',
			duration: 354,
			isrc: 'GBUM71029604',
			album: 'A Night At The Opera',
			art: 'https://cdn-images.dzcdn.net/images/cover/x/250x250.jpg'
		});
	});

	it('are dropped when a field is missing or odd', () => {
		expect(songFromDeezer({ ...track, duration: 0 })).toBeNull();
		expect(songFromDeezer({ ...track, artist: undefined })).toBeNull();
		expect(songFromDeezer(null)).toBeNull();
	});

	it('keep art only from https addresses', () => {
		expect(songFromDeezer({ ...track, album: { cover_medium: 'http://x/y.jpg' } })?.art).toBeUndefined();
	});

	it('list one recording once', () => {
		const a = songFromDeezer(track)!;
		const b = songFromDeezer({ ...track, id: 2, title: 'BOHEMIAN RHAPSODY' })!;
		const c = songFromDeezer({ ...track, id: 3, artist: { name: 'Panic! At The Disco' } })!;
		expect(dedupeSongs([a, b, c]).map((song) => song.id)).toEqual([a.id, c.id]);
	});

	it('always get the same placeholder colours', () => {
		expect(colorsFor('deezer:1')).toEqual(colorsFor('deezer:1'));
	});
});

describe('chained catalogues', () => {
	const provider = (id: string, result: () => Promise<never[]>): CatalogProvider => ({
		id,
		name: id,
		search: result,
		get: async () => undefined
	});

	it('moves on only when a catalogue fails', async () => {
		const failing = provider('deezer', () => Promise.reject(new Error('offline')));
		const empty = provider('youtube', async () => []);
		expect(await firstWorking([failing, empty]).search('x')).toEqual([]);
	});

	it('reports the last failure when every catalogue fails', async () => {
		const failing = provider('deezer', () => Promise.reject(new Error('offline')));
		await expect(firstWorking([failing]).search('x')).rejects.toThrow('offline');
	});
});
