import { describe, expect, it } from 'vitest';
import { colorsFor, dedupeSongs, firstWorking, isMbid, listenCounts, musicBrainzQuery, rankDeezerSearch, rankRecordings, songFromDeezer, songFromMusicBrainz } from './catalog.ts';
import type { CatalogProvider } from '../ports.ts';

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

// Shaped like a recording from https://musicbrainz.org/ws/2/recording?query=…&fmt=json (checked 2026-12-03).
const recording = (overrides: Record<string, unknown> = {}) => ({
	id: '54977a6d-6636-45ec-b171-00900e9893f0',
	score: 100,
	title: 'Dancing Queen',
	length: 230_400,
	'artist-credit': [{ name: 'ABBA', joinphrase: '' }],
	isrcs: ['seaya7601010'],
	releases: [
		{ id: '40132db6-0000-4000-8000-000000000001', title: 'Hits Box', status: 'Bootleg' },
		{
			id: '40132db6-0000-4000-8000-000000000002',
			title: 'Arrival',
			status: 'Official',
			'release-group': { id: 'b1684968-0000-4000-8000-000000000003' }
		}
	],
	...overrides
});

describe('MusicBrainz recordings', () => {
	it('become songs with seconds, ISRC, the official album and its cover', () => {
		expect(songFromMusicBrainz(recording())).toEqual({
			id: 'musicbrainz:54977a6d-6636-45ec-b171-00900e9893f0',
			title: 'Dancing Queen',
			artist: 'ABBA',
			duration: 230,
			isrc: 'SEAYA7601010',
			album: 'Arrival',
			art: 'https://coverartarchive.org/release-group/b1684968-0000-4000-8000-000000000003/front-250',
			colors: colorsFor('musicbrainz:54977a6d-6636-45ec-b171-00900e9893f0')
		});
	});

	it('join every credited artist', () => {
		const song = songFromMusicBrainz(
			recording({ 'artist-credit': [{ name: 'Elton John', joinphrase: ' & ' }, { name: 'Kiki Dee' }] })
		);
		expect(song?.artist).toBe('Elton John & Kiki Dee');
	});

	it('are dropped without an id, title, artist or a sensible length', () => {
		expect(songFromMusicBrainz(recording({ id: '../etc' }))).toBeNull();
		expect(songFromMusicBrainz(recording({ title: '' }))).toBeNull();
		expect(songFromMusicBrainz(recording({ 'artist-credit': [] }))).toBeNull();
		expect(songFromMusicBrainz(recording({ length: null }))).toBeNull();
		expect(songFromMusicBrainz(recording({ length: 5 * 3_600_000 }))).toBeNull();
		expect(songFromMusicBrainz('nope')).toBeNull();
	});

	it('have no art when the release group id is odd', () => {
		const song = songFromMusicBrainz(recording({ releases: [{ title: 'X', 'release-group': { id: 'javascript:1' } }] }));
		expect(song?.album).toBe('X');
		expect(song?.art).toBeUndefined();
	});

	it('put the much-heard original ahead of a cover with a better text match', () => {
		const cover = recording({
			id: '11111111-1111-4111-8111-111111111111',
			title: 'Dancing Queen (ABBA)',
			'artist-credit': [{ name: 'Twinkle Twinkle Little Rock Star' }],
			score: 100
		});
		const original = recording({ score: 70 });
		const listens = new Map([
			['54977a6d-6636-45ec-b171-00900e9893f0', 2_000_000],
			['11111111-1111-4111-8111-111111111111', 300]
		]);
		expect(rankRecordings([cover, original], listens).map((song) => song.artist)).toEqual([
			'ABBA',
			'Twinkle Twinkle Little Rock Star'
		]);
		// Without listen counts, MusicBrainz's order stands.
		expect(rankRecordings([cover, original]).map((song) => song.artist)).toEqual(['Twinkle Twinkle Little Rock Star', 'ABBA']);
	});

	it('put concert recordings and remixes after the studio version', () => {
		const live = recording({ id: '33333333-3333-4333-8333-333333333333', disambiguation: 'live, 2022-09-04', album: 'x' });
		const remix = recording({
			id: '44444444-4444-4444-8444-444444444444',
			title: 'Dancing Queen (club)',
			releases: [{ title: 'Club', status: 'Official', 'release-group': { id: 'b1684968-0000-4000-8000-000000000009', 'secondary-types': ['Remix'] } }]
		});
		const studio = recording({ title: 'Dancing Queen ', score: 90 });
		const listens = new Map([['33333333-3333-4333-8333-333333333333', 25_000], ['54977a6d-6636-45ec-b171-00900e9893f0', 10_000]]);
		const order = rankRecordings([live, remix, studio], listens).map((song) => song.id);
		expect(order[0]).toBe('musicbrainz:54977a6d-6636-45ec-b171-00900e9893f0');
	});

	it('read listen counts and skip odd entries', () => {
		const counts = listenCounts([
			{ recording_mbid: '54977a6d-6636-45ec-b171-00900e9893f0', total_listen_count: 12 },
			{ recording_mbid: 'nope', total_listen_count: 5 },
			{ recording_mbid: '11111111-1111-4111-8111-111111111111', total_listen_count: null },
			null
		]);
		expect([...counts]).toEqual([['54977a6d-6636-45ec-b171-00900e9893f0', 12]]);
		expect(listenCounts({ error: 'x' }).size).toBe(0);
	});

	it('list one song once and skip broken entries', () => {
		const twin = recording({ id: '22222222-2222-4222-8222-222222222222', releases: [] });
		expect(rankRecordings([recording(), twin, null, { title: 'x' }])).toHaveLength(1);
	});
});

