import { describe, expect, it } from 'vitest';
import { channelArtist, findOriginal, pickCandidate, scoreCandidate } from './audio-match.ts';
import type { AudioCandidate, AudioSource } from '../ports.ts';
import type { Song } from './songs.ts';

const song: Song = {
	id: 'sp-1',
	title: 'Neon Harbor',
	artist: 'The Midnight Ferries',
	duration: 214,
	isrc: 'USABC2600001',
	colors: ['#000000', '#ffffff']
};

const candidate = (over: Partial<AudioCandidate>): AudioCandidate => ({
	sourceId: 'youtube',
	ref: 'x',
	title: 'Neon Harbor',
	artist: 'The Midnight Ferries - Topic',
	duration: 214,
	kind: 'official-audio',
	...over
});

describe('picking the original recording', () => {
	it('prefers the official audio upload over the music video', () => {
		const { match } = pickCandidate(song, [
			candidate({ ref: 'video', kind: 'music-video', title: 'The Midnight Ferries - Neon Harbor (Official Video)', artist: 'MidnightFerriesVEVO', duration: 215 }),
			candidate({ ref: 'topic' })
		]);
		expect(match?.candidate.ref).toBe('topic');
	});

	it('rejects a length more than 3 seconds off', () => {
		const result = scoreCandidate(song, candidate({ duration: 240 }));
		expect('reason' in result && result.reason).toMatch(/Length differs by 26/);
	});

	it('accepts a length gap when the ISRC matches', () => {
		expect('score' in scoreCandidate(song, candidate({ duration: 230, isrc: 'usabc2600001' }))).toBe(true);
	});

	it('rejects live, karaoke and other versions unless the song is one', () => {
		expect('reason' in scoreCandidate(song, candidate({ title: 'Neon Harbor (Live at Red Rocks)' }))).toBe(true);
		expect('reason' in scoreCandidate(song, candidate({ title: 'Neon Harbor - Karaoke Version' }))).toBe(true);
		expect('reason' in scoreCandidate(song, candidate({ title: 'The Midnight Ferries - Neon Harbor (Down Tuned)' }))).toBe(true);
		expect('reason' in scoreCandidate(song, candidate({ title: 'Neon Harbor [Pitched Up]' }))).toBe(true);
		const live = { ...song, title: 'Neon Harbor (Live)' };
		expect('score' in scoreCandidate(live, candidate({ title: 'Neon Harbor (Live)' }))).toBe(true);
	});

	it('rejects the original when the song is a remix, live or another version of it', () => {
		const remix = { ...song, title: 'Neon Harbor (Goldenloop Remix)', duration: 168, isrc: undefined };
		// A music video may run up to 90 seconds longer than its track, so length alone lets the original in.
		const original = candidate({ kind: 'music-video', title: 'The Midnight Ferries - Neon Harbor (Official Video)', artist: 'The Midnight Ferries', duration: 227 });
		const result = scoreCandidate(remix, original, 'video');
		expect('reason' in result && result.reason).toMatch(/different version \(not "remix"\)/);
		expect('score' in scoreCandidate(remix, candidate({ title: 'Neon Harbor (Goldenloop Remix)', duration: 168 }), 'video')).toBe(true);
		const live = { ...song, title: 'Neon Harbor (Live)', isrc: undefined };
		expect('reason' in scoreCandidate(live, candidate({ title: 'Neon Harbor' }))).toBe(true);
		// A title that only holds the word is not a version: the upload holds it too.
		const named = { ...song, title: 'Live Forever', isrc: undefined };
		expect('score' in scoreCandidate(named, candidate({ title: 'Live Forever' }))).toBe(true);
	});

	it("prefers the artist's own channel over a lyric channel's copy of the same length", () => {
		const { match } = pickCandidate(song, [
			candidate({ ref: 'lyrics', kind: 'other', title: 'The Midnight Ferries - Neon Harbor (Lyrics)', artist: '7clouds' }),
			candidate({ ref: 'own', kind: 'other', title: 'The Midnight Ferries - Neon Harbor (Official Lyric Video)', artist: 'The Midnight Ferries', duration: 215 })
		]);
		expect(match?.candidate.ref).toBe('own');
		expect(match?.reasons).toContain("Artist's own channel");
	});

	it('rejects extended mixes, mashups and hour-long loops', () => {
		for (const title of ['Neon Harbor (Extended Mix)', 'Neon Harbor x Other Song Mashup', 'Neon Harbor 1 Hour Loop'])
			expect('reason' in scoreCandidate(song, candidate({ title }))).toBe(true);
	});

	it('rejects a different song of the same length', () => {
		expect('reason' in scoreCandidate(song, candidate({ title: 'Paper Planets' }))).toBe(true);
	});

	it('matches titles in other scripts without mixing up similar ones', () => {
		// Invented titles: がっこう (school) and かっこう (cuckoo) differ only by a voicing mark.
		const jp = { ...song, title: 'がっこう', artist: '夜行フェリーズ' };
		const jpCandidate = (title: string) => candidate({ title, artist: '夜行フェリーズ - Topic' });
		expect('score' in scoreCandidate(jp, jpCandidate('がっこう'))).toBe(true);
		expect('reason' in scoreCandidate(jp, jpCandidate('かっこう'))).toBe(true);
	});

	it('reads the artist from a Topic channel', () => {
		expect(channelArtist('The Midnight Ferries - Topic')).toBe('The Midnight Ferries');
	});
});

