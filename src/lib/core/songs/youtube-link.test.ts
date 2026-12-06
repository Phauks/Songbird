import { describe, expect, it } from 'vitest';
import type { CatalogProvider, LinkedVideos } from '../ports.ts';
import type { Song } from './songs.ts';
import {
	fitsGuess,
	GUESSED_SECONDS,
	guessFromVideo,
	linkedVideo,
	linkSongId,
	readYouTubeLink,
	recordingIdsFromUrl,
	songFromLink,
	videoPicture
} from './youtube-link.ts';

const RICK = 'dQw4w9WgXcQ';

describe('readYouTubeLink', () => {
	it('reads every usual kind of video link', () => {
		for (const link of [
			`https://www.youtube.com/watch?v=${RICK}`,
			`https://youtube.com/watch?v=${RICK}&list=PL123&index=2`,
			`https://m.youtube.com/watch?v=${RICK}`,
			`https://music.youtube.com/watch?v=${RICK}&si=abc`,
			`https://youtu.be/${RICK}?si=abc`,
			`https://www.youtube.com/shorts/${RICK}`,
			`https://www.youtube.com/embed/${RICK}`,
			`https://www.youtube.com/live/${RICK}?feature=share`,
			`https://www.youtube-nocookie.com/embed/${RICK}`,
			`youtu.be/${RICK}`,
			`www.youtube.com/watch?v=${RICK}`,
			`  http://youtube.com/watch?v=${RICK}  `
		])
			expect(readYouTubeLink(link), link).toEqual({ kind: 'video', video: RICK });
	});

	it('tells a YouTube link that is not to one video', () => {
		expect(readYouTubeLink('https://www.youtube.com/playlist?list=PL9tY0BWXOZFt')).toEqual({ kind: 'other' });
		expect(readYouTubeLink('https://www.youtube.com/@RickAstleyYT')).toEqual({ kind: 'other' });
		expect(readYouTubeLink('https://www.youtube.com/watch?v=short')).toEqual({ kind: 'other' });
		expect(readYouTubeLink('https://youtu.be/')).toEqual({ kind: 'other' });
	});

	it('leaves words and other sites to the search', () => {
		expect(readYouTubeLink('never gonna give you up')).toBeNull();
		expect(readYouTubeLink('abba')).toBeNull();
		expect(readYouTubeLink(`https://example.com/watch?v=${RICK}`)).toBeNull();
		expect(readYouTubeLink(`https://youtube.com.evil.test/watch?v=${RICK}`)).toBeNull();
		expect(readYouTubeLink(`javascript://youtube.com/watch?v=${RICK}`)).toBeNull();
		expect(readYouTubeLink('')).toBeNull();
	});
});

describe('link song ids', () => {
	it('carry the video', () => {
		expect(linkSongId(RICK)).toBe('youtube:dQw4w9WgXcQ');
		expect(linkedVideo({ id: linkSongId(RICK) })).toBe(RICK);
		expect(linkedVideo({ id: 'deezer:123' })).toBeNull();
		expect(linkedVideo({ id: 'youtube:../../etc' })).toBeNull();
		expect(videoPicture(RICK)).toBe('https://i.ytimg.com/vi/dQw4w9WgXcQ/mqdefault.jpg');
	});
});

describe('recordingIdsFromUrl', () => {
	it('lists audio recordings before video ones, each once', () => {
		// Shortened from MusicBrainz's answer for the video, 2026-12-06.
		const answer = {
			relations: [
				{ 'target-type': 'recording', recording: { id: 'cd29e7db-0e71-43e3-95f1-aa9cf4a2de32', video: true } },
				{ 'target-type': 'recording', recording: { id: '8f3471b5-7e6a-48da-86a9-c1c07a0f47ae', video: false } },
				{ 'target-type': 'recording', recording: { id: '8f3471b5-7e6a-48da-86a9-c1c07a0f47ae', video: false } },
				{ 'target-type': 'release', release: { id: 'ff6c55fc-6fd1-47d9-a623-dff39181e7c8' } },
				{ 'target-type': 'recording', recording: { id: 'not an id' } }
			]
		};
		expect(recordingIdsFromUrl(answer)).toEqual(['8f3471b5-7e6a-48da-86a9-c1c07a0f47ae', 'cd29e7db-0e71-43e3-95f1-aa9cf4a2de32']);
		expect(recordingIdsFromUrl(null)).toEqual([]);
		expect(recordingIdsFromUrl({ error: 'Not Found' })).toEqual([]);
	});
});