describe('MusicBrainz search text', () => {
	it('matches the words against titles, whole titles and artists', () => {
		expect(musicBrainzQuery('  Dancing Queen  ABBA ')).toBe(
			'(recording:"dancing queen abba"^6 OR recording:(dancing queen abba)^2 OR artist:(dancing queen abba))'
		);
	});

	it('cannot be broken by search syntax', () => {
		const query = musicBrainzQuery('AC/DC: "Back" (in) [Black]! ~*? \\ +-');
		expect(query).toContain('recording:(ac dc back in black)^2');
		expect(musicBrainzQuery('Rock AND Roll NOT')).toContain('recording:(rock and roll not)');
		expect(musicBrainzQuery('"():*')).toBe('');
		expect(musicBrainzQuery('   ')).toBe('');
	});

	it('knows a MusicBrainz id', () => {
		expect(isMbid('54977a6d-6636-45ec-b171-00900e9893f0')).toBe(true);
		expect(isMbid('54977A6D-6636-45ec-b171-00900e9893f0')).toBe(false);
		expect(isMbid(42)).toBe(false);
	});
});

describe('ranking a Deezer search', () => {
	// Ranks from Deezer's searches on 2026-12-04, in Deezer's order.
	const t = (id: number, title: string, artist: string, rank: number) => ({ id, title, duration: 200, rank, artist: { name: artist } });
	const tracks = [
		t(1, 'Dancing Queen', 'ABBA', 463121),
		t(2, "Dancing Queen (From 'Mamma Mia!')", 'Meryl Streep', 649986),
		t(5, 'The Winner Takes It All', 'ABBA', 930393),
		t(3, 'Dancing Queen', 'A*Teens', 253730),
		t(4, 'Dancing Queen', 'ABBA', 908295)
	];

	it("puts title matches first in Deezer's order, and keeps the most popular copy", () => {
		const ranked = rankDeezerSearch('dancing queen', tracks);
		expect(ranked.map((s) => s.id)).toEqual(['deezer:4', 'deezer:2', 'deezer:3', 'deezer:5']);
	});

	it('uses the artist when the title alone does not match every word', () => {
		expect(rankDeezerSearch('dancing queen abba', tracks)[0].id).toBe('deezer:4');
		expect(rankDeezerSearch('abba', tracks).map((s) => s.id)).toEqual(['deezer:4', 'deezer:5', 'deezer:2', 'deezer:3']);
	});

	it("puts the artist whose whole name was typed ahead of a longer name, whatever Deezer's rank", () => {
		const adele = [t(10, 'Sdk', 'Adèle Castillon', 997215), t(11, 'Set Fire to the Rain', 'Adele', 755366)];
		expect(rankDeezerSearch('adele', adele).map((s) => s.artist)).toEqual(['Adele', 'Adèle Castillon']);
	});

	it('skips tracks it cannot read', () => {
		expect(rankDeezerSearch('x', [null, { id: 9 }])).toEqual([]);
	});
});