describe('picking a music video to show on the stage', () => {
	const video = (over: Partial<AudioCandidate> = {}) =>
		candidate({
			ref: 'video',
			kind: 'music-video',
			title: 'The Midnight Ferries - Neon Harbor (Official Video)',
			artist: 'MidnightFerriesVEVO',
			duration: 262,
			...over
		});

	it('prefers the music video over the Topic upload', () => {
		const { match } = pickCandidate(song, [candidate({ ref: 'topic' }), video()], 'video');
		expect(match?.candidate.ref).toBe('video');
	});

	it('accepts a video with a long intro that audio mode would reject', () => {
		expect('reason' in scoreCandidate(song, video())).toBe(true);
		expect('score' in scoreCandidate(song, video(), 'video')).toBe(true);
	});

	it('still rejects a video far longer or shorter than the track', () => {
		expect('reason' in scoreCandidate(song, video({ duration: 214 + 91 }), 'video')).toBe(true);
		expect('reason' in scoreCandidate(song, video({ duration: 214 - 11 }), 'video')).toBe(true);
	});

	it('falls back to the Topic upload when there is no video', () => {
		const { match } = pickCandidate(song, [candidate({ ref: 'topic' })], 'video');
		expect(match?.candidate.ref).toBe('topic');
	});

	it('still rejects live versions and other songs', () => {
		expect('reason' in scoreCandidate(song, video({ title: 'Neon Harbor (Live Video)' }), 'video')).toBe(true);
		expect('reason' in scoreCandidate(song, video({ title: 'Paper Planets (Official Video)' }), 'video')).toBe(true);
	});
});

describe('asking sources in order', () => {
	const source = (id: string, found: AudioCandidate[] | Error): AudioSource => ({
		id,
		find: async () => {
			if (found instanceof Error) throw found;
			return found;
		},
		fetch: async () => ({ path: '/tmp/x', codec: 'opus' })
	});

	it('uses the local folder first when it has the song', async () => {
		const result = await findOriginal(song, [
			source('local', [candidate({ sourceId: 'local', kind: 'local-file', ref: '/music/neon.flac' })]),
			source('youtube', [candidate({})])
		]);
		expect(result.source?.id).toBe('local');
	});

	it('falls through to YouTube and survives a failing source', async () => {
		const result = await findOriginal(song, [source('local', new Error('folder missing')), source('youtube', [candidate({})])]);
		expect(result.source?.id).toBe('youtube');
	});

	it('reports why nothing matched', async () => {
		const result = await findOriginal(song, [source('youtube', [candidate({ duration: 300 })])]);
		expect(result.source).toBeNull();
		if (!result.source) expect(result.rejected).toHaveLength(1);
	});
});
