import { describe, expect, it } from 'vitest';
import {
	applyLibraryMessage,
	emptyLibrary,
	favoritesOf,
	isFavorite,
	libraryView,
	MIN_SUNG_SECONDS,
	nightRecap,
	recapFor,
	updateRecap,
	AUTO_RECAP_MS,
	NIGHT_GAP_MS,
	parseLibraryMessage,
	recordChange,
	recordSung,
	removeFavorite,
	saveSong,
	setFavorite,
	songKey,
	songsThatLeftStage,
	sungBefore,
	upgradeLibrary,
	type Library
} from './library.ts';
import { emptyRoom, type QueueEntry, type RoomState } from '../room/queue.ts';
import { applyMessage } from '../room/room.ts';
import { DEMO_SONGS, type Song } from './songs.ts';

const [a, b, c] = DEMO_SONGS;
const deezerSong: Song = {
	id: 'deezer:42',
	title: 'Some Song',
	artist: 'Someone',
	duration: 200,
	isrc: 'usabc1234567',
	album: 'An Album',
	art: 'https://cdn-images.dzcdn.net/images/cover/x/250x250.jpg',
	colors: ['#ff4f9a', '#5b2bff']
};

const entry = (song: Song, singer: string, extra: Partial<QueueEntry> = {}): QueueEntry => ({
	id: `e-${song.id}-${singer}`,
	song,
	singer,
	round: 0,
	addedAt: 0,
	...extra
});

let n = 0;
const newId = () => `id${++n}`;

describe('what the library keeps', () => {
	it('keeps no album art or album name, only what it needs', () => {
		const saved = saveSong(deezerSong);
		expect(saved).toEqual({
			key: 'isrc:USABC1234567',
			catalogId: 'deezer:42',
			title: 'Some Song',
			artist: 'Someone',
			duration: 200,
			isrc: 'USABC1234567',
			colors: ['#ff4f9a', '#5b2bff']
		});
		expect(JSON.stringify(setFavorite(emptyLibrary(), deezerSong, 'Ana', true, 1))).not.toContain('dzcdn');
	});

	it('treats the same ISRC from two catalogues as one song', () => {
		expect(songKey({ id: 'deezer:1', isrc: 'GBAYE0601498' })).toBe(songKey({ id: 'mb:xyz', isrc: 'gbaye0601498' }));
		expect(songKey({ id: 'demo-01' })).toBe('demo-01');
	});
});

describe('favorites', () => {
	it('shares one list and remembers who added each song', () => {
		let library = setFavorite(emptyLibrary(), a, 'Maya', true, 1);
		library = setFavorite(library, b, 'Jonah', true, 2);
		library = setFavorite(library, a, 'lee', true, 3);
		library = setFavorite(library, a, 'Lee ', true, 4);
		expect(library.favorites.map((favorite) => [favorite.key, favorite.by])).toEqual([
			[b.id, ['Jonah']],
			[a.id, ['Maya', 'lee']]
		]);
		expect(isFavorite(library, a)).toBe(true);
		expect(favoritesOf(libraryView(library), 'LEE').map((favorite) => favorite.song.id)).toEqual([a.id]);
	});

	it('un-hearting removes only that person, and the song once nobody likes it', () => {
		let library = setFavorite(setFavorite(emptyLibrary(), a, 'Maya', true, 1), a, 'Lee', true, 2);
		library = setFavorite(library, a, 'maya', false, 3);
		expect(library.favorites[0].by).toEqual(['Lee']);
		library = setFavorite(library, a, 'Lee', false, 4);
		expect(library.favorites).toEqual([]);
		expect(library.songs).toEqual({});
	});

	it('lets the host remove a favorite for everyone', () => {
		const library = removeFavorite(setFavorite(emptyLibrary(), a, 'Maya', true, 1), a.id);
		expect(library.favorites).toEqual([]);
	});
});

