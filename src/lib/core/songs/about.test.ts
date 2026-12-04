import { describe, expect, it } from 'vitest';
import { aboutAlbumFromMusicBrainz, aboutArtistFromMusicBrainz, clipSummary, deezerPageFor, mbidFromUrlLookup, releaseGroupFromSearch, releaseGroupOf, withWikipedia } from './about.ts';

// Trimmed from MusicBrainz and Wikipedia answers for ABBA on 2026-12-04.
const ABBA = 'd87e52c5-bb8d-4da8-b941-9f4928627dc8';
const abba = {
	id: ABBA,
	type: 'Group',
	country: 'SE',
	'life-span': { begin: '1972-09', end: '2022', ended: true },
	genres: [{ name: 'pop', count: 20 }, { name: 'europop', count: 9 }, { name: 'disco', count: 12 }, { name: 'schlager', count: 1 }],
	relations: [{ type: 'wikidata', url: { resource: 'https://www.wikidata.org/wiki/Q18233' } }]
};

describe('about an artist or album', () => {
	it('names the Deezer page MusicBrainz links', () => {
		expect(deezerPageFor('deezer-artist:180')).toBe('https://www.deezer.com/artist/180');
		expect(deezerPageFor('deezer-album:100323')).toBe('https://www.deezer.com/album/100323');
		expect(deezerPageFor('deezer:1')).toBeNull();
	});

	it('finds the one artist or release a Deezer page is linked to', () => {
		expect(mbidFromUrlLookup({ relations: [{ artist: { id: ABBA } }] }, 'artist')).toBe(ABBA);
		const other = '11111111-2222-3333-4444-555555555555';
		expect(mbidFromUrlLookup({ relations: [{ artist: { id: ABBA } }, { artist: { id: other } }] }, 'artist')).toBeNull();
		expect(mbidFromUrlLookup({ error: 'Not Found' }, 'release')).toBeNull();
		expect(releaseGroupOf({ 'release-group': { id: other } })).toBe(other);
	});

	it('matches a release group by exact title and artist', () => {
		const found = { 'release-groups': [{ id: ABBA, title: 'Gold: Greatest Hits', 'artist-credit': [{ artist: { name: 'ABBA' } }] }] };
		expect(releaseGroupFromSearch(found, 'gold greatest hits', 'abba')).toBe(ABBA);
		expect(releaseGroupFromSearch(found, 'More Gold', 'ABBA')).toBeNull();
	});

	it("reads a group's years, country, top genres and Wikidata item", () => {
		expect(aboutArtistFromMusicBrainz(abba)).toEqual({
			facts: [
				{ kind: 'formed', value: '1972' },
				{ kind: 'ended', value: '2022' },
				{ kind: 'country', value: 'SE' },
				{ kind: 'genres', value: 'pop, disco, europop' }
			],
			wikidata: 'Q18233',
			musicbrainzUrl: `https://musicbrainz.org/artist/${ABBA}`
		});
		expect(aboutArtistFromMusicBrainz({ ...abba, type: 'Person', 'life-span': { begin: '1950' } })?.facts[0]).toEqual({ kind: 'born', value: '1950' });
		expect(aboutArtistFromMusicBrainz({ id: 'nope' })).toBeNull();
	});

	it("reads an album's first release year", () => {
		expect(aboutAlbumFromMusicBrainz({ id: ABBA, 'first-release-date': '1992-09-21' })?.facts).toEqual([{ kind: 'released', value: '1992' }]);
	});

	it("adds Wikipedia's opening paragraph and picture, never a disambiguation page", () => {
		const summary = {
			type: 'standard',
			extract: 'ABBA were a Swedish pop music group formed in Stockholm in 1972.',
			content_urls: { desktop: { page: 'https://en.wikipedia.org/wiki/ABBA' } },
			thumbnail: { source: 'https://upload.wikimedia.org/x.png' }
		};
		expect(withWikipedia({ facts: [] }, summary)).toEqual({ facts: [], summary: summary.extract, sourceUrl: 'https://en.wikipedia.org/wiki/ABBA', image: 'https://upload.wikimedia.org/x.png' });
		expect(withWikipedia({ facts: [] }, { ...summary, type: 'disambiguation' })).toEqual({ facts: [] });
		expect(withWikipedia({ facts: [] }, { ...summary, thumbnail: { source: 'https://elsewhere.example/x.png' } }).image).toBeUndefined();
		expect(withWikipedia({ facts: [] }, { ...summary, thumbnail: { source: 'https://thumb.wikimedia.org/a/330px-x.png' } }).image).toBe('https://thumb.wikimedia.org/a/330px-x.png');
	});

	it('cuts a long paragraph at a sentence end', () => {
		const text = `${'A short sentence. '.repeat(80)}`;
		const cut = clipSummary(text, 100);
		expect(cut.length).toBeLessThanOrEqual(100);
		expect(cut.endsWith('.')).toBe(true);
	});
});
