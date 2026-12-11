import { describe, expect, it } from 'vitest';
import { builtDate, builtTextUtc, commitLink, readBuildInfo, shortCommit } from './build.ts';

describe('build info', () => {
	const sha = 'ABCDEF0123456789abcdef0123456789abcdef01';

	it('shortens a commit and links it', () => {
		expect(shortCommit(sha)).toBe('abcdef0');
		expect(commitLink(sha)).toMatch(/\/commit\/abcdef0123456789abcdef0123456789abcdef01$/);
	});

	it('shows nothing for an unknown commit', () => {
		expect(shortCommit('')).toBe('');
		expect(shortCommit('not a sha')).toBe('');
		expect(commitLink('')).toBeNull();
	});

	it('reads the build time', () => {
		expect(builtDate({ builtAt: '2026-12-05T00:40:00.000Z' })?.toISOString()).toBe('2026-12-05T00:40:00.000Z');
		expect(builtDate({ builtAt: '' })).toBeNull();
		expect(builtDate({ builtAt: 'yesterday' })).toBeNull();
	});

	it('writes the build time in UTC for a page with no script', () => {
		const text = builtTextUtc(new Date('2026-12-11T01:30:00.000Z'), 'en');
		expect(text).toContain('Dec 11, 2026');
		expect(text).toContain('1:30');
		expect(text).toContain('UTC');
	});

	it('reads a saved stamp', () => {
		const stamp = { version: '0.1.0', builtAt: '2026-12-11T01:30:00.000Z', commit: sha };
		expect(readBuildInfo(stamp)).toEqual(stamp);
		expect(readBuildInfo({ ...stamp, extra: true })).toEqual(stamp);
		expect(readBuildInfo({ version: '0.1.0', builtAt: '', commit: '' })).toEqual({ version: '0.1.0', builtAt: '', commit: '' });
	});

	it('reads nothing from a file that is not a stamp', () => {
		expect(readBuildInfo(null)).toBeNull();
		expect(readBuildInfo('<!doctype html>')).toBeNull();
		expect(readBuildInfo({ version: '', builtAt: '', commit: '' })).toBeNull();
		expect(readBuildInfo({ version: '0.1.0', builtAt: 5, commit: sha })).toBeNull();
	});
});