describe('history', () => {
	it('groups songs into nights split by a long gap', () => {
		let library = recordSung(emptyLibrary(), entry(a, 'Ana', { partners: ['Ben'], addedBy: 'Ana' }), 1_000);
		library = recordSung(library, entry(b, 'Cy'), 2_000);
		library = recordSung(library, entry(c, 'Ana'), 2_000 + NIGHT_GAP_MS);
		expect(library.nights.map((night) => night.sung.map((sung) => sung.key))).toEqual([[c.id], [b.id, a.id]]);
		expect(library.nights[1].sung[1]).toEqual({ key: a.id, singers: ['Ana', 'Ben'], addedBy: 'Ana', at: 1_000 });
		const view = libraryView(library);
		expect(sungBefore(view, 'ben').map(({ entry }) => entry.song.id)).toEqual([a.id]);
		expect(sungBefore(view).length).toBe(3);
	});

	it('records a song when it leaves the stage, but not a quick skip', () => {
		const start = (state: RoomState, now: number) => {
			const outcome = applyMessage(state, { type: 'next' }, 'admin', { now, newId });
			if (outcome.kind !== 'state') throw new Error('expected state');
			return outcome.state;
		};
		let room = emptyRoom('ABCD');
		for (const song of [a, b, c]) {
			const queued = applyMessage(room, { type: 'enqueue', song, singer: 'Ana' }, 'guest', { now: 0, newId, sender: 'Ana' });
			if (queued.kind !== 'state') throw new Error('expected state');
			room = queued.state;
		}
		const first = start(room, 0);
		// Leave room for any count-in the room adds before a song starts.
		const later = 2 * MIN_SUNG_SECONDS * 1000;
		const second = start(first, later);
		expect(songsThatLeftStage(first, second, later).map((item) => item.song.id)).toEqual([a.id]);
		const third = start(second, later + 5_000);
		expect(songsThatLeftStage(second, third, later + 5_000)).toEqual([]);
		const library = recordChange(emptyLibrary(), first, second, 40_000);
		expect(library.nights[0].sung[0]).toMatchObject({ key: a.id, singers: ['Ana'], addedBy: 'Ana' });
	});
});

describe('end-of-night recap', () => {
	it('counts songs, singers and cheers and picks the awards', () => {
		let library = recordSung(emptyLibrary(), entry(a, 'Jonah'), 1_000, { cheers: 10, score: 8_710 });
		library = recordSung(library, entry(b, 'Maya'), 2_000, { cheers: 5, score: 9_420 });
		library = recordSung(library, entry(c, 'Lee', { partners: ['Jonah', 'Sam'] }), 3_000, { cheers: 48 });
		library = recordSung(library, entry(a, 'jonah', { id: 'again' }), 4_000);
		const recap = nightRecap(libraryView(library).nights[0]);
		expect(recap.songs).toBe(4);
		expect(recap.singers).toEqual(['Jonah', 'Maya', 'Lee', 'Sam']);
		expect(recap.cheers).toBe(63);
		expect(recap.bestScore).toMatchObject({ score: 9_420, entry: { singers: ['Maya'] } });
		expect(recap.mostCheers).toMatchObject({ cheers: 48, entry: { song: { id: c.id } } });
		expect(recap.mostSongs).toEqual({ singer: 'Jonah', songs: 3, duets: 1 });
		expect(recap.sung.map((sung) => sung.at)).toEqual([1_000, 2_000, 3_000, 4_000]);
		expect(recapFor(recap, 'JONAH')).toMatchObject({ songs: 3, cheers: 58, best: { score: 8_710 } });
	});

	it('shows when the host ends the night, and goes away when the next song starts', () => {
		const library = recordSung(emptyLibrary(), entry(a, 'Ana'), 1_000);
		const shown = applyLibraryMessage(library, emptyRoom('ABCD'), { type: 'recap', on: true }, { now: 2_000, newId, role: 'admin' });
		if (shown.kind !== 'changed' || !shown.library) throw new Error('expected a change');
		expect(libraryView(shown.library).recap?.songs).toBe(1);
		const playing: RoomState = { ...emptyRoom('ABCD'), nowPlaying: entry(b, 'Ben') };
		expect(updateRecap(shown.library, playing, 3_000).recap).toBeNull();
		expect(applyLibraryMessage(emptyLibrary(), emptyRoom('ABCD'), { type: 'recap', on: true }, { now: 1, newId, role: 'admin' }).kind).toBe('error');
	});

	it('shows by itself after an hour of quiet, once per night', () => {
		const library = recordSung(emptyLibrary(), entry(a, 'Ana'), 1_000);
		const room = emptyRoom('ABCD');
		expect(updateRecap(library, room, 1_000 + AUTO_RECAP_MS - 1).recap).toBeNull();
		const shown = updateRecap(library, room, 1_000 + AUTO_RECAP_MS);
		expect(shown.recap).toBe(library.nights[0].id);
		const dismissed = { ...shown, recap: null };
		expect(updateRecap(dismissed, room, 1_000 + 3 * AUTO_RECAP_MS).recap).toBeNull();
		const waiting: RoomState = { ...room, queue: [entry(b, 'Ben')] };
		expect(updateRecap(library, waiting, 1_000 + AUTO_RECAP_MS).recap).toBeNull();
	});

	it('leaves out awards nobody earned', () => {
		const recap = nightRecap(libraryView(recordSung(emptyLibrary(), entry(a, 'Ana'), 1)).nights[0]);
		expect(recap.bestScore).toBeNull();
		expect(recap.mostCheers).toBeNull();
		expect(recap.mostSongs).toBeNull();
	});
});

