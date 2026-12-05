import { describe, expect, it } from 'vitest';
import {
	DEFAULT_STORAGE_SETTINGS,
	type Keepers,
	songsToClear,
	type StorageSettings,
	type StoredSong
} from './storage.ts';

const GB = 1_000_000_000;
const stored = (key: string, lastUsed: number, bytes = 0.34 * GB, songIds = [key]): StoredSong => ({
	key,
	songIds,
	bytes,
	lastUsed
});
const keepers = (tonight: string[] = [], favorites: string[] = []): Keepers => ({
	tonight: new Set(tonight),
	favorites: new Set(favorites)
});
const settings = (change: Partial<StorageSettings> = {}): StorageSettings => ({
	...DEFAULT_STORAGE_SETTINGS,
	...change
});

describe('storage settings', () => {
	it('defaults to clearing at the end of the night with no size limit', () => {
		expect(DEFAULT_STORAGE_SETTINGS).toEqual({
			keepUntil: 'night',
			keepFavorites: false,
			limitGB: null,
			keepTimings: true,
			dropDownload: true
		});
	});
});

describe('songsToClear', () => {
	const disk = [stored('a', 1), stored('b', 2), stored('c', 3)];

	it('clears every song at the end of the night except tonight’s', () => {
		expect(songsToClear(disk, settings(), keepers(['b']), { kind: 'night-over' })).toEqual(['a', 'c']);
	});

	it('keeps liked songs when the host keeps them', () => {
		expect(
			songsToClear(disk, settings(), keepers([], ['a']), {
				kind: 'night-over'
			})
		).toEqual(['a', 'b', 'c']);
		expect(songsToClear(disk, settings({ keepFavorites: true }), keepers([], ['a']), { kind: 'night-over' })).toEqual(['b', 'c']);
	});

	it('clears a song as soon as it is sung only in the "sung" mode', () => {
		const sung = { kind: 'sung', songIds: ['a'] } as const;
		expect(songsToClear(disk, settings(), keepers(), sung)).toEqual([]);
		expect(songsToClear(disk, settings({ keepUntil: 'sung' }), keepers(), sung)).toEqual(['a']);
		// Queued again for later tonight: it stays.
		expect(songsToClear(disk, settings({ keepUntil: 'sung' }), keepers(['a']), sung)).toEqual([]);
	});

	it('the "sung" mode still clears leftovers at the end of the night', () => {
		expect(
			songsToClear(disk, settings({ keepUntil: 'sung' }), keepers(), {
				kind: 'night-over'
			})
		).toEqual(['a', 'b', 'c']);
	});

	it('the "limit" mode clears nothing until the limit needs room', () => {
		expect(
			songsToClear(disk, settings({ keepUntil: 'limit' }), keepers(), {
				kind: 'night-over'
			})
		).toEqual([]);
		expect(songsToClear(disk, settings({ keepUntil: 'limit', limitGB: 1 }), keepers(), { kind: 'check' })).toEqual(['a']);
	});

	it('over the limit, clears the oldest first, other songs before kept favorites, never tonight’s', () => {
		const many = [stored('old-fav', 1), stored('old', 2), stored('tonight', 0), stored('new', 4)];
		const keep = keepers(['tonight'], ['old-fav']);
		expect(songsToClear(many, settings({ limitGB: 1.1, keepFavorites: true }), keep, { kind: 'check' })).toEqual(['old']);
		expect(songsToClear(many, settings({ limitGB: 1.1 }), keep, { kind: 'check' })).toEqual(['old-fav']);
		// Tonight's songs alone can be over the limit; they still stay.
		expect(songsToClear([stored('tonight', 0, 5 * GB)], settings({ limitGB: 1 }), keep, { kind: 'check' })).toEqual([]);
	});

	it('a recording shared by two song ids stays while either is wanted', () => {
		const shared = [stored('pkg', 1, GB, ['deezer:1', 'musicbrainz:x'])];
		expect(
			songsToClear(shared, settings(), keepers(['musicbrainz:x']), {
				kind: 'night-over'
			})
		).toEqual([]);
		expect(songsToClear(shared, settings(), keepers(), { kind: 'night-over' })).toEqual(['pkg']);
	});

	it('files no song is known to use go at the end of the night', () => {
		expect(
			songsToClear([stored('loose', 1, GB, [])], settings(), keepers(), {
				kind: 'night-over'
			})
		).toEqual(['loose']);
	});
});

describe('delete songs now', () => {
	it('clears every song not kept, even in the "limit" mode', () => {
		const disk = [stored('a', 1), stored('b', 2), stored('fav', 3)];
		const keep = keepers(['b'], ['fav']);
		expect(songsToClear(disk, settings({ keepUntil: 'limit' }), keep, { kind: 'now' })).toEqual(['a', 'fav']);
		expect(songsToClear(disk, settings({ keepFavorites: true }), keep, { kind: 'now' })).toEqual(['a']);
	});
});
