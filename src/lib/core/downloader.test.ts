import { describe, expect, it } from 'vitest';
import { AUTO_UPDATE_GAP_MS, autoUpdateDue, outdatedFailures } from './downloader.ts';

describe('outdatedFailures', () => {
	it('picks songs that failed the way a newer yt-dlp fixes', () => {
		const statuses = [
			{ songId: 'a', step: 'failed', problem: 'ytdlp-outdated' as const },
			{ songId: 'b', step: 'failed', problem: 'youtube-blocked' as const },
			{ songId: 'c', step: 'ready' },
			{ songId: 'd', step: 'failed', problem: 'ytdlp-outdated' as const },
			{ songId: 'e', step: 'downloading', problem: 'ytdlp-outdated' as const }
		];
		expect(outdatedFailures(statuses)).toEqual(['a', 'd']);
	});
});

describe('autoUpdateDue', () => {
	const now = 10 * AUTO_UPDATE_GAP_MS;
	it('only when on and something failed', () => {
		expect(autoUpdateDue(false, 2, null, now)).toBe(false);
		expect(autoUpdateDue(true, 0, null, now)).toBe(false);
		expect(autoUpdateDue(true, 1, null, now)).toBe(true);
	});

	it('not again too soon', () => {
		expect(autoUpdateDue(true, 1, now - 60_000, now)).toBe(false);
		expect(autoUpdateDue(true, 1, now - AUTO_UPDATE_GAP_MS, now)).toBe(true);
	});
});
