import { describe, expect, it } from 'vitest';
import {
	addToPlaylist,
	cleanPlaylistName,
	coverKeys,
	cleanPlaylistDescription,
	deletePlaylist,
	differentCovers,
	describePlaylist,
	makePlaylist,
	parseCover,
	pickOne,
	removeFromPlaylist,
	renamePlaylist,
	setPlaylistCover,
	upgradePlaylists,
	MAX_PLAYLISTS,
	MAX_PLAYLIST_DESCRIPTION,
	MAX_PLAYLIST_NAME,
	type Playlist
} from './playlists.ts';
import { applyLibraryMessage, emptyLibrary, libraryView, parseLibraryMessage, songKey, upgradeLibrary, type Library } from './library.ts';
import { emptyRoom } from '../room/queue.ts';
import { DEMO_SONGS } from './songs.ts';

const [a, b, c, d, e] = DEMO_SONGS;
let ids = 0;
const newId = () => `id${++ids}`;

function lists(change: ReturnType<typeof makePlaylist>): Playlist[] {
	if (!change.ok) throw new Error(change.reason);
	return change.playlists;
}

describe('playlist rules', () => {
	it('tidies names and refuses empty ones', () => {
		expect(cleanPlaylistName('  90s   night ')).toBe('90s night');
		expect(cleanPlaylistName('x'.repeat(200))).toHaveLength(MAX_PLAYLIST_NAME);
		expect(makePlaylist([], 'p1', '   ', 'Maya', 1)).toEqual({ ok: false, reason: 'playlist-name' });
	});

	it('makes playlists in order and stops at the limit', () => {
		const one = lists(makePlaylist([], 'p1', 'Duets', 'Maya', 1));
		const two = lists(makePlaylist(one, 'p2', 'Warm-up songs', 'Host', 2));
		expect(two.map((playlist) => playlist.name)).toEqual(['Duets', 'Warm-up songs']);
		expect(two[0]).toMatchObject({ by: 'Maya', songs: [], cover: { kind: 'four' } });
		const full = Array.from({ length: MAX_PLAYLISTS }, (_, index) => ({ ...two[0], id: `p${index}` }));
		expect(makePlaylist(full, 'new', 'One more', 'Maya', 3)).toEqual({ ok: false, reason: 'playlists-full' });
	});

	it('saves each song once, in the order saved', () => {
		let list = lists(makePlaylist([], 'p1', 'Duets', 'Maya', 1));
		list = lists(addToPlaylist(list, 'p1', 'k1', 'Maya', 2));
		list = lists(addToPlaylist(list, 'p1', 'k2', 'Sam', 3));
		list = lists(addToPlaylist(list, 'p1', 'k1', 'Sam', 4));
		expect(list[0].songs).toEqual([
			{ key: 'k1', by: 'Maya', at: 2 },
			{ key: 'k2', by: 'Sam', at: 3 }
		]);
		expect(addToPlaylist(list, 'gone', 'k3', 'Sam', 5)).toEqual({ ok: false, reason: 'playlist-gone' });
	});

	it('lets the host take out any song and guests only their own', () => {
		let list = lists(makePlaylist([], 'p1', 'Duets', 'Maya', 1));
		list = lists(addToPlaylist(list, 'p1', 'k1', 'Maya', 2));
		list = lists(addToPlaylist(list, 'p1', 'k2', 'Sam', 3));
		expect(removeFromPlaylist(list, 'p1', 'k1', { host: false, name: 'Sam' }).ok).toBe(false);
		const own = lists(removeFromPlaylist(list, 'p1', 'k2', { host: false, name: 'sam' }));
		expect(own[0].songs.map((song) => song.key)).toEqual(['k1']);
		const host = lists(removeFromPlaylist(list, 'p1', 'k1', { host: true, name: 'Host' }));
		expect(host[0].songs.map((song) => song.key)).toEqual(['k2']);
	});

	it('describes a playlist, tidies the words and takes them away when empty', () => {
		let list = lists(makePlaylist([], 'p1', 'Duets', 'Maya', 1));
		expect(list[0].description).toBeUndefined();
		list = lists(describePlaylist(list, 'p1', '  Songs for two,\n loud ones  '));
		expect(list[0].description).toBe('Songs for two, loud ones');
		expect(cleanPlaylistDescription('x'.repeat(MAX_PLAYLIST_DESCRIPTION + 50))).toHaveLength(MAX_PLAYLIST_DESCRIPTION);
		expect(upgradePlaylists(list)[0].description).toBe('Songs for two, loud ones');
		list = lists(describePlaylist(list, 'p1', '   '));
		expect('description' in list[0]).toBe(false);
		expect(describePlaylist(list, 'gone', 'Words')).toEqual({ ok: false, reason: 'playlist-gone' });
	});

	it('renames, deletes and keeps a song cover only while the song is there', () => {
		let list = lists(makePlaylist([], 'p1', 'Duets', 'Maya', 1));
		list = lists(addToPlaylist(list, 'p1', 'k1', 'Maya', 2));
		list = lists(renamePlaylist(list, 'p1', 'Best duets'));
		expect(list[0].name).toBe('Best duets');
		expect(renamePlaylist(list, 'p1', ' ')).toEqual({ ok: false, reason: 'playlist-name' });
		list = lists(setPlaylistCover(list, 'p1', { kind: 'song', key: 'missing' }));
		expect(list[0].cover).toEqual({ kind: 'four' });
		list = lists(setPlaylistCover(list, 'p1', { kind: 'song', key: 'k1' }));
		expect(list[0].cover).toEqual({ kind: 'song', key: 'k1' });
		list = lists(removeFromPlaylist(list, 'p1', 'k1', { host: true, name: 'Host' }));
		expect(list[0].cover).toEqual({ kind: 'four' });
		expect(lists(deletePlaylist(list, 'p1'))).toEqual([]);
		expect(deletePlaylist(list, 'nope')).toEqual({ ok: false, reason: 'playlist-gone' });
	});

	it('picks the cover songs', () => {
		const songs = ['k1', 'k2', 'k3', 'k4', 'k5'].map((key) => ({ key, by: 'Maya', at: 1 }));
		expect(coverKeys({ songs, cover: { kind: 'four' } })).toEqual(['k1', 'k2', 'k3', 'k4']);
		expect(coverKeys({ songs, cover: { kind: 'song', key: 'k3' } })).toEqual(['k3']);
		expect(coverKeys({ songs, cover: { kind: 'random' } }, () => 0.99)).toEqual(['k5']);
		expect(coverKeys({ songs, cover: { kind: 'color', color: 'blue' } })).toEqual([]);
		expect(pickOne([], () => 0.5)).toBeUndefined();
	});

	it('picks four different pictures for a cover while the playlist has them', () => {
		const X = 'https://cdn-images.dzcdn.net/images/cover/x/250x250.jpg';
		const Y = 'https://cdn-images.dzcdn.net/images/cover/y/250x250.jpg';
		const Z = 'https://cdn-images.dzcdn.net/images/cover/z/250x250.jpg';
		// Known pictures: a repeat is passed over for a later song with another picture.
		const known = [
			{ key: 'k1', artist: 'ABBA', art: X },
			{ key: 'k2', artist: 'ABBA', art: X },
			{ key: 'k3', artist: 'Queen', art: Y },
			{ key: 'k4', artist: 'ABBA', art: X },
			{ key: 'k5', artist: 'ABBA', art: Z },
			{ key: 'k6', artist: 'Toto', art: null }
		];
		expect(differentCovers(known)).toEqual(['k1', 'k3', 'k5', 'k6']);
		// Too few different pictures: the squares still fill, with the earliest repeats.
		expect(differentCovers(known.slice(0, 5))).toEqual(['k1', 'k2', 'k3', 'k5']);
		expect(differentCovers(known.slice(0, 3))).toEqual(['k1', 'k2', 'k3']);
		// Pictures nobody has looked up: another artist goes before the same artist again.
		const unknown = ['ABBA', 'abba ', 'Queen', 'ABBA', 'Toto', 'Cher'].map((artist, index) => ({ key: `k${index + 1}`, artist }));
		expect(differentCovers(unknown)).toEqual(['k1', 'k3', 'k5', 'k6']);
		expect(differentCovers(unknown.slice(0, 5))).toEqual(['k1', 'k2', 'k3', 'k5']);
		// A known repeat gives its square to a song not looked up yet, even by the same artist.
		const mixed = [
			{ key: 'k1', artist: 'ABBA', art: X },
			{ key: 'k2', artist: 'ABBA', art: X },
			{ key: 'k3', artist: 'ABBA', art: Y },
			{ key: 'k4', artist: 'ABBA', art: X },
			{ key: 'k5', artist: 'ABBA' },
			{ key: 'k6', artist: 'ABBA' }
		];
		expect(differentCovers(mixed)).toEqual(['k1', 'k3', 'k5', 'k6']);
		// Two artists on one soundtrack: the picture decides, not the names.
		expect(
			differentCovers(
				[
					{ key: 'k1', artist: 'A', art: X },
					{ key: 'k2', artist: 'B', art: X },
					{ key: 'k3', artist: 'C', art: Y }
				],
				2
			)
		).toEqual(['k1', 'k3']);
		expect(differentCovers([])).toEqual([]);
		expect(coverKeys({ songs: known, cover: { kind: 'four' } })).toEqual(['k1', 'k3', 'k5', 'k6']);
		expect(coverKeys({ songs: known, cover: { kind: 'song', key: 'gone' } })).toEqual(['k1', 'k3', 'k5', 'k6']);
	});

	it('reads covers and saved playlists loosely', () => {
		expect(parseCover({ kind: 'color', color: 'gold' })).toEqual({ kind: 'color', color: 'gold' });
		expect(parseCover({ kind: 'color', color: '#fff' })).toBeNull();
		expect(parseCover({ kind: 'nope' })).toBeNull();
		const saved = upgradePlaylists([{ id: 'p1', name: 'Duets', songs: [{ key: 'k1', by: 'Maya', at: 1 }, { key: 3 }] }, 'junk', { id: 2 }]);
		expect(saved).toEqual([{ id: 'p1', name: 'Duets', by: '', at: 0, songs: [{ key: 'k1', by: 'Maya', at: 1 }], cover: { kind: 'four' } }]);
		expect(upgradeLibrary({ favorites: [] }).playlists).toEqual([]);
	});
});

