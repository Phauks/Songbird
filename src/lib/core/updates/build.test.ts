import { describe, expect, it } from 'vitest';
import { builtDate, commitLink, shortCommit } from './build.ts';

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
});
