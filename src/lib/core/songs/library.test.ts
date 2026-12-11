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
	type Library,
	applyLibraryUpdate,
	libraryUpdate,
	libraryUpdateFor,
	libraryViewFor,
	ownSung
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

	it("keeps a signed-in guest's songs from other rooms, and finds a person's own songs", () => {
		// The guest Ana sang c in another host's room: it is kept in her account as `away`.
		let library = recordSung(emptyLibrary(), entry(a, 'Trevor'), 1_000);
		library = recordSung(library, entry(b, 'Cy'), 2_000);
		library = recordSung(library, entry(c, 'Ana B.'), 3_000, { away: true });
		expect(library.nights[0].sung[0]).toEqual({ key: c.id, singers: ['Ana B.'], at: 3_000, away: true });
		const nights = libraryView(library).nights;
		expect(ownSung(nights, 'trevor').flatMap((night) => night.sung.map((sung) => [sung.song.id, sung.away ?? false]))).toEqual([
			[c.id, true],
			[a.id, false]
		]);
		expect(ownSung(nights, 'Nobody').flatMap((night) => night.sung.map((sung) => sung.song.id))).toEqual([c.id]);
		expect(ownSung(libraryView(recordSung(emptyLibrary(), entry(b, 'Cy'), 1)).nights, 'Ana')).toEqual([]);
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

	it("keeps a guest's heart out of the host's library, and host controls on the host screen", () => {
		const room = emptyRoom('ABCD');
		// A guest's likes are on the guest's own device (device-likes.ts); the room refuses the message.
		for (const message of [
			{ type: 'favorite', song: a, on: true },
			{ type: 'unfavorite', key: a.id },
			{ type: 'queueSung', from: 0, to: 10 }
		] as const)
			expect(applyLibraryMessage(emptyLibrary(), room, message, { now: 1, newId, role: 'guest', sender: 'Maya' })).toEqual({ kind: 'error', reason: 'not-allowed' });
		const hearted = applyLibraryMessage(emptyLibrary(), room, { type: 'favorite', song: a, on: true }, { now: 1, newId, role: 'admin' });
		expect(hearted.kind === 'changed' && hearted.library?.favorites[0].by).toEqual(['Host']);
	});

	it('has no limit on the host\'s Liked songs', () => {
		let library = emptyLibrary();
		for (let i = 0; i < 520; i++) library = setFavorite(library, { ...a, id: `deezer:${i}`, title: `Song ${i}` }, 'Host', true, i);
		expect(library.favorites).toHaveLength(520);
		expect(library.favorites.at(-1)?.at).toBe(0);
	});

	it('gives each kind of screen its part of the library', () => {
		let library = setFavorite(emptyLibrary(), a, 'Host', true, 1);
		library = recordSung(library, entry(b, 'Ana'), 2_000);
		library = { ...library, recap: library.nights[0].id };
		const view = libraryView(library);
		expect(libraryViewFor(view, 'admin')).toBe(view);
		const guest = libraryViewFor(view, 'guest');
		expect(guest.favorites).toEqual([]);
		expect(guest.nights).toEqual(view.nights);
		expect(guest.recap).toEqual(view.recap);
		expect(libraryViewFor(view, 'stage')).toEqual({ favorites: [], playlists: [], nights: [], recap: view.recap });
	});

	it('tells screens only the parts that changed', () => {
		let library = recordSung(emptyLibrary(), entry(a, 'Ana'), 1_000);
		library = recordSung(library, entry(b, 'Ben'), 1_000 + NIGHT_GAP_MS + 1);
		const before = libraryView(library);
		expect(libraryUpdate(before, libraryView(library))).toBeNull();
		// A like: Liked songs only, no History.
		const liked = libraryView(setFavorite(library, c, 'Host', true, 5));
		const likeUpdate = libraryUpdate(before, liked);
		expect(Object.keys(likeUpdate ?? {})).toEqual(['favorites']);
		expect(applyLibraryUpdate(before, likeUpdate!)).toEqual(liked);
		// A guest device hears nothing of a like; the Soundstage only of the recap.
		expect(libraryUpdateFor(likeUpdate!, 'guest')).toBeNull();
		expect(libraryUpdateFor(likeUpdate!, 'stage')).toBeNull();
		// A sung song: its own session, with the order of them all.
		const sungLibrary = recordSung(library, entry(c, 'Cy'), 1_000 + NIGHT_GAP_MS + 60_000);
		const sung = libraryView(sungLibrary);
		const sungUpdate = libraryUpdate(before, sung)!;
		expect(Object.keys(sungUpdate)).toEqual(['nights']);
		expect(sungUpdate.nights?.changed.map((night) => night.sung.length)).toEqual([2]);
		expect(sungUpdate.nights?.order).toEqual(sung.nights.map((night) => night.id));
		expect(applyLibraryUpdate(before, sungUpdate)).toEqual(sung);
		expect(libraryUpdateFor(sungUpdate, 'guest')).toEqual(sungUpdate);
		// The recap showing and going away.
		const recapOn = libraryView({ ...sungLibrary, recap: sungLibrary.nights[0].id });
		const recapUpdate = libraryUpdate(sung, recapOn)!;
		expect(Object.keys(recapUpdate)).toEqual(['recap']);
		expect(libraryUpdateFor(recapUpdate, 'stage')).toEqual(recapUpdate);
		const recapOff = libraryUpdate(recapOn, sung)!;
		expect(recapOff).toEqual({ recap: null });
		expect(applyLibraryUpdate(recapOn, recapOff)).toEqual(sung);
		// A session that went away leaves the list.
		const fewer = { ...sung, nights: sung.nights.slice(0, 1) };
		expect(applyLibraryUpdate(sung, libraryUpdate(sung, fewer)!)).toEqual(fewer);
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