describe('guessFromVideo', () => {
	// Titles and channels as YouTube's oEmbed gave them on 2026-12-06.
	it.each([
		['Rick Astley - Never Gonna Give You Up (Official Video) (4K Remaster)', 'Rick Astley', 'Never Gonna Give You Up', 'Rick Astley'],
		['Luis Fonsi - Despacito ft. Daddy Yankee', 'LuisFonsiVEVO', 'Despacito', 'Luis Fonsi'],
		['Queen – Bohemian Rhapsody (Official Video Remastered)', 'Queen Official', 'Bohemian Rhapsody', 'Queen'],
		['Ed Sheeran - Shape of You (Official Music Video)', 'Ed Sheeran', 'Shape of You', 'Ed Sheeran'],
		['Mark Ronson - Uptown Funk (Official Video) ft. Bruno Mars', 'MarkRonsonVEVO', 'Uptown Funk', 'Mark Ronson'],
		['Wiz Khalifa - See You Again ft. Charlie Puth [Official Video] Furious 7 Soundtrack', 'Wiz Khalifa Music', 'See You Again', 'Wiz Khalifa'],
		['Adele - Hello | Official Music Video', 'Adele', 'Hello', 'Adele'],
		['Never Gonna Give You Up', 'Rick Astley - Topic', 'Never Gonna Give You Up', 'Rick Astley'],
		['Hello (Lyrics)', 'AdeleVEVO', 'Hello', 'Adele'],
		['Bohemian Rhapsody - Remastered 2011', 'Queen - Topic', 'Bohemian Rhapsody - Remastered 2011', 'Queen']
	])('%s', (title, channel, song, artist) => {
		expect(guessFromVideo(title, channel)).toEqual({ title: song, artist });
	});

	it('keeps brackets that are part of the name', () => {
		expect(guessFromVideo('PSY - GANGNAM STYLE(강남스타일) M/V', 'officialpsy').title).toBe('GANGNAM STYLE(강남스타일)');
		expect(guessFromVideo('Prince - Purple Rain (Live)', 'Prince').title).toBe('Purple Rain (Live)');
	});
});

describe('fitsGuess', () => {
	it('needs the same title and one artist name inside the other', () => {
		expect(fitsGuess({ title: 'Uptown Funk', artist: 'Mark Ronson' }, { title: 'Uptown Funk (feat. Bruno Mars)', artist: 'Mark Ronson' })).toBe(true);
		expect(fitsGuess({ title: 'Despacito', artist: 'Luis Fonsi' }, { title: 'Despacito', artist: 'Luis Fonsi & Daddy Yankee' })).toBe(true);
		expect(fitsGuess({ title: 'Bohemian Rhapsody', artist: 'Queen' }, { title: 'Bohemian Rhapsody - Remastered 2011', artist: 'Queen' })).toBe(true);
		expect(fitsGuess({ title: 'Hello', artist: 'Adele' }, { title: 'Hello', artist: 'Lionel Richie' })).toBe(false);
		expect(fitsGuess({ title: 'Hello', artist: 'Adele' }, { title: 'Someone Like You', artist: 'Adele' })).toBe(false);
		expect(fitsGuess({ title: '', artist: 'Adele' }, { title: '', artist: 'Adele' })).toBe(false);
	});
});

const song = (over: Partial<Song> & Pick<Song, 'id' | 'title' | 'artist'>): Song => ({ duration: 213, colors: ['#000000', '#ffffff'], ...over });

function sources(o: { details?: { title: string; channel: string } | null; recordings?: Song[]; found?: Song[]; byIsrc?: Song[]; failDetails?: boolean }) {
	const asked: string[] = [];
	const videos: LinkedVideos = {
		details: async () => {
			if (o.failDetails) throw new Error('offline');
			return o.details === undefined ? { title: 'Rick Astley - Never Gonna Give You Up (Official Video)', channel: 'Rick Astley' } : o.details;
		},
		recordings: async () => o.recordings ?? []
	};
	const catalog: Pick<CatalogProvider, 'search' | 'get'> = {
		search: async (words) => {
			asked.push(words);
			return o.found ?? [];
		},
		get: async (id) => {
			asked.push(id);
			return o.byIsrc?.find((song) => `isrc:${song.isrc}` === id);
		}
	};
	return { videos, catalog, asked };
}

