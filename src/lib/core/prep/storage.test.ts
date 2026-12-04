import { describe, expect, it } from 'vitest';
import { AUTO_RECAP_MS } from '../songs/library.ts';
import {
	DEFAULT_STORAGE_SETTINGS,
	dropDownloadNow,
	type Keepers,
	nightIsOver,
	parseStorageSettings,
	roomForAhead,
	songBytesEstimate,
	songsThatFit,
	songsToClear,
	stepLimit,
	storageReport,
	stemBytesPerSecond,
	type StorageSettings,
	storageUsage,
	type StoredSong
} from './storage.ts';

const GB = 1_000_000_000;
const stored = (key: string, lastUsed: number, bytes = 0.34 * GB, songIds = [key]): StoredSong => ({
	key,
	songIds,
	bytes,
	lastUsed
});
const keepers = (tonight: string[] = [], favorites: string[] = [], prepareAhead = false): Keepers => ({
	tonight: new Set(tonight),
	favorites: new Set(favorites),
	prepareAhead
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

	it('takes good changes and drops unknown keys', () => {
		expect(parseStorageSettings({ keepUntil: 'sung', limitGB: 8, other: 1 })).toEqual({ keepUntil: 'sung', limitGB: 8 });
		expect(parseStorageSettings({ limitGB: null, keepTimings: false })).toEqual({ limitGB: null, keepTimings: false });
	});

	it('refuses the whole change when one value is bad', () => {
		expect(parseStorageSettings({ keepUntil: 'forever' })).toBeNull();
		expect(parseStorageSettings({ keepUntil: 'night', dropDownload: 'yes' })).toBeNull();
		expect(parseStorageSettings({ limitGB: 0.2 })).toBeNull();
		expect(parseStorageSettings({ limitGB: Number.NaN })).toBeNull();
		expect(parseStorageSettings(null)).toBeNull();
		expect(parseStorageSettings([1])).toBeNull();
	});
});

describe('songsToClear', () => {
	const disk = [stored('a', 1), stored('b', 2), stored('c', 3)];

	it('clears every song at the end of the night except tonight’s', () => {
		expect(songsToClear(disk, settings(), keepers(['b']), { kind: 'night-over' })).toEqual(['a', 'c']);
	});

	it('keeps favorites when the host keeps them or gets them ready ahead', () => {
		expect(
			songsToClear(disk, settings(), keepers([], ['a']), {
				kind: 'night-over'
			})
		).toEqual(['a', 'b', 'c']);
		expect(songsToClear(disk, settings({ keepFavorites: true }), keepers([], ['a']), { kind: 'night-over' })).toEqual(['b', 'c']);
		expect(
			songsToClear(disk, settings(), keepers([], ['a'], true), {
				kind: 'night-over'
			})
		).toEqual(['b', 'c']);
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

describe('sizes and room', () => {
	it('estimates a 4-minute song at about 23 MB of six 128 kbps Opus stems', () => {
		expect(stemBytesPerSecond()).toBe(16_000);
		expect(stemBytesPerSecond(64)).toBe(8_000);
		expect(songBytesEstimate(240)).toBe(23_040_000);
		expect(songBytesEstimate(240, { stems: 4 })).toBe(15_360_000);
		expect(songBytesEstimate(240, { kbps: 160 })).toBe(28_800_000);
		expect(songBytesEstimate(240, { download: true })).toBe(23_040_000 + 3_840_000);
		expect(songBytesEstimate(240, { video: true })).toBeGreaterThan(songBytesEstimate(240));
	});

	it('gets favorites ready ahead only while the next one fits under the limit', () => {
		expect(roomForAhead(9 * GB, GB, settings())).toBe(true);
		expect(roomForAhead(7 * GB, GB, settings({ limitGB: 8 }))).toBe(true);
		expect(roomForAhead(7.5 * GB, GB, settings({ limitGB: 8 }))).toBe(false);
	});

	it('drops the download after splitting only when vocal removal is on', () => {
		expect(dropDownloadNow(settings(), true)).toBe(true);
		expect(dropDownloadNow(settings(), false)).toBe(false);
		expect(dropDownloadNow(settings({ dropDownload: false }), true)).toBe(false);
	});

	it('counts songs and bytes', () => {
		expect(storageUsage([stored('a', 1, GB), stored('b', 1, 0)], settings({ limitGB: 8 }))).toEqual({
			bytes: GB,
			songs: 1,
			limitBytes: 8 * GB
		});
	});
});

describe('nightIsOver', () => {
	it('waits for a quiet hour with nothing on stage or queued', () => {
		expect(nightIsOver(1000, false, 1000 + AUTO_RECAP_MS)).toBe(true);
		expect(nightIsOver(1000, false, 1000 + AUTO_RECAP_MS - 1)).toBe(false);
		expect(nightIsOver(1000, true, 1000 + AUTO_RECAP_MS * 10)).toBe(false);
		expect(nightIsOver(null, false, 5)).toBe(true);
	});
});

describe('delete songs now', () => {
	it('clears every song not kept, even in the "limit" mode', () => {
		const disk = [stored('a', 1), stored('b', 2), stored('fav', 3)];
		const keep = keepers(['b'], ['fav']);
		expect(songsToClear(disk, settings({ keepUntil: 'limit' }), keep, { kind: 'now' })).toEqual(['a', 'fav']);
		expect(songsToClear(disk, settings({ keepFavorites: true }), keep, { kind: 'now' })).toEqual(['a']);
	});

	it('reports what it would delete, and each song for the meter, oldest first', () => {
		const disk = [stored('new', 3, GB), stored('tonight', 2, GB), stored('fav', 1, GB)];
		const report = storageReport(disk, settings({ keepFavorites: true }), keepers(['tonight'], ['fav']), 5 * GB);
		expect(report.clearNow).toEqual({ songs: 1, bytes: GB });
		expect(report.songs.map((song) => song.kind)).toEqual(['favorite', 'tonight', 'other']);
		expect(report.freeBytes).toBe(5 * GB);
	});
});

describe('size limit steps', () => {
	it('steps by 1 GB to 10, 5 GB to 50, then 10 GB, within the bounds', () => {
		expect(stepLimit(8, 1)).toBe(9);
		expect(stepLimit(10, 1)).toBe(15);
		expect(stepLimit(15, -1)).toBe(10);
		expect(stepLimit(10, -1)).toBe(9);
		expect(stepLimit(50, 1)).toBe(60);
		expect(stepLimit(60, -1)).toBe(50);
		expect(stepLimit(1, -1)).toBe(1);
	});

	it('says about how many four-minute songs fit', () => {
		expect(songsThatFit(8, { dropDownload: true })).toBe(347);
		expect(songsThatFit(1, { dropDownload: false })).toBe(37);
	});
});