describe('playlist messages', () => {
	const room = emptyRoom('ABCD');

	function apply(library: Library, text: unknown, role: 'admin' | 'guest' = 'admin', sender = 'Maya') {
		const message = parseLibraryMessage(JSON.stringify(text));
		if (!message) throw new Error('not parsed');
		return applyLibraryMessage(library, room, message, { now: 10, newId, role, sender, random: () => 0 });
	}

	function changed(outcome: ReturnType<typeof apply>): Library {
		if (outcome.kind !== 'changed' || !outcome.library) throw new Error(JSON.stringify(outcome));
		return outcome.library;
	}

	it('lets a guest make a playlist with a first song and save more', () => {
		let library = changed(apply(emptyLibrary(), { type: 'makePlaylist', name: 'Duets', song: a }, 'guest'));
		const [playlist] = library.playlists;
		expect(playlist).toMatchObject({ name: 'Duets', by: 'Maya', songs: [{ key: songKey(a), by: 'Maya' }] });
		library = changed(apply(library, { type: 'playlistSong', playlistId: playlist.id, song: b, on: true }, 'guest', 'Sam'));
		const view = libraryView(library);
		expect(view.playlists[0].songs.map((song) => song.song.title)).toEqual([a.title, b.title]);
		expect(view.playlists[0].songs[1].by).toBe('Sam');
	});

	it('keeps renaming, deleting and covers for the host', () => {
		const library = changed(apply(emptyLibrary(), { type: 'makePlaylist', name: 'Duets' }));
		const id = library.playlists[0].id;
		expect(apply(library, { type: 'renamePlaylist', playlistId: id, name: 'X' }, 'guest')).toEqual({ kind: 'error', reason: 'not-allowed' });
		expect(apply(library, { type: 'deletePlaylist', playlistId: id }, 'guest')).toEqual({ kind: 'error', reason: 'not-allowed' });
		expect(changed(apply(library, { type: 'renamePlaylist', playlistId: id, name: 'Best' })).playlists[0].name).toBe('Best');
		expect(apply(library, { type: 'describePlaylist', playlistId: id, description: 'Words' }, 'guest')).toEqual({ kind: 'error', reason: 'not-allowed' });
		const described = changed(apply(library, { type: 'describePlaylist', playlistId: id, description: 'Songs for two' }));
		expect(libraryView(described).playlists[0].description).toBe('Songs for two');
		expect(parseLibraryMessage(JSON.stringify({ type: 'describePlaylist', playlistId: id, description: 'Songs for two' }))).toEqual({
			type: 'describePlaylist',
			playlistId: id,
			description: 'Songs for two'
		});
		expect(parseLibraryMessage(JSON.stringify({ type: 'describePlaylist', playlistId: id, description: 7 }))).toBeNull();
		expect(changed(apply(library, { type: 'playlistCover', playlistId: id, cover: { kind: 'color', color: 'pink' } })).playlists[0].cover).toEqual({
			kind: 'color',
			color: 'pink'
		});
		expect(changed(apply(library, { type: 'deletePlaylist', playlistId: id })).playlists).toEqual([]);
	});

	it('forgets a song only when nothing keeps it', () => {
		let library = changed(apply(emptyLibrary(), { type: 'makePlaylist', name: 'Duets', song: c }));
		const id = library.playlists[0].id;
		expect(library.songs[songKey(c)]).toBeDefined();
		library = changed(apply(library, { type: 'playlistSong', playlistId: id, song: c, on: false }));
		expect(library.songs[songKey(c)]).toBeUndefined();
	});

	it('queues a whole playlist in order, or one song at random, with no singer yet', () => {
		let library = changed(apply(emptyLibrary(), { type: 'makePlaylist', name: 'Mix', song: d }));
		const id = library.playlists[0].id;
		library = changed(apply(library, { type: 'playlistSong', playlistId: id, song: e, on: true }));
		const all = apply(library, { type: 'queueList', playlistId: id, pick: 'all' });
		if (all.kind !== 'changed' || !all.room) throw new Error('not queued');
		expect(all.room.queue.map((entry) => [entry.song.title, entry.singer])).toEqual([
			[d.title, ''],
			[e.title, '']
		]);
		const one = apply(library, { type: 'queueList', playlistId: id, pick: 'random' });
		if (one.kind !== 'changed' || !one.room) throw new Error('not queued');
		expect(one.room.queue.map((entry) => entry.song.title)).toEqual([d.title]);
		expect(apply(library, { type: 'queueList', playlistId: 'gone', pick: 'all' })).toEqual({ kind: 'error', reason: 'playlist-gone' });
		expect(apply(emptyLibrary(), { type: 'queueList', pick: 'all' })).toEqual({ kind: 'error', reason: 'no-songs' });
	});

	it('refuses malformed messages', () => {
		expect(parseLibraryMessage(JSON.stringify({ type: 'makePlaylist', name: 5 }))).toBeNull();
		expect(parseLibraryMessage(JSON.stringify({ type: 'queueList', pick: 'some' }))).toBeNull();
		expect(parseLibraryMessage(JSON.stringify({ type: 'playlistCover', playlistId: 'p', cover: { kind: 'song' } }))).toBeNull();
	});
});
