import { describe, expect, it } from 'vitest';
import { RELOAD_IDLE_MS, reloadForUpdate, songPlaying } from './reload.ts';

const base = { updated: true, playing: false, hidden: false, idleMs: RELOAD_IDLE_MS };

describe('taking a new build', () => {
	it('reloads only when a newer build is there', () => {
		expect(reloadForUpdate(base)).toBe(true);
		expect(reloadForUpdate({ ...base, updated: false })).toBe(false);
	});

	it('never reloads during a song, even out of view', () => {
		expect(reloadForUpdate({ ...base, playing: true })).toBe(false);
		expect(reloadForUpdate({ ...base, playing: true, hidden: true })).toBe(false);
	});

	it('counts a song as playing only while it is not paused', () => {
		const nowPlaying = { id: 'e1' } as never;
		expect(songPlaying(null)).toBe(false);
		expect(songPlaying({ nowPlaying: null, playback: null })).toBe(false);
		expect(songPlaying({ nowPlaying, playback: { startedAt: 1, pausedAt: null } })).toBe(true);
		expect(songPlaying({ nowPlaying, playback: { startedAt: 1, pausedAt: 5 } })).toBe(false);
	});

	it('waits until a page in view is left alone, but not a page out of view', () => {
		expect(reloadForUpdate({ ...base, idleMs: RELOAD_IDLE_MS - 1 })).toBe(false);
		expect(reloadForUpdate({ ...base, idleMs: 0, hidden: true })).toBe(true);
	});
});