describe('library messages', () => {
	it('parses only well-formed library messages', () => {
		expect(parseLibraryMessage(JSON.stringify({ type: 'favorite', song: a, on: true }))).toMatchObject({ type: 'favorite', on: true });
		expect(parseLibraryMessage(JSON.stringify({ type: 'favorite', song: a }))).toBeNull();
		expect(parseLibraryMessage(JSON.stringify({ type: 'next' }))).toBeNull();
		expect(parseLibraryMessage('not json')).toBeNull();
	});

	it('lets guests heart songs but keeps host controls on the admin screen', () => {
		const room = emptyRoom('ABCD');
		const hearted = applyLibraryMessage(emptyLibrary(), room, { type: 'favorite', song: a, on: true }, { now: 1, newId, role: 'guest', sender: 'Maya' });
		expect(hearted.kind === 'changed' && hearted.library?.favorites[0].by).toEqual(['Maya']);
		for (const message of [
			{ type: 'unfavorite', key: a.id },
			{ type: 'queueSung', from: 0, to: 10 }
		] as const)
			expect(applyLibraryMessage(emptyLibrary(), room, message, { now: 1, newId, role: 'guest', sender: 'Maya' }).kind).toBe('error');
		const nameless = applyLibraryMessage(emptyLibrary(), room, { type: 'favorite', song: a, on: true }, { now: 1, newId, role: 'guest' });
		expect(nameless.kind).toBe('error');
	});

	it('queues the songs sung in a stretch of time again in their original order, with their duet partners', () => {
		let library: Library = recordSung(emptyLibrary(), entry(a, 'Ana', { partners: ['Ben'] }), 1_000);
		library = recordSung(library, entry(b, 'Cy'), 2_000);
		library = recordSung(library, entry(c, 'Dee'), 9_000);
		const outcome = applyLibraryMessage(library, emptyRoom('ABCD'), { type: 'queueSung', from: 1_000, to: 9_000 }, { now: 5, newId, role: 'admin' });
		if (outcome.kind !== 'changed' || !outcome.room) throw new Error('expected a room change');
		expect(outcome.room.queue.map((item) => [item.song.id, item.singer, item.partners ?? [], item.addedBy])).toEqual([
			[a.id, 'Ana', ['Ben'], 'Host'],
			[b.id, 'Cy', [], 'Host']
		]);
		expect(outcome.room.queue[0].song.art).toBeUndefined();
		expect(applyLibraryMessage(library, emptyRoom('ABCD'), { type: 'queueSung', from: 20_000, to: 30_000 }, { now: 5, newId, role: 'admin' })).toEqual({
			kind: 'error',
			reason: 'night-gone'
		});
		expect(parseLibraryMessage(JSON.stringify({ type: 'queueSung', from: 5, to: 5 }))).toBeNull();
	});

	it('queues a song again that was sung with no singer', () => {
		const library: Library = recordSung(emptyLibrary(), entry(a, ''), 1_000);
		const outcome = applyLibraryMessage(library, emptyRoom('ABCD'), { type: 'queueSung', from: 0, to: 2_000 }, { now: 5, newId, role: 'admin' });
		if (outcome.kind !== 'changed' || !outcome.room) throw new Error('expected a room change');
		expect(outcome.room.queue.map((item) => [item.song.id, item.singer])).toEqual([[a.id, '']]);
	});

	it('records who queued a song on the queue entry', () => {
		const guest = applyMessage(emptyRoom('ABCD'), { type: 'enqueue', song: a, singer: 'Ana' }, 'guest', { now: 0, newId, sender: 'Maya' });
		const host = applyMessage(emptyRoom('ABCD'), { type: 'enqueue', song: a, singer: 'Ana' }, 'admin', { now: 0, newId });
		expect(guest.kind === 'state' && guest.state.queue[0].addedBy).toBe('Maya');
		expect(host.kind === 'state' && host.state.queue[0].addedBy).toBe('Host');
	});
});

describe('saved file', () => {
	it('starts empty from a damaged file and keeps a good one', () => {
		expect(upgradeLibrary('nonsense')).toEqual(emptyLibrary());
		const library = setFavorite(emptyLibrary(), a, 'Maya', true, 1);
		expect(upgradeLibrary(JSON.parse(JSON.stringify(library)))).toEqual(library);
	});
});
