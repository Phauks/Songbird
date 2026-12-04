import { describe, expect, it } from 'vitest';
import { alertCount, alertForSong, alertsFrom, problemsToRetry } from './alerts.ts';
import type { Problem } from './problems.ts';

const problem = (over: Partial<Problem>): Problem => ({ id: 'p', code: 'separation-failed', at: 1000, ...over });

describe('alerts', () => {
	it('makes one alert for a cause every song shares, listing the songs it holds back', () => {
		const alerts = alertsFrom([
			problem({ id: 'a', code: 'separator-missing', songId: 's1', at: 1, cause: 'no-key' }),
			problem({ id: 'b', code: 'separator-missing', songId: 's2', at: 3, cause: 'budget' }),
			problem({ id: 'c', code: 'separator-missing', songId: 's3', at: 2 })
		]);
		expect(alerts).toHaveLength(1);
		expect(alerts[0]).toMatchObject({ id: 'b', code: 'separator-missing', at: 3, cause: 'budget', songIds: ['s2', 's3', 's1'] });
		expect(alerts[0].problems.map((item) => item.id)).toEqual(['b', 'c', 'a']);
	});

	it('keeps one alert per song for causes that belong to that song', () => {
		const alerts = alertsFrom([
			problem({ id: 'a', code: 'youtube-blocked', songId: 's1', subject: 'One' }),
			problem({ id: 'b', code: 'youtube-blocked', songId: 's2', subject: 'Two' })
		]);
		expect(alerts.map((alert) => alert.id)).toEqual(['a', 'b']);
	});

	it('lists errors before warnings and info, newest first within each', () => {
		const alerts = alertsFrom([
			problem({ id: 'warn', code: 'lyrics-missing', at: 9 }),
			problem({ id: 'old', code: 'no-recording', at: 1 }),
			problem({ id: 'info', code: 'room-restored', at: 10 }),
			problem({ id: 'new', code: 'disk-full', at: 5 })
		]);
		expect(alerts.map((alert) => alert.id)).toEqual(['new', 'old', 'warn', 'info']);
	});

	it('counts what needs the host, not what fixed itself', () => {
		const alerts = alertsFrom([
			problem({ id: 'a', code: 'separator-missing', songId: 's1' }),
			problem({ id: 'b', code: 'separator-missing', songId: 's2' }),
			problem({ id: 'c', code: 'lyrics-missing', songId: 's3' }),
			problem({ id: 'd', code: 'room-restored' })
		]);
		expect(alertCount(alerts)).toBe(2);
	});

	it('finds the alert behind a song, skipping info', () => {
		const alerts = alertsFrom([
			problem({ id: 'a', code: 'separator-missing', songId: 's1' }),
			problem({ id: 'b', code: 'separator-missing', songId: 's2' }),
			problem({ id: 'c', code: 'tool-restarted', songId: 's3' })
		]);
		expect(alertForSong(alerts, 's2')?.id).toBe('a');
		expect(alertForSong(alerts, 's3')).toBeNull();
		expect(alertForSong(alerts, 'nope')).toBeNull();
	});

	it('retries every song behind a shared cause, and only the one problem otherwise', () => {
		const list = [
			problem({ id: 'a', code: 'separator-missing', songId: 's1' }),
			problem({ id: 'b', code: 'youtube-blocked', songId: 's2' }),
			problem({ id: 'c', code: 'separator-missing', songId: 's3' })
		];
		expect(problemsToRetry(list, 'c').map((item) => item.id)).toEqual(['a', 'c']);
		expect(problemsToRetry(list, 'b').map((item) => item.id)).toEqual(['b']);
		expect(problemsToRetry(list, 'gone')).toEqual([]);
	});
});