describe('songFromLink', () => {
	const deezer = song({ id: 'deezer:781592622', title: 'Never Gonna Give You Up', artist: 'Rick Astley', isrc: 'GBARL9300135', art: 'https://e-cdns-images.dzcdn.net/cover.jpg' });

	it('takes the catalogue copy of the recording MusicBrainz names', async () => {
		const mb = song({ id: 'musicbrainz:8f3471b5-7e6a-48da-86a9-c1c07a0f47ae', title: 'Never Gonna Give You Up', artist: 'Rick Astley', isrc: 'GBARL9300135' });
		const s = sources({ recordings: [mb], found: [song({ id: 'deezer:1', title: 'Never Gonna Give You Up', artist: 'Cover Band' }), deezer] });
		const found = await songFromLink(RICK, s.videos, s.catalog);
		expect(found).toEqual({ ...deezer, id: 'youtube:dQw4w9WgXcQ' });
		expect(s.asked).toEqual(['Rick Astley Never Gonna Give You Up']);
	});

	it('looks the recording up by ISRC when the search does not list it', async () => {
		const mb = song({ id: 'musicbrainz:8f3471b5-7e6a-48da-86a9-c1c07a0f47ae', title: 'Never Gonna Give You Up', artist: 'Rick Astley', isrc: 'GBARL9300135' });
		// Deezer's search for the song listed only karaoke covers (2026-12-06).
		const reissue = { ...deezer, title: 'Never Gonna Give You Up (Remastered 2022)' };
		const s = sources({ recordings: [mb], found: [song({ id: 'deezer:5892251', title: "Never Gonna Give You Up (In The Style Of 'Rick Astley')", artist: 'Zoom Karaoke' })], byIsrc: [reissue] });
		expect(await songFromLink(RICK, s.videos, s.catalog)).toEqual({ ...deezer, id: 'youtube:dQw4w9WgXcQ' });
		expect(s.asked).toEqual(['Rick Astley Never Gonna Give You Up', 'isrc:GBARL9300135']);
	});

	it('keeps the MusicBrainz recording when the catalogue has no copy', async () => {
		const mb = song({ id: 'musicbrainz:8f3471b5-7e6a-48da-86a9-c1c07a0f47ae', title: 'Never Gonna Give You Up', artist: 'Rick Astley', isrc: 'GBARL9300135' });
		const s = sources({ recordings: [mb], found: [] });
		expect(await songFromLink(RICK, s.videos, s.catalog)).toEqual({ ...mb, id: 'youtube:dQw4w9WgXcQ' });
	});

	it('searches the catalogue with the video title when MusicBrainz knows nothing', async () => {
		const s = sources({ found: [deezer] });
		expect(await songFromLink(RICK, s.videos, s.catalog)).toEqual({ ...deezer, id: 'youtube:dQw4w9WgXcQ' });
		expect(s.asked).toEqual(['Rick Astley Never Gonna Give You Up']);
	});

	it('uses the video itself when nothing matches, with a guessed length', async () => {
		const s = sources({ details: { title: 'Neon Harbor (garage demo)', channel: 'The Midnight Ferries' }, found: [deezer] });
		const found = await songFromLink(RICK, s.videos, s.catalog);
		expect(found).toMatchObject({
			id: 'youtube:dQw4w9WgXcQ',
			title: 'Neon Harbor (garage demo)',
			artist: 'The Midnight Ferries',
			duration: GUESSED_SECONDS,
			guessedLength: true,
			art: videoPicture(RICK)
		});
		expect(found?.isrc).toBeUndefined();
	});

	it('says when MusicBrainz could not be asked, and goes on without it', async () => {
		const s = sources({ found: [deezer] });
		s.videos.recordings = () => Promise.reject(new Error('MusicBrainz answered 503'));
		let partial = false;
		expect(await songFromLink(RICK, s.videos, s.catalog, { partial: () => (partial = true) })).toEqual({ ...deezer, id: 'youtube:dQw4w9WgXcQ' });
		expect(partial).toBe(true);
	});

	it('answers null for a video YouTube does not have', async () => {
		const s = sources({ details: null });
		expect(await songFromLink(RICK, s.videos, s.catalog)).toBeNull();
		expect(s.asked).toEqual([]);
	});

	it('fails when YouTube could not be asked', async () => {
		const s = sources({ failDetails: true });
		await expect(songFromLink(RICK, s.videos, s.catalog)).rejects.toThrow('offline');
	});

	it('still works when the catalogue search fails', async () => {
		const s = sources({});
		s.catalog.search = async () => {
			throw new Error('down');
		};
		expect(await songFromLink(RICK, s.videos, s.catalog)).toMatchObject({ title: 'Never Gonna Give You Up', artist: 'Rick Astley', guessedLength: true });
	});
});
